// This channel is a pair of private pipes inherited from the Mac app.
// The HTTP API (including a paired phone) cannot start sharing or read a QR.
import { networkInterfaces, homedir } from 'node:os';
import { createInterface } from 'node:readline';
import { realpathSync } from 'node:fs';
import { lstat, mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createSuperA } from '../server.mjs';

// Never implicitly ask an agent to trust the entire home directory. Keep an
// explicitly selected project, and do not redirect a new install via symlinks.
export async function initialWorkspace(home, explicit) {
  if (explicit) return explicit;
  const path = join(home, 'SuperA Workspace');
  await mkdir(path, { mode: 0o700 }).catch(error => {
    if (error.code !== 'EEXIST') throw error;
  });
  const info = await lstat(path);
  if (!info.isDirectory() || info.uid !== process.getuid()) throw new Error('Unsafe default workspace');
  return path;
}

export function lanChoices(interfaces, names = /^en\d+$/) {
  return Object.entries(interfaces).filter(([name]) => names.test(name))
    .flatMap(([name, addrs]) => addrs.filter(a => a.family === 'IPv4' && !a.internal &&
      /^(?:192\.168\.|10\.|172\.(?:1[6-9]|2\d|3[01])\.)/.test(a.address))
      .map(({ address }) => ({ name, address })))
    .sort((a, b) => a.name.localeCompare(b.name, 'en', { numeric: true }));
}

function vpnAddress(interfaces) {
  return lanChoices(interfaces, /^utun\d+$/)[0]?.address ?? lanChoices(interfaces)[0]?.address;
}

export async function runDesktop({ app, input, emit, interfaces = networkInterfaces,
  connect = async options => (await import('./lan.mjs')).startLan(options),
  password = app.accessVerifier,
  readAndroid = async () => (await import('./android.mjs')).readAndroid(),
  download = async options => (await import('./android.mjs')).startAndroidDownload(options) }) {
  const lines = createInterface({ input, terminal: false });
  let connection, timer, servingApk = false;
  let vpnSignal;
  // Only read the optional, signed companion when the user opens this panel.
  let companion;
  const androidPackage = () => companion ??= Promise.resolve().then(readAndroid).catch(() => null);
  let androidInfo;
  async function stop() {
    clearInterval(timer);
    vpnSignal?.removeEventListener('abort', revoke);
    vpnSignal = undefined;
    const previous = connection;
    connection = null;
    servingApk = false;
    await previous?.close();
  }
  function revoke() {
    void stop();
    emit({ type: 'off' });
  }
  const status = () => {
    const active = connection;
    if (!active) return emit({ type: 'off' });
    if (Date.now() >= active.expiresAt) return revoke();
    const current = interfaces();
    if (vpnSignal) {
      const address = vpnAddress(current);
      if (!address || vpnSignal.aborted) return revoke();
      const url = new URL(active.url);
      url.hostname = address;
      return emit({ type: 'paired', vpn: true, expiresAt: active.expiresAt, url: url.href });
    }
    if (!lanChoices(current).some(item => item.address === new URL(active.url).hostname)) return revoke();
    if (servingApk) return emit({ type: 'download', expiresAt: active.expiresAt, url: active.url, android: androidInfo });
    const paired = active.paired();
    // Keep the address on a paired panel so it can still be copied.
    emit({ type: paired ? 'paired' : 'qr', expiresAt: active.expiresAt, url: active.url });
  };
  try {
    emit({ type: 'ready', url: app.url });
    for await (const line of lines) {
      let message;
      try { message = JSON.parse(line); } catch { continue; }
      if (message?.action === 'quit') break;
      if (message?.action === 'stop') {
        await stop();
        status();
      } else if (message?.action === 'list') {
        if (connection) status();
        else {
          const android = await androidPackage();
          androidInfo = android?.manifest;
          emit({ type: 'choices', items: lanChoices(interfaces()), ...(androidInfo && { android: androidInfo }) });
        }
      } else if (['start', 'download'].includes(message?.action) && !connection) {
        const vpn = message.action === 'start' && (message.vpn === '1' || message.vpn === true);
        const quiet = message.auto === '1' || message.auto === true;
        const current = interfaces();
        const address = vpn ? vpnAddress(current) : message.address;
        if (!address || (!vpn && !lanChoices(current).some(item => item.address === address))) {
          if (!quiet) emit({ type: 'error', message: '网络地址已变化，请重新选择。' });
          continue;
        }
        try {
          const android = await androidPackage();
          if (message.action === 'download') {
            if (!android) {
              emit({ type: 'error', message: '当前版本未附带安卓安装包。' });
              continue;
            }
            androidInfo = android.manifest;
            connection = await download({ address, android });
            servingApk = true;
          } else {
            const verifier = vpn ? await password?.() : null;
            if (vpn && !verifier) {
              if (!quiet) emit({ type: 'error', message: '请先在设置中设置访问密码。' });
              continue;
            }
            connection = await connect({ origin: app.url, address, ...(android && { android }),
              ...(verifier && { password: verifier }) });
            if (verifier) {
              vpnSignal = verifier.signal;
              vpnSignal.addEventListener('abort', revoke, { once: true });
            }
          }
          timer = setInterval(status, 1000);
          status();
        } catch {
          if (!quiet) emit({ type: 'error', message: '无法开启局域网连接，请检查本地网络权限后重试。' });
        }
      }
    }
  } finally {
    await stop();
    await app.close();
  }
}

if (process.argv[1] && pathToFileURL(realpathSync(process.argv[1])).href === import.meta.url) {
  const emit = event => process.stdout.write(JSON.stringify(event) + '\n');
  const shutdown = () => process.stdin.destroy();
  process.once('SIGTERM', shutdown);
  process.once('SIGINT', shutdown);
  process.stdout.on('error', shutdown);
  try {
    const options = { defaultCwd: await initialWorkspace(homedir(), process.env.SUPERA_WORKDIR), port: Number(process.env.SUPERA_PORT || 43180) };
    const app = await createSuperA(options).catch(error => {
      if (error.code !== 'EADDRINUSE') throw error;
      // Never load an existing listener, even if it claims to be SuperA.
      return createSuperA({ ...options, port: 0 });
    });
    // Overlap the first read-only handshake with WebKit loading the UI.
    void app.warmup?.();
    await runDesktop({ app, input: process.stdin, emit });
    process.exit(0);
  } catch {
    emit({ type: 'fatal' });
    process.exit(1);
  }
}
