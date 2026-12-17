import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { open, readdir, readlink, realpath } from 'node:fs/promises';
import { homedir } from 'node:os';
import { basename, dirname, join, resolve, sep } from 'node:path';
import { promisify } from 'node:util';

const execute = promisify(execFile);
const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const maxBytes = 8 * 1024 * 1024;
const binding = 'supera.transcript';

// Keep the CLI in charge of its own interactive session. Pi and Gemini
// close files between updates, so reserve a unique name at launch.
export function historyArgs(labels, cwd, env = process.env) {
  const harness = labels['supera.harness'];
  if (harness !== 'pi' && harness !== 'gemini') return [];
  const id = labels[binding] = randomUUID();
  if (harness === 'gemini') return ['--session-id', id];
  return ['--session', piFile(cwd, id, env)];
}

function piFile(cwd, id, env) {
  const agent = env.PI_CODING_AGENT_DIR || join(homedir(), '.pi', 'agent');
  const folder = '--' + cwd.replace(/^[/\\]/, '').replace(/[/\\:]/g, '-') + '--';
  const dir = env.PI_CODING_AGENT_SESSION_DIR || join(agent, 'sessions', folder);
  return join(resolve(cwd, dir.replace(/^~(?=\/)/, homedir())), 'supera-' + id + '.jsonl');
}

