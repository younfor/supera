import assert from 'node:assert/strict';
import { chmod, mkdtemp, readdir, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { addDevice, listDevices as cliList } from '../devices/ssh.mjs';
import { listDevices, validate } from '../src/workspace/ssh-devices.mjs';
import { connectionCommand } from '../public/extensions/devices.mjs';

const unix = { skip: process.platform === 'win32' };
async function fixture(t) {
  const home = await mkdtemp(join(tmpdir(), 'supera-devices-test-'));
  t.after(() => rm(home, { recursive: true, force: true }));
  return home;
}

test('desktop reads the same private registry as the CLI without creating files or exposing extra fields', unix, async t => {
  const home = await fixture(t);
  assert.equal(cliList, listDevices);
  assert.deepEqual(await listDevices(home), []);
  assert.deepEqual(await readdir(home), []);
  await addDevice('Studio', 4317, home);
  await addDevice('dev-box', 8888, home);
  const dir = join(home, 'ssh-devices');
  await writeFile(join(dir, 'studio.json'), JSON.stringify({ alias: 'Studio', port: 4317, token: 'ignored', command: 'ignored' }));
  await writeFile(join(dir, 'unknown.tmp'), 'ignored');
  assert.deepEqual(await listDevices(home), [{ alias: 'dev-box', port: 8888 }, { alias: 'Studio', port: 4317 }]);
});

test('registry rejects malformed or non-private records and links', unix, async t => {
  const home = await fixture(t);
  await addDevice('demo', 4317, home);
  const dir = join(home, 'ssh-devices'), file = join(dir, 'demo.json');
  const valid = '{"alias":"demo","port":4317}';
  for (const bad of ['null', '{', '{"alias":"demo"}', '{"alias":"other","port":4317}', valid.padEnd(513)]) {
    await writeFile(file, bad);
    await assert.rejects(listDevices(home));
  }
  await writeFile(file, valid);
  await chmod(file, 0o644);
  await assert.rejects(listDevices(home));
  await chmod(file, 0o600);
  await symlink(file, join(dir, 'link.json'));
  await assert.rejects(listDevices(home));
  await rm(join(dir, 'link.json'));
  await chmod(dir, 0o755);
  await assert.rejects(listDevices(home));
  await chmod(dir, 0o700);
  const other = await fixture(t);
  await symlink(dir, join(other, 'ssh-devices'));
  await assert.rejects(listDevices(other));
});

test('only fixed CLI syntax and validated aliases are offered for copying', () => {
  for (const alias of ['A-9.dev_1', 'a'.repeat(63)]) {
    for (const port of [1024, 65535]) {
      const device = { ...validate(alias, port), url: 'ignored', command: 'ignored' };
      assert.equal(connectionCommand(device), 'supera ssh connect ' + alias);
    }
  }
  for (const alias of [null, ['demo'], '', '--port', 'user@host', 'a:b', 'a;b', 'a b', 'demo\n', 'a'.repeat(64)]) {
    assert.throws(() => validate(alias, 4317));
    assert.equal(connectionCommand({ alias, port: 4317 }), null);
  }
  for (const port of [null, '4317', 1023, 65536, 4317.1]) {
    assert.throws(() => validate('demo', port));
    assert.equal(connectionCommand({ alias: 'demo', port }), null);
  }
  assert.equal(connectionCommand({ alias: 'demo' }), null);
});

test('device inventory requires a local request, never touches terminals and hides registry errors', unix, async t => {
  const { coreEnvironment, createSuperA } = await import('../server.mjs');
  const { HerdrClient } = await import('../src/native/herdr.mjs');
  const connect = t.mock.method(HerdrClient.prototype, 'connect', async () => { throw new Error('Unexpected terminal access'); });
  const home = await mkdtemp(join(tmpdir(), 'supera-devices-api-'));
  const saved = process.env;
  let app, env;
  try {
    process.env = { HOME: home, PATH: home, SUPERA_HC: process.execPath, SUPERA_ROUTE_PROVIDER: 'http', SUPERA_ROUTE_ALTERNATES: '' };
    env = await coreEnvironment(home);
    app = await createSuperA({ home, defaultCwd: home, port: 0 });
    const read = async (status, headers = { 'X-SuperA-Local': '1' }) => {
      const result = await fetch(app.url + '/api/devices', { headers });
      assert.equal(result.status, status);
      assert.equal(result.headers.get('cache-control'), 'no-store');
      return result.json();
    };
    assert.deepEqual(await read(200), { devices: [] });
    await addDevice('Studio', 4317, home);
    await read(403, {});
    await read(403, { 'X-SuperA-Local': '0' });
    assert.deepEqual(await read(200), { devices: [{ alias: 'Studio', port: 4317 }] });
    await chmod(join(home, 'ssh-devices', 'studio.json'), 0o644);
    const failure = JSON.stringify(await read(503));
    assert.ok(!failure.includes(home));
    assert.doesNotMatch(failure, /studio|ssh-devices/i);
    assert.equal(connect.mock.callCount(), 0);
  } finally {
    process.env = saved;
    await app?.close();
    if (env) await rm(env.XDG_RUNTIME_DIR, { recursive: true, force: true });
    await rm(home, { recursive: true, force: true });
  }
});
