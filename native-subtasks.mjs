// A child is never a SuperA session or a route target. Follow only native
// parent links in this daemon and recheck the full chain on every access.
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { basename } from 'node:path';

const tools = new Map([['claude', 'Claude Code'], ['codex', 'Codex'], ['dsh', 'DeepSeek'],
  ['gemini', 'Gemini'], ['trae', 'TRAE'], ['pi', 'Pi']]);

function label(t) {
  const name = typeof t.name === 'string' ? t.name.replace(/[\p{C}]/gu, '').trim().slice(0, 80) : '';
  const tool = tools.get(basename(t.argv?.[0] || ''));
  return name && !/^t\w+$/i.test(name) && name !== 'dsh' ? name : tool || '子任务 ' + t.address;
}

function childView(t) {
  const finished = t.state === 'finished';
  const state = finished ? (t.exit_code === 0 ? 'completed' : 'exited')
    : ['blocked', 'waiting'].includes(t.status?.state) ? 'blocked'
    : ['done', 'idle', 'ready'].includes(t.status?.state) ? 'idle' : 'working';
  return { id: t.address, created: t.created_ms, title: label(t), state, finished };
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
  const rows = collectSubtasks(terminals, [{ id: parent.address }]).get(parent.address);
  const found = rows?.find(t => t.id === child && t.created === created);
  if (!found) throw Object.assign(new Error('子任务已结束或归属已变化。'), { status: 409 });
  return found;
}

export async function readSubtask(request, parent, body, signal) {
  const { terminals } = await request('terminal.list', { all: true });
  const task = verifySubtask(terminals, parent, body);
  signal.throwIfAborted();
  const snapshot = await request('terminal.read', { terminal: task.id, lines: 180 }, 1800);
  return { ...task, text: String(snapshot.text || '').slice(-64000) };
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
