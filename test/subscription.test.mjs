import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtemp, readFile, rm, writeFile, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { claudeLimits, codexLimits, geminiLimits, subscriptionReader, supportsAgyUsage } from '../src/native/subscription.mjs';
import { currentGroups, lowestWindow, preferredQuota, subscriptionGroups, summaryQuota } from '../public/subscription.mjs';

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

test('sidebar prefers the active harness, then falls back to a fresh standard allowance', () => {
  const tools = new Map(['codex', 'claude', 'antigravity'].map(id => [id, { available: true }]));
  const data = (name, remaining) => ({ checkedAt: now, groups: [{ name,
    windows: [{ remaining, minutes: 300, resetsAt: now + hour }, { remaining: 99, minutes: 10080 }] }] });
  const snapshot = { codex: data('Codex', 93), claude: data('Claude Code', 0), geminiAvailable: true };
  const gemini = data('Gemini', 72);
  const pick = id => preferredQuota(id, snapshot, gemini, tools, now);
  assert.deepEqual(pick('claude'), { id: 'claude', remaining: 0, minutes: 300 });
  assert.deepEqual(pick('antigravity'), { id: 'gemini', remaining: 72, minutes: 300 });
  assert.equal(pick('codex').remaining, 93);
  assert.equal(pick('pi').id, 'codex');
  assert.equal(pick(null).id, 'codex');
  snapshot.claude.groups[0].windows[0].resetsAt = now;
  assert.deepEqual(pick('claude'), { id: 'claude', remaining: 99, minutes: 10080 });
  snapshot.claude.checkedAt -= hour;
  assert.equal(pick('claude').id, 'codex');
  snapshot.claude = data('Opus', 5);
  tools.get('codex').available = false;
  assert.equal(pick('claude').id, 'gemini');
  snapshot.geminiAvailable = false;
  assert.equal(pick('antigravity'), null);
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

const agyUsage = buckets => ({
  status: 'SUCCESS', command: { name: 'usage', data: { groups: [{ name: 'private', buckets }] } },
});
const fiveHours = { id: 'gemini-5h', window: '5h', remaining_fraction: 0.125, reset_time: new Date(now + hour).toISOString() };
const week = { id: 'gemini-weekly', window: 'weekly', remaining_fraction: 1, reset_time: new Date(now + 2 * hour).toISOString() };

test('Antigravity keeps just active Gemini windows in display order and omits account details', () => {
  const result = agyUsage([week, { ...week, remaining_fraction: 0, disabled: true },
    { ...fiveHours, id: 'other-5h', remaining_fraction: 0 }, { ...fiveHours, remaining_fraction: 0.4 }, fiveHours]);
  assert.deepEqual(geminiLimits(result, now), { checkedAt: now, groups: [{ name: 'Gemini', windows: [
    { minutes: 300, remaining: 12.5, resetsAt: now + hour },
    { minutes: 10080, remaining: 100, resetsAt: now + 2 * hour },
  ] }] });
  const exhausted = geminiLimits(agyUsage([{ ...week, remaining_fraction: 0 }]), now);
  assert.equal(exhausted.groups[0].windows[0].remaining, 0);
  assert.equal(geminiLimits(result, now + hour).groups[0].windows.length, 1);
  assert.equal(geminiLimits(result, now + 2 * hour), null);
});

test('malformed and unrelated agy results never create a quota', () => {
  for (const bad of [null, {}, { ...agyUsage([week]), status: 'ERROR' },
    { status: 'SUCCESS', command: { name: 'other', data: agyUsage([week]).command.data } },
    agyUsage([null, {}, { ...week, window: '5h' }, { ...week, reset_time: 'invalid' },
      ...[-0.1, 1.01, '0', null, Infinity].map(remaining_fraction => ({ ...week, remaining_fraction }))])]) {
    assert.equal(geminiLimits(bad, now), null);
  }
});

test('only agy versions with an official usage subcommand qualify', () => {
  for (const version of ['1.5.22', '1.5.30\n', 'v1.6.0', '2.0.0']) assert.ok(supportsAgyUsage(version));
  for (const version of ['', '1.5.21', '1.4.99', '1.5.22-beta', 'unknown']) assert.ok(!supportsAgyUsage(version));
});

test('a legacy agy binary is never sent a prompt or a usage request', { skip: process.platform === 'win32' }, async t => {
  const home = await mkdtemp(join(tmpdir(), 'supera-legacy-agy-'));
  t.after(() => rm(home, { recursive: true, force: true }));
  const agy = join(home, 'agy');
  await writeFile(agy, '#!/bin/sh\necho "$*" >> args\necho 1.5.21\n', { mode: 0o700 });
  const probe = subscriptionReader({ cwd: home, agy, env: { HOME: home } });
  const first = probe(false, 'gemini');
  assert.equal(probe(true, 'gemini'), first);
  const data = await first;
  assert.equal(data.gemini, null);
  assert.equal(probe(false, 'gemini'), data);
  assert.equal(await readFile(join(home, 'args'), 'utf8'), '--version\n');
  assert.equal((await subscriptionReader({ cwd: home, env: { HOME: home } })(false, 'gemini')).gemini, null);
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
  await writeFile(join(home, 'agy'), [
    '#!' + process.execPath,
    'const args = process.argv.slice(2).join(" ");',
    'if (process.env.SUPERA_ROUTE_API_KEY || process.env.DEEPSEEK_API_KEY || process.env.AGY_CLI_DISABLE_AUTO_UPDATE !== "true") process.exit(1);',
    'if (args === "--version") console.log("1.5.30");',
    'else if (args === "usage --json") {',
    '  require("fs").appendFileSync("calls", args + "\\n");',
    '  console.log(JSON.stringify(' + JSON.stringify(agyUsage([{ ...fiveHours, reset_time: new Date(Date.now() + 90000).toISOString() }])) + '));',
    '} else process.exit(1);',
  ].join('\n'), { mode: 0o700 });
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
  assert.equal(data.geminiAvailable, true);
  const endpoint = app.url + '/api/subscription?source=gemini';
  assert.equal((await fetch(endpoint)).status, 403);
  await assert.rejects(readFile(join(home, 'calls')), { code: 'ENOENT' });
  const getGemini = async () => (await fetch(endpoint, { headers: { 'X-SuperA-Local': '1' } })).json();
  const [google, same] = await Promise.all([getGemini(), getGemini()]);
  assert.deepEqual(google, same);
  assert.doesNotMatch(JSON.stringify(google), /private/);
  const limit = google.gemini.groups[0].windows[0];
  assert.equal(limit.remaining, 12.5);
  assert.equal(google.expiresAt, limit.resetsAt);
  assert.equal(await readFile(join(home, 'calls'), 'utf8'), 'usage --json\n');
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

test('one quota list hides missing windows but keeps zero, unlimited, remote and separate accounts', () => {
  const tools = new Map(['codex', 'claude'].map(id => [id, { available: true }]));
  const base = { name: 'Codex', windows: [{ remaining: 0, resetsAt: now + hour }] };
  const data = { codex: { checkedAt: now, groups: [base] }, geminiAvailable: true,
    claude: { groups: [{ name: 'Claude Code', windows: [{}] }] },
    magpie: { groups: [{ ...base, checkedAt: now }, { name: 'ChatGPT', checkedAt: now - 60_000, recent: true,
      windows: [{ remaining: 1, resetsAt: now + hour }] }, { ...base, remote: true },
      { ...base, name: 'Codex #2' }, { name: 'Magpie · MiniMax', windows: [{ unlimited: true }] }] } };
  const groups = subscriptionGroups(data, { groups: [] }, tools, now);
  assert.deepEqual(groups.map(g => g.name), ['Codex', 'Codex', 'Codex #2', 'MiniMax']);
  assert.equal(groups[0].windows[0].remaining, 0);
  assert.equal(groups[0].recent, true);
  assert.equal(groups[1].remote, true);
  assert.deepEqual(subscriptionGroups({}, null, tools, now), []);
});

test('summaryQuota prioritizes the active harness across direct and Magpie groups and picks the matching harness icon', () => {
  const tools = new Map(['codex', 'claude', 'antigravity', 'trae'].map(id => [id, { available: true }]));
  const data = {
    codex: { checkedAt: now, groups: [{ name: 'Codex', windows: [{ remaining: 97, minutes: 10080, resetsAt: now + hour }] }] },
    geminiAvailable: true,
    magpie: {
      groups: [
        { name: 'Claude', checkedAt: now, windows: [{ remaining: 64, minutes: 300, resetsAt: now + hour }] },
        { name: 'TraeX CN', checkedAt: now, windows: [{ remaining: 82, minutes: 1440, resetsAt: now + hour }] },
      ],
    },
  };
  const gemini = { checkedAt: now, groups: [{ name: 'Gemini', windows: [{ remaining: 48, minutes: 300, resetsAt: now + hour }] }] };

  assert.deepEqual(summaryQuota('codex', data, gemini, tools, now), {
    id: 'codex', iconId: 'codex', label: 'Codex', remaining: 97, minutes: 10080,
  });
  assert.deepEqual(summaryQuota('antigravity', data, gemini, tools, now), {
    id: 'gemini', iconId: 'antigravity', label: 'Gemini', remaining: 48, minutes: 300,
  });
  assert.deepEqual(summaryQuota('claude', data, gemini, tools, now), {
    id: 'claude', iconId: 'claude', label: 'Claude', remaining: 64, minutes: 300,
  });
  assert.deepEqual(summaryQuota('trae', data, gemini, tools, now), {
    id: 'trae', iconId: 'trae', label: 'TraeX CN', remaining: 82, minutes: 1440,
  });
  // When active harness has no matching quota, fall back cleanly to available direct quota.
  assert.equal(summaryQuota('pi', data, gemini, tools, now).id, 'codex');
});
