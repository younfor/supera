import assert from 'node:assert/strict';
import { EventEmitter, once } from 'node:events';
import { chmod, lstat, mkdtemp, readdir, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { createServer as socketServer } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { PassThrough } from 'node:stream';
import { test } from 'node:test';
import { WebSocket, WebSocketServer } from 'ws';
import { addDevice, listDevices, connectDevice, removeDevice, ssh } from '../devices/ssh.mjs';
import { startSshBridge } from '../mac/lan.mjs';

const unix = { skip: process.platform === 'win32', timeout: 20_000 };

async function fixture(t) {
  const home = await mkdtemp(join(tmpdir(), 'supera-test-'));
  t.after(() => rm(home, { recursive: true, force: true }));
  return home;
}

test('device management is offline, stores no credentials, and requires a TTY to connect', unix, async t => {
  const home = await fixture(t);
  const args = [];
  let text = '';
  const run = (...command) => ssh({ home, args: command, input: {}, output: { write: v => { text += v; } },
    launch(...call) { args.push(call); } });
  for (const command of [[], ['--help'], ['list'], ['add', 'Studio'], ['add', 'dev.box', '--port', '7722'], ['list']]) {
    assert.equal(await run(...command), 0);
  }
  assert.deepEqual(args, []);
  assert.match(text, /Studio\s+127.0.0.1:4317/);
  assert.deepEqual(await listDevices(home), [{ alias: 'dev.box', port: 7722 }, { alias: 'Studio', port: 4317 }]);
  const dir = join(home, 'ssh-devices'), name = join(dir, 'studio.json');
  assert.deepEqual(JSON.parse(await readFile(name)), { alias: 'Studio', port: 4317 });
  assert.equal((await lstat(dir)).mode & 0o777, 0o700);
  assert.equal((await lstat(name)).mode & 0o777, 0o600);
  for (const command of [['add', 'STUDIO'], ['connect', 'Studio'], ['connect', 'dev.box', '--port', '2'],
    ['add', 'a', '--port', '0'], ['add', 'a', '--port', '70000'], ['add', 'a', '--port', '22'],
    ['add', 'a', '--port', '4317x'], ['remove', '../files']]) assert.equal(await run(...command), 1);
  assert.match(text, /交互式终端/);
  assert.doesNotMatch(text, /#pair=/);
  assert.equal(await run('remove', 'studio'), 0);
  assert.deepEqual(await listDevices(home), [{ alias: 'dev.box', port: 7722 }]);
  assert.deepEqual(args, []);
});

test('unsafe aliases, links, corrupt or public device records cannot start a transport', unix, async t => {
  const home = await fixture(t);
  let launches = 0;
  const opts = { home, launch() { launches++; } };
  for (const name of ['-oProxyCommand=x', 'test@host', '..', 'a/b', 'a b', 'a\n', 'ab;foo', 'ab\0', 'ssh://foo']) {
    await assert.rejects(addDevice(name, 4317, home));
    await assert.rejects(connectDevice(name, opts));
  }
  await addDevice('demo', 4317, home);
  const dir = join(home, 'ssh-devices');
  await symlink(join(dir, 'demo.json'), join(dir, 'link.json'));
  await assert.rejects(connectDevice('link', opts));
  await chmod(join(dir, 'demo.json'), 0o644);
  await assert.rejects(connectDevice('demo', opts));
  for (const record of [{ alias: '-F', port: 4317 }, { alias: 'other', port: 4317 }, { alias: 'bad', port: '4317:bad' }]) {
    await writeFile(join(dir, 'bad.json'), JSON.stringify(record), { mode: 0o600 });
    await assert.rejects(connectDevice('bad', opts));
  }
  await chmod(dir, 0o755);
  await assert.rejects(addDevice('private', 4317, home));
  assert.equal(launches, 0);
});

// Only the OpenSSH subprocess is mocked. All browser requests, pairing,
// private Unix sockets, terminal frames and teardown use the real transports.
function transport(t, mode = 'ok') {
  const calls = [], requests = [];
  const control = socketServer();
  const web = createServer((req, res) => {
    requests.push(req);
    if (mode === 'offline') return req.socket.destroy();
    if (mode === 'redirect') return res.writeHead(302, { Location: '/other' }).end();
    if (req.url === '/') {
      res.writeHead(200, { 'Content-Type': 'text/html',
        'Content-Security-Policy': "default-src 'none'; connect-src 'self' ws://" + req.headers.host + ';',
        'Set-Cookie': 'upstream=forbidden' });
      return res.end('<html><head><title>SuperA</title><script src="/app.mjs"></script></head></html>');
    }
    res.end('test workspace');
  });
  const ws = new WebSocketServer({ server: web });
  ws.on('connection', (peer, req) => {
    requests.push(req);
    peer.on('error', () => {});
    peer.send('terminal ready');
  });
  const shutdown = () => {
    for (const peer of ws.clients) peer.terminate();
    ws.close();
    web.closeAllConnections();
    web.close();
    control.close();
  };
  t.after(shutdown);
  function launch(file, args, opts) {
    const child = new EventEmitter();
    child.pid = 1000;
    child.kill = signal => {
      if (child.signalCode || child.exitCode != null) return;
      child.signalCode = signal;
      if (args.includes('-M')) shutdown();
      child.emit('exit', null, signal);
    };
    const exit = code => {
      child.exitCode = code;
      child.emit('exit', code);
    };
    calls.push({ file, args, opts, child });
    if (args.includes('-M')) {
      if (mode === 'reject') queueMicrotask(() => exit(255));
      else if (mode !== 'stall') control.listen(args[args.indexOf('-S') + 1]);
    } else if (mode !== 'pending-forward') {
      const path = args[args.indexOf('-L') + 1].split(':')[0];
      web.listen(path, () => exit(0));
    }
    return child;
  }
  return { launch, calls, requests, offline(value) { mode = value ? 'offline' : 'ok'; } };
}

test('isolated OpenSSH master, one private forward, authenticated HTTP and terminal close together', unix, async t => {
  const home = await fixture(t);
  await addDevice('Desk', 5522, home);
  const { launch, calls, requests } = transport(t);
  const bridge = await connectDevice('desk', { home, launch });
  t.after(() => bridge.close());
  const [master, forward] = calls;
  assert.equal(calls.length, 2);
  assert.equal(master.file, '/usr/bin/ssh');
  assert.deepEqual(master.opts, { shell: false, stdio: 'ignore' });
  for (const option of ['-N', '-M', '-T', '-oClearAllForwardings=yes', '-oBatchMode=yes', '-oStrictHostKeyChecking=yes',
    '-oControlPersist=no', '-oRemoteCommand=none', '-oPermitLocalCommand=no', '-oForwardAgent=no', '-oTunnel=no']) {
    assert.ok(master.args.includes(option), option);
  }
  assert.deepEqual(master.args.slice(-2), ['--', 'Desk']);
  const control = master.args[master.args.indexOf('-S') + 1];
  const temp = dirname(control);
  assert.equal((await lstat(temp)).mode & 0o777, 0o700);
  assert.deepEqual(forward.args, ['-F', '/dev/null', '-S', control, '-O', 'forward', '-L',
    join(temp, 'web') + ':127.0.0.1:5522', '--', 'Desk']);
  const { origin, hostname, host, hash } = new URL(bridge.url);
  assert.equal(hostname, '127.0.0.1');
  assert.equal(bridge.paired(), false);
  const pair = () => fetch(origin + '/_pair', { method: 'POST', headers: { origin }, body: hash.slice(6) });
  assert.equal((await fetch(origin + '/api/sessions')).status, 403);
  const login = await pair();
  assert.equal(login.status, 204);
  const cookie = login.headers.get('set-cookie').split(';')[0];
  assert.equal((await pair()).status, 403);
  assert.equal(bridge.paired(), true);
  assert.equal((await fetch(origin + '/_desktop/proof', { headers: { cookie } })).status, 403);
  assert.equal((await fetch(origin + '/api/sessions', { headers: { origin: 'http://127.0.0.1:9', cookie } })).status, 403);
  assert.equal(requests.length, 1);
  const page = await fetch(origin, { headers: { cookie } });
  const markup = await page.text();
  assert.match(markup, /_phone\.mjs" data-supera-ssh="Desk"/);
  assert.match(markup, /<title>SSH · Desk · SuperA<\/title>/);
  assert.equal(page.headers.get('content-security-policy'), "default-src 'none'; connect-src 'self' ws://" + host + ';');
  assert.equal(page.headers.get('set-cookie'), null);
  await removeDevice('Desk', home);
  const terminal = new WebSocket('ws://' + host + '/terminal', { origin, headers: { cookie } });
  assert.equal(String((await once(terminal, 'message'))[0]), 'terminal ready');
  assert.equal(requests.length, 3);
  for (const req of requests.slice(1)) {
    assert.equal(req.headers.host, '127.0.0.1:5522');
    assert.equal(req.headers.origin, 'http://127.0.0.1:5522');
    assert.equal(req.headers.cookie, undefined);
  }
  const ended = once(terminal, 'close');
  master.child.kill('SIGTERM');
  await Promise.all([bridge.closed, ended]);
  assert.deepEqual(await bridge.close(), { reason: 'lost', cleanupFailed: false });
  assert.equal(bridge.paired(), false);
  await assert.rejects(readdir(temp), { code: 'ENOENT' });
});

test('no login fallback, unauthenticated proxy, redirect or abandoned socket on failure', unix, async t => {
  const home = await fixture(t);
  await addDevice('work', 4317, home);
  for (const mode of ['reject', 'redirect', 'stall']) {
    const { launch, calls, requests } = transport(t, mode);
    const stop = new AbortController();
    const opened = connectDevice('work', { home, signal: stop.signal, launch: (...args) => {
      const p = launch(...args);
      if (mode === 'stall') queueMicrotask(() => stop.abort());
      return p;
    } });
    await assert.rejects(opened);
    assert.equal(calls.length, mode === 'redirect' ? 2 : 1);
    assert.equal(requests.length, mode === 'redirect' ? 1 : 0);
    const master = calls[0];
    const temp = dirname(master.args[master.args.indexOf('-S') + 1]);
    await assert.rejects(readdir(temp), { code: 'ENOENT' });
  }
  await assert.rejects(startSshBridge({ alias: '<script>', socketPath: '/tmp/supera-ssh-123456/web', remotePort: 4317 }));
  await assert.rejects(startSshBridge({ alias: 'work', socketPath: '/tmp/test', remotePort: 4317 }));
  await assert.rejects(startSshBridge({ alias: 'work', socketPath: '/tmp/supera-ssh-123456/web', remotePort: '4317' }));
});

test('TTY invitation is cleared and Enter revokes only its own connection', unix, async t => {
  const home = await fixture(t);
  await addDevice('tablet', 4317, home);
  const { launch, calls } = transport(t);
  const input = new PassThrough();
  input.isTTY = true;
  let screen = '';
  const output = { isTTY: true, write(text) {
    screen += text;
    if (text.includes('#pair=')) setImmediate(() => input.write('\n'));
  } };
  assert.equal(await ssh({ args: ['connect', 'tablet'], home, input, output, launch }), 0);
  assert.match(screen, /\x1b\[\?1049h[\s\S]*#pair=/);
  assert.match(screen, /\x1b\[\?1049lSSH 已断开/);
  assert.equal(calls[0].child.signalCode, 'SIGTERM');
  assert.equal((await listDevices(home)).length, 1);
});

test('two simultaneous devices keep separate origins, credentials and cancellation', unix, async t => {
  const home = await fixture(t);
  const stop = new AbortController();
  const connect = async (alias, signal) => {
    await addDevice(alias, 4317, home);
    const { launch } = transport(t);
    const connection = await connectDevice(alias, { home, launch, signal });
    t.after(() => connection.close());
    const { origin, hash } = new URL(connection.url);
    const login = await fetch(origin + '/_pair', { method: 'POST', headers: { origin }, body: hash.slice(6) });
    return { connection, origin, cookie: login.headers.get('set-cookie').split(';')[0] };
  };
  const [first, second] = await Promise.all([connect('first', stop.signal), connect('second')]);
  assert.notEqual(first.origin, second.origin);
  const url = second.origin + '/api/sessions';
  assert.equal((await fetch(url, { headers: { cookie: first.cookie } })).status, 403);
  stop.abort();
  assert.deepEqual(await first.connection.closed, { reason: 'manual', cleanupFailed: false });
  assert.equal(first.connection.paired(), false);
  assert.equal(second.connection.paired(), true);
  assert.equal((await fetch(url, { headers: { cookie: second.cookie } })).status, 200);
});

test('an unavailable remote workspace blocks reconnect until its landing page is back', unix, async t => {
  const home = await fixture(t);
  await addDevice('studio', 4317, home);
  const { launch, offline, requests } = transport(t);
  const bridge = await connectDevice('studio', { home, launch });
  t.after(() => bridge.close());
  const { origin, hash } = new URL(bridge.url);
  const response = await fetch(origin + '/_pair', { method: 'POST', headers: { origin }, body: hash.slice(6) });
  const cookie = response.headers.get('set-cookie').split(';')[0];
  const read = path => fetch(origin + path, { headers: { cookie, 'Accept-Language': 'en' } });
  const watch = async () => {
    const stream = await read('/_connection');
    assert.equal(stream.status, 200);
    const reader = stream.body.getReader();
    assert.equal(new TextDecoder().decode((await reader.read()).value), 'data: paired\n\n');
    return reader;
  };
  const stream = await watch();
  offline(true);
  assert.equal((await read('/api/sessions')).status, 502);
  assert.equal(new TextDecoder().decode((await stream.read()).value), 'data: unavailable\n\n');
  assert.equal((await stream.read()).done, true);
  assert.equal(bridge.paired(), true);
  assert.equal((await read('/_connection')).status, 503);
  const offlinePage = await read('/');
  assert.equal(offlinePage.status, 502);
  assert.match(await offlinePage.text(), /SuperA is running on studio[\s\S]+Try again/);
  offline(false);
  const restored = await watch();
  await restored.cancel();
  assert.equal((await read('/api/sessions')).status, 200);
  assert.ok(requests.every(req => req.method === 'GET' && !req.headers.cookie));
  assert.deepEqual(requests.filter(req => req.url !== '/').map(req => req.url), ['/api/sessions', '/api/sessions']);
});

test('an interrupted second SSH process cannot prevent master and temporary directory cleanup', unix, async t => {
  const home = await fixture(t);
  await addDevice('studio', 4317, home);
  const { launch, calls } = transport(t, 'pending-forward');
  const signal = new AbortController();
  const attempts = [];
  const connection = connectDevice('studio', { home, signal: signal.signal, launch(...args) {
    const process = launch(...args);
    if (calls.length === 2) {
      process.kill = name => { attempts.push(name); throw new Error('mock process failure'); };
      queueMicrotask(() => signal.abort());
    }
    return process;
  } });
  await assert.rejects(connection, /未能完整清理/);
  assert.deepEqual(attempts, ['SIGTERM', 'SIGKILL']);
  const [master] = calls;
  assert.equal(master.child.signalCode, 'SIGTERM');
  const temp = dirname(master.args[master.args.indexOf('-S') + 1]);
  await assert.rejects(readdir(temp), { code: 'ENOENT' });
});

test('unexpected SSH disconnects have a distinct status and localized reconnect command', unix, async t => {
  const home = await fixture(t);
  await addDevice('studio', 4317, home);
  for (const english of [false, true]) {
    const { launch, calls } = transport(t);
    const input = new PassThrough();
    input.isTTY = true;
    let screen = '';
    const output = { isTTY: true, write(text) {
      screen += text;
      if (text.includes('#pair=')) setImmediate(() => calls[0].child.kill('SIGTERM'));
    } };
    assert.equal(await ssh({ args: ['connect', 'studio'], home, input, output, launch, english }), 1);
    const restored = screen.split('\x1b[?1049l').at(-1);
    assert.match(restored, english ? /SSH connection lost/ : /SSH 连接意外中断/);
    assert.match(restored, /supera ssh connect studio/);
    assert.doesNotMatch(restored, /#pair=/);
  }
});
