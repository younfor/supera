import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtemp, rm, writeFile, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { claudeLimits, codexLimits, subscriptionReader } from '../src/native/subscription.mjs';
import { currentGroups, lowestWindow } from '../public/subscription.mjs';

const now = 1800000000000;
const hour = 3600000;

test('the overview keeps the limiting window and its own reset, ignoring expired and unlimited entries', () => {
  const unlimited = { name: 'Basic', unlimited: true };
  const weekly = { name: 'Weekly', remaining: 7.5, resetsAt: now + 2 * hour };
  const daily = { name: 'Daily', remaining: 0, resetsAt: now + hour };
  const data = { groups: [{ windows: [unlimited, weekly, daily] }] };
  const summary = date => lowestWindow(currentGroups(data, date)[0].windows);
  assert.equal(summary(now), daily);
  assert.equal(summary(now + hour), weekly);
  assert.equal(summary(now + 2 * hour), unlimited);
  assert.equal(lowestWindow([weekly, unlimited, { ...weekly, name: 'Tie' }]), weekly);
});

const primary = { usedPercent: 20, windowDurationMins: 300, resetsAt: (now + hour) / 1000 };
const secondary = { usedPercent: 100, windowDurationMins: 10080, resetsAt: (now + 3 * hour) / 1000 };
const config = {
  oauthAccount: { accountUuid: 'private', emailAddress: 'private@example.invalid' },
  cachedUsageUtilization: { fetchedAtMs: now, accountUuid: 'private', utilization: {
    five_hour: { utilization: 12.5, resets_at: new Date(now + hour).toISOString() },
    seven_day: { utilization: 0, resets_at: new Date(now + hour).toISOString() },
    seven_day_opus: null, extra_usage: { utilization: 32 },
  } },
};

test('Codex shows actual windows once, converts Unix seconds and exposes no account/reset identifiers', () => {
  const legacy = { limitId: 'codex', primary, secondary, planType: 'pro', credits: { balance: 'private' } };
  const result = codexLimits({ rateLimits: legacy, rateLimitsByLimitId: {
    codex: legacy, spark: { limitName: 'Spark', primary: { ...primary, usedPercent: 0 } },
  }, rateLimitResetCredits: { credits: [{ id: 'private' }] } }, now);
  assert.deepEqual(result, { checkedAt: now, plan: 'pro', groups: [
    { name: 'Codex', windows: [
      { remaining: 80, minutes: 300, resetsAt: now + hour },
      { remaining: 0, minutes: 10080, resetsAt: now + 3 * hour },
    ] },
    { name: 'Spark', windows: [{ remaining: 100, minutes: 300, resetsAt: now + hour }] },
  ] });
  assert.deepEqual(currentGroups(result, now + hour), [{ name: 'Codex', windows: [result.groups[0].windows[1]] }]);
  assert.deepEqual(currentGroups(result, now + 3 * hour), []);
  assert.equal(codexLimits({ rateLimits: legacy }, now).groups.length, 1);
});

test('missing, expired or malformed data never creates an invented percentage', () => {
  for (const entry of [null, {}, { usedPercent: '85' }, { usedPercent: -1 }, { usedPercent: 101 },
    { ...primary, resetsAt: '12345' }, { ...primary, resetsAt: now / 1000 }]) {
    assert.deepEqual(codexLimits({ rateLimits: { primary: entry } }, now).groups, []);
  }
  assert.deepEqual(codexLimits({ rateLimits: { secondary: { usedPercent: 50 } } }, now).groups[0].windows,
    [{ remaining: 50, minutes: null, resetsAt: null }]);
});

