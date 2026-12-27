import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer, request } from 'node:http';
import { test } from 'node:test';
import { WebSocket, WebSocketServer } from 'ws';
import { lanPeers, startLan } from '../mac/lan.mjs';

const loopback = '127.0.0.1';
const local = host => ip => host === loopback && host === ip;

async function fixture(t, password) {
  const requests = [];
  const app = createServer(async (req, res) => {
    requests.push(req);
    if (req.url === '/') {
      const html = '<html><head><title>工作区</title></head><body></body></html>';
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Content-Length': Buffer.byteLength(html) });
      return res.end(html);
    }
    if (req.url === '/events') {
      res.writeHead(200, { 'Content-Type': 'text/event-stream' });
      res.write('data: first\n\n');
      return;
    }
    let body = '';
    for await (const chunk of req) body += chunk;
    res.setHeader('Content-Security-Policy', "connect-src 'self' ws://" + req.headers.host);
    res.setHeader('Set-Cookie', 'untrusted=1');
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('ETag', '"v1"');
    res.end(JSON.stringify({ method: req.method, path: req.url, body }));
  });
  const wss = new WebSocketServer({ server: app, perMessageDeflate: false });
  wss.on('connection', (ws, req) => {
    requests.push(req);
    ws.on('error', () => {});
    ws.on('message', (data, binary) => ws.send(data, { binary }));
    ws.send('hello');
  });
  app.listen(0, loopback);
  await once(app, 'listening');
  const origin = 'http://' + loopback + ':' + app.address().port;
  const lan = await startLan({ origin, address: loopback, password, port: 0 }, local);
  const url = new URL(lan.url);
  const site = url.origin;
  const key = url.hash.slice('#pair='.length);
  const ws = (path, cookie, referer = site) => new WebSocket('ws://' + url.host + path, {
    origin: referer, headers: cookie ? { Cookie: cookie } : {}, handshakeTimeout: 2000,
  });

  async function call(path, headers = {}, method = 'GET', body = '') {
    const req = request(site + path, { method, headers, agent: false });
    req.end(body);
    const [res] = await once(req, 'response');
    let data = '';
    for await (const chunk of res) data += chunk;
    return { status: res.statusCode, headers: res.headers, data };
  }

  const pair = (secret = key, headers = {}) =>
    call('/_pair', { Origin: site, 'Content-Type': 'text/plain;charset=UTF-8', 'Content-Length': secret.length, ...headers }, 'POST', secret);
  t.after(async () => {
    await lan.close();
    for (const ws of wss.clients) ws.terminate();
    wss.close();
    app.closeAllConnections();
    app.close();
  });
  return { requests, lan, origin, site, key, call, pair, ws };
}

test('LAN accepts only an assigned RFC1918 IPv4 and peers on its actual subnet', async () => {
  const interfaces = { en0: [{ address: '192.168.3.42', cidr: '192.168.3.42/26', internal: false }] };
  const allowed = lanPeers('192.168.3.42', interfaces);
  assert.ok(allowed('192.168.3.17'));
  for (const ip of ['192.168.3.65', '10.0.0.1', '127.0.0.1', '::1', '::ffff:192.168.3.5', '8.8.8.8']) {
    assert.equal(allowed(ip), false);
  }
  assert.throws(() => lanPeers('192.168.3.43', interfaces));
  for (const address of ['0.0.0.0', '127.0.0.1', '169.254.2.3', '172.32.0.3', '8.8.8.8', '::1']) {
    assert.throws(() => lanPeers(address, { en0: [{ address, cidr: address + '/24' }] }));
  }
  for (const origin of ['http://user@127.0.0.1:1234', 'http://example.com', 'http://127.0.0.1:3000/api']) {
    await assert.rejects(startLan({ origin, address: loopback }, local));
  }
});

