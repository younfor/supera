import { constants } from 'node:fs';
import { open, readdir, realpath, lstat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, isAbsolute, join } from 'node:path';
import { piFile } from './terminal-history.mjs';

export const sessionId = /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i;
const windowMs = 30_000;
const sampleBytes = 4 * 1024 * 1024;
const owned = info => info.uid === process.getuid();
const normalize = text => typeof text === 'string' ? text.replace(/\s+/g, ' ').trim() : '';

// Old builds stored a delivery hint, not an authoritative thread id. Require a
// matching native user turn in addition to the tool, directory and launch time.
function matchesTurn(labels, value) {
  const text = normalize(value);
  if (!text) return false;
  const summary = normalize(labels['supera.lastDelivered']);
  const part = Array.from(text).slice(0, 130).join('');
  if (summary === part || summary.endsWith(' · ' + part)) return true;
  const title = normalize(labels['supera.title']);
  return title.length >= 12 && (text.startsWith(title) ||
    (/[［\[]图片/.test(summary) && text.slice(0, title.length + 12).includes(title)));
}

function day(ms) {
  const d = new Date(ms);
  return [d.getFullYear(), String(d.getMonth() + 1).padStart(2, '0'), String(d.getDate()).padStart(2, '0')].join('/');
}

async function ownedDir(dir) {
  try {
    return await realpath(dir) === dir && owned(await lstat(dir));
  } catch (error) {
    if (error.code === 'ENOENT') return false;
    throw error;
  }
}

async function names(dir) {
  try {
    if (!await ownedDir(dir)) return [];
    return await readdir(dir);
  } catch (error) {
    if (error.code === 'ENOENT') return [];
    throw error;
  }
}

async function inspectPi(t, id, path) {
  if (!await ownedDir(dirname(path))) return false;
  let file;
  try {
    file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  } catch (error) {
    if (error.code === 'ENOENT') return false;
    throw error;
  }
  try {
    const info = await file.stat();
    if (!owned(info) || !info.isFile() || !info.size || info.nlink !== 1) return false;
    const bytes = Buffer.alloc(Math.min(info.size, 256 * 1024));
    let meta = false;
    let matched = false;
    for (const start of new Set([0, info.size - bytes.length])) {
      if ((await file.read(bytes, 0, bytes.length, start)).bytesRead !== bytes.length) return false;
      const lines = bytes.toString('utf8').split('\n');
      if (start) lines.shift();
      if (start + bytes.length < info.size) lines.pop();
      for (const [index, line] of lines.entries()) {
        if (!line) continue;
        if (!start && index === 0) {
          let header;
          try { header = JSON.parse(line); } catch { return false; }
          if (header?.type !== 'session' || header.cwd !== t.cwd) return false;
          meta = true;
          continue;
        }
        if (!meta || !line.includes('"user"')) continue;
        let row;
        try { row = JSON.parse(line); } catch { continue; }
        if (row?.type === 'message' && row.message?.role === 'user') {
          const content = row.message.content;
          const hasContent = typeof content === 'string' ? content.trim().length > 0
            : Array.isArray(content) && content.some(part =>
              (part?.type === 'text' && typeof part.text === 'string' && part.text.trim().length > 0) ||
              part?.type === 'image');
          if (hasContent) {
            matched = true;
            break;
          }
        }
      }
      if (matched || !meta) break;
    }
    const after = await lstat(path);
    return matched && info.dev === after.dev && info.ino === after.ino && info.size === after.size;
  } finally {
    await file.close();
  }
}

async function agyCandidates(t, pinned, root) {
  const brain = join(root, 'brain');
  if (pinned) {
    const path = join(brain, pinned, '.system_generated', 'logs', 'transcript.jsonl');
    return await ownedDir(dirname(path)) ? [{ id: pinned, path }] : [];
  }
  const files = [];
  for (const id of await names(brain)) {
    if (!sessionId.test(id)) continue;
    const path = join(brain, id, '.system_generated', 'logs', 'transcript.jsonl');
    const info = await lstat(path).catch(error => error.code === 'ENOENT' ? null : Promise.reject(error));
    if (!info) continue;
    const created = info.birthtimeMs;
    if (created > 0 && (created < t.created_ms - 1000 || created > t.created_ms + windowMs)) continue;
    if (!await ownedDir(dirname(path))) continue;
    files.push({ id, path });
  }
  return files;
}

async function hasAgyDb(root, id) {
  const dir = join(root, 'conversations');
  if (!await ownedDir(dir)) return false;
  const info = await lstat(join(dir, id + '.db')).catch(error => error.code === 'ENOENT' ? null : Promise.reject(error));
  return Boolean(info && owned(info) && info.isFile() && info.nlink === 1);
}

async function inspectAgy({ id, path }, t, pinned, root) {
  let file;
  try {
    file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  } catch (error) {
    if (error.code === 'ENOENT') return false;
    throw error;
  }
  try {
    const info = await file.stat();
    if (!owned(info) || !info.isFile() || !info.size || info.nlink !== 1) return false;
    if (!await hasAgyDb(root, id)) return false;
    const bytes = Buffer.alloc(Math.min(info.size, pinned ? 256 * 1024 : sampleBytes));
    let meta = false;
    let matched = false;
    for (const start of new Set([0, info.size - bytes.length])) {
      if ((await file.read(bytes, 0, bytes.length, start)).bytesRead !== bytes.length) return false;
      const lines = bytes.toString('utf8').split('\n');
      if (start) lines.shift();
      if (start + bytes.length < info.size) lines.pop();
      for (const line of lines) {
        if (!line || !line.includes('USER_INPUT')) continue;
        let row;
        try { row = JSON.parse(line); } catch { continue; }
        if (row?.type !== 'USER_INPUT' || row.source !== 'USER_EXPLICIT' || typeof row.content !== 'string') continue;
        const request = /^\s*<USER_REQUEST>([\s\S]*?)<\/USER_REQUEST>/.exec(row.content);
        if (!request) continue;
        if (!meta) {
          if (!pinned && !(Math.abs(Date.parse(row.created_at) - t.created_ms) <= windowMs)) return false;
          meta = true;
        }
        if (pinned || matchesTurn(t.labels, request[1].trim())) {
          matched = true;
          break;
        }
      }
      if (matched || !meta) break;
    }
    const after = await lstat(path);
    return matched && info.dev === after.dev && info.ino === after.ino && info.size === after.size;
  } finally {
    await file.close();
  }
}

async function candidates(t, pinned, codex, root) {
  const files = [];
  if (codex) {
    // Codex rollout names contain a UUIDv7 with its own millisecond clock.
    const start = pinned ? parseInt(pinned.replaceAll('-', '').slice(0, 12), 16) : t.created_ms;
    for (const date of new Set([day(start - 86400000), day(start), day(start + 86400000)])) {
      const dir = join(root, 'sessions', date);
      for (const name of await names(dir)) {
        const id = name.slice(-42, -6);
        if (!name.startsWith('rollout-') || !name.endsWith('.jsonl') || !sessionId.test(id) || id[14] !== '7') continue;
        const issued = parseInt(id.replaceAll('-', '').slice(0, 12), 16);
        if (pinned ? id === pinned : issued >= start - 1000 && issued <= start + windowMs) {
          files.push({ id, path: join(dir, name) });
        }
      }
    }
  } else {
    const dir = join(root, 'projects', t.cwd.replace(/[^a-zA-Z0-9-]/g, '-'));
    for (const name of await names(dir)) {
      const id = name.slice(0, -6);
      if (!name.endsWith('.jsonl') || !sessionId.test(id) || (pinned && pinned !== id)) continue;
      const path = join(dir, name);
      if (!pinned) {
        const info = await lstat(path);
        const created = info.birthtimeMs;
        if (created > 0 && (created < t.created_ms - 1000 || created > t.created_ms + windowMs)) continue;
      }
      files.push({ id, path });
    }
  }
  return files;
}

// Inspect only bounded portions of local transcripts. Never return messages,
// paths or a client-supplied id. A saved id must not fall back to a new match.
async function inspect({ id, path }, t, codex, pinned) {
  const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const info = await file.stat();
    if (!owned(info) || !info.isFile() || !info.size) return false;
    const bytes = Buffer.alloc(Math.min(info.size, pinned ? 256 * 1024 : sampleBytes));
    let meta = false;
    let matched = false;
    for (const start of new Set([0, info.size - bytes.length])) {
      if ((await file.read(bytes, 0, bytes.length, start)).bytesRead !== bytes.length) return false;
      const lines = bytes.toString('utf8').split('\n');
      if (start) lines.shift();
      if (start + bytes.length < info.size) lines.pop();
      for (const line of lines) {
        if (!line || (meta && !line.includes('"user"') && !line.includes('user_message'))) continue;
        const row = JSON.parse(line);
        let text;
        if (codex) {
          const p = row.payload;
          if (row.type === 'session_meta') {
            if (p.id !== id || p.cwd !== t.cwd || p.forked_from_id ||
                (p.thread_source && p.thread_source !== 'user') || !['cli', 'vscode'].includes(p.source) ||
                (!pinned && !['supera', 'codex-tui'].includes(p.originator))) return false;
            if (!pinned && !(Math.abs(Date.parse(p.timestamp) - t.created_ms) <= windowMs)) return false;
            meta = true;
          } else if (row.type === 'event_msg' && p.type === 'user_message') text = p.message;
          else if (row.type === 'response_item' && p.type === 'message' && p.role === 'user') {
            text = p.content?.find(item => item.type === 'input_text')?.text;
          }
        } else {
          if (row.isSidechain || row.sessionId !== id || row.cwd !== t.cwd) continue;
          if (!meta && !pinned && !(Math.abs(Date.parse(row.timestamp) - t.created_ms) <= windowMs)) return false;
          meta = true;
          if (row.type === 'user' && !row.isMeta) {
            const content = row.message?.content;
            text = Array.isArray(content) ? content.find(item => item.type === 'text')?.text : content;
          }
        }
        if (meta && (pinned || matchesTurn(t.labels, text))) {
          matched = true;
          break;
        }
      }
      if (matched || !meta) break;
    }
    const after = await lstat(path);
    return matched && info.dev === after.dev && info.ino === after.ino && info.size === after.size;
  } finally {
    await file.close();
  }
}

