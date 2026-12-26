import { execFile } from 'node:child_process';
import { homedir } from 'node:os';
import { isAbsolute, join } from 'node:path';
import { promisify } from 'node:util';
import { readCodex } from './codex-stdio.mjs';
import { readBounded } from './native-model.mjs';
import { readMagpie } from './magpie-quota.mjs';

const execute = promisify(execFile);
const minute = 60_000;
const plans = new Set(['free', 'go', 'plus', 'pro', 'prolite', 'team', 'business', 'enterprise', 'edu']);

function quota(used, minutes, reset, now) {
  if (!Number.isFinite(used) || used < 0 || used > 100) return null;
  if (reset != null && (!Number.isSafeInteger(reset) || reset <= now || reset > 8.64e15)) return null;
  return {
    remaining: Math.round((100 - used) * 10) / 10,
    minutes: Number.isSafeInteger(minutes) && minutes > 0 ? minutes : null,
    resetsAt: reset ?? null,
  };
}

// Only return display values. In particular, don't forward account details,
// raw provider responses, reset credit IDs or protocol errors to the browser.
export function codexLimits(result, now = Date.now()) {
  const buckets = result?.rateLimitsByLimitId;
  const main = buckets?.codex ?? result?.rateLimits;
  const groups = [];
  function add(bucket, name) {
    const windows = [bucket?.primary, bucket?.secondary].map(w =>
      quota(w?.usedPercent, w?.windowDurationMins, w?.resetsAt == null ? null :
        Number.isSafeInteger(w.resetsAt) ? w.resetsAt * 1000 : NaN, now)).filter(Boolean);
    if (windows.length) groups.push({ name, windows });
  }
  add(main, 'Codex');
  for (const [key, bucket] of Object.entries(buckets || {})) {
    if (key === 'codex' || key === main?.limitId || groups.length >= 8) continue;
    if (!/^[a-z0-9._-]{1,64}$/i.test(key)) continue;
    const name = bucket?.limitName;
    add(bucket, typeof name === 'string' && /^[a-z0-9 ._()-]{1,64}$/i.test(name) ? name : key);
  }
  const plan = main?.planType ?? result?.rateLimits?.planType;
  return { groups, ...(plans.has(plan) && { plan }), checkedAt: now };
}

// Claude Code's own optional snapshot. Don't install a status line or access
// its credential store. Reject stale windows and snapshots from another login.
export function claudeLimits(config, now = Date.now()) {
  const cache = config?.cachedUsageUtilization;
  const checkedAt = cache?.fetchedAtMs;
  if (!Number.isSafeInteger(checkedAt) || checkedAt > now + minute || now - checkedAt > 24 * 60 * minute ||
      (cache.accountUuid && cache.accountUuid !== config.oauthAccount?.accountUuid)) return null;
  const groups = [];
  for (const [name, keys] of [['Claude Code', ['five_hour', 'seven_day']], ['Sonnet', ['seven_day_sonnet']], ['Opus', ['seven_day_opus']]]) {
    const windows = keys.map(key => {
      const w = cache.utilization?.[key];
      return quota(w?.utilization, key === 'five_hour' ? 300 : 10080,
        typeof w?.resets_at === 'string' ? Date.parse(w.resets_at) : NaN, now);
    }).filter(Boolean);
    if (windows.length) groups.push({ name, windows });
  }
  return groups.length ? { groups, checkedAt } : null;
}

async function readClaude(directory) {
  if (!isAbsolute(directory)) return null;
  const text = await readBounded(join(directory, '.claude.json'), 4 * 1024 * 1024);
  return text ? claudeLimits(JSON.parse(text)) : null;
}

// agy usage is the official, non-interactive Antigravity command. Older
// versions may interpret unknown subcommands as prompts. Never fall back to
// print mode, slash commands, or reading the user's Google credentials.
export function supportsAgyUsage(version) {
  const match = /^v?(\d+)\.(\d+)\.(\d+)$/.exec(version.trim());
  if (!match) return false;
  const [, major, minor, patch] = match.map(Number);
  return major > 1 || (major === 1 && (minor > 5 || (minor === 5 && patch >= 22)));
}

