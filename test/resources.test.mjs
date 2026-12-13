import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { resourceSnapshot } from '../src/resources.mjs';
import { resourceValues } from '../public/extensions/resources.mjs';
import { startLan, startSshBridge } from '../mac/lan.mjs';

const MiB = 1024 ** 2;
const system = {
  cpus: () => Array(8).fill({ model: 'private model', times: { user: 123 } }),
  loadavg: () => [0, 2.34, 10.203],
  totalmem: () => 32000 * MiB,
  freemem: () => 0,
};
const service = {
  platform: 'linux', pid: 567, env: { HOME: '/private' },
  memoryUsage: () => ({ rss: 73 * MiB, heapUsed: 12.5 * MiB, external: 123 }),
  uptime: () => 3661.8,
};

test('one sample reads only aggregate system counters and a single service memory report', () => {
  let reads = 0;
  const sample = resourceSnapshot(system, { ...service, memoryUsage() { reads++; return service.memoryUsage(); } });
  assert.equal(reads, 1);
  assert.deepEqual(sample, {
    system: { logicalCores: 8, loadAverage: [0, 2.34, 10.203], totalBytes: 32000 * MiB, freeBytes: 0 },
    service: { rssBytes: 73 * MiB, heapUsedBytes: 12.5 * MiB, uptimeSeconds: 3661 },
  });
  assert.deepEqual(resourceValues(sample), {
    cores: 8, load: ['0.00', '2.34', '10.20'], total: '31.3 GiB', free: '0 B',
    rss: '73 MiB', heap: '12.5 MiB', uptime: '1h 1m',
  });
});

test('unavailable CPU metrics are distinct from zero load and a new service', () => {
  const sample = resourceSnapshot({ ...system, cpus: () => [], loadavg() { assert.fail('Unsupported on Windows'); } },
    { ...service, platform: 'win32', uptime: () => 0.2 });
  const values = resourceValues(sample);
  assert.equal(values.cores, null);
  assert.equal(values.load, null);
  assert.equal(values.uptime, '0s');
  for (const [uptimeSeconds, expected] of [[12, '12s'], [60, '1m 0s'], [3600, '1h 0m'], [90000, '1d 1h']]) {
    sample.service.uptimeSeconds = uptimeSeconds;
    assert.equal(resourceValues(sample).uptime, expected);
  }
});

test('malformed or inconsistent samples cannot be presented as real measurements', () => {
  for (const change of [
    s => { s.system.totalBytes = 0; }, s => { s.system.freeBytes = s.system.totalBytes + 1; },
    s => { s.system.loadAverage = [1, 2]; }, s => { s.system.loadAverage[1] = '2'; },
    s => { s.system.loadAverage[0] = Infinity; }, s => { s.system.logicalCores = -1; },
    s => { s.service.heapUsedBytes = -1; }, s => { s.service.rssBytes = 'private'; },
    s => { s.service.uptimeSeconds = 1.1; },
  ]) {
    const sample = resourceSnapshot(system, service);
    change(sample);
    assert.throws(() => resourceValues(sample));
  }
});

test('local resource API rejects unmarked requests and never connects to terminal services',
  { skip: process.platform === 'win32' }, async t => {
    const home = await mkdtemp(join(tmpdir(), 'supera-resources-'));
    const saved = process.env;
    let app, env;
    try {
      process.env = {
        HOME: home, PATH: home, SUPERA_HC: process.execPath, SUPERA_DSH: join(home, 'missing'),
        SUPERA_ROUTE_PROVIDER: 'http', SUPERA_ROUTE_ALTERNATES: '',
      };
      const { coreEnvironment, createSuperA } = await import('../server.mjs');
      const { HerdrClient } = await import('../src/native/herdr.mjs');
      const connect = t.mock.method(HerdrClient.prototype, 'connect', async () => { throw Error('Unexpected terminal access'); });
      env = await coreEnvironment(home);
      app = await createSuperA({ home, defaultCwd: home, port: 0 });
      const endpoint = app.url + '/api/resources';
      for (const headers of [{}, { 'X-SuperA-Local': '0' }]) {
        assert.equal((await fetch(endpoint, { headers })).status, 403);
      }
      const response = await fetch(endpoint, { headers: { 'X-SuperA-Local': '1' } });
      assert.equal(response.status, 200);
      assert.equal(response.headers.get('cache-control'), 'no-store');
      const data = await response.json();
      assert.deepEqual(Object.keys(data).sort(), ['service', 'system']);
      assert.ok(data.service.rssBytes > 0);
      assert.ok(data.service.uptimeSeconds <= process.uptime());
      assert.doesNotThrow(() => resourceValues(data));
      assert.equal(connect.mock.callCount(), 0);
    } finally {
      process.env = saved;
      await app?.close();
      if (env) await rm(env.XDG_RUNTIME_DIR, { recursive: true, force: true });
      await rm(home, { recursive: true, force: true });
    }
  });

for (const ssh of [false, true]) test((ssh ? 'SSH' : 'phone') + ' bridge never forwards a paired resource request',
  { skip: ssh && process.platform === 'win32', timeout: 5000 }, async t => {
    const address = '127.0.0.1';
    const directory = ssh && await mkdtemp('/tmp/supera-ssh-');
    const socketPath = directory && join(directory, 'web');
    let forwarded = 0;
    const upstream = createServer((_, res) => { forwarded++; res.end(); });
    if (ssh) upstream.listen(socketPath);
    else upstream.listen(0, address);
    await once(upstream, 'listening');
    t.after(async () => {
      upstream.closeAllConnections();
      await new Promise(resolve => upstream.close(resolve));
      if (directory) await rm(directory, { recursive: true, force: true });
    });
    const bridge = ssh ? await startSshBridge({ alias: 'fixture', socketPath, remotePort: 4317 }) :
      await startLan({ address, origin: 'http://' + address + ':' + upstream.address().port }, () => ip => ip === address);
    t.after(() => bridge.close());
    const { origin, hash } = new URL(bridge.url);
    const paired = await fetch(origin + '/_pair', { method: 'POST', headers: { Origin: origin }, body: hash.slice(6) });
    assert.equal(paired.status, 204);
    const cookie = paired.headers.get('set-cookie').split(';')[0];
    const res = await fetch(origin + '/api/resources?refresh=1', { headers: { Cookie: cookie, 'X-SuperA-Local': '1' } });
    assert.equal(res.status, 403);
    assert.equal(forwarded, 0);
  });
