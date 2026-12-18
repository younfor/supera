import { userImages } from './chat-images.mjs';
import { recordClaudeUsage, turnUsage } from './chat-usage.mjs';
import { isClaudeProcess } from './native-submit.mjs';
import { artifactName, claudeActivity } from './activity.mjs';
import { createHash, randomUUID } from 'node:crypto';
import { rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readBounded, readClaudeRegistration, readClaudeSession } from './native-model.mjs';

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

function conversation(artifacts) {
  return { turns: [], outputs: new Map(), seen: new Set(), pending: artifacts ? new Map() : null, model: null };
}

export function claudeConversation(entries, { artifacts = false } = {}) {
  const state = conversation(artifacts);
  for (const entry of entries) appendEntry(state, entry);
  return state.turns;
}

// One bounded tail, independent of the incremental chat reader below. Recheck
// the registration without following a replacement session after /clear.
export async function readLegacyClaudeHistory(terminal, recheck, { claudeHome } = {}) {
  const { pid, cwd } = terminal;
  const session = await readClaudeSession(pid, cwd, { claudeHome });
  if (!session?.entries.length) return null;
  const entries = session.entries.filter(entry => !entry.agentId && !entry.isApiErrorMessage &&
    entry.message?.model !== '<synthetic>' && (entry.cwd === undefined || entry.cwd === cwd));
  const turns = claudeConversation(entries, { artifacts: true }).slice(-24);
  if (!turns.length) return null;
  const current = await recheck();
  if (current?.pid !== pid || current.cwd !== cwd || await readClaudeRegistration(pid, cwd, claudeHome) !== session.id) return null;

  const busy = ['working', 'running', 'blocked', 'waiting'].includes(current.status?.state);
  const trace = turns.map(({ id, messages, files, completedAt, durationMs }, index) => {
    const pending = busy && index === turns.length - 1;
    return {
      promptId: id, answerId: messages.findLast(m => m.role === 'assistant')?.id,
      status: pending ? 'inProgress' : 'completed',
      ...(!pending && files.length && { files }),
      ...(!pending && completedAt && { completedAt, durationMs }),
    };
  });
  return { messages: turns.flatMap(turn => turn.messages), trace };
}

function messageText(parts) {
  return typeof parts === 'string' ? parts : Array.isArray(parts)
    ? parts.filter(p => p?.type === 'text' && typeof p.text === 'string').map(p => p.text).join('\n') : '';
}

function visiblePrompt(text) {
  return text.trim() && !/^<(?:system-reminder|local-command-|command-name|task-notification|teammate-message)/.test(text);
}

function humanFollowUp(item) {
  return item?.type === 'queued_command' && item.commandMode === 'prompt' &&
    item.origin?.kind === 'human' && item.humanTurn === true;
}

function appendEntry(state, entry, readImage = false) {
  const { turns, seen, pending } = state;
  if (entry.agentId || entry.isSidechain) return;
  if (entry.type === 'system' && entry.subtype === 'turn_duration') {
    const turn = turns.at(-1);
    const end = Date.parse(entry.timestamp);
    if (turn?.startedAt && end >= turn.startedAt && turn.messages.at(-1)?.role === 'assistant') {
      turn.completedAt = end;
      turn.durationMs = Number.isSafeInteger(entry.durationMs) && entry.durationMs > 0
        ? entry.durationMs : end - turn.startedAt;
    }
    return;
  }
  const { type, uuid: id, message } = entry;
  if (!id || typeof id !== 'string' || seen.has(id) || entry.isMeta || entry.isCompactSummary) return;
  if (type === 'attachment') {
    // Claude absorbs a queued follow-up into the running turn. The attachment
    // confirms delivery. Queue operations can be cancelled or describe tasks.
    const item = entry.attachment;
    const turn = turns.at(-1);
    if (!turn || !humanFollowUp(item)) return;
    const source = typeof item.source_uuid === 'string' && item.source_uuid ? item.source_uuid : id;
    if (seen.has(source)) return;
    const startedAt = Date.parse(entry.timestamp ?? item.timestamp);
    const user = userImages({ id: source, role: 'user', text: messageText(item.prompt),
      ...(startedAt > 0 && { startedAt }) }, item.prompt, readImage);
    if (!visiblePrompt(user.text)) return;
    seen.add(id);
    seen.add(source);
    turn.messages.push(user);
    return;
  }
  if (!['assistant', 'user'].includes(type) || message?.role !== type) return;
  seen.add(id);
  const parts = message.content;
  if (Array.isArray(parts) && type === 'user' && parts.some(p => p?.type === 'tool_result')) {
    state.requestStart = Date.parse(entry.timestamp);
    if (pending?.size) for (const part of parts) {
      if (part?.type !== 'tool_result') continue;
      const file = pending.get(part.tool_use_id);
      pending.delete(part.tool_use_id);
      if (file && part.is_error === false && turns.at(-1).files.length < 40) turns.at(-1).files.push(file);
    }
    return;
  }
  const visible = userImages({ id, role: type, text: messageText(parts) }, parts, readImage);
  const text = visible.text;
  if (type === 'user') {
    if (!visiblePrompt(text)) return;
    pending?.clear();
    state.outputs.clear();
    state.usage = undefined;
    state.requestStart = Date.parse(entry.timestamp) || null;
    turns.push({ id, messages: [], files: [], steps: [], status: 'completed', startedAt: state.requestStart });
  }
  const turn = turns.at(-1);
  if (!turn) return;
  if (type === 'assistant') {
    recordClaudeUsage(state, entry);
    const end = Date.parse(entry.timestamp);
    if (text.trim() && end > 0 && end >= turn.startedAt) {
      turn.completedAt = end;
      if (turn.startedAt) turn.durationMs = end - turn.startedAt;
    }
  }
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
  if (text.trim()) turn.messages.push(visible);
}