test('workspace requests require a session and simultaneous exchanges produce one login', async t => {
  const { lan, call, pair, key, site, requests, origin } = await fixture(t);
  assert.match(key, /^[\w-]{43}$/);
  assert.equal(lan.paired(), false);
  const page = await call('/');
  assert.equal(page.status, 200);
  assert.ok(!page.data.includes(key));
  assert.ok(page.data.indexOf('history.replaceState') < page.data.indexOf('fetch('));
  assert.match(page.headers['content-security-policy'], /script-src 'nonce-/);
  assert.equal(page.headers['cache-control'], 'no-store');
  for (const path of ['/api/sessions', '/app.mjs', '/?pair=' + key, '/_pair', '/_phone.mjs', '/_connection']) {
    assert.equal((await call(path)).status, 403);
  }
  for (const headers of [{ Origin: origin }, { Origin: 'null' }, { Host: new URL(origin).host },
    { Referer: 'https://evil.example/' }, { 'Sec-Fetch-Site': 'same-site' }]) {
    assert.equal((await pair(key, headers)).status, 403);
  }
  assert.equal((await pair('x'.repeat(43))).status, 403);
  const attempts = await Promise.all([pair(), pair()]);
  assert.deepEqual(attempts.map(r => r.status).sort(), [204, 403]);
  const cookie = attempts.find(r => r.status === 204).headers['set-cookie'][0];
  assert.ok(cookie.startsWith('supera_' + new URL(site).port + '='));
  assert.match(cookie, /; HttpOnly; SameSite=Strict; Path=\/; Max-Age=3600$/);
  assert.ok(!cookie.includes(key));
  assert.ok(lan.paired());
  assert.equal((await pair()).status, 403);
  assert.equal(requests.length, 0);
});

test('HTTP forwards only same-origin paired requests and preserves streaming, CSP and cache validators', async t => {
  const { call, site, pair, origin, requests } = await fixture(t);
  const cookie = (await pair()).headers['set-cookie'][0].split(';')[0];
  for (const headers of [{}, { Cookie: cookie + 'a' }, { Cookie: cookie + '; ' + cookie },
    { Cookie: cookie, Origin: origin }, { Cookie: cookie, Host: new URL(origin).host }]) {
    assert.equal((await call('/api/sessions', headers)).status, 403);
  }
  assert.equal((await call('/api/config', { Cookie: cookie }, 'PATCH')).status, 403);
  assert.equal((await call('/api/desktop/open', { Cookie: cookie, Origin: site }, 'POST')).status, 403);
  assert.equal((await call('/_desktop/proof', { Cookie: cookie })).status, 403);
  assert.equal(requests.length, 0);
  const result = await call('/api/config?x=1', {
    Origin: site, Cookie: cookie, Authorization: 'unused', 'Content-Type': 'application/json', 'If-None-Match': '"v0"',
    'X-Forwarded-For': '192.168.2.4',
  }, 'PATCH', '{"ok":true}');
  assert.equal(result.status, 200);
  assert.deepEqual(JSON.parse(result.data), { method: 'PATCH', path: '/api/config?x=1', body: '{"ok":true}' });
  const { headers } = requests[0];
  assert.equal(headers.origin, origin);
  assert.equal(headers.host, new URL(origin).host);
  assert.equal(headers['if-none-match'], '"v0"');
  assert.equal(headers.cookie ?? headers.authorization ?? headers['x-forwarded-for'], undefined);
  assert.equal(result.headers['content-security-policy'], "connect-src 'self' ws://" + new URL(site).host);
  assert.equal(result.headers.etag, '"v1"');
  assert.equal(result.headers['set-cookie'] ?? result.headers['access-control-allow-origin'], undefined);
  const req = request(site + '/events', { headers: { Cookie: cookie } });
  req.end();
  const [stream] = await once(req, 'response');
  const [first] = await once(stream, 'data');
  assert.equal(first.toString(), 'data: first\n\n');
  const disconnected = once(requests.at(-1).socket, 'close');
  stream.destroy();
  await disconnected;
});

test('only a paired page loads the phone guard and receives disconnect on revocation', async t => {
  const { call, pair, site, requests, lan } = await fixture(t);
  const headers = { Cookie: (await pair()).headers['set-cookie'][0].split(';')[0] };
  assert.ok((await call('/', headers)).data.includes('src="/_phone.mjs"'));
  assert.ok((await call('/_phone.mjs', headers)).data.includes("new EventSource('/_connection')"));
  const req = request(site + '/_connection', { headers });
  req.end();
  const [stream] = await once(req, 'response');
  const [first] = await once(stream, 'data');
  assert.equal(first.toString(), 'data: paired\n\n');
  assert.deepEqual(requests.map(r => r.url), ['/']);
  const closed = new Promise(resolve => stream.once('close', resolve));
  await lan.close();
  await closed;
});

async function rejected(client) {
  return new Promise((resolve, reject) => {
    client.once('unexpected-response', (_req, res) => { res.resume(); resolve(res.statusCode); });
    client.once('open', () => { client.terminate(); reject(new Error('unexpected upgrade')); });
    client.once('error', reject);
  });
}

test('WS checks pairing and origin before upgrade, relays terminal frames and revokes with HTTP streams', { timeout: 5000 }, async t => {
  const { ws, pair, requests, origin, lan, site } = await fixture(t);
  const path = '/terminal?sessionId=t1';
  assert.equal(await rejected(ws(path)), 403);
  const cookie = (await pair()).headers['set-cookie'][0].split(';')[0];
  assert.equal(await rejected(ws(path, cookie, origin)), 403);
  assert.equal(requests.length, 0);
  const client = ws(path, cookie);
  assert.equal((await once(client, 'message'))[0].toString(), 'hello');
  assert.equal(requests[0].headers.origin, origin);
  assert.equal(requests[0].headers.cookie, undefined);
  const sample = Buffer.from([0, 1, 248, 255]);
  client.send(sample);
  assert.deepEqual(await once(client, 'message'), [sample, true]);
  const req = request(site + '/events', { headers: { Cookie: cookie } });
  req.end();
  const [stream] = await once(req, 'response');
  stream.on('error', () => {});
  await once(stream, 'data');
  const closed = [once(client, 'close'), new Promise(resolve => stream.once('close', resolve)),
    ...requests.map(req => once(req.socket, 'close'))];
  await lan.close();
  assert.equal(lan.paired(), false);
  await Promise.all(closed);
  await assert.rejects(fetch(site), /fetch failed/);
});

test('password sharing outlasts QR expiry and serves the phone guard and connection stream after login', async t => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 1_000_000 });
  const { call, site, lan } = await fixture(t, { verify: value => value === 'test-passphrase' });
  t.mock.timers.tick(121000);
  const loginPageHtml = (await call('/')).data;
  assert.match(loginPageHtml, /访问密码/);
  assert.match(loginPageHtml, /localStorage\.setItem/);
  assert.match(loginPageHtml, /localStorage\.getItem/);
  assert.match(loginPageHtml, /localStorage\.removeItem/);
  assert.equal((await call('/_phone.mjs')).status, 403);
  const login = password => call('/_login', { Origin: site, 'Content-Type': 'application/json' },
    'POST', JSON.stringify({ password }));
  assert.equal((await login('wrong')).status, 401);
  const response = await login('test-passphrase');
  assert.equal(response.status, 204);
  const headers = { Cookie: response.headers['set-cookie'][0].split(';')[0] };
  assert.equal(lan.expiresAt - Date.now(), 604800000);
  assert.match((await call('/', headers)).data, /_phone\.mjs/);
  assert.match((await call('/_phone.mjs', headers)).data, /EventSource/);
  assert.equal((await call('/api/access-password', headers)).status, 403);
  const streamRequest = request(site + '/_connection', { headers });
  streamRequest.end();
  const [stream] = await once(streamRequest, 'response');
  const [first] = await once(stream, 'data');
  assert.match(first.toString(), /data: paired/);
  stream.destroy();
  t.mock.timers.tick(604800000);
  assert.equal(lan.paired(), false);
  await assert.rejects(call('/'));
});

