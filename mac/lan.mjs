import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { createServer, get, request } from 'node:http';
import { isIPv4, BlockList } from 'node:net';
import { networkInterfaces } from 'node:os';
import { once } from 'node:events';
import { readFile } from 'node:fs/promises';
import { extensionRequest } from '../src/workspace/extension-access.mjs';

export const PAIR_MS = 120_000;
const SESSION_MS = 3_600_000;
// A password sign-in lasts longer than a QR pairing, but still expires.
const PASSWORD_SESSION_MS = 7 * 24 * 3_600_000;
const MAX_FAILURES = 5;
const FAILURE_WINDOW_MS = 15 * 60_000;
// A Home Screen icon stores the origin, including the port. SSH stays ephemeral.
export const HOME_PORT = 47632;
const mobileFiles = new Map([
  ['/manifest.webmanifest', ['manifest.webmanifest', 'application/manifest+json; charset=utf-8']],
  ...[180, 192, 512].map(size => ['/icon-' + size + '.png', ['icon-' + size + '.png', 'image/png']]),
  ['/apple-touch-icon.png', ['icon-180.png', 'image/png']],
  ['/apple-touch-icon-precomposed.png', ['icon-180.png', 'image/png']],
]);

function publicFile(res, url, type) {
  readFile(url).then(bytes => {
    res.writeHead(200, { 'Content-Type': type }).end(bytes);
  }, () => res.writeHead(404).end());
}

async function home(res) {
  const nonce = token();
  const page = await readFile(new URL('../public/phone-entry.html', import.meta.url), 'utf8');
  res.writeHead(200, {
    'Content-Type': 'text/html; charset=utf-8',
    'Content-Security-Policy': "default-src 'none'; script-src 'nonce-" + nonce +
      "'; style-src 'nonce-" + nonce + "'; img-src 'self' blob:; manifest-src 'self'; connect-src 'self'; " +
      "frame-ancestors 'none'; form-action 'none'; base-uri 'none'",
  }).end(page.replaceAll('@@NONCE@@', nonce));
}
function loginPage(res, error, attempt) {
  const nonce = token();
  const message = error ? '密码不正确，请重试。' : '';
  const remaining = attempt ? '还可尝试 ' + attempt + ' 次。' : '';
  res.writeHead(error ? 401 : 200, {
    'Content-Type': 'text/html; charset=utf-8',
    'Cache-Control': 'no-store',
    'Content-Security-Policy': "default-src 'none'; script-src 'nonce-" + nonce +
      "'; style-src 'nonce-" + nonce + "'; connect-src 'self'; frame-ancestors 'none'; form-action 'none'; base-uri 'none'",
  }).end(`<!doctype html><html lang="zh-CN"><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"><title>SuperA</title>
<style nonce="${nonce}">*{box-sizing:border-box}:root{color-scheme:dark;font:16px/1.5 -apple-system,BlinkMacSystemFont,"Helvetica Neue",sans-serif;color:#f7f7fa;background:#141519;--gold:#ffd065;--subtle:#aeb1bb}
body{margin:0;min-height:100vh;min-height:100dvh;display:flex;flex-direction:column;align-items:center;justify-content:center;padding:24px;background:radial-gradient(ellipse 80% 42% at 50% 0,#30291e66,transparent)}
main{width:min(100%,340px);text-align:center}h1{font-size:26px;margin:0 0 8px;letter-spacing:-.4px}p{color:var(--subtle);margin:0 0 22px;font-size:15px}
label{display:block;text-align:left;color:var(--subtle);font-size:13px;margin:0 0 6px 4px}input{width:100%;min-height:52px;font:inherit;color:inherit;background:#2a2c32;border:1px solid #ffffff1a;border-radius:14px;padding:0 16px;-webkit-text-security:disc}
input:focus{outline:2px solid var(--gold);outline-offset:2px}button{width:100%;min-height:52px;margin-top:12px;font:inherit;font-weight:600;color:#291b04;background:var(--gold);border:0;border-radius:14px;cursor:pointer}
button:disabled{opacity:.55}.error{color:#ffb4a8;min-height:22px;margin:10px 0 0;font-size:14px}</style>
<main><h1>SuperA</h1><p>输入访问密码以继续</p>
<form id="f"><label for="p">访问密码</label><input id="p" type="password" autocomplete="current-password" required maxlength="128">
<button id="b" type="submit">登录</button></form><p class="error" id="e" role="alert">${message} ${remaining}</p></main>
<script nonce="${nonce}">const f=document.getElementById('f'),b=document.getElementById('b'),e=document.getElementById('e');
f.addEventListener('submit',async n=>{n.preventDefault();b.disabled=true;e.textContent='';
try{const r=await fetch('/_login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({password:document.getElementById('p').value})});
if(r.status===204){location.replace('/');return}
const j=await r.json().catch(()=>({}));e.textContent=r.status===429?'尝试次数过多，请 15 分钟后再试。':j.message||'密码不正确，请重试。';}
catch{e.textContent='无法连接，请检查网络。';}finally{b.disabled=false;}});</script></html>`);
}