export function hasTerminalHistory(labels) {
  const harness = labels['supera.harness'];
  return harness === 'antigravity' || harness === 'trae' ||
    (['pi', 'gemini'].includes(harness) && uuid.test(labels[binding]));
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

async function entries(dir) {
  try { return await readdir(dir, { withFileTypes: true }); } catch { return []; }
}

// Never use the newest file in a workspace. Multiple terminals may be
// working in it, and the native UI can switch threads without changing PID.
function single(values) {
  const ids = new Set(values);
  if (ids.size === 1) return ids.values().next().value;
}

async function geminiFile(root, id) {
  const matches = [];
  const tmp = join(root, 'tmp');
  for (const project of await entries(tmp)) {
    if (!project.isDirectory()) continue;
    const chats = join(tmp, project.name, 'chats');
    for (const file of await entries(chats)) {
      if (file.isFile() && file.name.startsWith('session-') &&
          file.name.endsWith('-' + id.slice(0, 8) + '.jsonl')) matches.push(join(chats, file.name));
    }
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

async function locate(terminal, env, descriptors) {
  const { labels, pid, cwd } = terminal;
  const harness = labels['supera.harness'];
  const id = labels[binding];
  if (harness === 'pi') {
    const path = piFile(cwd, id, env);
    return { id, path, root: dirname(path) };
  }
  if (harness === 'gemini') {
    const root = join(env.GEMINI_CLI_HOME || homedir(), '.gemini');
    return { id, path: await geminiFile(root, id), root };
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
  if (!key || !files.includes(join(root, 'conversations', key + '.db'))) return;
  return { id: key, root, path: join(root, 'brain', key, '.system_generated', 'logs', 'transcript.jsonl') };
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
      return { ...base, role: 'user', text: (count ? '[图片 ×' + count + '] ' : '') + match[1].trim() };
    }
    if (row.type === 'PLANNER_RESPONSE' && row.source === 'MODEL') {
      return { ...base, role: 'assistant', text: row.content };
    }
  }
  if (harness === 'pi' && row.type === 'message' && ['user', 'assistant'].includes(row.message?.role)) {
    return { id: row.id, timestamp: row.timestamp, role: row.message.role,
      text: textBlocks(row.message.content, ['text']) };
  }
  if (harness === 'gemini' && ['user', 'gemini'].includes(row.type)) {
    return { id: row.id, timestamp: row.timestamp, role: row.type === 'user' ? 'user' : 'assistant',
      text: textBlocks(row.content, [undefined, 'text']) };
  }
  if (harness === 'trae' && row.type === 'event_msg') {
    const event = row.payload;
    const item = event?.item;
    if (event?.type === 'item_completed' && ['UserMessage', 'AgentMessage'].includes(item?.type)) {
      return { id: item.id, timestamp: row.timestamp, role: item.type === 'UserMessage' ? 'user' : 'assistant',
        text: textBlocks(item.content, ['text', 'Text']) };
    }
  }
}

function matchesHeader(harness, header, id, cwd) {
  if (harness === 'pi') return header?.type === 'session' && header.cwd === cwd;
  if (harness === 'gemini') return header?.sessionId === id && header.kind !== 'subagent';
  if (harness === 'trae') return header?.type === 'session_meta' && header.payload?.id === id &&
    header.payload.cwd === cwd && header.payload.source === 'cli';
  return harness === 'antigravity';
}

export function terminalTurns(harness, rows) {
  const turns = [], seen = new Set();
  for (const row of rows) {
    if (!row) continue;
    const item = message(harness, row);
    if (!item?.text.trim() || typeof item.id !== 'string' || !item.id || seen.has(item.id)) continue;
    seen.add(item.id);
    const { id, role, text } = item;
    const time = Date.parse(item.timestamp) || null;
    if (role === 'user') {
      turns.push({ id, startedAt: time, status: 'completed', messages: [], steps: [], files: [] });
      if (turns.length > 24) turns.shift();
    }
    const turn = turns.at(-1);
    if (!turn) continue;
    turn.messages.push({ id, role, text });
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

async function readLog({ root, path, id }, { labels, cwd }, cache) {
  if (!path || !(await realpath(path)).startsWith(await realpath(root) + sep)) return;
  const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const stat = await file.stat();
    if (!stat.isFile() || !stat.size || stat.nlink !== 1 || (process.getuid && stat.uid !== process.getuid())) return;
    const harness = labels['supera.harness'];
    const stamp = JSON.stringify([harness, path, id, cwd, stat.ino, stat.size, stat.mtimeMs, stat.ctimeMs]);
    if (cache.has(stamp)) return cache.get(stamp);
    const start = Math.max(0, stat.size - maxBytes);
    const lines = (await readBytes(file, start, stat.size - start)).split('\n');
    const first = start ? (await readBytes(file, 0, 1024 * 1024)).split('\n', 1)[0] : lines[0];
    if (!matchesHeader(harness, parse(first), id, cwd)) return;
    if (start) lines.shift();
    const turns = terminalTurns(harness, lines.map(parse));
    if (cache.size >= 12) cache.delete(cache.keys().next().value);
    cache.set(stamp, turns);
    return turns;
  } finally {
    await file.close();
  }
}

export function createTerminalHistory({ env = process.env, descriptors = openFiles } = {}) {
  const cache = new Map();
  return async function read(terminal, recheck, { inbox = false, detail = false } = {}) {
    const waiting = { status: 'starting', message: '等待终端写入对话记录。', ...(inbox ? { timeline: [] } : { messages: [] }) };
    if (terminal.state !== 'live' || !hasTerminalHistory(terminal.labels)) return waiting;
    const source = await locate(terminal, env, descriptors).catch(() => null);
    const turns = source?.path && await readLog(source, terminal, cache).catch(() => null);
    const current = await recheck();
    if (!current || current.state !== 'live' || current.pid !== terminal.pid || current.cwd !== terminal.cwd ||
        current.address !== terminal.address || current.created_ms !== terminal.created_ms ||
        current.labels['supera.harness'] !== terminal.labels['supera.harness'] ||
        current.labels[binding] !== terminal.labels[binding]) return waiting;
    const state = current.status?.state;
    const blocked = state === 'blocked' || state === 'waiting';
    if (!turns?.length && !blocked) {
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
    if (inbox) return { ...view, timeline };
    const trace = timeline.map(({ id, messages, steps, startedAt, completedAt, durationMs, status }) => ({
      promptId: id, answerId: messages.findLast(m => m.role === 'assistant')?.id,
      steps, startedAt, completedAt, durationMs, status,
    }));
    return { ...view, messages: timeline.flatMap(turn => turn.messages), trace };
  };
}
