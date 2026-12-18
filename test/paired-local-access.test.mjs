import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, rmdir } from 'node:fs/promises';
import { createServer } from 'node:http';
import { test } from 'node:test';
import { WebSocket } from 'ws';
import { startLan, startSshBridge } from '../mac/lan.mjs';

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
    const personal = await fetch(origin + '/api/personal-model', { headers: { Cookie: cookie, 'X-SuperA-Local': '1' } });
    assert.equal(personal.status, 403);
    for (const method of ['GET','POST']) {
      const control = await fetch(origin + '/api/personal-model/control', { method, headers: {
        Cookie: cookie, 'X-SuperA-Local': '1', Origin: origin,
      } });
      assert.equal(control.status, 403);
    }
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