export function geminiLimits(result, now = Date.now()) {
  const { command, status } = result || {};
  const groups = command?.data?.groups;
  if (status !== 'SUCCESS' || command?.name !== 'usage' || !Array.isArray(groups)) return null;
  const limits = new Map();
  for (const group of groups) {
    if (!Array.isArray(group?.buckets)) continue;
    for (const b of group.buckets) {
      if (b?.disabled || !Number.isFinite(b?.remaining_fraction) || typeof b.reset_time !== 'string') continue;
      const minutes = b.window === '5h' ? 300 : b.window === 'weekly' ? 10080 : 0;
      if (!minutes || b.id !== 'gemini-' + b.window) continue;
      const limit = quota((1 - b.remaining_fraction) * 100, minutes, Date.parse(b.reset_time), now);
      if (limit && (!limits.has(minutes) || limit.remaining < limits.get(minutes).remaining)) limits.set(minutes, limit);
    }
  }
  const windows = [limits.get(300), limits.get(10080)].filter(Boolean);
  return windows.length ? { groups: [{ name: 'Gemini', windows }], checkedAt: now } : null;
}

async function readGemini(executable, cwd, env) {
  const options = { cwd, env: { ...env, AGY_CLI_DISABLE_AUTO_UPDATE: 'true' },
    windowsHide: true, killSignal: 'SIGKILL', maxBuffer: 512 * 1024 };
  const version = await execute(executable, ['--version'], { ...options, timeout: 4000 });
  if (!supportsAgyUsage(version.stdout || version.stderr)) return null;
  const { stdout } = await execute(executable, ['usage', '--json'], { ...options, timeout: 30000 });
  return geminiLimits(JSON.parse(stdout));
}

function cachedReader(read) {
  let pending, previous;
  return function limits(refresh = false) {
    if (pending) return pending;
    const now = Date.now();
    if (previous && now >= previous.checkedAt && (now - previous.checkedAt < 3000 ||
        (!refresh && now < previous.expiresAt))) return previous;
    pending = read().then(data => {
      const checkedAt = Date.now();
      const resets = Object.values(data).flatMap(source =>
        source?.groups.flatMap(g => g.windows.map(w => w.resetsAt).filter(Boolean)) || []);
      previous = { ...data, checkedAt, expiresAt: Math.min(checkedAt + 5 * minute, ...resets) };
      return previous;
    }).finally(() => { pending = null; });
    return pending;
  };
}

export function subscriptionReader({ codex, claude, agy, cwd, env = process.env }) {
  const childEnv = { ...env };
  delete childEnv.SUPERA_ROUTE_API_KEY;
  delete childEnv.DEEPSEEK_API_KEY;
  const primary = cachedReader(async () => {
    const [openai, anthropic, magpie] = await Promise.all([
      codex ? readCodex(codex, cwd, childEnv, [{ method: 'account/rateLimits/read' }], { timeout: 8500 })
        .then(([result]) => codexLimits(result)).catch(() => null) : null,
      claude ? readClaude(env.CLAUDE_CONFIG_DIR || env.HOME || homedir()).catch(() => null) : null,
      readMagpie(env),
    ]);
    const { minimax, ...rest } = magpie || {};
    return { codex: openai, claude: anthropic, ...(rest.groups && { magpie: rest }),
      ...(minimax && { minimax: { ...minimax, checkedAt: minimax.groups[0].checkedAt } }) };
  });
  // A slow account lookup must not hold up the other providers or their cache.
  const google = cachedReader(async () => ({
    gemini: agy ? await readGemini(agy, cwd, childEnv).catch(() => null) : null,
  }));
  return (refresh, source) => source === 'gemini' ? google(refresh) : primary(refresh);
}
