import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { createServer, request } from 'node:http';
import { createConnection } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { readAndroid, startAndroidDownload } from '../mac/android.mjs';
import { startLan } from '../mac/lan.mjs';

const address = '127.0.0.1';
const local = host => peer => host === address && host === peer;
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const bytes = Buffer.from([80, 75, 3, 4, 0, 255, 24, 10]);
const manifest = { versionCode: 2, versionName: '0.2.0', size: bytes.length, sha256: hash(bytes), signer: hash('cert') };

async function fixture(t) {
  const dir = await mkdtemp(join(tmpdir(), 'supera-apk-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const apk = join(dir, 'SuperA.apk');
  const json = join(dir, 'manifest.json');
  await writeFile(apk, bytes);
  await writeFile(json, JSON.stringify(manifest));
  const android = await readAndroid(dir);
  assert.deepEqual(android?.manifest, manifest);
  return { dir, apk, json, android };
}

async function call(url, path = url.pathname, { method = 'GET', headers = {}, body } = {}) {
  // Pass the raw target so dot segments and encoded paths aren't normalized by the client.
  const req = request({ hostname: url.hostname, port: url.port, path, method, headers, agent: false });
  req.end(body);
  const [res] = await once(req, 'response');
  const data = [];
  for await (const chunk of res) data.push(chunk);
  return { status: res.statusCode, headers: res.headers, body: Buffer.concat(data) };
}

async function forbidden(url, path) {
  for (const other of ['/?x', path + '?extra', path + '/', '/./' + path.slice(1), path.replace('SuperA', '%53uperA').replace('manifest', '%6danifest')]) {
    assert.equal((await call(url, other)).status, 403, other);
  }
  for (const headers of [{ Origin: 'null' }, { Origin: 'https://unrelated.test' }, { Host: 'localhost:' + url.port },
    { Referer: 'https://unrelated.test/' }, { 'Sec-Fetch-Site': 'cross-site' }]) {
    assert.equal((await call(url, path, { headers })).status, 403);
  }
  for (const method of ['HEAD', 'POST', 'PATCH', 'OPTIONS']) {
    assert.equal((await call(url, path, { method, headers: { Origin: url.origin } })).status, 403);
  }
}

function checkPackage(response) {
  assert.equal(response.status, 200);
  assert.deepEqual(response.body, bytes);
  assert.equal(response.headers['content-length'], String(bytes.length));
  assert.equal(response.headers['content-type'], 'application/vnd.android.package-archive');
  assert.equal(response.headers['content-disposition'], 'attachment; filename="SuperA.apk"');
  assert.equal(response.headers['cache-control'], 'no-store');
  assert.equal(response.headers['referrer-policy'], 'no-referrer');
  assert.equal(response.headers['cross-origin-resource-policy'], 'same-origin');
  assert.equal(response.headers['set-cookie'] ?? response.headers['access-control-allow-origin'], undefined);
}

test('only a complete, bounded bundle with exact size and digest can be shared', async t => {
  const { dir, apk, json } = await fixture(t);
  assert.equal(await readAndroid(join(dir, 'missing')), null);
  for (const bad of [
    { versionCode: '2' }, { versionCode: 0 }, { versionCode: 1.1 }, { versionName: '../bad' },
    { size: -1 }, { size: bytes.length + 1 }, { size: bytes.length - 1 }, { size: String(bytes.length) },
    { sha256: hash('bad') }, { sha256: manifest.sha256.toUpperCase() }, { signer: 'a'.repeat(63) },
    { signer: manifest.signer.toUpperCase() }, { signer: undefined }, { debug: 'private' },
  ]) {
    await writeFile(json, JSON.stringify({ ...manifest, ...bad }));
    assert.equal(await readAndroid(dir), null);
  }
  await writeFile(json, '{"');
  assert.equal(await readAndroid(dir), null);
  await writeFile(json, JSON.stringify(manifest) + ' '.repeat(4096));
  assert.equal(await readAndroid(dir), null);
  for (const size of [8 * 1024 * 1024, 8 * 1024 * 1024 + 1]) {
    const contents = Buffer.alloc(size);
    await writeFile(apk, contents);
    await writeFile(json, JSON.stringify({ ...manifest, size, sha256: hash(contents) }));
    assert.equal(Boolean(await readAndroid(dir)), size === 8 * 1024 * 1024);
  }
  await rm(apk);
  assert.equal(await readAndroid(dir), null);
  if (process.platform !== 'win32') {
    await writeFile(json, JSON.stringify(manifest));
    await writeFile(join(dir, 'other'), bytes);
    await symlink('other', apk);
    assert.equal(await readAndroid(dir), null);
  }
});

test('a derived URL serves updates only before pairing and never reaches the workspace', async t => {
  const { android, apk } = await fixture(t);
  await writeFile(apk, 'replaced');
  let forwarded = 0;
  const app = createServer((req, res) => { forwarded++; res.end('workspace'); });
  app.listen(0, address);
  await once(app, 'listening');
  t.after(() => app.close());
  const origin = 'http://' + address + ':' + app.address().port;
  const lan = await startLan({ origin, address, android }, local);
  t.after(lan.close);
  const url = new URL(lan.url);
  assert.match(lan.url, /^http:\/\/127\.0\.0\.1:\d+\/#pair=[\w-]{43}$/);
  const code = url.hash.slice(6);
  const prefix = '/_android/' + hash('supera-android-v1:' + code) + '/';
  const json = prefix + 'manifest.json';
  const packagePath = prefix + 'SuperA.apk';
  const metadata = await call(url, json);
  assert.equal(metadata.status, 200);
  assert.deepEqual(JSON.parse(metadata.body), manifest);
  assert.ok(!metadata.body.includes(code));
  assert.equal(metadata.headers['set-cookie'], undefined);
  checkPackage(await call(url, packagePath, { headers: { Origin: url.origin } }));
  assert.equal(lan.paired(), false);
  await forbidden(url, json);
  await forbidden(url, packagePath);
  for (const path of [prefix, prefix + 'other', '/_android/' + code + '/SuperA.apk',
    '/_android/' + hash(code) + '/manifest.json', '/api/sessions']) {
    assert.equal((await call(url, path)).status, 403);
  }
  const pair = await call(url, '/_pair', {
    method: 'POST', headers: { Origin: url.origin, 'Content-Type': 'text/plain', 'Content-Length': 43 }, body: code,
  });
  assert.equal(pair.status, 204);
  assert.ok(lan.paired());
  const headers = { Cookie: pair.headers['set-cookie'][0].split(';')[0] };
  for (const path of [json, packagePath, prefix + 'unknown']) {
    assert.equal((await call(url, path)).status, 403);
    assert.equal((await call(url, path, { headers })).status, 403);
  }
  assert.equal(forwarded, 0);
  assert.equal((await call(url, '/api/sessions', { headers })).body.toString(), 'workspace');
  assert.equal(forwarded, 1);
});

test('a download QR opens only the verified APK, with no pairing or proxy, and can be revoked', async t => {
  const { android } = await fixture(t);
  await assert.rejects(startAndroidDownload({ address, android }));
  await assert.rejects(startAndroidDownload({ address, android: null }, local));
  const download = await startAndroidDownload({ address, android }, local);
  t.after(download.close);
  const url = new URL(download.url);
  assert.match(url.pathname, /^\/[\w-]{43}\/SuperA\.apk$/);
  assert.equal(url.hash + url.search, '');
  assert.equal(download.paired(), false);
  checkPackage(await call(url));
  await forbidden(url, url.pathname);
  for (const path of ['/', '/_pair', '/_phone.mjs', '/_connection', '/terminal', '/api/sessions',
    '/SuperA.apk', url.pathname.replace('SuperA.apk', 'manifest.json'), '/' + 'x'.repeat(43) + '/SuperA.apk']) {
    assert.equal((await call(url, path)).status, 403);
  }
  const denied = await startAndroidDownload({ address, android }, () => () => false);
  t.after(denied.close);
  await assert.rejects(call(new URL(denied.url)));
  const socket = createConnection({ host: address, port: url.port });
  await once(socket, 'connect');
  socket.write('GET ' + url.pathname + ' HTTP/1.1\r\nHost: ' + url.host + '\r\n');
  const closed = new Promise((resolve, reject) => {
    socket.once('close', resolve);
    // A revoked socket with unread request bytes can close with a TCP reset.
    socket.on('error', error => { if (error.code !== 'ECONNRESET') reject(error); });
  });
  await Promise.all([download.close(), closed]);
  await assert.rejects(call(url));
});

test('standalone and pre-pair URLs both expire after two minutes', async t => {
  const { android } = await fixture(t);
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 1_000_000 });
  const download = await startAndroidDownload({ address, android }, local);
  t.after(download.close);
  const lan = await startLan({ origin: 'http://127.0.0.1:1', address, android }, local);
  t.after(lan.close);
  const link = new URL(lan.url);
  const apk = '/_android/' + hash('supera-android-v1:' + link.hash.slice(6)) + '/SuperA.apk';
  assert.equal(download.expiresAt, Date.now() + 120_000);
  t.mock.timers.tick(119_999);
  checkPackage(await call(new URL(download.url)));
  checkPackage(await call(link, apk));
  t.mock.timers.tick(1);
  await assert.rejects(call(new URL(download.url)));
  await assert.rejects(call(link, apk));
});
