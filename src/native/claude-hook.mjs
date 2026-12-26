import { userImages } from './chat-images.mjs';
import { recordClaudeUsage, turnUsage } from './chat-usage.mjs';
import { isClaudeProcess } from './native-submit.mjs';
import { artifactName, claudeActivity } from './activity.mjs';
import { createHash, randomUUID } from 'node:crypto';
import { watch } from 'node:fs';
import { rename, rm, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readBounded, readClaudeRegistration, readClaudeSession } from './native-model.mjs';
import { forwardClaudePermissionRequest } from './claude-approval-bridge.mjs';
import {
  aggregateTurnDiff, buildSimpleDiff, clampText, cleanPath, countDiffStats, humanizeCommand,
  MAX_ARGS_CHARS, MAX_COMMAND_CHARS, MAX_DIFF_CHARS, MAX_ITEMS_PER_TURN, MAX_OUTPUT_CHARS, MAX_REASONING_CHARS,
  normalizePlanSteps, structuredPatchToDiff,
} from './rich-thread.mjs';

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
  hooks.PermissionRequest = [{ hooks: [{ type: 'command', command, timeout: 125 }] }];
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
  const parsed = JSON.parse(input);
  const { session_id: id, hook_event_name: event, agent_id: child } = parsed;
  if (event === 'PermissionRequest' && !child && typeof id === 'string' && uuid.test(id)) {
    const decision = await forwardClaudePermissionRequest(dirname(file), parsed);
    if (decision) process.stdout.write(JSON.stringify(decision));
    return;
  }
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

function claudeToolResultText(part) {
  if (!part) return '';
  if (typeof part.content === 'string') return part.content;
  if (Array.isArray(part.content)) {
    return part.content.filter(c => c?.type === 'text' && typeof c.text === 'string').map(c => c.text).join('\n');
  }
  return '';
}

function claudeToolItem(part, cwd) {
  const id = typeof part.id === 'string' && part.id ? part.id : randomUUID();
  const name = typeof part.name === 'string' ? part.name : 'Tool';
  const input = part.input && typeof part.input === 'object' ? part.input : {};

  if (name === 'Read') {
    return { id, type: 'explore', action: 'read', target: cleanPath(input.file_path || '', cwd), status: 'inProgress' };
  }
  if (name === 'Glob') {
    return { id, type: 'explore', action: 'list', target: String(input.pattern || cleanPath(input.path || '', cwd)).slice(0, 240), status: 'inProgress' };
  }
  if (name === 'Grep') {
    const detail = input.path ? cleanPath(input.path, cwd) : '';
    return { id, type: 'explore', action: 'grep', target: String(input.pattern || '').slice(0, 240), ...(detail && { detail }), status: 'inProgress' };
  }
  if (name === 'WebSearch') {
    return { id, type: 'explore', action: 'search', target: String(input.query || '').slice(0, 240), status: 'inProgress' };
  }
  if (name === 'WebFetch') {
    return { id, type: 'explore', action: 'open', target: String(input.url || '').slice(0, 240), status: 'inProgress' };
  }
  if (name === 'Bash') {
    const command = clampText(typeof input.command === 'string' ? input.command : '', MAX_COMMAND_CHARS).text;
    const description = typeof input.description === 'string' ? input.description.slice(0, 240) : '';
    return {
      id,
      type: 'command',
      command,
      description,
      label: humanizeCommand(command, description),
      cwd: cwd || '',
      output: '',
      truncated: false,
      exitCode: null,
      durationMs: null,
      status: 'inProgress',
    };
  }
  if (name === 'Edit' || name === 'Write' || name === 'MultiEdit') {
    const path = cleanPath(input.file_path || '', cwd);
    const kind = name === 'Write' ? 'add' : 'update';
    let diff = '';
    if (name === 'Write' && typeof input.content === 'string') {
      diff = buildSimpleDiff(path, '', input.content, 'add');
    } else if (name === 'Edit' && (typeof input.old_string === 'string' || typeof input.new_string === 'string')) {
      diff = buildSimpleDiff(path, input.old_string || '', input.new_string || '', 'update');
    } else if (name === 'MultiEdit' && Array.isArray(input.edits)) {
      diff = input.edits.slice(0, 20).map(e => buildSimpleDiff(path, e?.old_string || '', e?.new_string || '', 'update')).join('\n');
    }
    const stats = countDiffStats(diff);
    const clamped = clampText(diff, MAX_DIFF_CHARS);
    return {
      id,
      type: 'fileChange',
      status: 'inProgress',
      changes: path ? [{ path, kind, added: stats.added, removed: stats.removed, diff: clamped.text, ...(clamped.truncated && { truncated: true }) }] : [],
    };
  }
  if (name === 'TodoWrite' || name.endsWith('__update_plan') || name === 'TaskCreate' || name === 'TaskUpdate') {
    const steps = normalizePlanSteps(input.todos || input.items || input.plan || (input.subject ? [{ content: input.subject, status: input.status }] : []));
    return { id, type: 'plan', text: '', steps, status: 'completed' };
  }
  if (name === 'Agent' || name === 'Task') {
    return {
      id,
      type: 'subAgent',
      tool: typeof input.subagent_type === 'string' && input.subagent_type ? input.subagent_type : 'Agent',
      title: typeof input.description === 'string' ? input.description.slice(0, 200) : '',
      prompt: clampText(typeof input.prompt === 'string' ? input.prompt : '', 1200).text,
      model: typeof input.model === 'string' ? input.model : '',
      status: 'inProgress',
    };
  }
  const parts = name.startsWith('mcp__') ? name.slice(5).split('__') : [];
  const server = parts.length >= 2 ? parts[0] : '';
  const toolName = parts.length >= 2 ? parts.slice(1).join('__') : name;
  let args = '';
  try { args = clampText(JSON.stringify(input, null, 2), MAX_ARGS_CHARS).text; } catch {}
  return { id, type: 'tool', ...(server && { server }), tool: toolName, args, output: '', status: 'inProgress' };
}

