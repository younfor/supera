import { uploadedImages, userImages } from './chat-images.mjs';
import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { open, readdir, readlink, realpath } from 'node:fs/promises';
import { homedir } from 'node:os';
import { basename, dirname, join, relative, resolve, sep } from 'node:path';
import { promisify } from 'node:util';
import { agySample, agyUsage } from './chat-usage.mjs';
import { agyForeground } from './antigravity.mjs';
import { matchesImagePrompt } from './image-submit.mjs';
import { antigravityRichTurns } from './rich-thread.mjs';

const execute = promisify(execFile);
const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const maxBytes = 8 * 1024 * 1024;
const maxFullHydrateBytes = 24 * 1024 * 1024;
const fullHydrateChunkBytes = 4 * 1024 * 1024;
const binding = 'supera.transcript';

// Pi closes its session file between updates. Reserve a unique name at launch,
// or reuse the verified transcript id when resuming after a restart.
export function historyArgs(labels, cwd, env = process.env, resumeId) {
  if (labels['supera.harness'] !== 'pi') return [];
  const id = labels[binding] = resumeId || randomUUID();
  return ['--session', piFile(cwd, id, env)];
}

export function piFile(cwd, id, env = process.env) {
  const home = env.HOME || homedir();
  const agent = env.PI_CODING_AGENT_DIR || join(home, '.pi', 'agent');
  const folder = '--' + cwd.replace(/^[/\\]/, '').replace(/[/\\:]/g, '-') + '--';
  const dir = env.PI_CODING_AGENT_SESSION_DIR || join(agent, 'sessions', folder);
  return join(resolve(cwd, dir.replace(/^~(?=\/)/, home)), 'supera-' + id + '.jsonl');
}

export function hasTerminalHistory(labels) {
  const harness = labels['supera.harness'];
  return harness === 'antigravity' || harness === 'trae' ||
    (harness === 'pi' && (!Object.hasOwn(labels, binding) || uuid.test(labels[binding])));
}

async function openFiles(pid) {
  if (process.platform === 'linux') {
    const dir = '/proc/' + pid + '/fd';
    return Promise.all((await readdir(dir)).slice(0, 4096).map(fd => readlink(join(dir, fd)).catch(() => '')));
  }
  const { stdout } = await execute('/usr/sbin/lsof', ['-nP', '-a', '-p', String(pid), '-Fn'],
    { timeout: 2000, maxBuffer: 1024 * 1024 });
  return stdout.split('\n').filter(line => line.startsWith('n/')).map(line => line.slice(1));
}

