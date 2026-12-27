import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PassThrough } from 'node:stream';
import { once } from 'node:events';
import { mkdtemp, rm, symlink, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { initialWorkspace, lanChoices, runDesktop } from '../mac/desktop.mjs';

test('the Mac default is a dedicated folder, never the entire home or an implicit symlink', async t => {
  const home = await mkdtemp(join(tmpdir(), 'supera-workspace-'));
  t.after(() => rm(home, { recursive: true, force: true }));
  const dir = join(home, 'SuperA Workspace');
  assert.equal(await initialWorkspace(home, '/chosen/repo'), '/chosen/repo');
  await assert.rejects(stat(dir), { code: 'ENOENT' });
  assert.equal(await initialWorkspace(home), dir);
  assert.equal((await stat(dir)).mode & 0o777, 0o700);
  assert.equal(await initialWorkspace(home), dir);
  await rm(dir, { recursive: true });
  await symlink(home, dir);
  await assert.rejects(initialWorkspace(home), /Unsafe/);
});

const local = { address: '192.168.44.9', family: 'IPv4', internal: false };
const interfaces = () => ({
  en4: [local, { ...local, address: '8.8.8.8' }],
  en0: [{ ...local, address: '10.1.1.1' }, { ...local, address: '::1', family: 'IPv6' }],
  en2: [{ ...local, address: '172.16.4.2', internal: true }],
  utun1: [{ ...local, address: '10.2.3.4' }],
});

test('Mac network picker skips loopback, VPN and non-private addresses', () => {
  assert.deepEqual(lanChoices(interfaces()), [
    { name: 'en0', address: '10.1.1.1' }, { name: 'en4', address: local.address },
  ]);
});

test('only explicit Mac input starts a share, pairing consumes the QR and quitting disconnects', async () => {
  const input = new PassThrough();
  const events = [];
  const calls = [];
  const origin = 'http://127.0.0.1:43180';
  let paired = false;
  const done = runDesktop({
    app: { url: origin, close: () => calls.push('exit') }, input, interfaces,
    emit(event) { events.push(event); input.emit('event', event); },
    async connect(options) {
      calls.push(options);
      return { url: 'http://' + local.address + ':8000/#pair=test', expiresAt: Date.now() + 10000,
        paired: () => paired, close: () => calls.push('revoke') };
    },
  });
  async function command(action, address) {
    const event = once(input, 'event');
    input.write(JSON.stringify({ action, address }) + '\n');
    return (await event)[0];
  }
  assert.deepEqual(events, [{ type: 'ready', url: origin }]);
  assert.equal((await command('list')).type, 'choices');
  assert.equal((await command('start', '10.2.3.4')).type, 'error');
  assert.deepEqual(calls, []);
  assert.match((await command('start', local.address)).url, /#pair=/);
  paired = true;
  const status = await command('list');
  assert.equal(status.type, 'paired');
  // The address stays available so it can be copied after pairing.
  assert.match(status.url, /#pair=/);
  assert.equal((await command('stop')).type, 'off');
  paired = false;
  await command('start', local.address);
  input.end();
  await done;
  const options = { origin, address: local.address };
  assert.deepEqual(calls, [options, 'revoke', options, 'revoke', 'exit']);
});

test('Mac distinguishes the string VPN flag, advertises the tunnel and revokes on password changes', async () => {
  const input = new PassThrough();
  const grant = new AbortController();
  let verifier = null;
  const closed = [];
  const done = runDesktop({
    input, interfaces, app: { url: 'http://127.0.0.1:43180', close() {} },
    emit: event => input.emit('event', event),
    readAndroid: async () => null,
    password: async () => verifier,
    async connect({ address, password }) {
      assert.equal(password, verifier ?? undefined);
      return { url: 'http://' + address + ':47632/', paired: () => false,
        expiresAt: Date.now() + 60000, close: () => closed.push(address) };
    },
  });
  async function command(message) {
    const event = once(input, 'event');
    input.write(JSON.stringify(message) + '\n');
    return (await event)[0];
  }
  try {
    assert.equal((await command({ action: 'start', address: local.address, vpn: '0' })).type, 'qr');
    await command({ action: 'stop' });
    assert.equal((await command({ action: 'start', vpn: '1' })).type, 'error');
    // Quiet auto-start skips errors when no password is configured yet.
    input.write(JSON.stringify({ action: 'start', vpn: '1', auto: '1' }) + '\n');
    assert.equal((await command({ action: 'list' })).type, 'choices');
    verifier = { signal: grant.signal };
    const status = await command({ action: 'start', vpn: '1', auto: '1' });
    assert.equal(status.type, 'paired');
    assert.equal(status.vpn, true);
    assert.equal(status.url, 'http://10.2.3.4:47632/');
    assert.deepEqual(await command({ action: 'list' }), status);
    grant.abort();
    assert.deepEqual(closed, [local.address, '10.2.3.4']);
    assert.equal((await command({ action: 'list' })).type, 'choices');
  } finally {
    input.end();
    await done;
  }
});

test('Mac offers a download-only QR separately from pairing and revokes on close', async () => {
  const input = new PassThrough();
  const manifest = { versionName: '0.2.0', size: 420000, sha256: 'b'.repeat(64) };
  const bundle = { manifest, serve: assert.fail };
  let reads = 0;
  const calls = [];
  const create = name => async options => {
    assert.equal(options.android, bundle);
    assert.equal(options.address, local.address);
    assert.equal('origin' in options, name === 'pair');
    calls.push(name);
    return { url: 'http://' + local.address + ':8000/' + name, expiresAt: Date.now() + 90000,
      close: () => calls.push('stop ' + name), paired: () => false };
  };
  const done = runDesktop({
    input, interfaces, app: { url: 'http://127.0.0.1:43180', close() {} },
    emit: event => input.emit('event', event),
    readAndroid: async () => { reads++; return bundle; },
    download: create('apk'), connect: create('pair'),
  });
  async function command(action, address) {
    const event = once(input, 'event');
    input.write(JSON.stringify({ action, address }) + '\n');
    return (await event)[0];
  }
  try {
    assert.equal(reads, 0);
    assert.equal((await command('list')).android, manifest);
    assert.equal((await command('download', '127.0.0.1')).type, 'error');
    const qr = await command('download', local.address);
    assert.equal(qr.type, 'download');
    assert.ok(qr.url.endsWith('/apk'));
    assert.equal(qr.android, manifest);
    assert.deepEqual(await command('list'), qr);
    assert.equal((await command('stop')).type, 'off');
    assert.equal((await command('start', local.address)).type, 'qr');
    await command('stop');
    await command('download', local.address);
    assert.equal(reads, 1);
  } finally {
    input.end();
    await done;
  }
  assert.deepEqual(calls, ['apk','stop apk','pair','stop pair','apk','stop apk']);
});

test('Missing Android companion cannot open a workspace as a substitute', async () => {
  const input = new PassThrough();
  const events = [];
  const done = runDesktop({
    input, interfaces, app: { url: 'http://127.0.0.1:43180', close() {} },
    emit: event => events.push(event.type), readAndroid: async () => null,
    download: assert.fail, connect: assert.fail,
  });
  input.end(JSON.stringify({action: 'download', address: local.address}) + '\n');
  await done;
  assert.deepEqual(events, ['ready', 'error']);
});