function applyClaudeToolResult(item, part, toolUseResult, cwd) {
  if (!item) return;
  const isError = part?.is_error === true;
  const rawText = claudeToolResultText(part);
  item.status = isError ? 'failed' : (toolUseResult?.interrupted ? 'interrupted' : 'completed');

  if (item.type === 'command') {
    const stdout = typeof toolUseResult?.stdout === 'string' ? toolUseResult.stdout : '';
    const stderr = typeof toolUseResult?.stderr === 'string' ? toolUseResult.stderr : '';
    const combined = (stdout || stderr)
      ? [stdout, stderr ? (stdout ? '\n' : '') + stderr : ''].join('')
      : rawText;
    const clamped = clampText(combined, MAX_OUTPUT_CHARS);
    item.output = clamped.text;
    item.truncated = clamped.truncated;
    if (isError && item.exitCode == null) item.exitCode = 1;
    else if (!isError && item.exitCode == null) item.exitCode = 0;
    return;
  }
  if (item.type === 'fileChange') {
    if (toolUseResult && Array.isArray(toolUseResult.structuredPatch) && toolUseResult.structuredPatch.length) {
      const path = cleanPath(toolUseResult.filePath || item.changes[0]?.path || '', cwd);
      const diff = structuredPatchToDiff(path, toolUseResult.structuredPatch);
      const stats = countDiffStats(diff);
      const clamped = clampText(diff, MAX_DIFF_CHARS);
      const kind = toolUseResult.type === 'create' ? 'add' : (toolUseResult.type === 'delete' ? 'delete' : (item.changes[0]?.kind || 'update'));
      item.changes = [{ path, kind, added: stats.added, removed: stats.removed, diff: clamped.text, ...(clamped.truncated && { truncated: true }) }];
    }
    return;
  }
  if (item.type === 'subAgent' || item.type === 'tool') {
    const clamped = clampText(rawText, MAX_OUTPUT_CHARS);
    if (isError) item.error = clamped.text.slice(0, 2048);
    else item.output = clamped.text;
  }
}

