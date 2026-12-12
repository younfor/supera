import { constants } from 'node:fs';
import { lstat, open, realpath } from 'node:fs/promises';
import { homedir } from 'node:os';
import { basename, dirname, isAbsolute, join } from 'node:path';

const MAX_BYTES = 4 * 1024 * 1024;
const uuid7 = /^[a-f\d]{8}-[a-f\d]{4}-7[a-f\d]{3}-[89ab][a-f\d]{3}-[a-f\d]{12}$/;
const usage = /^Token usage: total=\d[\d,]* input=\d[\d,]*(?: \(\+ ?\d[\d,]* cached\))? output=\d[\d,]*(?: \(reasoning \d[\d,]*\))?$/;
const inWindow = (t, time) => time >= t.created_ms && time <= t.finished_ms;

// Only the native exit footer can identify a finished TUI. A truncated
// scrollback is common after the alternate screen disappears.
function resumeId(t, snapshot) {
  if (!t?.parent || t.state !== 'finished' || t.exit_code !== 0 || !Array.isArray(t.argv) ||
      (t.status?.app && t.status.app !== 'codex') || t.labels?.['supera.owner'] ||
      !Number.isSafeInteger(t.created_ms) || t.created_ms <= 0 || !Number.isSafeInteger(t.finished_ms) || !isAbsolute(t.cwd) ||
      snapshot?.how !== 'history' || typeof snapshot.text !== 'string' || snapshot.text.length > 256_000) return;
  let index = 0;
  if (['env', '/usr/bin/env'].includes(t.argv[0])) {
    index++;
    while (/^[a-zA-Z_]\w*=/.test(t.argv[index])) {
      if (/^(?:CODEX_HOME|HOME|PATH)=/.test(t.argv[index++])) return;
    }
  }
  const command = t.argv[index];
  if (command !== 'codex' && !(isAbsolute(command) && basename(command) === 'codex' &&
      (process.env.PATH || '').split(':').includes(dirname(command)))) return;
  if (t.argv.slice(index + 1).some(x => /^(?:resume|fork|exec|app-server|--(?:remote|cloud|env)(?:=.*)?)$/.test(x))) return;
  const lines = snapshot.text.trim().replace(/\r\n/g, '\n').split('\n', 5);
  if (lines.length > 4) return;
  if (usage.test(lines[0])) lines.shift();
  else if (usage.test(lines.at(-1))) lines.pop();
  // Newer TUIs also suggest a title picker. The title is untrusted display
  // text and must never identify a session or introduce another command.
  if (lines[0] === 'To continue this session, run:' && lines.length === 3) {
    const title = /^Or run codex resume --all and select ([^\p{C}\p{Zl}\p{Zp};&|<>`$]{1,200})\.$/u.exec(lines.pop())?.[1];
    if (!title?.trim() || /codex\s+resume|[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}/i.test(title)) return;
  }
  const id = /^(?:(?:Disconnected\. No turn is running\.\n)?To reconnect, run:|To continue this session, run:?)(?:\n)? +codex resume (\S+)$/.exec(lines.join('\n'))?.[1];
  return uuid7.test(id) ? id : undefined;
}

function pathFor(home, id, time) {
  const date = new Date(time);
  const [year, month, day, hour, minute, second] = [date.getFullYear(), date.getMonth() + 1,
    date.getDate(), date.getHours(), date.getMinutes(), date.getSeconds()].map(n => String(n).padStart(2, '0'));
  const stamp = [year, month, day].join('-') + 'T' + [hour, minute, second].join('-');
  return join(home, 'sessions', year, month, day, 'rollout-' + stamp + '-' + id + '.jsonl');
}

function owned(stat) {
  return stat.uid === process.getuid() && !(stat.mode & 0o022);
}

async function readRollout(id, issued, t) {
  // Never use a path from the terminal, its arguments or the history itself.
  // UUIDv7 carries a creation timestamp. Check exact filenames only, allowing
  // for a second boundary between ID creation and opening the rollout.
  const base = process.env.CODEX_HOME || join(homedir(), '.codex');
  if (!isAbsolute(base) || !(await lstat(base)).isDirectory()) return;
  const home = await realpath(base);
  const paths = [-1000, 0, 1000].map(offset => pathFor(home, id, issued + offset));
  const checked = new Set();
  const matches = [];
  for (const path of paths) {
    const dirs = [];
    for (let dir = dirname(path); !checked.has(dir); dir = dirname(dir)) {
      dirs.unshift(dir);
      if (dir === home) break;
    }
    try {
      for (const dir of dirs) {
        const stat = await lstat(dir);
        if (!stat.isDirectory() || !owned(stat)) return;
        checked.add(dir);
      }
      matches.push({ path, info: await lstat(path) });
    } catch (error) { if (error.code !== 'ENOENT') throw error; }
  }
  if (matches.length !== 1) return;
  const [{ path, info }] = matches;
  if (!info.isFile() || !owned(info) || info.nlink !== 1 || !info.size || info.size > MAX_BYTES ||
      !inWindow(t, Math.floor(info.mtimeMs))) return;
  const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const same = s => s.dev === info.dev && s.ino === info.ino && s.nlink === 1 && s.size === info.size &&
      s.mtimeMs === info.mtimeMs && s.ctimeMs === info.ctimeMs;
    if (!same(await file.stat()) || await realpath(path) !== path) return;
    const buffer = Buffer.alloc(info.size + 1);
    const { bytesRead } = await file.read(buffer, 0, buffer.length, 0);
    if (bytesRead !== info.size || !same(await file.stat())) return;
    return new TextDecoder('utf-8', { fatal: true }).decode(buffer.subarray(0, bytesRead));
  } finally { await file.close(); }
}

function publicTurns(source, t, id, issued) {
  const turns = [];
  let current;
  let length = 0;
  const lines = source.trimEnd().split('\n', 65537);
  if (lines.length > 65536) return [];
  const first = JSON.parse(lines.shift());
  const meta = first.payload;
  const created = Date.parse(meta.timestamp);
  if (first.type !== 'session_meta' || meta.id !== id || (meta.session_id != null && meta.session_id !== id) ||
      meta.cwd !== t.cwd || meta.originator !== 'codex-tui' || !['cli', 'vscode'].includes(meta.source) ||
      (meta.thread_source != null && meta.thread_source !== 'user') || meta.forked_from_id ||
      !inWindow(t, created) || Math.abs(created - issued) > 1500 || !inWindow(t, Date.parse(first.timestamp))) return [];
  for (const line of lines) {
    const { type, payload: p, timestamp } = JSON.parse(line);
    const time = Date.parse(timestamp);
    if (!inWindow(t, time) || type === 'session_meta') return [];
    if (type === 'turn_context' && (p.cwd !== t.cwd || (p.turn_id && p.turn_id !== current?.id))) return [];
    // response_item may contain developer instructions, injected workspace
    // context, tools and private reasoning. Only consume public UI events.
    if (type !== 'event_msg') continue;
    if (p.thread_id != null && p.thread_id !== id) return [];
    if (p.type === 'task_started') {
      if (current || !uuid7.test(p.turn_id)) return [];
      current = { id: p.turn_id, messages: [], steps: [], status: 'completed', startedAt: time };
    } else if (p.type === 'item_completed') {
      const item = p.item;
      const user = item?.type === 'UserMessage';
      if (!user && !(item?.type === 'AgentMessage' && item.phase === 'final_answer')) continue;
      if (!current || p.thread_id !== id || current.id !== p.turn_id) return [];
      const text = item.content.filter(part => part.type === (user ? 'text' : 'Text') && typeof part.text === 'string')
        .map(part => part.text).join('\n');
      if (!text.trim()) continue;
      length += text.length;
      if (length > 256_000) return [];
      const key = current.id + '-' + current.messages.length;
      current.messages.push({ id: key, role: user ? 'user' : 'assistant', text });
    } else if (p.type === 'task_complete' || p.type === 'turn_aborted') {
      if (!current || current.id !== p.turn_id) return [];
      if (p.type === 'turn_aborted') current.status = 'interrupted';
      if (current.messages.length) turns.push(current);
      current = null;
    } else if (p.type === 'thread_rolled_back') return [];
  }
  return current ? [] : turns.slice(-24);
}

export async function codexChildTimeline(terminal, snapshot) {
  try {
    const id = resumeId(terminal, snapshot);
    if (!id) return [];
    const issued = parseInt(id.slice(0, 13).replace('-', ''), 16);
    if (!inWindow(terminal, issued)) return [];
    const source = await readRollout(id, issued, terminal);
    return source ? publicTurns(source, terminal, id, issued) : [];
  } catch {
    // Missing, malformed, ambiguous or concurrently changed records fall
    // back to the existing terminal view without guessing another thread.
    return [];
  }
}
