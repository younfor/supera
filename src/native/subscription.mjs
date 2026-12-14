import { homedir } from 'node:os';
import { isAbsolute, join } from 'node:path';
import { readCodex } from './codex-stdio.mjs';
import { readBounded } from './native-model.mjs';
import { readMagpie } from './magpie-quota.mjs';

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

export function subscriptionReader({ codex, claude, cwd, env = process.env }) {
  let pending, previous;
  async function read() {
    const childEnv = { ...env };
    delete childEnv.SUPERA_ROUTE_API_KEY;
    delete childEnv.DEEPSEEK_API_KEY;
    const [openai, anthropic, magpie] = await Promise.all([
      codex ? readCodex(codex, cwd, childEnv, [{ method: 'account/rateLimits/read' }], { timeout: 8500 })
        .then(([result]) => codexLimits(result)).catch(() => null) : null,
      claude ? readClaude(env.CLAUDE_CONFIG_DIR || env.HOME || homedir()).catch(() => null) : null,
      readMagpie(env),
    ]);
    const checkedAt = Date.now();
    const resets = [openai, anthropic, magpie].flatMap(data =>
      data?.groups.flatMap(g => g.windows.map(w => w.resetsAt).filter(Boolean)) || []);
    return { codex: openai, claude: anthropic, magpie, checkedAt, expiresAt: Math.min(checkedAt + 5 * minute, ...resets) };
  }
  return function limits(refresh = false) {
    if (pending) return pending;
    const now = Date.now();
    if (previous && now >= previous.checkedAt && (now - previous.checkedAt < 3000 ||
        (!refresh && now < previous.expiresAt))) return previous;
    pending = read().then(data => {
      previous = data;
      return data;
    }).finally(() => { pending = null; });
    return pending;
  };
}
