import { constants } from 'node:fs';
import { open, readdir, realpath, lstat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { isAbsolute, join } from 'node:path';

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

async function names(dir) {
  try {
    if (await realpath(dir) !== dir || !owned(await lstat(dir))) return [];
    return await readdir(dir);
  } catch (error) {
    if (error.code === 'ENOENT') return [];
    throw error;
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
  codexHome = process.env.CODEX_HOME || join(homedir(), '.codex'),
  claudeHome = process.env.CLAUDE_CONFIG_DIR || join(homedir(), '.claude'),
} = {}) {
  const codex = t.labels['supera.harness'] === 'codex';
  const pinned = t.labels['supera.nativeId'];
  if (pinned !== undefined && !sessionId.test(pinned)) return null;
  if (!codex && t.labels['supera.harness'] !== 'claude') return null;
  const root = codex ? codexHome : claudeHome;
  if (!isAbsolute(root) || !isAbsolute(t.cwd)) return null;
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