test('Claude Code uses only matching, unexpired local cache windows, with no identifiers', () => {
  assert.deepEqual(claudeLimits(config, now), { checkedAt: now, groups: [{ name: 'Claude Code', windows: [
    { remaining: 87.5, minutes: 300, resetsAt: now + hour },
    { remaining: 100, minutes: 10080, resetsAt: now + hour },
  ] }] });
  assert.equal(claudeLimits({ ...config, oauthAccount: { accountUuid: 'other' } }, now), null);
  assert.equal(claudeLimits(config, now + hour), null);
  assert.equal(claudeLimits(config, now - hour), null);
  assert.equal(claudeLimits({}, now), null);
});

test('only a local request can check the plan, concurrent probes share one CLI read without a thread', { skip: process.platform === 'win32' }, async t => {
  const { coreEnvironment, createSuperA } = await import('../server.mjs');
  const home = await mkdtemp(join(tmpdir(), 'supera-subscription-'));
  const saved = process.env;
  const file = join(home, '.claude.json');
  let app, runtime;
  t.after(async () => {
    process.env = saved;
    await app?.close();
    if (runtime) await rm(runtime, { recursive: true, force: true });
    await rm(home, { recursive: true, force: true });
  });
  process.env = { HOME: home, PATH: home, SHELL: '/bin/sh', SUPERA_HC: process.execPath, SUPERA_ROUTE_PROVIDER: 'http',
    SUPERA_ROUTE_ALTERNATES: '', SUPERA_ROUTE_API_KEY: 'private', DEEPSEEK_API_KEY: 'private' };
  runtime = (await coreEnvironment(home)).XDG_RUNTIME_DIR;
  await writeFile(join(home, 'codex'), [
    '#!' + process.execPath,
    'if (process.argv.includes("--help")) process.exit(0);',
    'if (process.env.SUPERA_ROUTE_API_KEY || process.env.DEEPSEEK_API_KEY) process.exit(1);',
    'require("node:readline").createInterface({input:process.stdin}).on("line",line=>{',
    'const {method,id}=JSON.parse(line); if(method==="initialized")return;',
    'if(method==="initialize")return console.log(JSON.stringify({id,result:{}}));',
    'if(method!=="account/rateLimits/read")process.exit(1);',
    'console.log(JSON.stringify({id,result:{rateLimits:{primary:{usedPercent:3},private:process.pid}}}));',
    '});',
  ].join('\n'), { mode: 0o700 });
  await writeFile(join(home, 'claude'), '#!/bin/sh\nexit 1\n', { mode: 0o700 });
  await writeFile(file, '{invalid');
  app = await createSuperA({ home, defaultCwd: home, port: 0 });
  assert.equal((await fetch(app.url + '/api/subscription')).status, 403);
  const read = async () => {
    const res = await fetch(app.url + '/api/subscription', { headers: { 'X-SuperA-Local': '1' } });
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('cache-control'), 'no-store');
    return res.json();
  };
  const data = await read();
  assert.equal(data.codex.groups[0].windows[0].remaining, 97);
  assert.equal(data.claude, null);
  assert.doesNotMatch(JSON.stringify(data), /private/);
  assert.deepEqual(await read(), data);
  const probe = subscriptionReader({ cwd: home, codex: join(home, 'codex'), claude: true });
  const first = probe();
  assert.equal(probe(true), first);
  const value = await first;
  assert.equal(probe(), value);
  assert.equal(value.expiresAt - value.checkedAt, 300000);
  const dir = await mkdtemp(join(home, 'profile-'));
  await writeFile(file, JSON.stringify({ cachedUsageUtilization: { fetchedAtMs: Date.now(), utilization: {
    five_hour: { utilization: 11, resets_at: new Date(Date.now() + hour).toISOString() },
  } } }));
  await symlink(file, join(dir, '.claude.json'));
  const linked = subscriptionReader({ cwd: home, codex: '/missing', claude: true, env: { CLAUDE_CONFIG_DIR: dir } });
  assert.equal((await linked()).claude, null);
  assert.equal((await linked()).codex, null);
  const partial = await subscriptionReader({ cwd: home, claude: true })();
  assert.equal(partial.claude.groups[0].windows[0].remaining, 89);
});
