import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { once } from 'node:events';
import { constants } from 'node:fs';
import { lstat, open } from 'node:fs/promises';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { lanPeers, PAIR_MS, sameOrigin } from './lan.mjs';

const bundled = fileURLToPath(new URL('./android', import.meta.url));
const limit = 8 * 1024 * 1024;
const digest = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);

async function readBounded(path, max) {
  const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const info = await file.stat();
    if (!info.isFile() || info.size < 1 || info.size > max) return null;
    // Keep the exact bytes we verified even if the app updates during a transfer.
    const bytes = Buffer.alloc(info.size + 1);
    const { bytesRead } = await file.read(bytes);
    return bytesRead === info.size ? bytes.subarray(0, bytesRead) : null;
  } finally {
    await file.close();
  }
}

// Optional in desktop builds. The Android client independently checks the
// package identity and signing certificate against its installed application.
export async function readAndroid(directory = bundled) {
  try {
    if (!(await lstat(directory)).isDirectory()) return null;
    const metadata = await readBounded(join(directory, 'manifest.json'), 4096);
    if (!metadata) return null;
    const manifest = JSON.parse(metadata.toString('utf8'));
    const { versionCode, versionName, size, sha256, signer } = manifest;
    if (Object.keys(manifest).length !== 5 ||
        !Number.isSafeInteger(versionCode) || versionCode < 1 || versionCode > 2_100_000_000 ||
        typeof versionName !== 'string' || !/^\d{1,9}\.\d{1,9}\.\d{1,9}$/.test(versionName) ||
        !Number.isSafeInteger(size) || size < 1 || size > limit ||
        !digest(sha256) || !digest(signer)) return null;
    const apk = await readBounded(join(directory, 'SuperA.apk'), size);
    if (apk?.length !== size || createHash('sha256').update(apk).digest('hex') !== sha256) return null;
    const json = Buffer.from(JSON.stringify(manifest));
    return Object.freeze({
      manifest: Object.freeze(manifest),
      serve(res, name) {
        if (name === 'manifest.json') {
          res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': json.length }).end(json);
        } else if (name === 'SuperA.apk') {
          res.writeHead(200, {
            'Content-Type': 'application/vnd.android.package-archive',
            'Content-Disposition': 'attachment; filename="SuperA.apk"',
            'Content-Length': size,
          }).end(apk);
        } else res.writeHead(403).end();
      },
    });
  } catch {
    return null;
  }
}

// This listener has no upstream, pairing exchange, cookies or workspace APIs.
export async function startAndroidDownload({ address, android }, peers = lanPeers) {
  if (!android) throw new Error('未找到可用的 Android 安装包。');
  const permitted = peers(address);
  const token = randomBytes(32).toString('base64url');
  const server = createServer({ headersTimeout: 10_000, requestTimeout: 30_000 });
  let closing;
  function close() {
    if (closing) return closing;
    clearTimeout(timer);
    closing = new Promise(resolve => server.close(() => resolve()));
    server.closeAllConnections();
    return closing;
  }

  server.on('connection', socket => {
    socket.on('error', () => socket.destroy());
    if (closing || !permitted(socket.remoteAddress)) socket.destroy();
  });
  server.listen(0, address);
  await once(server, 'listening');
  const host = address + ':' + server.address().port;
  const site = 'http://' + host;
  const expiresAt = Date.now() + PAIR_MS;
  const timer = setTimeout(close, PAIR_MS);
  server.on('request', (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
    const match = /^\/([\w-]{43})\/SuperA\.apk$/.exec(req.url);
    if (closing || Date.now() >= expiresAt || !sameOrigin(req, host, site) || req.method !== 'GET' ||
        req.headers.upgrade || !match || !timingSafeEqual(Buffer.from(token), Buffer.from(match[1]))) {
      return res.writeHead(403, { Connection: 'close' }).end();
    }
    android.serve(res, 'SuperA.apk');
  });
  return { url: site + '/' + token + '/SuperA.apk', expiresAt, close, paired: () => false };
}
