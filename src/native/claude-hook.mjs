import { isClaudeProcess } from './native-submit.mjs';
import { artifactName, claudeActivity } from './activity.mjs';
import { randomUUID } from 'node:crypto';
import { rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readBounded, readClaudeSession } from './native-model.mjs';

const events = ['SessionStart', 'UserPromptSubmit', 'Stop', 'SessionEnd'];
const uuid = /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i;

export function hookFile(runtime, labels) {
  const key = labels?.['supera.claude'];
  return labels?.['supera.harness'] === 'claude' && typeof key === 'string' && uuid.test(key)
    ? join(runtime, 'claude-' + key + '.json') : null;
}

export function hookArgs(file) {
  const command = [process.execPath, fileURLToPath(new URL('../../claude-hook.mjs', import.meta.url)), file]
    .map(part => "'" + part.replaceAll("'", "'\\''") + "'").join(' ');
  const hooks = Object.fromEntries(events.map(event => [event, [{ hooks: [{ type: 'command', command, timeout: 3 }] }]]));
  return ['--settings', JSON.stringify({ hooks })];
}

// A hook is only a lifecycle signal. Never store the prompt, reply, arguments,
// environment or a transcript path supplied through stdin.
export async function recordHook(file) {
  let input = '';
  process.stdin.setEncoding('utf8');
  for await (const chunk of process.stdin) {
    if (input.length + chunk.length > 1024 * 1024) return;
    input += chunk;
  }
  const { session_id: id, hook_event_name: event, agent_id: child } = JSON.parse(input);
  if (child || typeof id !== 'string' || !uuid.test(id) || !events.includes(event)) return;
  if (event === 'SessionEnd') return rm(file, { force: true });
  const tmp = file + '.' + randomUUID();
  await writeFile(tmp, JSON.stringify({ id, event }), { mode: 0o600, flag: 'wx' });
  await rename(tmp, file);
}

export function claudeConversation(entries, { artifacts = false } = {}) {
  // Only local chat needs the write receipts. Do not add them to summaries,
  // handoffs, routing input or persisted state.
  const pending = artifacts ? new Map() : null;
  const turns = [];
  const seen = new Set();
  for (const entry of entries) {
    const { type, uuid: id, message } = entry;
    if (!id || typeof id !== 'string' || seen.has(id) || entry.isMeta || entry.isCompactSummary ||
        !['assistant', 'user'].includes(type) || message?.role !== type) continue;
    seen.add(id);
    const parts = message.content;
    if (Array.isArray(parts) && type === 'user' && parts.some(p => p?.type === 'tool_result')) {
      if (pending?.size) for (const part of parts) {
        if (part?.type !== 'tool_result') continue;
        const file = pending.get(part.tool_use_id);
        pending.delete(part.tool_use_id);
        if (file && part.is_error === false && turns.at(-1).files.length < 40) turns.at(-1).files.push(file);
      }
      continue;
    }
    const text = typeof parts === 'string' ? parts : Array.isArray(parts)
      ? parts.filter(p => p?.type === 'text' && typeof p.text === 'string').map(p => p.text).join('\n') : '';
    if (type === 'user') {
      if (!text.trim() || /^<(?:system-reminder|local-command-|command-name|task-notification|teammate-message)/.test(text)) continue;
      pending?.clear();
      turns.push({ id, messages: [], files: [], steps: [], status: 'completed', startedAt: Date.parse(entry.timestamp) || null });
    }
    const turn = turns.at(-1);
    if (!turn) continue;
    if (type === 'assistant' && Array.isArray(parts)) {
      for (const part of parts) {
        if (part?.type !== 'tool_use') continue;
        const activity = claudeActivity(part);
        turn.steps.push({ ...activity, count: 1, status: null });
        if (!pending || activity.kind !== 'edit' || typeof part.id !== 'string' || !part.id) continue;
        const name = artifactName(part.input?.file_path);
        if (name) pending.set(part.id, { name, kind: part.name === 'Write' ? 'write' : 'update' });
      }
    }
    if (text.trim()) turn.messages.push({ id, role: type, text });
  }
  return turns;
}

export async function claudeMarker(file) {
  const marker = await readBounded(file, 512).then(JSON.parse).catch(() => null);
  return events.includes(marker?.event) && uuid.test(marker.id) ? marker : null;
}

export async function readClaudeChat(terminal, file, { inbox, detail, claudeHome } = {}) {
  const waiting = { status: 'starting', message: '请在终端确认 Claude Code 已就绪。', messages: [] };
  const foreground = terminal.foreground;
  if (!file || terminal.state !== 'live' || !isClaudeProcess(terminal) ||
      foreground.pid !== terminal.pid) return waiting;
  const marker = await claudeMarker(file);
  if (!marker) return waiting;
  // Resolve the transcript independently via the native foreground PID and
  // workspace directory. Ignore stale hooks after /clear or a process change.
  const session = await readClaudeSession(terminal.pid, terminal.cwd, { claudeHome });
  if (!session || marker.id !== session.id) return waiting;
  const state = terminal.status?.state;
  const status = ['blocked', 'waiting'].includes(state) ? 'approval' :
    state === 'working' || (!['idle', 'done'].includes(state) && marker.event === 'UserPromptSubmit') ? 'busy' : 'ready';
  const timeline = claudeConversation(session.entries, { artifacts: !inbox }).slice(inbox && !detail ? -12 : -24);
  if (timeline.length && status !== 'ready') timeline.at(-1).status = 'inProgress';
  const view = { threadId: session.id, status, ...(status === 'approval' && { message: '请在 Claude Code 终端中处理。' }) };
  if (inbox) return { ...view, timeline };
  const trace = timeline.map(({ id, messages, files, steps, startedAt, status }) => ({
    ...(status === 'completed' && files.length && { files }),
    promptId: id, answerId: messages.findLast(m => m.role === 'assistant')?.id, steps, startedAt, status,
  }));
  return { ...view, messages: timeline.flatMap(turn => turn.messages), trace };
}