// Keep only the conversation projection. Image data, reasoning, raw commands
// and tool output are discarded as each JSONL record is consumed.
const histories = new Map();
const maxCatchUp = 32 * 1024 * 1024;
const guardSize = 256;

async function readBytes(file, start, end) {
  const data = Buffer.alloc(end - start);
  for (let offset = 0; offset < data.length;) {
    const { bytesRead } = await file.read(data, offset, data.length - offset, start + offset);
    if (!bytesRead) throw new Error('Transcript changed during read');
    offset += bytesRead;
  }
  return data;
}

function fingerprint(bytes) {
  return createHash('sha256').update(bytes.subarray(-guardSize)).digest('hex');
}

export async function readClaudeHistory(file, info, id, modelId, readImage = false) {
  const { size, mtimeMs, ctimeMs } = info;
  const key = id + ':' + info.dev + ':' + info.ino;
  const old = !readImage && histories.get(key);
  if (old && size === old.size && mtimeMs === old.mtimeMs && ctimeMs === old.ctimeMs) return old.view;

  // Check the append boundary before reusing any prompt. Rebuild on clear,
  // truncation, replacement, same-size edits or an unusually large gap.
  const resume = old && size > old.size && size - old.offset <= maxCatchUp &&
    fingerprint(await readBytes(file, Math.max(0, old.offset - guardSize), old.offset)) === old.guard;
  const state = resume ? structuredClone(old.state) : conversation(true);
  // Messages are immutable. Preserve their private image fingerprints when
  // cloning the mutable turn state for an incremental transcript read.
  if (resume) state.turns.forEach((turn, i) => { turn.messages = old.state.turns[i].messages.slice(); });
  const start = resume ? old.offset : Math.max(0, size - maxCatchUp);
  const bytes = await readBytes(file, start, size);
  let cursor = 0;
  if (!resume && start) {
    const first = bytes.indexOf(10);
    cursor = first < 0 ? bytes.length : first + 1;
  }
  while (cursor < bytes.length) {
    const newline = bytes.indexOf(10, cursor);
    const end = newline < 0 ? bytes.length : newline;
    let entry;
    try {
      entry = JSON.parse(bytes.toString('utf8', cursor, end));
    } catch {
      if (newline < 0) break; // Reread an incomplete last record on append.
      cursor = newline + 1;
      continue;
    }
    cursor = newline < 0 ? end : newline + 1;
    if (entry?.sessionId !== id || entry.isSidechain) continue;
    if (entry.type === 'assistant') state.model = modelId(entry.message?.model) || state.model;
    appendEntry(state, entry, readImage);
    if (state.turns.length > 24) state.turns.shift();
  }

  const view = { timeline: state.turns, model: state.model, usage: state.usage };
  const offset = start + cursor;
  const guard = fingerprint(cursor >= guardSize || !start ? bytes.subarray(0, cursor)
    : await readBytes(file, Math.max(0, offset - guardSize), offset));
  const current = histories.get(key);
  if (!readImage && current === old) {
    histories.delete(key);
    // Bound both the number and size of hot sessions. Never keep raw JSONL.
    if (state.seen.size <= 8192 && state.pending.size <= 1024 && JSON.stringify(view).length <= 1024 * 1024) {
      histories.set(key, { state, view, size, offset, guard, mtimeMs, ctimeMs });
      if (histories.size > 8) histories.delete(histories.keys().next().value);
    }
  }
  return view;
}