async function pickAgyLog(candidates, pid, requirePid) {
  const unique = [...new Set(candidates)];
  if (!unique.length) return undefined;
  if (!requirePid && unique.length === 1) return unique[0];
  // agy opens its own cli-*.log for writing (stdout/stderr) and may also hold
  // read-only FDs to other cli-*.log files when inspecting/reading logs.
  // Identify the process's own log by matching "Starting language server process with pid <pid>".
  const pidMarker = new RegExp(`Starting language server process with pid ${pid}(?![0-9])`);
  const matched = [];
  for (const candidate of unique) {
    let fh;
    try {
      fh = await open(candidate, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
      const st = await fh.stat();
      if (!st.isFile() || st.nlink !== 1 || (process.getuid && st.uid !== process.getuid())) continue;
      const head = await readBytes(fh, 0, Math.min(st.size, 8192));
      if (pidMarker.test(head)) matched.push(candidate);
    } catch { /* ignore unreadable candidates */ } finally {
      await fh?.close().catch(() => {});
    }
  }
  return single(matched);
}

async function entries(dir) {
  try { return await readdir(dir, { withFileTypes: true }); } catch { return []; }
}

// Never use the newest file in a workspace. Multiple terminals may be
// working in it, and the native UI can switch threads without changing PID.
function single(values) {
  const ids = new Set(values);
  if (ids.size === 1) return ids.values().next().value;
}

// Older Pi terminals did not reserve an id. Look only at files
// created around launch. A matching directory and timestamp are insufficient:
// require a delivered user turn or a question and answer on this terminal.
async function legacyPiSource(t, env, cache, readScreen) {
  const { labels, cwd, created_ms: start } = t;
  if (!Number.isSafeInteger(start) || start <= 0 || !cwd || t.foreground?.pid !== t.pid || !t.pid) return;
  const root = dirname(piFile(cwd, '', env));
  const minutes = [-1000, 0, 30000].map(offset =>
    new Date(start + offset).toISOString().slice(0, 16).replace(':', '-'));
  const paths = (await entries(root)).filter(f => f.isFile() && f.name.endsWith('.jsonl') &&
    minutes.includes(f.name.slice(0, 16))).map(f => join(root, f.name));
  if (!paths.length || paths.length > 8) return;
  const normalize = s => typeof s === 'string' ? s.replace(/\s+/g, ' ').trim() : '';
  const summary = normalize(labels['supera.lastDelivered']);
  const screen = await readScreen();
  const visible = screen?.complete && screen.how === 'screen' ? normalize(screen.text) : '';
  const matches = [];
  for (const path of paths) {
    const source = { path, root, legacy: true };
    const record = await readLog(source, t, cache);
    if (!record) continue;
    const known = record.turns.some(({ messages }) => {
      const text = normalize(messages[0].text);
      const label = Array.from(text).slice(0, 130).join('');
      if (label.length >= 12 && (summary === label || summary.endsWith(' · ' + label))) return true;
      const reply = normalize(messages.find(m => m.role === 'assistant')?.text);
      const offset = visible.indexOf(text);
      return reply.length >= 4 && text.length + reply.length >= 16 && offset >= 0 &&
        visible.includes(reply, offset + text.length);
    });
    if (known) matches.push({ ...source, id: record.id });
  }
  return single(matches);
}

function rolloutId(path) {
  const name = basename(path);
  const id = name.slice(-42, -6);
  if (name.startsWith('rollout-') && name.endsWith('.jsonl') && uuid.test(id)) return id;
}

async function traeFile(root, files) {
  const sessions = join(root, 'sessions') + sep;
  const open = files.filter(file => file.startsWith(sessions) && rolloutId(file));
  const locks = files.filter(file => dirname(file) === join(root, 'tui-thread-reference-capabilities'))
    .map(file => basename(file)).filter(id => uuid.test(id));
  const id = single(locks.length ? locks : open.map(rolloutId));
  if (!id) return;
  const path = single(open.filter(file => rolloutId(file) === id));
  if (path) return { id, path };
  // TRAE's shared daemon owns the writer. The TUI keeps a per-thread
  // reference open and the UUIDv7 timestamp identifies the rollout day.
  if (id[14] !== '7') return;
  const time = parseInt(id.replaceAll('-', '').slice(0, 12), 16);
  for (const offset of [0, -86400000, 86400000]) {
    const dir = join(sessions, new Date(time + offset).toISOString().slice(0, 10).replaceAll('-', '/'));
    const name = single((await entries(dir)).filter(f => f.isFile() && rolloutId(f.name) === id).map(f => f.name));
    if (name) return { id, path: join(dir, name) };
  }
}

async function locate(terminal, env, descriptors, inputOnly = false) {
  const { labels, pid, cwd } = terminal;
  const harness = labels['supera.harness'];
  const id = labels[binding];
  if (harness === 'pi') {
    const path = piFile(cwd, id, env);
    return { id, path, root: dirname(path) };
  }
  if (!Number.isSafeInteger(pid) || pid < 1) return;
  const files = await descriptors(pid);
  if (harness === 'trae') {
    const root = join(env.TRAE_HOME || join(homedir(), '.trae'), 'cli');
    return { ...await traeFile(root, files), root };
  }
  const root = join(env.HOME || homedir(), '.gemini', 'antigravity-cli');
  const locks = files.filter(file => dirname(file) === join(root, 'presence') && file.endsWith('.lock'))
    .map(file => basename(file, '.lock')).filter(key => uuid.test(key));
  const key = single(locks);
  const inputLog = async () => ({ log: await pickAgyLog(
    files.filter(file => dirname(file) === join(root, 'log') && /^cli-.*\.log$/.test(basename(file))),
    pid, !key,
  ) });
  // A fresh agy has a process log before its first conversation lock. Require
  // the exact PID header here and never use this fallback for history.
  if (!key) {
    if (inputOnly && !locks.length && !terminal.turn && agyForeground(terminal)) return inputLog();
    return;
  }
  const databases = join(root, 'conversations');
  const brains = join(root, 'brain');
  const brain = join(brains, key);
  const directoryOnly = !files.includes(join(databases, key + '.db'));
  if (directoryOnly) {
    // agy can close SQLite after a turn while retaining its presence lock
    // and open conversation directory. Both must belong to this same PID.
    if (!agyForeground(terminal) || !files.includes(brain)) return;
    if (files.some(file => dirname(file) === databases && file.endsWith('.db'))) return;
    if (files.some(file => dirname(file) === brains && uuid.test(basename(file)) && file !== brain)) return;
  }
  if (inputOnly) return inputLog();
  return { id: key, root, directoryOnly, path: join(brain, '.system_generated', 'logs', 'transcript.jsonl') };
}

// Only visible text blocks are eligible. Logs also contain private reasoning,
// tool payloads, environment context and sometimes entire file contents.
function textBlocks(content, types) {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content.filter(part => part && !part.thought && types.includes(part.type) && typeof part.text === 'string')
    .map(part => part.text).join('\n');
}

function message(harness, row) {
  if (harness === 'antigravity') {
    if (!Number.isSafeInteger(row.step_index) || typeof row.content !== 'string') return;
    const base = { id: String(row.step_index), timestamp: row.created_at };
    if (row.type === 'USER_INPUT' && row.source === 'USER_EXPLICIT') {
      const match = /^\s*<USER_REQUEST>([\s\S]*?)<\/USER_REQUEST>/.exec(row.content);
      if (!match) return;
      const count = Array.isArray(row.media) ? row.media.length : 0;
      return { ...base, role: 'user', media: row.media, text: (count ? '[图片 ×' + count + '] ' : '') + match[1].trim() };
    }
    if (row.type === 'PLANNER_RESPONSE' && row.source === 'MODEL') {
      return { ...base, role: 'assistant', text: row.content };
    }
  }
  if (harness === 'pi' && row.type === 'message' && ['user', 'assistant'].includes(row.message?.role)) {
    return { id: row.id, timestamp: row.timestamp, role: row.message.role,
      parts: row.message.content, text: textBlocks(row.message.content, ['text']) };
  }
  if (harness === 'trae' && row.type === 'event_msg') {
    const event = row.payload;
    const item = event?.item;
    if (event?.type === 'item_completed' && ['UserMessage', 'AgentMessage'].includes(item?.type)) {
      return { id: item.id, timestamp: row.timestamp, role: item.type === 'UserMessage' ? 'user' : 'assistant',
        parts: item.content, text: textBlocks(item.content, ['text', 'Text']) };
    }
  }
}

function matchesHeader(harness, header, id, cwd) {
  if (harness === 'pi') return header?.type === 'session' && header.cwd === cwd;
  if (harness === 'trae') return header?.type === 'session_meta' && header.payload?.id === id &&
    header.payload.cwd === cwd && header.payload.source === 'cli';
  return harness === 'antigravity';
}

export function terminalTurns(harness, rows, readImage = false) {
  const turns = [], seen = new Set();
  for (const row of rows) {
    if (!row) continue;
    const item = message(harness, row);
    if (!item || typeof item.id !== 'string' || !item.id || seen.has(item.id)) continue;
    const { id, role, text } = item;
    const visible = userImages({ id, role, text }, item.parts, readImage);
    if (!visible.text.trim()) continue;
    if (item.media) uploadedImages(visible, item.media);
    seen.add(id);
    const time = Date.parse(item.timestamp) || null;
    if (role === 'user') {
      turns.push({ id, startedAt: time, status: 'completed', messages: [], steps: [], files: [] });
      if (turns.length > 24) turns.shift();
    }
    const turn = turns.at(-1);
    if (!turn) continue;
    turn.messages.push(visible);
    if (role === 'assistant' && time && turn.startedAt && time >= turn.startedAt) {
      turn.completedAt = time;
      turn.durationMs = time - turn.startedAt;
    }
  }
  return turns;
}

function parse(line) {
  try { return JSON.parse(line); } catch { return null; }
}

async function readBytes(file, position, size) {
  const bytes = Buffer.alloc(size);
  const { bytesRead } = await file.read(bytes, 0, size, position);
  return bytes.toString('utf8', 0, bytesRead);
}

function isTruncatedAgyVisibleRow(row) {
  if (!row || !Number.isSafeInteger(row.step_index)) return false;
  if (!Array.isArray(row.truncated_fields) || !row.truncated_fields.includes('content')) return false;
  if (row.type === 'PLANNER_RESPONSE' && row.source === 'MODEL') return true;
  return row.type === 'USER_INPUT' && row.source === 'USER_EXPLICIT';
}

function isAgyUserTurnStart(row) {
  return Boolean(row?.type === 'USER_INPUT' && row.source === 'USER_EXPLICIT' &&
    typeof row.content === 'string' && /^\s*<USER_REQUEST>[\s\S]*?(?:<\/USER_REQUEST>|$)/.test(row.content));
}

// Antigravity writes compact `transcript.jsonl` with long message bodies elided
// as `<truncated N bytes>` (which can slice off Markdown table headers) while
// keeping the full body in sibling `transcript_full.jsonl`. Hydrate only the
// visible truncated rows inside the retained recent turns.
async function hydrateAgyTruncatedRows(rows, root, compactPath) {
  const userStarts = [];
  for (let i = 0; i < rows.length; i++) {
    if (isAgyUserTurnStart(rows[i])) userStarts.push(i);
  }
  const windowStart = userStarts.length > 24 ? userStarts[userStarts.length - 24] : 0;
  const needed = new Map();
  for (let i = windowStart; i < rows.length; i++) {
    const r = rows[i];
    if (isTruncatedAgyVisibleRow(r)) needed.set(r.step_index, i);
  }
  if (!needed.size) return rows;

  const fullPath = join(dirname(compactPath), 'transcript_full.jsonl');
  let file;
  try {
    const resolved = await realpath(fullPath), base = await realpath(root);
    if (!resolved.startsWith(base + sep) || resolved !== join(base, relative(root, fullPath))) return rows;
    file = await open(fullPath, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    const stat = await file.stat();
    if (!stat.isFile() || !stat.size || stat.nlink !== 1 || (process.getuid && stat.uid !== process.getuid())) return rows;

    const minStep = Math.min(...needed.keys());
    const minOffset = Math.max(0, stat.size - maxFullHydrateBytes);
    const updated = rows.slice();
    let end = stat.size;
    let carry = Buffer.alloc(0);
    while (end > minOffset && needed.size > 0) {
      const start = Math.max(minOffset, end - fullHydrateChunkBytes);
      const size = end - start;
      const chunk = Buffer.alloc(size);
      const { bytesRead } = await file.read(chunk, 0, size, start);
      const combined = carry.length ? Buffer.concat([chunk.subarray(0, bytesRead), carry]) : chunk.subarray(0, bytesRead);
      let sliceStart = 0;
      if (start > 0) {
        const firstNl = combined.indexOf(0x0a);
        if (firstNl < 0) {
          carry = combined;
          end = start;
          continue;
        }
        carry = combined.subarray(0, firstNl);
        sliceStart = firstNl + 1;
      } else {
        carry = Buffer.alloc(0);
      }
      const lines = combined.subarray(sliceStart).toString('utf8').split('\n');
      let lowestSeen = Infinity;
      for (let j = lines.length - 1; j >= 0 && needed.size > 0; j--) {
        const line = lines[j];
        if (!line) continue;
        const match = /"step_index"\s*:\s*(\d+)/.exec(line);
        if (!match) continue;
        const step = Number(match[1]);
        if (step < lowestSeen) lowestSeen = step;
        const rowIdx = needed.get(step);
        if (rowIdx === undefined) continue;
        const fullRow = parse(line);
        if (fullRow && fullRow.step_index === step && fullRow.type === rows[rowIdx].type &&
            fullRow.source === rows[rowIdx].source && typeof fullRow.content === 'string') {
          updated[rowIdx] = { ...rows[rowIdx], content: fullRow.content };
          needed.delete(step);
        }
      }
      end = start;
      if (lowestSeen <= minStep) break;
    }
    return updated;
  } catch {
    return rows;
  } finally {
    await file?.close().catch(() => {});
  }
}

async function readLog({ root, path, id, legacy }, { labels, cwd, created_ms }, cache, readImage = false) {
  if (!path) return;
  const resolved = await realpath(path), base = await realpath(root);
  if (!resolved.startsWith(base + sep)) return;
  // A symlink into another conversation under the same root is still a mismatch.
  if (labels['supera.harness'] === 'antigravity' && resolved !== join(base, relative(root, path))) return;
  const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const stat = await file.stat();
    if (!stat.isFile() || !stat.size || stat.nlink !== 1 || (process.getuid && stat.uid !== process.getuid())) return;
    const harness = labels['supera.harness'];
    const stamp = JSON.stringify([harness, path, id, cwd, legacy && created_ms, stat.ino, stat.size, stat.mtimeMs, stat.ctimeMs]);
    if (!readImage && cache.has(stamp)) return cache.get(stamp);
    const start = Math.max(0, stat.size - maxBytes);
    const lines = (await readBytes(file, start, stat.size - start)).split('\n');
    const first = start ? (await readBytes(file, 0, 1024 * 1024)).split('\n', 1)[0] : lines[0];
    const header = parse(first);
    if (legacy) {
      const key = header?.id;
      const time = Date.parse(header?.timestamp);
      if (!uuid.test(key) || (id && id !== key) || !Number.isFinite(time) ||
          time < created_ms - 1000 || time > created_ms + 30000 ||
          !basename(path).endsWith('_' + key + '.jsonl')) return;
      id = key;
    }
    if (!matchesHeader(harness, header, id, cwd)) return;
    if (start) lines.shift();
    const parsedRows = lines.map(parse);
    const rows = harness === 'antigravity' ? await hydrateAgyTruncatedRows(parsedRows, root, path) : parsedRows;
    const turns = terminalTurns(harness, rows, readImage);
    const last = harness === 'pi' && rows.findLast(row => row?.type === 'message')?.message;
    const failed = last?.role === 'assistant' && last.stopReason === 'error';
    const record = { id, turns, failed, ...(harness === 'antigravity' && { rows }) };
    if (readImage) return record;
    if (cache.size >= 12) cache.delete(cache.keys().next().value);
    cache.set(stamp, record);
    return record;
  } finally {
    await file.close();
  }
}

function antigravityUsageSample(rows) {
  let sample;
  let lastBoundary = null;
  let timedTokens = 0;
  let timedMs = 0;
  const count = n => Number.isSafeInteger(n) && n >= 0;
  for (const row of rows || []) {
    if (!row || !Number.isSafeInteger(row.step_index)) continue;
    const ts = Date.parse(row.created_at) || null;
    if (row.type === 'USER_INPUT' && row.source === 'USER_EXPLICIT' && typeof row.content === 'string' &&
        /^\s*<USER_REQUEST>[\s\S]*?<\/USER_REQUEST>/.test(row.content)) {
      sample = undefined;
      lastBoundary = ts;
      timedTokens = 0;
      timedMs = 0;
      continue;
    }
    if (row.type === 'PLANNER_RESPONSE' && row.source === 'MODEL') {
      const input = row.input_tokens;
      const cacheRead = row.cache_read_tokens ?? 0;
      const cacheWrite = row.cache_creation_tokens ?? 0;
      const output = row.output_tokens;
      if (!count(output)) {
        lastBoundary = ts ?? lastBoundary;
        continue;
      }
      const used = [input, cacheRead, cacheWrite].every(count) ? input + cacheRead + cacheWrite + output : null;
      if (lastBoundary && ts && ts > lastBoundary && output > 0) {
        timedTokens += output;
        timedMs += ts - lastBoundary;
      }
      sample = {
        ...agySample([row]), used,
        output: (sample?.output || 0) + output,
        ...(timedMs > 0 && timedTokens > 0 ? { timing: { kind: 'request', tokens: timedTokens, ms: timedMs } } : {}),
      };
      lastBoundary = ts ?? lastBoundary;
      continue;
    }
    if (ts && (!lastBoundary || ts >= lastBoundary)) lastBoundary = ts;
  }
  return sample;
}

export function createTerminalHistory({ env = process.env, descriptors = openFiles, readScreen, cachedModels } = {}) {
  const cache = new Map();
  const verified = new Map();
  return async function read(terminal, recheck, { inbox = false, detail = false, readImage = false, rich = false } = {}) {
    const waiting = { status: 'starting', message: '等待终端写入对话记录。', ...(inbox ? { timeline: [] } : { messages: [] }) };
    if (terminal.state !== 'live' || !hasTerminalHistory(terminal.labels)) return waiting;
    const harness = terminal.labels['supera.harness'];
    const legacy = harness === 'pi' && !Object.hasOwn(terminal.labels, binding);
    const key = JSON.stringify([terminal.address, terminal.created_ms, terminal.pid, harness, terminal.cwd]);
    const screen = async () => {
      try { return await readScreen?.(terminal); } catch { return null; }
    };
    const source = legacy
      ? verified.get(key) || await legacyPiSource(terminal, env, cache, screen).catch(() => null)
      : await locate(terminal, env, descriptors).catch(() => null);
    const record = source?.path && await readLog(source, terminal, cache, readImage && harness !== 'antigravity').catch(() => null);
    const turns = record?.turns;
    // New Pi and TRAE launches can have an empty editor before the first log entry.
    const prompt = !legacy && !turns?.length && ['pi', 'trae'].includes(harness) ? await screen() : null;
    const current = await recheck();
    if (!current || current.state !== 'live' || current.pid !== terminal.pid || current.cwd !== terminal.cwd ||
        current.address !== terminal.address || current.created_ms !== terminal.created_ms ||
        current.labels['supera.harness'] !== terminal.labels['supera.harness'] ||
        current.labels[binding] !== terminal.labels[binding] ||
        (legacy && current.foreground?.pid !== terminal.pid)) return waiting;
    // A thread switch can keep the CLI PID and workspace unchanged.
    if (source?.directoryOnly && record) {
      if (!agyForeground(current)) return waiting;
      const after = await locate(current, env, descriptors).catch(() => null);
      if (after?.id !== source.id) return waiting;
    }
    if (legacy && record && !verified.has(key)) {
      if (verified.size >= 64) verified.delete(verified.keys().next().value);
      verified.set(key, source);
    }
    const state = current.status?.state;
    const blocked = state === 'blocked' || state === 'waiting';
    if (!turns?.length && !blocked) {
      if (prompt?.complete && prompt.how === 'screen') {
        if (matchesImagePrompt(current, prompt) && !current.labels['supera.lastDelivered'] &&
            (!state || ['idle', 'done'].includes(state))) return { ...waiting, status: 'ready', message: '' };
        if (/Trust folder \(|Review hooks|Proceed with selected|Sign in to use/i.test(prompt.text)) {
          return { ...waiting, status: 'unavailable', message: '请先在终端完成登录或确认。' };
        }
      }
      if (!turns && Date.now() - terminal.created_ms > 15000) {
        return { ...waiting, status: 'unavailable', message: '尚未确认这条会话的记录，请在终端查看。' };
      }
      return waiting;
    }
    const timeline = (turns || []).slice(inbox && !detail ? -12 : -24);
    const status = blocked ? 'approval' : ['working', 'running'].includes(state) ? 'busy' : 'ready';
    if (timeline.length && status !== 'ready') {
      const last = { ...timeline.at(-1), status: 'inProgress' };
      delete last.completedAt;
      delete last.durationMs;
      timeline[timeline.length - 1] = last;
    }
    const view = { threadId: source?.id, status, ...(blocked && { message: '请在终端中处理。' }) };
    if (status === 'ready' && record?.failed) {
      view.status = 'unavailable';
      view.message = '模型未能回复，请在终端查看错误。';
    }
    if (inbox) return { ...view, timeline };
    const trace = timeline.map(({ id, messages, steps, startedAt, completedAt, durationMs, status }) => ({
      promptId: id, answerId: messages.findLast(m => m.role === 'assistant')?.id,
      steps, startedAt, completedAt, durationMs, status,
    }));
    const sample = harness === 'antigravity' && record?.rows && (record.agyUsageSample ??= antigravityUsageSample(record.rows));
    const usage = sample && agyUsage(sample, await cachedModels?.(), timeline.at(-1));
    let richTurns;
    if (rich && harness === 'antigravity' && record?.rows) {
      const cacheKey = `${terminal.cwd || ''}:${status === 'busy' ? 1 : 0}`;
      record.richTurnsCache ??= new Map();
      richTurns = record.richTurnsCache.get(cacheKey);
      if (!richTurns) {
        richTurns = antigravityRichTurns(record.rows, { cwd: terminal.cwd || '', isBusy: status === 'busy' });
        if (record.richTurnsCache.size >= 4) record.richTurnsCache.clear();
        record.richTurnsCache.set(cacheKey, richTurns);
      }
    }
    return {
      ...view,
      messages: timeline.flatMap(turn => turn.messages),
      trace,
      ...(usage && { usage }),
      ...(richTurns && { richTurns }),
    };
  };
}

// Antigravity writes this line as soon as Enter accepts text or an image-only
// input, even while it is queued behind the active turn. The transcript is
// written only when that queue is flushed later, so use the CLI log as the
// immediate receipt.
export function createAgyInputReceipt({ env = process.env, descriptors = openFiles } = {}) {
  return async function receipt(terminal, text) {
    if (typeof text !== 'string') return null;
    const source = await locate(terminal, env, descriptors, true).catch(() => null);
    if (!source?.log) return null;
    const file = await open(source.log, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    const before = await file.stat();
    if (!before.isFile() || before.nlink !== 1 || (process.getuid && before.uid !== process.getuid())) {
      await file.close();
      return null;
    }
    return {
      async check() {
        const after = await file.stat();
        if (after.ino !== before.ino || after.size <= before.size) return false;
        const delta = after.size - before.size;
        const maxScan = 512 * 1024;
        const offset = delta > maxScan ? after.size - maxScan : before.size;
        const size = after.size - offset;
        const data = await readBytes(file, offset, size);
        return data.split('\n').some(line => {
          const match = /HandleUserInput called with text: (.*)$/.exec(line);
          if (!match) return false;
          try { return JSON.parse(match[1]) === text; } catch { return false; }
        });
      },
      close: () => file.close(),
    };
  };
}
