// Children are scoped to a parent and never become independent route targets. Follow only native
// parent links in this daemon and recheck the full chain on every access.
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { basename } from 'node:path';

const tools = new Map([['claude', 'Claude Code'], ['codex', 'Codex'], ['dsh', 'DeepSeek'],
  ['gemini', 'Gemini'], ['agy', 'Antigravity CLI'], ['trae', 'TRAE'], ['pi', 'Pi']]);

function childTool(t) {
  const args = Array.isArray(t.argv) ? t.argv : [];
  let i = 0;
  if (basename(args[0] || '') === 'env') {
    i++;
    while (/^[a-zA-Z_]\w*=/.test(args[i])) i++;
  }
  const cmd = basename(args[i] || '');
  if (cmd === 'magpie' && args[i + 1] === 'claude' && args[i + 2] === 'run') return 'claude';
  return tools.has(cmd) ? cmd : '';
}

function label(t) {
  const title = t.labels?.['supera.childTitle'];
  if (typeof title === 'string' && title.trim()) return title.trim().slice(0, 80);
  const name = typeof t.name === 'string' ? t.name.replace(/[\p{C}]/gu, '').trim().slice(0, 80) : '';
  const tool = tools.get(childTool(t));
  return name && !/^t\w+$/i.test(name) && name !== 'dsh' ? name : tool || '子任务 ' + t.address;
}

function childView(t) {
  const finished = t.state === 'finished';
  const state = finished ? (t.exit_code === 0 ? 'completed' : 'exited')
    : ['blocked', 'waiting'].includes(t.status?.state) ? 'blocked'
    : ['done', 'idle', 'ready'].includes(t.status?.state) ? 'idle' : 'working';
  const tool = childTool(t);
  return { id: t.address, created: t.created_ms, title: label(t), state, finished,
    ...(tool && { tool }), ...(finished && t.finished_ms && { ended: t.finished_ms }),
    ...(t.labels?.['supera.childArchived'] === 'yes' && { archived: true }) };
}

export function collectSubtasks(terminals, parents) {
  const roots = new Map();
  const children = new Map();
  for (const parent of parents) {
    if (parent.archived || parent.state === 'finished') continue;
    roots.set(parent.current || parent.id, parent);
  }
  for (const t of terminals) {
    if (!t.parent || !/^t[0-9a-z]+$/.test(t.address) || !Number.isSafeInteger(t.created_ms) ||
        t.labels?.['supera.owner'] || t.labels?.['supera.parent'] || !['live', 'finished'].includes(t.state)) continue;
    if (!children.has(t.parent)) children.set(t.parent, []);
    children.get(t.parent).push(t);
  }
  const result = new Map();
  for (const t of terminals) {
    const root = roots.get(t.address);
    if (!root || t.labels?.['supera.owner'] !== 'native') continue;
    const seen = new Set([t.address]);
    const queue = [t];
    const tasks = [];
    for (const ancestor of queue) {
      for (const child of children.get(ancestor.address) || []) {
        if (seen.has(child.address) || child.created_ms < ancestor.created_ms) continue;
        seen.add(child.address);
        tasks.push(childView(child));
        queue.push(child);
      }
    }
    if (tasks.length) result.set(root.id, tasks.sort((a, b) => b.created - a.created));
  }
  return result;
}

export function verifySubtask(terminals, parent, { child, created }) {
  if (parent.state !== 'live' || !terminals.some(t => t.address === parent.address && t.state === 'live' &&
      t.created_ms === parent.created_ms)) throw Object.assign(new Error('所属会话已变化。'), { status: 409 });
  const rows = collectSubtasks(terminals, [{ id: parent.address }]).get(parent.address);
  const found = rows?.find(t => t.id === child && t.created === created);
  if (!found) throw Object.assign(new Error('子任务已结束或归属已变化。'), { status: 409 });
  return found;
}

export async function childTimeline(t, snapshot, options) {
  const tool = childTool(t);
  if (tool === 'codex' && t.state === 'finished') {
    const { codexChildTimeline } = await import('./native-child-codex.mjs');
    return codexChildTimeline(t, snapshot);
  }
  if (tool !== 'claude') return [];
  const { readClaudeSession, readClaudeTranscript } = await import('./native-model.mjs');
  let record;
  if (t.state === 'finished') {
    if (typeof snapshot?.text !== 'string' || !Number.isSafeInteger(t.finished_ms)) return [];
    const id = /^Resume this session with:\s*claude --resume ([0-9a-f-]{36})$/i.exec(snapshot.text.trim())?.[1];
    if (!id) return [];
    record = await readClaudeTranscript(id, t.cwd, options);
  } else {
    const { isClaudeProcess } = await import('./native-submit.mjs');
    if (t.state !== 'live' || t.foreground?.pid !== t.pid || !isClaudeProcess(t)) return [];
    record = await readClaudeSession(t.pid, t.cwd, options);
  }
  if (!record) return [];
  // Even when an existing session was resumed, only expose turns from this
  // child process. A terminal string alone is never an identity or a path.
  const entries = record.entries.filter(entry => entry.cwd === t.cwd &&
    Date.parse(entry.timestamp) >= t.created_ms && Date.parse(entry.timestamp) <= (t.finished_ms ?? Date.now()));
  const { claudeConversation } = await import('./claude-hook.mjs');
  return claudeConversation(entries).slice(-24);
}

