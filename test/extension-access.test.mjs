import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { startLan, startSshBridge } from '../mac/lan.mjs';
import { bootPlan } from '../public/extensions.mjs';
import { extensionRequest } from '../src/workspace/extension-access.mjs';

const setting = id => '/api/settings/extensions/' + id;
const operation = id => '/api/sessions/t7/extensions/' + id;
const pairedOperations = ['approvals', 'category-review', 'permissions', 'related', 'session-message', 'subtasks'];
const pairedSettings = [...pairedOperations, 'codex-http', 'relay-notes', 'retrieval', 'shared-context', 'temporary', 'workspace-routing'];
const localSettings = ['codex-auto-review', 'project-files', 'worktrees'];

test('browser workspace entries match the transport scope and declare callable operations separately', () => {
  const entries = bootPlan(() => null).map(({ entry }) => entry).filter(entry => entry.workspace);
  assert.deepEqual(entries.map(e => e.id).sort(), [...pairedSettings, ...localSettings].sort());
  for (const { id, local, operation: callable } of entries) {
    const access = local ? 'local' : 'paired';
    assert.equal(extensionRequest('PATCH', setting(id)).access, access, id);
    const call = extensionRequest('POST', operation(id));
    assert.equal(call.access, callable ? access : 'denied', id);
    if (callable) assert.deepEqual(call, { id, session: 't7', access });
  }
  assert.equal(extensionRequest('PATCH', setting('changes')).access, 'denied');
  assert.equal(extensionRequest('POST', operation('changes')).access, 'denied');
  assert.equal(extensionRequest('GET', '/extensions/related.mjs'), null);
  assert.equal(extensionRequest('GET', '/api/sessions'), null);
});

for (const ssh of [false, true]) test((ssh ? 'SSH' : 'phone') + ' pairs with an explicit settings and operation allowlist',
  { skip: ssh && process.platform === 'win32', timeout: 10000 }, async t => {
    const address = '127.0.0.1';
    const dir = ssh && await mkdtemp('/tmp/supera-ssh-');
    const socketPath = dir && join(dir, 'web');
    const calls = [];
    const upstream = createServer((req, res) => {
      calls.push([req.method, req.url, req.headers['x-supera-local']]);
      req.resume();
      res.writeHead(204).end();
    });
    if (ssh) upstream.listen(socketPath);
    else upstream.listen(0, address);
    await once(upstream, 'listening');
    t.after(async () => {
      upstream.closeAllConnections();
      await new Promise(resolve => upstream.close(resolve));
      if (dir) await rm(dir, { recursive: true, force: true });
    });
    const bridge = ssh ? await startSshBridge({ alias: 'Desk', socketPath, remotePort: 4317 }) :
      await startLan({ address, origin: 'http://' + address + ':' + upstream.address().port }, () => ip => ip === address);
    t.after(() => bridge.close());
    const { origin, hash } = new URL(bridge.url);
    const headers = { Origin: origin, 'Content-Type': 'application/json', 'X-SuperA-Local': '1' };
    async function check(method, path, expected) {
      const res = await fetch(origin + path, { method, headers, body: method === 'GET' ? undefined : '{}' });
      await res.text();
      assert.equal(res.status, expected, method + ' ' + path);
    }
    await check('POST', operation('approvals'), 403);
    const pair = await fetch(origin + '/_pair', { method: 'POST', headers: { Origin: origin }, body: hash.slice(6) });
    assert.equal(pair.status, 204);
    headers.Cookie = pair.headers.get('set-cookie').split(';')[0];
    for (const id of [...localSettings, 'changes', 'future-module', 'constructor', 'new-module-2']) {
      await check('PATCH', setting(id), 403);
      await check('POST', operation(id), 403);
    }
    for (const id of pairedSettings.filter(id => !pairedOperations.includes(id))) await check('POST', operation(id), 403);
    await check('POST', setting('related'), 403);
    await check('GET', operation('related'), 403);
    await check('POST', operation('related') + '/new-action', 403);
    await check('POST', '/api/extensions/new-action', 403);
    assert.deepEqual(calls, []);
    const allowed = [
      ...pairedSettings.map(id => ['PATCH', setting(id)]),
      ...pairedOperations.map(id => ['POST', operation(id)]),
      ['GET', '/extensions/related.mjs'],
    ];
    for (const [method, path] of allowed) await check(method, path, 204);
    assert.deepEqual(calls, allowed.map(([method, path]) => [method, path, undefined]));
  });

test('direct workspace checks the local header and extension setting before any native read',
  { skip: process.platform === 'win32' }, async t => {
    const home = await mkdtemp(join(tmpdir(), 'supera-access-'));
    const saved = process.env;
    let app, env;
    try {
      process.env = { HOME: home, PATH: home, SUPERA_HC: process.execPath, SUPERA_DSH: join(home, 'missing'),
        SUPERA_ROUTE_PROVIDER: 'http', SUPERA_ROUTE_ALTERNATES: '' };
      const { coreEnvironment, createSuperA } = await import('../server.mjs');
      const { HerdrClient } = await import('../src/native/herdr.mjs');
      const connect = t.mock.method(HerdrClient.prototype, 'connect', async () => assert.fail('Unexpected native access'));
      env = await coreEnvironment(home);
      app = await createSuperA({ home, defaultCwd: home, port: 0 });
      async function call(method, path, local) {
        return fetch(app.url + path, { method, body: '{"enabled":false}', headers: {
          Origin: app.url, 'Content-Type': 'application/json', ...(local && { 'X-SuperA-Local': '1' }),
        } });
      }
      for (const id of localSettings) {
        assert.equal((await call('PATCH', setting(id))).status, 403);
        const response = await call('PATCH', setting(id), true);
        assert.equal(response.status, 200);
        const settings = await response.json();
        assert.equal(settings[id], false);
        assert.deepEqual(Object.keys(settings).sort(), [...pairedSettings, ...localSettings].sort());
      }
      const blocked = await call('POST', operation('project-files'));
      assert.equal(blocked.status, 403);
      assert.match((await blocked.json()).error, /本机工作区/);
      const disabled = await call('POST', operation('project-files'), true);
      assert.equal(disabled.status, 403);
      assert.match((await disabled.json()).error, /开启此扩展/);
      assert.equal((await call('PATCH', setting('approvals'))).status, 200);
      assert.equal((await call('POST', operation('approvals'))).status, 403);
      assert.equal((await call('PATCH', setting('changes'), true)).status, 404);
      assert.equal((await call('POST', operation('changes'), true)).status, 404);
      assert.equal((await call('POST', operation('future-module'), true)).status, 404);
      assert.equal(connect.mock.callCount(), 0);
    } finally {
      process.env = saved;
      await app?.close();
      if (env) await rm(env.XDG_RUNTIME_DIR, { recursive: true, force: true });
      await rm(home, { recursive: true, force: true });
    }
  });
