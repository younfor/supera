import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { EventEmitter, once } from 'node:events';
import { mkdtemp, rmdir } from 'node:fs/promises';
import { createServer } from 'node:http';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { WebSocket } from 'ws';
import { startLan, startSshBridge } from '../mac/lan.mjs';
import { openAvailableTerminals } from '../src/native/available-terminals.mjs';

const root = { address: 't7', created_ms: 42, pid: 77, cwd: '/hidden/project', state: 'live',
  argv: ['/hidden/bin/codex', '--private-argument'], labels: { custom: 'private label' }, first_message: 'private message' };
const frame = ticket => ({ type: 'attach', ticket, cols: 80, rows: 24 });

async function list(terminals = [root], lifetime) {
  const calls = [], pending = [];
  const ws = Object.assign(new EventEmitter(), {
    readyState: WebSocket.OPEN,
    send(data) { this.sent = JSON.parse(data); },
    close(code) { this.code = code; this.readyState = WebSocket.CLOSED; this.emit('close'); },
    choose(payload, binary = false) { this.emit('message', Buffer.from(JSON.stringify(payload)), binary); },
  });
  const client = {
    coreId: 'local', enabled: true, connect() {}, close() { this.closed = true; },
    request(method, params) {
      calls.push({ method, params });
      if (method === 'terminal.list') return { terminals };
      throw new Error('unexpected request');
    },
  };
  await openAvailableTerminals(ws, client, {
    lifetime, enabled: () => client.enabled, grid: (cols, rows) => ({ cols, rows }),
    pipe(socket, connection, address, size, prefill, verify) {
      pending.push({ socket, connection, address, size, prefill, verify });
    },
  });
  return { ws, client, calls, pending, rows: ws.sent.rows, ticket: ws.sent.rows[0]?.ticket };
}

test('list discloses only display metadata for live unclaimed local roots', async () => {
  const invalid = [
    { address: 'other/t1' }, { address: 'a name' }, { parent: 't12' }, { state: 'finished' },
    { labels: { 'supera.owner': 'native' } }, { labels: { 'supera.parent': '' } },
    { labels: { 'supera.title': 'old' } }, { labels: undefined }, { created_ms: undefined }, { pid: null },
  ].map((change, i) => ({ ...root, address: 'tx' + i, ...change }));
  const { ws, client, rows, calls, ticket } = await list([root, ...invalid]);
  assert.match(ticket, /^[a-zA-Z0-9_-]{32}$/);
  assert.deepEqual(rows, [{ id: 't7', tool: 'Codex', folder: 'project', ticket }]);
  assert.deepEqual(calls, [{ method: 'terminal.list', params: { all: false } }]);
  ws.close();
  assert.equal(client.closed, true);
  const empty = await list(invalid);
  assert.deepEqual(empty.rows, []);
  assert.equal(empty.client.closed, true);
});

test('selection tickets are short-lived, connection-local, single use and cannot supply targets or commands', async () => {
  const a = await list();
  for (const fields of [{ ticket: a.ticket }, { id: 't7' }, { command: 'example' }, { cwd: '/unrelated' }, { type: 'run' }]) {
    const b = await list();
    b.ws.choose({ ...frame(b.ticket), ...fields });
    assert.equal(b.ws.code, 1008);
    assert.equal(b.pending.length, 0);
    assert.equal(b.client.closed, true);
  }
  const expired = await list([root], 0);
  expired.ws.choose(frame(expired.ticket));
  assert.equal(expired.ws.code, 4002);
  assert.equal(expired.pending.length, 0);
  a.ws.choose(frame(a.ticket));
  a.ws.choose(frame(a.ticket));
  assert.equal(a.pending.length, 1);
  assert.equal(a.pending[0].address, root.address);
  assert.equal(a.pending[0].prefill, null);
});

test('check native identity and eligibility again on get and before accepting the first paint', async () => {
  const { ws, client, ticket, pending } = await list();
  ws.choose(frame(ticket));
  const select = pending[0].verify;
  const { verify } = await select((method, params) => {
    assert.equal(method, 'terminal.get');
    assert.deepEqual(params, { terminal: 't7' });
    return root;
  });
  assert.equal(verify(root), true);
  for (const change of [{ created_ms: 43 }, { pid: 99 }, { parent: 't3' }, { address: 't5' },
    { cwd: '/different' }, { state: 'finished' }, { labels: { 'supera.temporary': 'yes' } }]) {
    const changed = { ...root, ...change };
    await assert.rejects(select(() => changed));
    assert.ok(!verify(changed));
  }
  client.coreId = 'replaced';
  assert.ok(!verify(root));
  client.coreId = 'local';
  client.enabled = false;
  assert.ok(!verify(root));
});

