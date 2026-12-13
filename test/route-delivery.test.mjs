import assert from 'node:assert/strict';
import { mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { HerdrClient, rpcError } from '../src/native/herdr.mjs';
import { coreEnvironment, createSuperA } from '../server.mjs';
import { directRoute } from '../public/inbox.mjs';

const mismatch = {
  message: 'no holder: holder build 1:2:3:4 / login Some(private) is not current for core build 1:5:3:4 / login Some(private) (draining=false)',
  data: { kind: 'unavailable' },
};

test('only a rejected run on a stale binary can initiate a repair, without leaking identifiers', () => {
  const err = rpcError('terminal.run', mismatch);
  assert.equal(err.staleCore, true);
  assert.doesNotMatch(String(err) + JSON.stringify(err), /private|1:2:3:4/);
  for (const message of [undefined, 'no holder', mismatch.message.replace('5', '2'), mismatch.message.replace('false', 'true')]) {
    assert.ok(!rpcError('terminal.run', { ...mismatch, message }).staleCore);
  }
  assert.ok(!rpcError('terminal.send', mismatch).staleCore);
  assert.ok(!rpcError('terminal.run', { ...mismatch, data: { kind: 'spawn_failed' } }).staleCore);
});

test('dispatch distinguishes rejected launches, lost launch receipts and lost send receipts without replay', async t => {
  const home = await realpath(await mkdtemp(join(tmpdir(), 'supera-dispatch-')));
  const saved = process.env;
  process.env = {
    HOME: home, PATH: home, XDG_CONFIG_HOME: home,
    SUPERA_HC: process.execPath, SUPERA_DSH: 'missing', SUPERA_ROUTE_ALTERNATES: '',
  };
  const env = await coreEnvironment(home);
  let app;
  t.after(async () => {
    process.env = saved;
    await app?.close();
    await rm(env.XDG_RUNTIME_DIR, { recursive: true, force: true });
    await rm(home, { recursive: true, force: true });
  });
  await writeFile(join(home, 'claude'), '', { mode: 0o700 });
  const terminal = {
    address: 't1', state: 'live', cwd: home, created_ms: 1, pid: 42, cols: 80, rows: 30,
    labels: { 'supera.owner': 'native', 'supera.harness': 'claude', 'supera.title': '测试' },
    foreground: { name: 'claude', pid: 42 }, status: { app: 'claude-code', state: 'idle' },
  };
  const rule = '─'.repeat(80);
  let failure;
  const calls = [];
  t.mock.method(HerdrClient.prototype, 'connect', async () => {
    if (failure === 'connect') throw new Error('Timed out connecting to herdr-core');
  });
  t.mock.method(HerdrClient.prototype, 'request', async method => {
    calls.push(method);
    if (method === 'terminal.list') return { terminals: [terminal] };
    if (method === 'terminal.get' && failure !== 'read') return terminal;
    if (method === 'terminal.read') {
      return { how: 'screen', complete: true, text: [rule, '❯', rule, '? for shortcuts'].join('\n') };
    }
    if (method === 'terminal.run' && failure === 'occupied') throw rpcError(method, mismatch);
    if (method === 'server.status') return { live: 1, holders: [], holder: null };
    if (method === 'terminal.run' && failure === 'reject') {
      throw Object.assign(new Error('herdr-core terminal.run failed (unavailable)'), { kind: 'unavailable' });
    }
    throw new Error('Timed out waiting for herdr-core ' + method);
  });
  app = await createSuperA({ port: 0, home, defaultCwd: home });
  async function post(path, body) {
    const res = await fetch(app.url + '/api/route/' + path, {
      method: 'POST', headers: { Origin: app.url, 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    });
    return { status: res.status, ...await res.json() };
  }
  const target = { id: 't1', harness: 'claude', createdAt: 1, cwd: home };
  for (const stale of [
    directRoute({ ...target, createdAt: 0 }),
    { currentOnly: true, currentSessionId: target.id, currentRevision: '', cwd: home },
  ]) {
    const rejected = await post('plan', { ...stale, text: '继续' });
    assert.equal(rejected.status, 409);
    assert.equal(rejected.routeId, undefined);
    assert.equal(calls.includes('terminal.send'), false);
  }
  for (const [scenario, createOnly, status, delivery, message] of [
    ['connect', true, 503, 'not_sent', /消息未发送。.*连接终端服务/],
    ['occupied', true, 503, 'not_sent', /消息未发送。.*终端服务已更新/],
    ['reject', true, 503, 'not_sent', /消息未发送。.*Claude Code.*终端/],
    ['lost', true, 502, 'not_sent', /消息未发送。.*是否已创建.*会话列表/],
    ['read', false, 503, 'not_sent', /消息未发送。.*读取目标会话/],
    ['send', false, 502, 'unknown', /未确认投递结果.*查看目标终端/],
  ]) {
    failure = null;
    const plan = await post('plan', {
      text: '检查文档', inbox: true, skipCategory: true,
      ...(createOnly ? { createOnly, defaultHarness: 'claude' } : directRoute(target)),
    });
    assert.equal(plan.status, 200);
    failure = scenario;
    calls.length = 0;
    const send = () => post('dispatch', { routeId: plan.routeId });
    const [first, second] = await Promise.all([send(), send()]);
    assert.equal(first.status, status, JSON.stringify(first));
    assert.equal(first.delivery, delivery);
    assert.match(first.error, message);
    assert.doesNotMatch(first.error, /herdr|terminal\.|检查文档|unavailable/i);
    assert.deepEqual(second, first);
    assert.deepEqual(await send(), first);
    assert.equal(calls.filter(method => method === 'terminal.run').length, Number(createOnly && scenario !== 'connect'));
    assert.equal(calls.filter(method => method === 'terminal.send').length, Number(scenario === 'send'));
    assert.equal(calls.includes('terminal.label'), false);
    assert.equal(calls.includes('server.status'), scenario === 'occupied');
  }
});