export function claudeRichTurns(entries, { cwd = '', readImage = false } = {}) {
  const turns = [];
  const seen = new Set();
  const toolIndex = new Map();

  for (const entry of entries || []) {
    if (!entry || entry.agentId || entry.isSidechain) continue;
    if (entry.type === 'system') {
      const turn = turns.at(-1);
      if (entry.subtype === 'turn_duration' && turn) {
        const end = Date.parse(entry.timestamp);
        if (turn.startedAt && end >= turn.startedAt) {
          turn.completedAt = end;
          turn.durationMs = Number.isSafeInteger(entry.durationMs) && entry.durationMs > 0 ? entry.durationMs : end - turn.startedAt;
        }
      } else if (entry.subtype === 'compact_boundary' && turn && turn.items.length < MAX_ITEMS_PER_TURN) {
        turn.items.push({ id: entry.uuid || `compact:${turns.length}`, type: 'divider', kind: 'compaction', label: '上下文已压缩' });
      }
      continue;
    }

    const { type, uuid: id, message } = entry;
    if (!id || typeof id !== 'string' || seen.has(id) || entry.isMeta || entry.isCompactSummary) continue;

    if (type === 'attachment') {
      const item = entry.attachment;
      const turn = turns.at(-1);
      if (!turn || !humanFollowUp(item)) continue;
      const source = typeof item.source_uuid === 'string' && item.source_uuid ? item.source_uuid : id;
      if (seen.has(source)) continue;
      const startedAt = Date.parse(entry.timestamp ?? item.timestamp);
      const user = userImages({ id: source, role: 'user', text: messageText(item.prompt), ...(startedAt > 0 && { startedAt }) }, item.prompt, readImage);
      if (!visiblePrompt(user.text)) continue;
      seen.add(id);
      seen.add(source);
      turn.userMessages.push(user);
      continue;
    }

    if (!['assistant', 'user'].includes(type) || message?.role !== type) continue;
    seen.add(id);
    const parts = message.content;

    if (type === 'user' && Array.isArray(parts) && parts.some(p => p?.type === 'tool_result')) {
      for (const part of parts) {
        if (part?.type !== 'tool_result' || typeof part.tool_use_id !== 'string') continue;
        const target = toolIndex.get(part.tool_use_id);
        if (target) applyClaudeToolResult(target, part, entry.toolUseResult, cwd);
      }
      continue;
    }

    if (type === 'user') {
      const user = userImages({ id, role: 'user', text: messageText(parts) }, parts, readImage);
      if (!visiblePrompt(user.text)) continue;
      const startedAt = Date.parse(entry.timestamp) || null;
      if (startedAt) user.startedAt = startedAt;
      turns.push({
        id,
        status: 'completed',
        startedAt,
        completedAt: null,
        durationMs: null,
        userMessages: [user],
        items: [],
        finalMessage: null,
        diffSummary: null,
      });
      continue;
    }

    const turn = turns.at(-1);
    if (!turn) continue;
    const end = Date.parse(entry.timestamp);
    if (Array.isArray(parts)) {
      let blockIdx = 0;
      for (const part of parts) {
        if (!part || typeof part !== 'object') continue;
        if (part.type === 'thinking' && typeof part.thinking === 'string' && part.thinking.trim()) {
          if (turn.items.length < MAX_ITEMS_PER_TURN) {
            const clamped = clampText(part.thinking.trim(), MAX_REASONING_CHARS);
            turn.items.push({ id: `${id}:t${blockIdx++}`, type: 'reasoning', summary: clamped.text, status: 'completed' });
          }
        } else if (part.type === 'tool_use') {
          if (turn.finalMessage) {
            if (turn.items.length < MAX_ITEMS_PER_TURN) {
              turn.items.push({ id: turn.finalMessage.id, type: 'commentary', text: turn.finalMessage.text });
            }
            turn.finalMessage = null;
          }
          if (turn.items.length < MAX_ITEMS_PER_TURN) {
            const mapped = claudeToolItem(part, cwd);
            turn.items.push(mapped);
            if (typeof part.id === 'string' && part.id) toolIndex.set(part.id, mapped);
          }
        } else if (part.type === 'text' && typeof part.text === 'string' && part.text.trim()) {
          if (turn.finalMessage) {
            if (turn.items.length < MAX_ITEMS_PER_TURN) {
              turn.items.push({ id: turn.finalMessage.id, type: 'commentary', text: turn.finalMessage.text });
            }
          }
          turn.finalMessage = { id: `${id}:m${blockIdx++}`, text: part.text };
          if (end > 0 && turn.startedAt && end >= turn.startedAt) {
            turn.completedAt = end;
            turn.durationMs = end - turn.startedAt;
          }
        }
      }
    } else if (typeof parts === 'string' && parts.trim()) {
      if (turn.finalMessage && turn.items.length < MAX_ITEMS_PER_TURN) {
        turn.items.push({ id: turn.finalMessage.id, type: 'commentary', text: turn.finalMessage.text });
      }
      turn.finalMessage = { id, text: parts };
    }
  }

  for (const turn of turns) {
    turn.diffSummary = aggregateTurnDiff(turn.items);
  }
  return turns;
}