const WS_PATHS = new Set(['/terminal', '/child-terminal', '/subtask-events']);
const token = () => randomBytes(32).toString('base64url');
const privateIp = ip => isIPv4(ip) && /^(?:10\.|192\.168\.|172\.(?:1[6-9]|2\d|3[01])\.)/.test(ip);

// Bind one assigned private IPv4 and accept only private peers on its subnet.
export function lanPeers(address, interfaces = networkInterfaces()) {
  const entry = Object.values(interfaces).flat().find(i => i?.address === address && !i.internal);
  if (!privateIp(address) || !entry?.cidr?.startsWith(address + '/')) throw new Error('请选择本机的局域网 IPv4 地址。');
  const prefix = Number(entry.cidr.split('/')[1]);
  if (!Number.isInteger(prefix) || prefix < 1 || prefix > 32) throw new Error('无法确认局域网范围。');
  const network = new BlockList();
  network.addSubnet(address, prefix);
  return ip => privateIp(ip) && network.check(ip);
}

function matches(value, secret) {
  return secret && /^[\w-]{43}$/.test(value) && timingSafeEqual(Buffer.from(value), Buffer.from(secret));
}

function sshBootstrap(response, sshAlias) {
  const nonce = token();
  response.setHeader('Content-Type', 'text/html; charset=utf-8');
  response.setHeader('Content-Security-Policy', "default-src 'none'; script-src 'nonce-" + nonce +
    "'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'");
  response.end(`<!doctype html><html lang="zh-CN"><meta name="viewport" content="width=device-width">
<title>SuperA</title><body>正在连接 SuperA…
<script nonce="${nonce}">
(async () => {
  const key = new URLSearchParams(location.hash.slice(1)).get('pair');
  history.replaceState(null, '', '/');
  if (key && /^[a-zA-Z0-9_-]{43}$/.test(key)) {
    const res = await fetch('/_pair', { method: 'POST', body: key }).catch(() => null);
    if (res?.status === 204) return location.replace('/');
  }
  document.body.textContent = navigator.language.startsWith('en')
    ? 'Link expired. Run supera ssh connect ${sshAlias} again.'
    : '链接已失效。请重新运行 supera ssh connect ${sshAlias}。';
})();
</script></body></html>`);
}

export function sameOrigin(req, host, origin) {
  const h = req.headersDistinct;
  if (h.host?.length !== 1 || h.host[0] !== host || !/^\/(?!\/)/.test(req.url) || req.url.includes('\\')) return false;
  if (h.origin && (h.origin.length !== 1 || h.origin[0] !== origin)) return false;
  if (h.referer && (h.referer.length !== 1 || !h.referer[0].startsWith(origin + '/'))) return false;
  if (h['sec-fetch-site'] && !['same-origin', 'none'].includes(req.headers['sec-fetch-site'])) return false;
  return Boolean(h.origin) || (req.method === 'GET' && !req.headers.upgrade);
}