export async function findResumeId(t, {
  env = process.env,
  codexHome = env.CODEX_HOME || join(env.HOME || homedir(), '.codex'),
  claudeHome = env.CLAUDE_CONFIG_DIR || join(env.HOME || homedir(), '.claude'),
  piHome,
  agyHome = join(env.HOME || homedir(), '.gemini', 'antigravity-cli'),
} = {}) {
  const harness = t.labels['supera.harness'];
  const pinned = t.labels['supera.nativeId'];
  if (pinned !== undefined && !sessionId.test(pinned)) return null;
  if (!isAbsolute(t.cwd)) return null;
  if (harness === 'pi') {
    const transcript = t.labels['supera.transcript'];
    if (!transcript || !sessionId.test(transcript) || (pinned && pinned !== transcript)) return null;
    if (piHome !== undefined && !isAbsolute(piHome)) return null;
    const piEnv = piHome ? { ...env, PI_CODING_AGENT_DIR: piHome, PI_CODING_AGENT_SESSION_DIR: undefined } : env;
    return await inspectPi(t, transcript, piFile(t.cwd, transcript, piEnv)) ? transcript : null;
  }
  if (harness === 'antigravity') {
    if (!isAbsolute(agyHome)) return null;
    const root = await realpath(agyHome).catch(error => error.code === 'ENOENT' ? null : Promise.reject(error));
    if (!root) return null;
    const files = await agyCandidates(t, pinned, root);
    if (files.length > 32) return null;
    let found;
    for (const file of files) {
      if (!await inspectAgy(file, t, pinned, root)) continue;
      if (found) return null;
      found = file.id;
    }
    return found || null;
  }
  const codex = harness === 'codex';
  if (!codex && harness !== 'claude') return null;
  const root = codex ? codexHome : claudeHome;
  if (!isAbsolute(root)) return null;
  const files = await candidates(t, pinned, codex, await realpath(root));
  if (files.length > 32) return null;
  let found;
  for (const file of files) {
    if (!await inspect(file, t, codex, pinned)) continue;
    if (found) return null;
    found = file.id;
  }
  return found || null;
}