function publicOutput(task, snapshot) {
  const text = String(snapshot.text || '').slice(-64000);
  if (task.tool !== 'dsh' || !/^dsh: reasoning:/im.test(snapshot.text)) return { text };
  // Headless runs can mix private scratch output with a structured final line.
  // Only an unambiguous final JSON value is suitable for the result view.
  const line = text.trimEnd().split('\n').at(-1);
  if (task.finished && task.state === 'completed' && /^[{[]/.test(line)) {
    try {
      const result = JSON.stringify(JSON.parse(line), null, 2);
      if (result.length <= 64000) return { text: line, result };
    } catch { /* No recognizable final result. */ }
  }
  return { text: '' };
}

export async function readSubtask(request, parent, body, signal) {
  if ((body.revision || '') !== (parent.link?.info.stamp || '')) {
    throw Object.assign(new Error('所属会话已切换。'), { status: 409 });
  }
  const { terminals } = await request('terminal.list', { all: true });
  const task = verifySubtask(terminals, parent, body);
  signal.throwIfAborted();
  const target = { terminal: task.id };
  if (body.action === 'rename' || body.action === 'archive') {
    let labels;
    if (body.action === 'rename' && typeof body.title === 'string' && body.title.trim() &&
        body.title.length <= 80 && !/\p{C}/u.test(body.title)) labels = { 'supera.childTitle': body.title.trim() };
    if (body.action === 'archive' && typeof body.archived === 'boolean') {
      labels = { 'supera.childArchived': body.archived ? 'yes' : '' };
    }
    if (!labels) throw Object.assign(new Error('请检查子任务信息。'), { status: 400 });
    await request('terminal.label', { ...target, labels }, 2000);
    return { updated: true };
  }
  let t = terminals.find(item => item.address === task.id);
  if (task.tool === 'claude' && !task.finished) {
    t = await request('terminal.get', target);
    if (t.created_ms !== task.created || t.state !== 'live') throw Object.assign(new Error('子任务已变化。'), { status: 409 });
  }
  // Never scroll or send keys to a running TUI while reading a transcript.
  const snapshot = task.finished ? await request('terminal.read', { ...target, lines: 180 }, 1800) : null;
  signal.throwIfAborted();
  const timeline = await childTimeline(t, snapshot);
  return { ...task, timeline, ...(snapshot && publicOutput(task, snapshot)) };
}

// Share one event stream between visible tabs. Only invalidate the inventory.
// Never forward event payloads (argv, terminal contents, labels) to the browser.
export function watchSubtasks(executable, env) {
  const clients = new Set();
  const children = new Set();
  let process, timer;
  function invalidate() {
    timer ??= setTimeout(() => {
      timer = null;
      for (const ws of clients) if (ws.readyState === 1 && !ws.bufferedAmount) ws.send('changed');
    }, 90);
  }
  function stop() {
    clearTimeout(timer);
    timer = null;
    process?.kill();
    process = null;
    children.clear();
  }
  function close() {
    for (const ws of clients) ws.close();
    clients.clear();
    stop();
  }
  function start() {
    const proc = process = spawn(executable, ['events', '--json'], { env, stdio: ['ignore', 'pipe', 'ignore'] });
    proc.on('error', () => { if (process === proc) close(); });
    proc.on('exit', () => { if (process === proc) close(); });
    createInterface({ input: proc.stdout }).on('line', line => {
      if (proc !== process) return;
      try {
        const event = JSON.parse(line);
        if (event.method === 'missed') invalidate();
        const snapshot = event.terminals || event.params?.terminals;
        if (Array.isArray(snapshot)) {
          children.clear();
          for (const item of snapshot) if (item.parent) children.add(item.address);
          return;
        }
        if (event.method !== 'event') return;
        const { type, terminal, data } = event.params;
        if (type === 'created' && data?.parent) children.add(terminal);
        if (children.has(terminal) && ['created', 'status', 'finished', 'removed', 'lost', 'restarted'].includes(type)) invalidate();
        if (type === 'removed') children.delete(terminal);
      } catch { /* Older native versions still have periodic inventory refreshes. */ }
    });
  }
  return {
    close,
    attach(ws) {
      clients.add(ws);
      ws.on('error', () => ws.terminate());
      ws.on('close', () => {
        clients.delete(ws);
        if (!clients.size) stop();
      });
      if (!process) start();
    },
  };
}
