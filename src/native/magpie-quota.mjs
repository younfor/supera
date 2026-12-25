import { get } from 'node:http';
import { homedir } from 'node:os';
import { isAbsolute, join } from 'node:path';
import { readBounded } from './native-model.mjs';

// Discover the running gateway, never launch a binary named "magpie" or
// follow a provider URL. Only the port is taken from local runtime metadata.
export async function magpiePort(env) {
  const dir = env.XDG_CONFIG_HOME || join(env.HOME || homedir(), '.config');
  if (!isAbsolute(dir)) return null;
  const gateway = JSON.parse(await readBounded(join(dir, 'magpie', 'gateway.json'), 16384));
  if (!Number.isSafeInteger(gateway?.pid) || gateway.pid <= 0 || typeof gateway.version !== 'string' ||
      !['app', 'tray', 'serve', 'web', 'tui'].includes(gateway.serves)) return null;
  const match = /^(?:127\.0\.0\.1|localhost|0\.0\.0\.0|\[::\]):(\d{1,5})$/.exec(gateway.addr);
  const port = Number(match?.[1]);
  if (!(port >= 1024 && port <= 65535)) return null;
  process.kill(gateway.pid, 0); // Existence check only, no signal sent.
  return port;
}

function gatewayQuotas(port) {
  return new Promise((resolve, reject) => {
    const req = get({
      hostname: '127.0.0.1', port, path: '/v1/magpie/quotas', agent: false,
      headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(4000),
    }, async response => {
      try {
        if (response.statusCode !== 200) return resolve(null);
        let length = 0;
        const chunks = [];
        for await (const chunk of response) {
          length += chunk.length;
          if (length > 1024 * 1024) return resolve(null);
          chunks.push(chunk);
        }
        const body = JSON.parse(Buffer.concat(chunks).toString());
        resolve(body?.object === 'list' ? body.data : null);
      } catch (error) { reject(error); }
      finally { response.destroy(); }
    });
    req.on('error', reject);
  });
}

function label(value) {
  return typeof value === 'string' && /^[\p{L}\d ._+()（）·-]{1,64}$/u.test(value) &&
    !/\d{7}|[a-z0-9_-]{32}|(?:^|\s)(?:sk-|pk-|Bearer )/i.test(value) ? value.trim() : '';
}

function windowView(window, now) {
  const name = label(window?.name);
  if (!name) return null;
  if (window.unlimited === true) return { name, unlimited: true };
  const remaining = window.remaining ?? (Number.isFinite(window.used) ? 100 - window.used : null);
  if (!Number.isFinite(remaining) || remaining < 0 || remaining > 100) return null;
  const resetsAt = window.resetsAt == null ? null : typeof window.resetsAt === 'string' ? Date.parse(window.resetsAt) : NaN;
  if (resetsAt !== null && (!Number.isFinite(resetsAt) || resetsAt <= now)) return null;
  const period = /^(\d{1,4}) (hour|day|minute)s?$/i.exec(name);
  const minutes = period && Number(period[1]) * ({ hour: 60, day: 1440, minute: 1 })[period[2].toLowerCase()];
  // Extract numeric pack counts only. Free-form display and error fields
  // can contain account details and must not reach the browser.
  const counts = typeof window.display === 'string' && /^已用 \d+ \/ (\d{1,9})；剩余 (\d{1,9})(?:；正在消耗)?$/.exec(window.display);
  return {
    ...(minutes ? { minutes } : { name }), remaining: Math.round(remaining * 10) / 10, resetsAt,
    ...(counts && { amount: counts[2] + ' / ' + counts[1] }),
  };
}

export function magpieLimits(cards, now = Date.now()) {
  if (!Array.isArray(cards)) return null;
  const groups = [];
  const localAccounts = new Map();
  const counts = new Map();
  for (const card of cards.slice(0, 64)) {
    if (!Array.isArray(card?.windows) || card.error || typeof card.provider !== 'string') continue;
    const name = label(card.name) || label(card.provider.split('/').at(-1));
    const checkedAt = typeof card.readAt === 'string' ? Date.parse(card.readAt) : NaN;
    if (!name || !Number.isFinite(checkedAt) || checkedAt > now + 60000 || checkedAt < now - 86400000) continue;
    const windows = card.windows.slice(0, 32).map(w => windowView(w, now)).filter(Boolean);
    if (!windows.length) continue;
    // A gateway also lists accounts it only proxies. Keep remote entries out
    // of the Magpie tab and present a first-party account as a local one.
    if (card.from) continue;
    if (/^minimax/i.test(card.provider)) {
      localAccounts.set('minimax', { groups: [{ name, checkedAt, windows,
        ...(card.last === true && { recent: true }) }] });
      continue;
    }
    const index = (counts.get(name) || 0) + 1;
    counts.set(name, index);
    groups.push({
      name: index === 1 ? name : name + ' #' + index, checkedAt, windows,
      ...(card.last === true && { recent: true }),
      ...(typeof card.plan === 'string' && /^(max|pro|plus|business|team|enterprise)$/i.test(card.plan) && { plan: card.plan }),
    });
  }
  if (!groups.length && !localAccounts.size) return null;
  return { ...(groups.length && { groups }), ...Object.fromEntries(localAccounts) };
}

export async function readMagpie(env) {
  try {
    const port = await magpiePort(env);
    return port ? magpieLimits(await gatewayQuotas(port)) : null;
  } catch {
    // Uninstalled, stopped, authenticated and older gateways are optional.
    return null;
  }
}