for (const ssh of [false, true]) test((ssh ? 'SSH' : 'LAN') + ' pairing grants no local-terminal access',
  { timeout: 5000, skip: ssh && process.platform === 'win32' }, async t => {
    const address = '127.0.0.1';
    const dir = ssh && await mkdtemp('/tmp/supera-ssh-');
    const path = dir + '/web';
    const requests = [];
    const app = createServer((req, res) => { requests.push(req.url); res.end(); });
    app.on('upgrade', (req, socket) => { requests.push(req.url); socket.destroy(); });
    if (ssh) app.listen(path);
    else app.listen(0, address);
    await once(app, 'listening');
    t.after(async () => {
      app.closeAllConnections();
      await new Promise(done => app.close(done));
      if (dir) await rmdir(dir);
    });
    const bridge = ssh
      ? await startSshBridge({ alias: 'Desk', socketPath: path, remotePort: 4317 })
      : await startLan({ address, origin: 'http://' + address + ':' + app.address().port }, () => ip => ip === address);
    t.after(() => bridge.close());
    const { origin, hash, host } = new URL(bridge.url);
    const pair = await fetch(origin + '/_pair', { method: 'POST', headers: { Origin: origin }, body: hash.slice(6) });
    assert.equal(pair.status, 204);
    const cookie = pair.headers.get('set-cookie').split(';')[0];
    const ws = new WebSocket('ws://' + host + '/local-terminal', { origin, headers: { Cookie: cookie } });
    await assert.rejects(once(ws, 'open'));
    const denied = await fetch(origin + '/api/settings/extensions/available-terminals', {
      method: 'PATCH', headers: { Origin: origin, Cookie: cookie, 'Content-Type': 'application/json', 'X-SuperA-Local': '1' },
      body: JSON.stringify({ enabled: true }),
    });
    assert.equal(denied.status, 403);
    const inventory = await fetch(origin + '/api/sessions?view=desks', {
      headers: { Cookie: cookie, 'X-SuperA-Local': '1' },
    });
    assert.equal(inventory.status, 403);
    const devices = await fetch(origin + '/api/devices', { headers: { Cookie: cookie, 'X-SuperA-Local': '1' } });
    assert.equal(devices.status, 403);
    const limits = await fetch(origin + '/api/subscription?refresh=1', { headers: { Cookie: cookie, 'X-SuperA-Local': '1' } });
    assert.equal(limits.status, 403);
    const google = await fetch(origin + '/api/subscription?source=gemini', { headers: { Cookie: cookie, 'X-SuperA-Local': '1' } });
    assert.equal(google.status, 403);
    for (const [method, endpoint] of [['PATCH', '/api/settings/extensions/project-files'],
      ['POST', '/api/sessions/t7/legacy-history'],
      ['POST', '/api/sessions/t7/extensions/project-files'], ['PATCH', '/api/settings/extensions/worktrees'],
      ['POST', '/api/sessions/t7/extensions/worktrees']]) {
      const result = await fetch(origin + endpoint, {
        method, headers: { Origin: origin, Cookie: cookie, 'Content-Type': 'application/json', 'X-SuperA-Local': '1' },
        body: '{}',
      });
      assert.equal(result.status, 403, endpoint);
    }
    assert.deepEqual(requests, []);
  });

test('private core selection, stale claim rejection and disable close only the attachment', {
  skip: process.env.SUPERA_TEST_NATIVE !== '1', timeout: 30_000,
}, async () => {
  const run = promisify(execFile);
  const executable = process.env.SUPERA_HC || (await run('/usr/bin/which', ['hc'])).stdout.trim();
  await run(process.execPath, [fileURLToPath(new URL('../bench/available-terminals.mjs', import.meta.url))], {
    env: { ...process.env, SUPERA_HC: executable }, timeout: 25_000,
  });
});
