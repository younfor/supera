import { randomBytes } from 'node:crypto';
import { basename, isAbsolute } from 'node:path';
import { WebSocket } from 'ws';

const tools = new Map([
  ['codex', 'Codex'], ['claude', 'Claude Code'], ['gemini', 'Gemini'], ['agy', 'Antigravity CLI'], ['dsh', 'DeepSeek'],
  ['traecli', 'TRAE'], ['pi', 'Pi'], ['zsh', 'zsh'], ['bash', 'bash'], ['sh', 'sh'], ['fish', 'fish'],
]);

// Only unclaimed roots on this private core. A slash would also allow an
// address on another machine. Missing native identity fields fail closed.
function eligible(t) {
  return t?.state === 'live' && t.parent == null && typeof t.address === 'string' &&
    /^t[0-9a-z]+$/.test(t.address) && Number.isSafeInteger(t.created_ms) && t.created_ms > 0 &&
    Number.isSafeInteger(t.pid) && t.pid > 0 && typeof t.cwd === 'string' && isAbsolute(t.cwd) &&
    t.labels && typeof t.labels === 'object' && !Array.isArray(t.labels) &&
    !Object.keys(t.labels).some(key => /^supera\./i.test(key));
}

function matches(t, selected) {
  return eligible(t) && t.address === selected.address && t.created_ms === selected.created_ms &&
    t.pid === selected.pid && t.cwd === selected.cwd;
}

// The socket has its own short-lived list of capabilities and its own native
// connection. No label writes, session registration, raw terminal facts or
// user-controlled addresses, paths or launch arguments.
export async function openAvailableTerminals(ws, client, { enabled, grid, pipe, lifetime = 45_000 }) {
  const tickets = new Map();
  const active = () => ws.readyState === WebSocket.OPEN && enabled();
  let core, expires = 0, timer;
  function release() {
    clearTimeout(timer);
    tickets.clear();
    ws.off('message', choose);
    ws.off('close', cancel);
    ws.off('error', cancel);
  }
  function cancel() {
    release();
    client.close();
  }
  function fail(code) {
    cancel();
    if (ws.readyState === WebSocket.OPEN) ws.close(code);
  }
  function choose(bytes, binary) {
    try {
      if (!active() || !expires || binary || bytes.length > 512) return fail(1008);
      const data = JSON.parse(bytes.toString());
      const selected = tickets.get(data.ticket);
      if (!selected || data.type !== 'attach' || Object.keys(data).length !== 4 ||
          !Number.isInteger(data.cols) || !Number.isInteger(data.rows)) return fail(1008);
      if (Date.now() >= expires) return fail(4002);
      const size = grid(data.cols, data.rows);
      // Burn every ticket before the first await. From this point the normal
      // stream handler owns cleanup, backpressure, sizing and input.
      release();
      const verify = t => active() && Date.now() < expires && core === client.coreId && matches(t, selected);
      pipe(ws, client, selected.address, size, null, async read => {
        const live = await read('terminal.get', { terminal: selected.address }, 1500);
        if (!verify(live)) throw new Error('终端已变化，请刷新后重试。');
        return { address: selected.address, verify };
      });
    } catch { fail(1008); }
  }
  ws.once('close', cancel);
  ws.once('error', cancel);
  ws.once('message', choose);
  try {
    if (!active()) return fail(4001);
    await client.connect();
    if (!active() || typeof client.coreId !== 'string' || !client.coreId) return fail(4001);
    core = client.coreId;
    const { terminals } = await client.request('terminal.list', { all: false }, 3000);
    if (!active()) return fail(4001);
    const rows = [];
    for (const t of terminals) {
      if (!eligible(t)) continue;
      const { address, created_ms, pid, cwd } = t;
      const ticket = randomBytes(24).toString('base64url');
      tickets.set(ticket, { address, created_ms, pid, cwd });
      const exe = typeof t.argv?.[0] === 'string' ? basename(t.argv[0]) : '';
      const folder = basename(cwd).replace(/\p{C}/gu, '').trim().slice(0, 64);
      rows.push({ ticket, id: address, tool: tools.get(exe) || '', folder });
    }
    expires = Date.now() + lifetime;
    ws.send(JSON.stringify({ type: 'list', rows }));
    if (!rows.length) return fail(1000);
    timer = setTimeout(() => fail(4002), lifetime);
    timer.unref();
  } catch { fail(1011); }
}