function workspacePage(text) {
  return text.includes('SuperA') && text.includes('"/app.mjs"');
}

function relayHttp(req, res, upstream, host, track, sshAlias, unavailable) {
  const landing = sshAlias && req.method === 'GET' && req.url === '/';
  function failed() {
    if (res.destroyed || res.writableEnded) return;
    if (sshAlias) unavailable();
    if (res.headersSent) return res.destroy();
    if (!landing) return res.writeHead(502).end();
    const english = /^en/i.test(req.headers['accept-language'] || '');
    const help = english ? 'Check that SuperA is running on ' + sshAlias + '.'
      : '暂时无法连接 ' + sshAlias + '，请检查远端 SuperA 是否在运行。';
    res.writeHead(502, { 'Content-Type': 'text/html; charset=utf-8',
      'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'; base-uri 'none'" });
    res.end('<!doctype html><meta charset="utf-8"><title>SSH · ' + sshAlias + '</title><p>' + help +
      '</p><a href="/">' + (english ? 'Try again' : '重新连接') + '</a>');
  }
  const headers = {};
  for (const field of ['content-type', 'content-length', 'if-none-match']) {
    if (req.headers[field] !== undefined) headers[field] = req.headers[field];
  }
  const hop = request({ ...upstream, headers: { ...upstream.headers, ...headers }, method: req.method, path: req.url }, incoming => {
    const output = {};
    for (const field of ['content-type', 'content-length', 'etag']) {
      if (incoming.headers[field] !== undefined) output[field] = incoming.headers[field];
    }
    const csp = incoming.headers['content-security-policy'];
    if (csp) {
      // Rebase only the exact upstream WebSocket source, never relax other directives.
      output['Content-Security-Policy'] = csp.split(';').map(directive =>
        /^\s*connect-src\s/i.test(directive)
          ? directive.split(/(\s+)/).map(value => value === 'ws://' + upstream.headers.host ? 'ws://' + host : value).join('')
          : directive).join(';');
    }
    incoming.on('error', failed);
    if (landing && (incoming.statusCode !== 200 || !output['content-type']?.startsWith('text/html'))) {
      incoming.destroy();
      return failed();
    }
    // The desktop and browser builds have no extra script or connection.
    if (incoming.statusCode === 200 && output['content-type']?.startsWith('text/html')) {
      delete output['content-length'];
      delete output.etag;
      let html = '';
      incoming.setEncoding('utf8');
      incoming.on('data', chunk => {
        html += chunk;
        if (sshAlias && html.length > 1_048_576) {
          incoming.destroy();
          failed();
        }
      });
      incoming.on('end', () => {
        if (landing && !workspacePage(html)) return failed();
        if (sshAlias) html = html.replace('<title>', '<title>SSH · ' + sshAlias + ' · ');
        const device = sshAlias ? ' data-supera-ssh="' + sshAlias + '"' : '';
        res.writeHead(200, output).end(html.replace('</head>',
          '<script type="module" src="/_phone.mjs"' + device + '></script></head>'));
      });
      return;
    }
    res.writeHead(incoming.statusCode, output);
    res.flushHeaders();
    incoming.pipe(res);
  });
  hop.once('socket', track);
  hop.on('error', failed);
  if (landing) hop.setTimeout(8000, () => hop.destroy(new Error('Workspace unavailable')));
  res.once('close', () => hop.destroy());
  req.pipe(hop);
}

// The local server owns the WebSocket protocol and validates every terminal.
// Relay bytes directly after a fresh handshake, never forward cookies or extensions.
function relayWs(req, socket, head, upstream, track) {
  const key = req.headers['sec-websocket-key'];
  if (req.method !== 'GET' || !WS_PATHS.has(req.url.split('?')[0]) ||
      req.headers.upgrade?.toLowerCase() !== 'websocket' || req.headers['sec-websocket-version'] !== '13' ||
      !/^[A-Za-z0-9+/]{22}==$/.test(key)) return socket.destroy();
  const hop = request({ ...upstream, path: req.url, headers: { ...upstream.headers,
    Connection: 'Upgrade', Upgrade: 'websocket', 'Sec-WebSocket-Version': '13', 'Sec-WebSocket-Key': key,
  } });
  hop.once('socket', track);
  hop.on('upgrade', (response, peer, first) => {
    const accept = response.headers['sec-websocket-accept'];
    if (socket.destroyed || response.statusCode !== 101 || !/^[A-Za-z0-9+/]{27}=$/.test(accept)) {
      peer.destroy();
      return socket.destroy();
    }
    peer.on('error', () => socket.destroy());
    peer.on('close', () => socket.destroy());
    socket.on('close', () => peer.destroy());
    socket.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ' + accept + '\r\n\r\n');
    if (head.length) peer.write(head);
    if (first.length) socket.write(first);
    peer.pipe(socket).pipe(peer);
  });
  hop.on('error', () => socket.destroy());
  hop.on('response', response => { response.destroy(); socket.destroy(); });
  socket.on('close', () => hop.destroy());
  hop.end();
}

// The caller owns the listener. Plain HTTP is only appropriate on a trusted LAN.
export async function startLan({ origin, address, android, preferredPort = privateIp(address) ? HOME_PORT : 0,
  password, port }, peers = lanPeers) {
  if (!/^http:\/\/127\.0\.0\.1:[1-9]\d{0,4}$/.test(origin)) throw new Error('无效的本机服务地址。');
  const target = new URL(origin);
  const upstream = { hostname: '127.0.0.1', port: Number(target.port || 80), agent: false, headers: { host: target.host, origin } };
  // With a password the listener accepts peers from any interface, so a
  // device on the same VPN can sign in. Without one it stays on the LAN.
  if (password) return startPaired({ address: '0.0.0.0', android, upstream, password,
    preferredPort: port === undefined ? HOME_PORT : port, permitted: () => true, advertised: address });
  return startPaired({ address, android, upstream, preferredPort, permitted: peers(address) });
}

function sshHost(socketPath, remotePort) {
  if (typeof socketPath !== 'string' || !/^\/tmp\/supera-ssh-[A-Za-z0-9]{6,24}\/web$/.test(socketPath) ||
      !Number.isInteger(remotePort) || remotePort < 1024 || remotePort > 65535) {
    throw new Error('无效的 SSH 工作区地址。');
  }
  return '127.0.0.1:' + remotePort;
}

// Check only the landing page at startup and when re-establishing an existing
// grant. No redirects, account data, chat requests or background polling.
export async function probeSsh(socketPath, remotePort, signal) {
  const host = sshHost(socketPath, remotePort);
  const response = await new Promise((resolve, reject) => {
    get({ socketPath, agent: false, path: '/', headers: { host }, signal }, resolve).once('error', reject);
  });
  try {
    if (response.statusCode !== 200 || !response.headers['content-type']?.startsWith('text/html')) return false;
    let start = '';
    response.setEncoding('utf8');
    for await (const chunk of response) {
      start += chunk;
      if (workspacePage(start)) return true;
      if (start.length >= 16_384) break;
    }
    return false;
  } finally {
    response.destroy();
  }
}

// SSH terminates in a private Unix socket. There is no unpaired TCP listener,
// even briefly. The browser gets its own loopback origin and the same ACLs.
export async function startSshBridge({ socketPath, remotePort, alias }) {
  if (typeof alias !== 'string' || !/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,62}$/.test(alias)) throw new Error('无效的 SSH 设备别名。');
  const host = sshHost(socketPath, remotePort);
  const upstream = { socketPath, agent: false, headers: { host, origin: 'http://' + host } };
  return startPaired({ address: '127.0.0.1', sshAlias: alias, upstream,
    probe: signal => probeSsh(socketPath, remotePort, signal), permitted: ip => ip === '127.0.0.1' });
}

async function startPaired({ address, android, upstream, permitted, sshAlias, probe, preferredPort = 0, password, advertised }) {
  const server = createServer({ headersTimeout: 10_000, requestTimeout: 30_000 });
  const sockets = new Set();
  const watchers = new Set();
  let code = token();
  // A download URL can never be exchanged for a workspace session.
  const updateHash = android && createHash('sha256').update('supera-android-v1:' + code).digest('hex');
  let session;
  let timer;
  let expiresAt;
  let closing;
  // Password mode: one signed-in device per browser, rate limited by source.
  const failures = new Map();
  function blocked(ip) {
    const entry = failures.get(ip);
    if (!entry) return false;
    if (Date.now() - entry.at > FAILURE_WINDOW_MS) { failures.delete(ip); return false; }
    return entry.count >= MAX_FAILURES;
  }
  function failed(ip) {
    const entry = failures.get(ip);
    if (entry && Date.now() - entry.at <= FAILURE_WINDOW_MS) entry.count++;
    else failures.set(ip, { at: Date.now(), count: 1 });
  }

  function close() {
    if (closing) return closing;
    code = session = null;
    if (timer) clearTimeout(timer);
    closing = new Promise(resolve => server.close(() => resolve()));
    for (const socket of sockets) socket.destroy();
    return closing;
  }

  function expireAfter(ms) {
    if (timer) clearTimeout(timer);
    expiresAt = Date.now() + ms;
    timer = setTimeout(() => { timer = null; close(); }, ms);
  }

  // A normal server.close() does not revoke upgraded sockets. Track both
  // sides, including pending loopback requests and long-lived event streams.
  function track(socket) {
    if (closing) return socket.destroy();
    sockets.add(socket);
    socket.once('close', () => sockets.delete(socket));
  }

  server.on('connection', socket => {
    socket.on('error', () => socket.destroy());
    if (!permitted(socket.remoteAddress)) return socket.destroy();
    track(socket);
  });
  try {
    server.listen(preferredPort, address);
    await once(server, 'listening');
  } catch (error) {
    if (!preferredPort || error.code !== 'EADDRINUSE') throw error;
    // Never displace another listener. Pairing still works on a temporary port.
    server.listen(0, address);
    await once(server, 'listening');
  }
  const port = server.address().port;
  const host = address + ':' + port;
  const site = 'http://' + host;
  // In password mode peers reach us through any interface address.
  const hosts = password ? null : new Set([host]);
  const hostName = req => {
    const value = req.headersDistinct.host;
    if (value?.length !== 1 || !/^\d{1,3}(?:\.\d{1,3}){3}:\d{1,5}$/.test(value[0])) return null;
    return value[0];
  };
  const siteFor = req => 'http://' + hostName(req);
  const cookie = 'supera_' + port + '=';
  expireAfter(PAIR_MS);

  const paired = () => Boolean(session && Date.now() < expiresAt);
  function authenticated(req) {
    if (!paired()) return false;
    // A password session is bound to its key only. A VPN may route one
    // device through several addresses, so do not pin it to one peer.
    if (!password && req.socket.remoteAddress !== session.address) return false;
    const values = req.headers.cookie?.split(/;\s*/).filter(v => v.startsWith(cookie));
    return values?.length === 1 && matches(values[0].slice(cookie.length), session.key);
  }
  function sameOriginFor(req) {
    const name = hostName(req);
    if (!name || (hosts && !hosts.has(name)) || !/^\/(?!\/)/.test(req.url) || req.url.includes('\\')) return false;
    const origin = 'http://' + name;
    const h = req.headersDistinct;
    if (h.origin && (h.origin.length !== 1 || h.origin[0] !== origin)) return false;
    if (h.referer && (h.referer.length !== 1 || !h.referer[0].startsWith(origin + '/'))) return false;
    if (h['sec-fetch-site'] && !['same-origin', 'none'].includes(req.headers['sec-fetch-site'])) return false;
    return Boolean(h.origin) || (req.method === 'GET' && !req.headers.upgrade);
  }

  function unavailable() {
    for (const watcher of watchers) watcher.end('data: unavailable\n\n');
    watchers.clear();
  }

  async function watch(req, res) {
    if (sshAlias) {
      const controller = new AbortController();
      res.once('close', () => { controller.abort(); watchers.delete(res); });
      const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(8000)]);
      const ready = await probe(signal).catch(() => false);
      if (res.destroyed) return;
      if (!ready || !authenticated(req)) return res.writeHead(503).end();
      watchers.add(res);
    }
    // Revocation closes this socket even when no terminal is attached.
    res.writeHead(200, { 'Content-Type': 'text/event-stream' });
    res.write('data: paired\n\n');
  }

  server.on('request', (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
    res.setHeader('X-Frame-Options', 'DENY');
    const deny = () => res.writeHead(403, { Connection: 'close', 'Content-Type': 'text/plain; charset=utf-8' })
      .end(password ? '请重新登录。' : '请在电脑上重新配对。');
    if (password) {
      const ip = req.socket.remoteAddress;
      if (!sameOriginFor(req) || closing) return deny();
      const loginPath = new URL('http://' + (hostName(req) || '0.0.0.0') + req.url).pathname;
      if (loginPath === '/_login') {
        if (req.method !== 'POST') return deny();
        if (blocked(ip)) {
          res.writeHead(429, { 'Content-Type': 'application/json; charset=utf-8', 'Retry-After': '900' });
          return res.end(JSON.stringify({ message: '尝试次数过多，请 15 分钟后再试。' }));
        }
        let body = '';
        req.setEncoding('utf8');
        req.on('data', chunk => { body += chunk; if (body.length > 4096) req.destroy(); });
        req.on('end', async () => {
          let given = null;
          try { given = JSON.parse(body).password; } catch { /* Rejected below. */ }
          if (typeof given !== 'string' || !given || !(await password.verify(given))) {
            failed(ip);
            if (res.destroyed) return;
            const left = MAX_FAILURES - (failures.get(ip)?.count || 0);
            res.writeHead(401, { 'Content-Type': 'application/json; charset=utf-8' });
            return res.end(JSON.stringify({ message: '密码不正确。', left }));
          }
          failures.delete(ip);
          session = { key: token(), address: ip };
          expireAfter(PASSWORD_SESSION_MS);
          res.setHeader('Set-Cookie', cookie + session.key + '; HttpOnly; SameSite=Strict; Path=/; Max-Age=' + PASSWORD_SESSION_MS / 1000);
          res.writeHead(204).end();
        });
        return;
      }
      if (!authenticated(req)) {
        if (req.method === 'GET' && req.url === '/') return loginPage(res, false);
        return deny();
      }
      // Keep the same deny list as QR pairing. A password signs a device in,
      // it does not widen what a phone may do.
      const requestPath = new URL('http://' + (hostName(req) || '0.0.0.0') + req.url);
      const { pathname: path, searchParams } = requestPath;
      const extension = extensionRequest(req.method, path);
      if (extension && extension.access !== 'paired') return deny();
      if (path === '/api/desktop/open' || path === '/_desktop/proof' || path === '/api/devices' || path === '/api/subscription' ||
          path === '/api/access-password' ||
          (path === '/api/sessions' && searchParams.has('view') && searchParams.get('view') !== 'activity') ||
          /^\/api\/sessions\/t[0-9a-z]+\/legacy-history$/i.test(path) ||
          path === '/local-terminal') return deny();
      return relayHttp(req, res, upstream, hostName(req), track, sshAlias, unavailable);
    }
    if (!sameOrigin(req, host, site) || closing || Date.now() >= expiresAt) return deny();
    const { pathname: path, searchParams } = new URL(site + req.url);
    const extension = extensionRequest(req.method, path);
    if (extension && extension.access !== 'paired') return deny();
    if (path === '/api/desktop/open' || path === '/_desktop/proof' || path === '/api/devices' || path === '/api/subscription' ||
        (path === '/api/personal-model' || path.startsWith('/api/personal-model/')) ||
        (path === '/api/sessions' && searchParams.has('view') && searchParams.get('view') !== 'activity') ||
        /^\/api\/sessions\/t[0-9a-z]+\/legacy-history$/i.test(path) ||
        path === '/local-terminal') return deny();
    if (req.url.startsWith('/_android') || path.startsWith('/_android')) {
      const file = /^\/_android\/([a-f0-9]{64})\/(manifest\.json|SuperA\.apk)$/.exec(req.url);
      if (!code || !updateHash || req.method !== 'GET' || !file ||
          !timingSafeEqual(Buffer.from(file[1]), Buffer.from(updateHash))) return deny();
      return android.serve(res, file[2]);
    }
    if (req.url === '/_pair') {
      if (req.method !== 'POST' || !code || req.headers['content-length'] !== '43' ||
          req.headers['content-type']?.split(';')[0] !== 'text/plain') return deny();
      let body = '';
      req.setEncoding('latin1');
      req.on('data', chunk => { body += chunk; });
      req.on('end', () => {
        if (!matches(body, code) || Date.now() >= expiresAt || res.destroyed) return deny();
        code = null;
        session = { key: token(), address: req.socket.remoteAddress };
        expireAfter(SESSION_MS);
        res.setHeader('Set-Cookie', cookie + session.key + '; HttpOnly; SameSite=Strict; Path=/; Max-Age=' + SESSION_MS / 1000);
        res.writeHead(204).end();
      });
      return;
    }
    // iOS may fetch app metadata without the session cookie. Only serve fixed,
    // non-private files locally, never relay anonymous requests to the workspace.
    if (!sshAlias && req.method === 'GET') {
      const asset = mobileFiles.get(req.url.replace(/\?v=route$/, ''));
      if (asset) return publicFile(res, new URL('../public/' + asset[0], import.meta.url), asset[1]);
      if (req.url === '/_qr.js') return publicFile(res, new URL(import.meta.resolve('jsqr')), 'text/javascript; charset=utf-8');
    }
    if (!authenticated(req)) {
      if (req.method === 'GET' && req.url === '/') {
        if (sshAlias) return sshBootstrap(res, sshAlias);
        return void home(res).catch(deny);
      }
      return deny();
    }
    if (req.method === 'GET' && req.url === '/_phone.mjs') {
      readFile(new URL('./phone.mjs', import.meta.url)).then(source => {
        res.writeHead(200, { 'Content-Type': 'text/javascript; charset=utf-8' }).end(source);
      }, deny);
      return;
    }
    if (req.method === 'GET' && req.url === '/_connection') return void watch(req, res).catch(() => res.destroy());
    if (!['GET', 'POST', 'PATCH'].includes(req.method)) return deny();
    relayHttp(req, res, upstream, host, track, sshAlias, unavailable);
  });
  server.on('upgrade', (req, socket, head) => {
    if (!(password ? sameOriginFor(req) : sameOrigin(req, host, site)) || !authenticated(req)) {
      return socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n', () => socket.destroy());
    }
    relayWs(req, socket, head, upstream, track);
  });

  const closed = new Promise(resolve => server.once('close', resolve));
  // A password gateway has no pairing code: the sign-in page is the address.
  // It listens on every interface, so show the address the user chose.
  const share = password ? 'http://' + advertised + ':' + port + '/' : site + '/#pair=' + code;
  return { url: share, get expiresAt() { return expiresAt; }, close, closed, paired };
}