const richHistories = new Map();

async function readClaudeRichHistory(file, info, id, modelId, cwd, readImage = false) {
  const { size, mtimeMs, ctimeMs } = info;
  const key = id + ':' + info.dev + ':' + info.ino;
  const cached = !readImage && richHistories.get(key);
  if (cached && size === cached.size && mtimeMs === cached.mtimeMs && ctimeMs === cached.ctimeMs) {
    return cached.turns;
  }
  const windowBytes = Math.min(size, 8 * 1024 * 1024);
  const start = size - windowBytes;
  const bytes = await readBytes(file, start, size);
  let cursor = 0;
  if (start > 0) {
    const first = bytes.indexOf(10);
    cursor = first < 0 ? bytes.length : first + 1;
  }
  const entries = [];
  while (cursor < bytes.length) {
    const nl = bytes.indexOf(10, cursor);
    const end = nl < 0 ? bytes.length : nl;
    try {
      const entry = JSON.parse(bytes.toString('utf8', cursor, end));
      if (entry?.sessionId === id && !entry.isSidechain) entries.push(entry);
    } catch {}
    cursor = nl < 0 ? end : nl + 1;
  }
  const turns = claudeRichTurns(entries, { cwd, readImage }).slice(-24);
  if (!readImage) {
    richHistories.delete(key);
    richHistories.set(key, { size, mtimeMs, ctimeMs, turns });
    if (richHistories.size > 6) richHistories.delete(richHistories.keys().next().value);
  }
  return turns;
}

export async function watchClaudeChat(terminal, file, signal, emit, { claudeHome = process.env.CLAUDE_CONFIG_DIR || join(homedir(), '.claude') } = {}) {
  if (!file || !terminal || signal.aborted) return;
  const marker = await claudeMarker(file);
  if (!marker) return;
  const sessionId = await readClaudeRegistration(terminal.pid, terminal.cwd, claudeHome);
  if (!sessionId || sessionId !== marker.id) return;
  const projectDir = join(claudeHome, 'projects', terminal.cwd.replace(/[^a-zA-Z0-9-]/g, '-'));
  const target = join(projectDir, sessionId + '.jsonl');
  const end = Promise.withResolvers();
  let watcher;
  let debounce;
  const stop = () => {
    clearTimeout(debounce);
    try { watcher?.close(); } catch {}
    end.resolve();
  };
  signal.addEventListener('abort', stop, { once: true });
  try {
    watcher = watch(target, { persistent: false }, () => {
      if (signal.aborted) return;
      clearTimeout(debounce);
      debounce = setTimeout(() => {
        if (!signal.aborted) emit({ kind: 'refresh' });
      }, 180);
    });
    watcher.on('error', stop);
    await end.promise;
  } catch {
    // Transcript watch unavailable; polling continues seamlessly.
  } finally {
    signal.removeEventListener('abort', stop);
    stop();
  }
}

export async function readClaudeChat(terminal, file, { inbox, detail, rich, claudeHome, readImage } = {}) {
  const waiting = { status: 'starting', message: '请在终端确认 Claude Code 已就绪。', messages: [] };
  const foreground = terminal.foreground;
  if (!file || terminal.state !== 'live' || !isClaudeProcess(terminal) ||
      foreground.pid !== terminal.pid) return waiting;
  const marker = await claudeMarker(file);
  if (!marker) return waiting;
  // Resolve the transcript independently via the native foreground PID and
  // workspace directory. Ignore stale hooks after /clear or a process change.
  const session = await readClaudeSession(terminal.pid, terminal.cwd, { claudeHome,
    history: async (fh, info, id, modelId) => {
      const base = await readClaudeHistory(fh, info, id, modelId, Boolean(readImage));
      if (!rich || inbox) return base;
      const richTurns = await readClaudeRichHistory(fh, info, id, modelId, terminal.cwd, Boolean(readImage));
      return { ...base, richTurns };
    } });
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
  let richTurns = session.richTurns;
  if (richTurns?.length && status !== 'ready') {
    richTurns = richTurns.map((turn, idx) => idx === richTurns.length - 1
      ? { ...turn, status: 'inProgress', completedAt: null, durationMs: null }
      : turn);
  }
  return { ...view, messages: timeline.flatMap(turn => turn.messages), trace, ...(richTurns && { richTurns }) };
}
