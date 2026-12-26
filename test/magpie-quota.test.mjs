import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createServer } from 'node:http';
import { mkdtemp, mkdir, rm, writeFile, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readMagpie, magpieLimits } from '../src/native/magpie-quota.mjs';
import { subscriptionReader } from '../src/native/subscription.mjs';
import { currentGroups } from '../public/subscription.mjs';

const now = Date.now();
const readAt = new Date(now - 5000).toISOString();
const resetsAt = new Date(now + 3600000).toISOString();
const window = { name: '5 hours', remaining: 38, used: 62, resetsAt, holds: { private: true } };
const card = { name: 'Claude Code', provider: 'remote/claude', readAt,
  user: 'private@example.invalid', pin: 'private', plan: 'max',
  windows: [window, { name: '7 days · Fable', used: 0, resetsAt }] };

test('Magpie cards keep distinct provider windows, limits, counts and non-identifying badges', () => {
  const result = magpieLimits([card, { ...card, last: true, windows: [
    { name: '每日额度包（model_1）', used: 10, remaining: 90, display: '已用 8 / 80；剩余 72；正在消耗', holdsWhy: 'private', resetsAt },
    { name: 'Limit', unlimited: true, remaining: 100 },
  ] }], now);
  assert.deepEqual(result.groups[0], { name: card.name, plan: 'max', checkedAt: now - 5000,
    windows: [{ minutes: 300, remaining: 38, resetsAt: now + 3600000 },
      { name: '7 days · Fable', remaining: 100, resetsAt: now + 3600000 }] });
  assert.equal(result.groups[1].recent, true);
  assert.equal(result.groups[1].name, card.name + ' #2');
  assert.deepEqual(result.groups[1].windows, [{ name: '每日额度包（model_1）', remaining: 90, amount: '72 / 80', resetsAt: now + 3600000 },
    { name: 'Limit', unlimited: true }]);
  assert.doesNotMatch(JSON.stringify(result), /private|holds|email|pin/);
  assert.deepEqual(currentGroups(result, now + 3600000)[0].windows, [{ name: 'Limit', unlimited: true }]);
});

test('a first-party MiniMax card becomes a local account and remote proxies stay out of the Magpie tab', () => {
  const result = magpieLimits([
    { name: 'traex-cn', provider: 'traex', readAt, windows: [window] },
    { name: 'MiniMax (China)', provider: 'minimax-cn', readAt, last: true, windows: [{ name: '7 days', used: 1, resetsAt }] },
    { name: 'Remote magpie', provider: 'vps', from: 'Remote magpie', readAt, windows: [{ name: 'Limit', unlimited: true }] },
  ], now);
  assert.deepEqual(result.groups.map(g => g.name), ['traex-cn']);
  assert.equal(result.magpie, undefined);
  assert.equal(result.minimax.groups[0].name, 'MiniMax (China)');
  assert.equal(result.minimax.groups[0].recent, true);
  assert.equal(result.minimax.groups[0].windows[0].remaining, 99);
  assert.doesNotMatch(JSON.stringify(result), /Remote/);
});

test('missing and expired readings do not become synthetic 0% windows or expose error messages', () => {
  assert.equal(magpieLimits([null, {}, { ...card, readAt: null }, { ...card, error: 'private' },
    { ...card, windows: [null, { name: 'x', remaining: 101 }, { name: '5 hours', remaining: '10' },
      { ...window, resetsAt: readAt }, { ...window, resetsAt: 'unknown' }, { ...window, name: 'private@example.invalid' }] }], now), null);
  const masked = magpieLimits([{ ...card, name: 'private@example.invalid', plan: 'private', windows: [
    { name: '7 days', used: 100, display: 'private' },
  ] }], now);
  assert.doesNotMatch(JSON.stringify(masked), /private/);
  assert.equal(masked.groups[0].windows[0].remaining, 0);
  assert.equal(masked.groups[0].windows[0].minutes, 10080);
});

test('auto discovery is local, bounded, read-only and independent of installed harnesses', { skip: process.platform === 'win32' }, async t => {
  const home = await mkdtemp(join(tmpdir(), 'supera-magpie-'));
  const env = { HOME: home };
  const dir = join(home, '.config', 'magpie');
  const file = join(dir, 'gateway.json');
  const calls = [];
  let status = 200, payload = JSON.stringify({ object: 'list', data: [card] });
  const server = createServer((req, res) => {
    calls.push([req.method, req.url, req.headers.authorization, req.headers.cookie]);
    res.writeHead(status, { Location: '/forbidden', 'Content-Type': 'application/json' });
    res.end(payload);
  });
  t.after(async () => {
    server.close();
    await rm(home, { recursive: true, force: true });
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const addr = '127.0.0.1:' + server.address().port;
  const metadata = { pid: process.pid, addr, serves: 'app', version: '0.1.0' };
  assert.equal(await readMagpie(env), null);
  await mkdir(dir, { recursive: true });
  for (const bad of [{}, { ...metadata, addr: 'https://example.invalid' },
    { ...metadata, addr: 'example.invalid:' + server.address().port }, { ...metadata, pid: -1 }]) {
    await writeFile(file, JSON.stringify(bad));
    assert.equal(await readMagpie(env), null);
  }
  assert.equal(calls.length, 0);
  await writeFile(file, JSON.stringify(metadata));
  const reader = subscriptionReader({ env, cwd: home });
  const result = await reader();
  assert.equal(result.magpie.groups[0].windows[0].remaining, 38);
  assert.equal(result.codex, null);
  assert.equal(result.claude, null);
  assert.equal(reader(), result);
  assert.deepEqual(calls, [['GET', '/v1/magpie/quotas', undefined, undefined]]);
  status = 302;
  assert.equal(await readMagpie({ XDG_CONFIG_HOME: join(home, '.config') }), null);
  assert.equal(calls.length, 2);
  status = 200;
  for (const body of ['{}', 'invalid', 'x'.repeat(1024 * 1024 + 1)]) {
    payload = body;
    assert.equal(await readMagpie(env), null);
  }
  await rm(file);
  await symlink('unknown', file);
  assert.equal(await readMagpie(env), null);
});
