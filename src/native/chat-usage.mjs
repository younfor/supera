import { constants } from 'node:fs';
import { lstat, open, realpath } from 'node:fs/promises';
import { homedir } from 'node:os';
import { isAbsolute, join, relative, sep } from 'node:path';

const count = n => Number.isSafeInteger(n) && n >= 0;
const positive = n => count(n) && n > 0;

// Keep absolute counters, request IDs, provider data and raw history off the wire.
export function turnUsage(sample, turn) {
  if (!sample || !turn || (!positive(sample.used) && !positive(sample.output))) return;
  const { used, limit, output } = sample;
  const ms = turn.status === 'completed' && turn.durationMs;
  return {
    ...(positive(used) && { used, ...(positive(limit) && { limit }) }),
    ...(positive(output) && { output, ...(positive(ms) && { rate: output * 1000 / ms }) }),
  };
}

export function recordClaudeUsage(state, entry) {
  const { usage, id } = entry.message;
  if (!usage || entry.isApiErrorMessage || entry.message.model === '<synthetic>') return;
  const { input_tokens: input, cache_read_input_tokens: read = 0, cache_creation_input_tokens: write = 0,
    output_tokens: output, context_window: limit } = usage;
  if (!count(output)) return;
  const key = id || entry.requestId || entry.uuid;
  // Claude can serialize several content blocks for a single API response.
  // A later block carries the updated counters for the same message.
  const previous = state.outputs.get(key) || 0;
  if (output < previous) return;
  state.outputs.set(key, output);
  const used = [input, read, write].every(count) ? input + read + write + output : null;
  state.usage = { used, limit, output: (state.usage?.output || 0) - previous + output };
}

export function codexSample(old, turnId, { total, last, modelContextWindow } = {}) {
  if (!count(last?.totalTokens) || !count(last.outputTokens) || !count(total?.totalTokens)) return old;
  const current = old?.turnId === turnId ? old : null;
  if (current && current.total >= total.totalTokens) return current;
  return { turnId, total: total.totalTokens, output: (current?.output || 0) + last.outputTokens,
    used: last.totalTokens, limit: modelContextWindow };
}

// Codex does not replay token notifications when reopening a conversation.
// Recover only statistics for the exact turn already returned by the local RPC.
function fromEvents(tail, threadId, turnId) {
  let active = false, sample;
  for (const line of tail.split('\n')) {
    if (!line.includes('"event_msg"') || !/"(?:task_started|task_complete|token_count|turn_aborted)"/.test(line)) continue;
    let event;
    try { event = JSON.parse(line); } catch { continue; }
    const p = event?.payload;
    if (event?.type !== 'event_msg' || !p || (p.thread_id && p.thread_id !== threadId)) continue;
    if (p.type === 'task_started') {
      active = p.turn_id === turnId;
      sample = undefined;
    } else if (p.type === 'task_complete' || p.type === 'turn_aborted') {
      if (active && p.turn_id !== turnId) return;
      active = false;
    } else if (active && p.type === 'token_count' && (!p.turn_id || p.turn_id === turnId)) {
      const { last_token_usage: last, total_token_usage: total, model_context_window } = p.info || {};
      sample = codexSample(sample, turnId, {
        last: { totalTokens: last?.total_tokens, outputTokens: last?.output_tokens },
        total: { totalTokens: total?.total_tokens }, modelContextWindow: model_context_window,
      });
    }
  }
  return sample;
}

const maxTail = 2 * 1024 * 1024;
const samples = new Map();
export async function readCodexSample({ path, id, cwd }, turnId, home = process.env.CODEX_HOME || join(homedir(), '.codex')) {
  if (!turnId || !isAbsolute(home) || typeof path !== 'string' || !isAbsolute(path)) return;
  const root = join(home, 'sessions');
  const name = relative(root, path).split(sep).join('/');
  if (!/^\d{4}\/\d{2}\/\d{2}\/rollout-\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}-[a-f0-9-]{36}\.jsonl$/i.test(name) ||
      !name.endsWith('-' + id + '.jsonl') || join(root, name) !== path) return;
  const stat = await lstat(path);
  if (!stat.isFile() || stat.nlink !== 1 || (process.getuid && stat.uid !== process.getuid())) return;
  const key = [path, id, cwd, turnId, stat.dev, stat.ino, stat.size, stat.mtimeMs, stat.ctimeMs].join('\0');
  if (samples.has(key)) return samples.get(key);
  if (await realpath(path) !== join(await realpath(home), 'sessions', name)) return;
  const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const same = s => s.dev === stat.dev && s.ino === stat.ino && s.size === stat.size && s.ctimeMs === stat.ctimeMs;
    if (!same(await file.stat())) return;
    async function block(start, size) {
      const buf = Buffer.alloc(size);
      if ((await file.read(buf, 0, size, start)).bytesRead !== size) throw new Error('Incomplete token history');
      return buf.toString('utf8');
    }
    const head = await block(0, Math.min(stat.size, 256 * 1024));
    const meta = JSON.parse(head.split('\n', 1)[0]);
    if (meta.type !== 'session_meta' || meta.payload?.id !== id || meta.payload.cwd !== cwd) return;
    const start = Math.max(0, stat.size - maxTail);
    const tail = stat.size <= 256 * 1024 ? head : await block(start, stat.size - start);
    if (!same(await file.stat())) return;
    const value = fromEvents(start ? tail.slice(tail.indexOf('\n') + 1) : tail, id, turnId);
    if (samples.size >= 64) samples.delete(samples.keys().next().value);
    samples.set(key, value);
    return value;
  } finally { await file.close(); }
}
