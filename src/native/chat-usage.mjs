import { constants } from 'node:fs';
import { lstat, open, realpath } from 'node:fs/promises';
import { homedir } from 'node:os';
import { isAbsolute, join, relative, sep } from 'node:path';

const count = n => Number.isSafeInteger(n) && n >= 0;
const positive = n => count(n) && n > 0;

// Keep the latest request separate from lifetime and whole-turn totals.
// A published model maximum is only a reference, never a provider guarantee.
function modelWindow(model) {
  return typeof model === 'string' && /^(?:gemini-4-neon|gemini-helium)(?:-\d{6})?(?:-(?:low|medium|high|xhigh))?$/i.test(model)
    ? 512000 : undefined;
}

export function agySample(rows) {
  const row = rows.findLast(item => item?.type === 'PLANNER_RESPONSE' && item.source === 'MODEL' &&
    (item.input_tokens != null || item.cache_read_tokens != null));
  if (!row) return;
  const { input_tokens: input, cache_read_tokens: cached = 0, cache_creation_tokens: written = 0, output_tokens: generated } = row;
  if (![input, cached, written, generated].every(count) || !positive(input + cached)) return;
  return { model: row.model, used: input + cached + written + generated, limit: row.context_window,
    parts: { input, cached, written, generated } };
}

export function agyUsage(sample, models = [], turn = {}) {
  if (!sample) return;
  // Some providers store the catalog ID with an extra "-effort" suffix.
  // Always resolve the recorded request, even if the live model changed.
  const id = sample.model;
  const option = models.find(m => m.id === id) || models.find(m => m.id + '-effort' === id);
  const label = option?.label?.split(' · ')[0].replace(/ (\d{6})$/, '-$1');
  return turnUsage({ ...sample, reference: modelWindow(id) ?? modelWindow(label) }, turn);
}

// Keep absolute counters, request IDs, provider data and raw history off the wire.
export function turnUsage(sample, turn) {
  if (!sample || !turn) return;
  const { used, limit, output, timing, reference, parts } = sample;
  const breakdown = parts && { input: parts.input, cached: parts.cached, written: parts.written ?? 0, generated: parts.generated };
  const valid = breakdown && Object.values(breakdown).every(count) &&
    Object.values(breakdown).reduce((sum, n) => sum + n, 0) === used;
  // Keep timed output separate. The whole turn can include reasoning and
  // calls that lack timings, so its output is not the numerator for speed.
  const timed = positive(timing?.tokens) && positive(timing.ms) &&
    (timing.kind === 'message' || timing.kind === 'request');
  if (!timed && !positive(used) && !positive(output)) return;
  const ms = turn.status === 'completed' && turn.durationMs;
  return {
    ...(timed && { timing: { kind: timing.kind, tokens: timing.tokens, ms: timing.ms } }),
    ...(positive(used) && { used, ...(positive(limit) ? { limit } : positive(reference) && { reference }),
      ...(valid && { parts: breakdown }) }),
    ...(positive(output) && { output, ...(positive(ms) && { rate: output * 1000 / ms }) }),
  };
}

export function recordClaudeUsage(state, entry) {
  const { usage, id } = entry.message;
  const key = id || entry.requestId || entry.uuid;
  const previous = state.outputs.get(key);
  // A user turn or the last tool result starts one request. Consume that
  // boundary even on missing counters so the next call cannot inherit it.
  const start = previous ? previous.start : state.requestStart;
  if (!previous) state.requestStart = undefined;
  if (entry.isApiErrorMessage || entry.message.model === '<synthetic>') return;
  const end = Date.parse(entry.timestamp);
  const { input_tokens: input, cache_read_input_tokens: read = 0, cache_creation_input_tokens: write = 0,
    output_tokens: output, context_window: limit } = usage || {};
  const prior = previous?.output || 0;
  if (!count(output) || output < prior) {
    if (!previous) state.outputs.set(key, { start });
    return;
  }
  // Claude repeats a response's full usage on multiple blocks. Individual
  // thinking/tool stream durations only cover one block. Use the request
  // span (including first-token latency), replacing the prior contribution.
  const ms = positive(start) && end > start && positive(output) && end - start >= (previous?.ms || 0)
    ? end - start : 0;
  const timing = state.usage?.timing || { tokens: 0, ms: 0 };
  const elapsed = timing.ms - (previous?.ms || 0) + ms;
  const tokens = timing.tokens - (previous?.ms ? prior : 0) + (ms ? output : 0);
  state.outputs.set(key, { start, ms, output });
  const used = [input, read, write].every(count) ? input + read + write + output : null;
  state.usage = { used, limit, reference: modelWindow(entry.message.model),
    parts: { input, cached: read, written: write, generated: output }, output: (state.usage?.output || 0) - prior + output,
    ...(elapsed > 0 && { timing: { kind: 'request', tokens, ms: elapsed } }) };
}

export function codexSample(old, turnId, { total, last, modelContextWindow } = {}) {
  if (!count(last?.totalTokens) || !count(last.outputTokens) || !count(total?.totalTokens)) return old;
  const current = old?.turnId === turnId ? old : null;
  if (current && current.total >= total.totalTokens) return current;
  return { turnId, total: total.totalTokens, output: (current?.output || 0) + last.outputTokens,
    used: last.totalTokens, limit: modelContextWindow,
    ...(count(last.inputTokens) && count(last.cachedInputTokens) && { parts: {
      input: last.inputTokens - last.cachedInputTokens, cached: last.cachedInputTokens, generated: last.outputTokens,
    } }) };
}

// Codex does not replay token notifications when reopening a conversation.
// Recover only statistics for the exact turn already returned by the local RPC.
function fromEvents(tail, threadId, turnId) {
  let active = false, sample;
  const seen = new Set();
  let tokens = 0, ms = 0;
  for (const line of tail.split('\n')) {
    if (!line.includes('"event_msg"') || !/"(?:task_started|task_complete|token_count|AgentMessage|turn_aborted)"/.test(line)) continue;
    let event;
    try { event = JSON.parse(line); } catch { continue; }
    const p = event?.payload;
    if (event?.type !== 'event_msg' || !p || (p.thread_id && p.thread_id !== threadId)) continue;
    if (p.type === 'task_started') {
      active = p.turn_id === turnId;
      sample = undefined;
      seen.clear();
      tokens = ms = 0;
    } else if (p.type === 'task_complete' || p.type === 'turn_aborted') {
      if (active && p.turn_id !== turnId) return;
      active = false;
    } else if (active && p.type === 'item_completed' && p.turn_id === turnId) {
      const { item, started_at_ms: start, completed_at_ms: end, content_token_count: n } = p;
      if (item?.type !== 'AgentMessage' || typeof item.id !== 'string' || !item.id || seen.has(item.id) ||
          !positive(n) || !positive(start) || !positive(end) || end <= start) continue;
      seen.add(item.id);
      tokens += n;
      ms += end - start;
    } else if (active && p.type === 'token_count' && (!p.turn_id || p.turn_id === turnId)) {
      const { last_token_usage: last, total_token_usage: total, model_context_window } = p.info || {};
      sample = codexSample(sample, turnId, {
        last: { totalTokens: last?.total_tokens, outputTokens: last?.output_tokens,
          inputTokens: last?.input_tokens, cachedInputTokens: last?.cached_input_tokens },
        total: { totalTokens: total?.total_tokens }, modelContextWindow: model_context_window,
      });
    }
  }
  if (ms) return { ...sample, turnId, timing: { kind: 'message', tokens, ms } };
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