test('a code expires in two minutes, pairing restarts the clock for one hour', async t => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 1_000_000 });
  const a = await fixture(t);
  assert.equal(a.lan.expiresAt - Date.now(), 120_000);
  t.mock.timers.tick(120_000);
  await assert.rejects(a.pair());
  const b = await fixture(t);
  t.mock.timers.tick(119_999);
  assert.equal((await b.pair()).status, 204);
  assert.equal(b.lan.expiresAt - Date.now(), 3_600_000);
  t.mock.timers.tick(3_599_999);
  assert.ok(b.lan.paired());
  t.mock.timers.tick(1);
  assert.equal(b.lan.paired(), false);
  await assert.rejects(b.call('/'));
});

test('the iOS launch page serves only public installation assets and the local photo decoder', async t => {
  const { call, requests, key, pair } = await fixture(t);
  const page = await call('/');
  const nonce = page.headers['content-security-policy'].match(/script-src 'nonce-([\w-]+)'/)[1];
  assert.ok(page.data.includes('<script nonce="' + nonce + '">'));
  assert.ok(!page.data.includes('@@NONCE@@'));
  assert.ok(!page.data.includes(key));
  assert.ok(page.data.includes('capture="environment"'));
  assert.ok(page.data.includes('href="/icon-180.png?v=route"'));
  assert.notEqual(page.headers['content-security-policy'], (await call('/')).headers['content-security-policy']);
  const manifest = await call('/manifest.webmanifest?v=route');
  assert.match(manifest.headers['content-type'], /^application\/manifest\+json/);
  const { id, name, start_url, scope, display, icons } = JSON.parse(manifest.data);
  assert.deepEqual([id, name, start_url, scope, display], ['/', 'SuperA', '/', '/', 'standalone']);
  for (const path of ['/icon-180.png?v=route', ...icons.map(i => i.src), '/apple-touch-icon.png']) {
    const image = await call(path);
    assert.equal(image.status, 200);
    assert.equal(image.headers['content-type'], 'image/png');
    assert.equal(image.headers['cache-control'], 'no-store');
    assert.equal(image.headers['set-cookie'], undefined);
  }
  const decoder = await call('/_qr.js');
  assert.equal(decoder.status, 200);
  assert.match(decoder.data, /jsQR/);
  for (const path of ['/manifest.webmanifest?token=1', '/icon-180.png?v=route&next=x', '/_qr.js?x', '/phone-entry.html', '/_connection']) {
    assert.equal((await call(path)).status, 403);
  }
  assert.equal((await call('/manifest.webmanifest', { Origin: 'https://example.org' })).status, 403);
  assert.equal(requests.length, 0);
  assert.equal((await pair()).status, 204);
});

test('Home Screen URL survives a new share, without renewing a code or authorizing a previous cookie', async t => {
  const { lan, site, key, pair, call, origin } = await fixture(t);
  const cookie = (await pair()).headers['set-cookie'][0].split(';')[0];
  const preferredPort = Number(new URL(site).port);
  const newShare = () => startLan({ origin, address: loopback, preferredPort }, local);
  const alternate = await newShare();
  t.after(() => alternate.close());
  assert.notEqual(new URL(alternate.url).origin, site);
  assert.equal((await call('/api/status', { Cookie: cookie })).status, 200);
  await lan.close();
  const fresh = await newShare();
  t.after(() => fresh.close());
  assert.equal(new URL(fresh.url).origin, site);
  assert.equal((await call('/api/status', { Cookie: cookie })).status, 403);
  assert.equal((await pair(key)).status, 403);
  const replacement = new URL(fresh.url).hash.slice('#pair='.length);
  assert.notEqual(key, replacement);
  assert.equal((await pair(replacement)).status, 204);
  assert.equal((await call('/api/status', { Cookie: cookie })).status, 403);
});