export async function claudeMarker(file) {
  const marker = await readBounded(file, 512).then(JSON.parse).catch(() => null);
  return events.includes(marker?.event) && uuid.test(marker.id) ? marker : null;
}

// The queue hint can scroll away between two screen reads. Pin the transcript
// before writing, then look only at complete records added after Enter. An
// enqueue acknowledges native input, but never adds a turn to chat history.
export async function claudeQueueReceipt(terminal, hook, text, { claudeHome } = {}) {
  if (!hook || !text) return;
  const { pid, cwd } = terminal;
  const marker = await claudeMarker(hook);
  if (!marker) return;
  const snapshot = await readClaudeSession(pid, cwd, { claudeHome, history: async (file, info) => {
    const tail = await readBytes(file, Math.max(0, info.size - guardSize), info.size);
    return { dev: info.dev, ino: info.ino, offset: info.size, guard: fingerprint(tail),
      partial: tail.length > 0 && tail.at(-1) !== 10 };
  } });
  if (snapshot?.id !== marker.id) return;
  const { id, dev, ino } = snapshot;
  let { offset, guard, partial } = snapshot;
  return async submittedAt => {
    if ((await claudeMarker(hook))?.id !== id) return false;
    const current = await readClaudeSession(pid, cwd, { claudeHome, history: async (file, info, sessionId) => {
      if (sessionId !== id || info.dev !== dev || info.ino !== ino || info.size <= offset ||
          info.size - offset > 1024 * 1024) return;
      const start = Math.max(0, offset - guardSize);
      const bytes = await readBytes(file, start, info.size);
      let cursor = offset - start;
      if (fingerprint(bytes.subarray(0, cursor)) !== guard) return;
      for (let end; (end = bytes.indexOf(10, cursor)) >= 0; cursor = end + 1) {
        if (partial) { partial = false; continue; }
        let entry;
        try { entry = JSON.parse(bytes.toString('utf8', cursor, end)); } catch { continue; }
        if (entry?.sessionId !== id || entry.isSidechain || entry.agentId || entry.isMeta ||
            !(Date.parse(entry.timestamp) >= submittedAt)) continue;
        if (entry.type === 'queue-operation' && entry.operation === 'enqueue' && entry.content === text) {
          return { received: true };
        }
        const item = entry.attachment;
        if (entry.type === 'attachment' && humanFollowUp(item) && item.prompt === text) {
          return { received: true };
        }
      }
      offset = start + cursor;
      guard = fingerprint(bytes.subarray(0, cursor));
    } });
    return current?.received === true;
  };
}

export async function readClaudeChat(terminal, file, { inbox, detail, claudeHome, readImage } = {}) {
  const waiting = { status: 'starting', message: '请在终端确认 Claude Code 已就绪。', messages: [] };
  const foreground = terminal.foreground;
  if (!file || terminal.state !== 'live' || !isClaudeProcess(terminal) ||
      foreground.pid !== terminal.pid) return waiting;
  const marker = await claudeMarker(file);
  if (!marker) return waiting;
  // Resolve the transcript independently via the native foreground PID and
  // workspace directory. Ignore stale hooks after /clear or a process change.
  const session = await readClaudeSession(terminal.pid, terminal.cwd, { claudeHome,
    history: readImage ? (...args) => readClaudeHistory(...args, true) : readClaudeHistory });
  if (!session || marker.id !== session.id) return waiting;
  const state = terminal.status?.state;
  const status = ['blocked', 'waiting'].includes(state) ? 'approval' :
    state === 'working' || (!['idle', 'done'].includes(state) && marker.event === 'UserPromptSubmit') ? 'busy' : 'ready';
  // Keep per-request status and local write receipts out of the shared view.
  const timeline = session.timeline.slice(inbox && !detail ? -12 : -24).map(turn =>
    ({ ...turn, files: inbox ? [] : turn.files }));
  const last = timeline.at(-1);
  if (last && status !== 'ready') {
    last.status = 'inProgress';
    delete last.completedAt;
    delete last.durationMs;
  }
  const usage = turnUsage(session.usage, last);
  const view = { threadId: session.id, status, ...(usage && { usage }), ...(status === 'approval' && { message: '请在 Claude Code 终端中处理。' }) };
  if (inbox) return { ...view, timeline };
  const trace = timeline.map(({ id, messages, files, steps, startedAt, status, completedAt, durationMs }) => ({
    ...(completedAt && { completedAt, durationMs }),
    ...(status === 'completed' && files.length && { files }),
    promptId: id, answerId: messages.findLast(m => m.role === 'assistant')?.id, steps, startedAt, status,
  }));
  return { ...view, messages: timeline.flatMap(turn => turn.messages), trace };
}
