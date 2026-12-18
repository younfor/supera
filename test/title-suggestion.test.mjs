import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { coreEnvironment, createSuperA } from '../server.mjs';
import { HerdrClient } from '../src/native/herdr.mjs';
import { createRouter } from '../src/routing/router.mjs';
import { suggestRename } from '../src/sessions/title-suggestion.mjs';

function terminal(address = 't1', title = '修改侧边栏', labels = {}) {
  return {
    address, created_ms: 7, state: 'live', cwd: '/private/project', title: 'raw terminal',
    status: { title: 'terminal output' },
    labels: { 'supera.owner': 'native', 'supera.harness': 'codex', 'supera.category': '设计',
      'supera.title': title, 'supera.lastDelivered': '调整搜索框 · 好的', ...labels },
  };
}

const session = { id: 't1', createdAt: 7, title: '修改侧边栏' };
const folder = { category: '设计' };

function fixture(result = { title: '优化侧栏搜索' }, terminals = [terminal()], readHistory) {
  const calls = [];
  const router = createRouter({
    environment: { SUPERA_ROUTE_PROVIDER: 'codex', SUPERA_ROUTE_MODEL: 'luna' },
    classify: options => { calls.push(options); return typeof result === 'function' ? result() : result; },
  });
  const routes = { current: () => ({ provider: 'http', configured: false }),
    alternatives: new Map([['codex:luna', router]]) };
  const controller = new AbortController();
  const run = input => suggestRename({ provider: 'codex:luna', model: 'luna', ...input }, controller.signal,
    { routes, list: () => terminals, defaultTitle: () => 'Codex · project', readHistory });
  return { run, router, calls, controller };
}

test('session suggestions use the four most recent exchanges, including replies and pending questions', async () => {
  const t = terminal('t1', session.title, { 'supera.harness': 'antigravity' });
  const messages = [
    { role: 'user', text: 'earlier topic' }, { role: 'assistant', text: 'earlier reply' },
    { role: 'user', id: 'private', text: '[图片 ×1] [图片 1] 看看这个问题 /tmp/supera-501-fc1335/1.png' },
    { role: 'assistant', text: '检查中' }, { role: 'tool', text: 'raw log' },
    { role: 'assistant', text: '日历周末高亮错位\n~~~\ncode\n~~~\nAuthorization: private\n/Users/demo/file' },
    { role: 'user', text: '修一下' }, { role: 'assistant', text: '已修复 https://example.com/log' },
    { role: 'user', text: '测一下' }, { role: 'assistant', text: '测试通过' },
    { role: 'user', text: '再做一个月视图' },
  ];
  const f = fixture({ title: '日历月视图' }, [t, terminal('t2')], async target => {
    assert.equal(target, t);
    return { threadId: 'private', messages, trace: [{ summary: 'thoughts' }] };
  });
  await f.run({ ...session, turns: [{ question: 'forged' }] });
  assert.deepEqual(f.calls[0].data, { kind: 'session', turns: [
    { question: '看看这个问题', reply: '日历周末高亮错位' },
    { question: '修一下', reply: '已修复' },
    { question: '测一下', reply: '测试通过' },
    { question: '再做一个月视图', reply: '' },
  ] });
  assert.equal(f.calls.length, 1);
});

test('unverified history falls back to saved hints and never expands the read window', async () => {
  const messages = [{ role: 'user', text: 'older than four' },
    ...Array.from({ length: 4 }, () => ({ role: 'user', text: 'Authorization: private' }))];
  for (const snapshot of [null, { messages }, { threadId: 'id', messages },
    { threadId: 'id', status: 'unavailable', messages: messages.slice(0, 1) }]) {
    const f = fixture(undefined, undefined, () => snapshot);
    await f.run(session);
    assert.deepEqual(f.calls[0].data, { kind: 'session', context: '修改侧边栏\n调整搜索框' });
  }
});

test('only a valid individual session can read history, and cancellation stops the model request', async () => {
  let reads = 0;
  const f = fixture(undefined, undefined, () => { reads++; f.controller.abort(); });
  await f.run(folder);
  await assert.rejects(f.run({ ...session, revision: 'changed' }), { status: 409 });
  assert.equal(reads, 0);
  await assert.rejects(f.run(session), { name: 'AbortError' });
  assert.equal(reads, 1);
  assert.equal(f.calls.length, 1);
});

test('manual suggestions use a bounded saved title and task excerpt even for a manually named folder', async () => {
  const t = terminal('t1', 'old', { 'supera.manualTitle': session.title, 'supera.manualCategory': '分组' });
  const snapshot = structuredClone(t);
  const f = fixture({ title: ' 优化侧栏搜索 ' }, [t]);
  assert.equal(f.router.canGenerateTitle, false);
  assert.equal(await f.router.generateTitle('background'), undefined);
  assert.deepEqual(await f.run({ ...session, context: 'untrusted field' }), { title: '优化侧栏搜索' });
  assert.equal(f.calls.length, 1);
  assert.equal(f.calls[0].model, 'luna');
  assert.deepEqual(f.calls[0].data, { kind: 'session', context: '修改侧边栏\n调整搜索框' });
  assert.deepEqual(t, snapshot);
  t.labels['supera.lastDelivered'] = '好'.repeat(500);
  await f.run(session);
  assert.equal(f.calls[1].data.context.split('\n')[1].length, 220);
});

test('image prompt titles match the saved name locally but omit staged paths from model hints', async () => {
  const title = '看看这个问题 /tmp/supera-501-16f7a';
  const item = terminal('t1', title, { 'supera.harness': 'antigravity',
    'supera.lastDelivered': '排查安装失败 @/private/tmp/supera-501-16f7a1234567/images/input.png' });
  const f = fixture({ title: '排查安装失败' }, [item]);
  await f.run({ ...session, title });
  await f.run(folder);
  assert.deepEqual(f.calls.map(c => c.data.context), ['看看这个问题\n排查安装失败', '看看这个问题']);
  assert.equal(item.labels['supera.title'], title);
  const path = '/tmp/supera-501-16f7a';
  const empty = fixture(undefined, [terminal('t1', path, { 'supera.lastDelivered': path })]);
  await assert.rejects(empty.run({ ...session, title: path }), { status: 409 });
  assert.equal(empty.calls.length, 0);
});

test('Magpie suggestions leave room for reasoning without changing models or allowing longer titles', async () => {
  let title = '修复日历高亮错位';
  const gateway = { model: 'demo', available: true, complete(prompt, data, signal, tokens, followDefault) {
    assert.equal(followDefault, false);
    if (tokens < 160) throw new Error('Truncated before the first visible token');
    return { title };
  } };
  const router = createRouter({ gateway, environment: { SUPERA_ROUTE_PROVIDER: 'magpie' } });
  const suggest = () => router.suggestTitle('检查日历中周末日期的高亮错位', { category: false });
  assert.equal(await suggest(), title);
  title = 'x'.repeat(29);
  assert.equal(await suggest(), undefined);
});

test('category suggestions use only visible member titles, including manual names, with no private excerpts', async () => {
  const f = fixture({ title: '界面设计' }, [
    terminal(), terminal('t2', 'old', { 'supera.manualCategory': '设计', 'supera.manualTitle': '配色' }),
    terminal('t3', '修改侧边栏'), terminal('t4', 'another folder', { 'supera.manualCategory': '另一个' }),
    terminal('t5', 'archive', { 'supera.archive': 'workspace' }), terminal('t6', 'private', { 'supera.temporary': '1' }),
    { ...terminal('t7', 'exit'), state: 'finished' }, terminal('t8', 'child', { 'supera.parent': 't1' }),
    terminal('t9', 'foreign', { 'supera.owner': 'other' }), terminal('ta', 'Codex · project'),
  ]);
  assert.deepEqual(await f.run(folder), { title: '界面设计' });
  assert.deepEqual(f.calls[0].data, { kind: 'category', context: '修改侧边栏\n配色' });
  const many = fixture({ title: '模型' }, Array.from({ length: 30 }, (_, i) => terminal('t' + i, i + '模'.repeat(79))));
  await many.run(folder);
  assert.equal(many.calls[0].data.context.split('\n').length, 8);
  assert.ok(many.calls[0].data.context.length <= 360);
});

test('stale identities, unavailable models and empty hints never trigger a request', async () => {
  const f = fixture();
  for (const override of [{ createdAt: 8 }, { revision: 'different' }, { title: 'renamed' }, { provider: 'gone' },
    { model: 'other' }, { id: 't2' }, { category: '设计' }]) {
    await assert.rejects(f.run({ ...session, ...override }));
  }
  assert.equal(f.calls.length, 0);
  for (const labels of [{ 'supera.temporary': '1' }, { 'supera.parent': 't2' }, { 'supera.owner': 'foreign' },
    { 'supera.archive': 'workspace' }, { 'supera.harness': 'shell' }, { 'supera.titleSource': 'default', 'supera.lastDelivered': '好的' }]) {
    const blocked = fixture(undefined, [terminal('t1', session.title, labels)]);
    await assert.rejects(blocked.run(session));
    await assert.rejects(blocked.run(folder));
    assert.equal(blocked.calls.length, 0);
  }
});

test('rejects invalid responses, reserved and conflicting categories without retrying or exposing provider errors', async () => {
  for (const result of [{ title: 'x'.repeat(29) }, { title: '第一行\n第二行' }, { title: 'https://example.test' },
    { title: '新会话' }, { title: '名字', action: 'save' }, () => { throw new Error('private'); }]) {
    const f = fixture(result);
    await assert.rejects(f.run(session), { status: 502, message: '生成失败，请重试或手动命名。' });
    assert.equal(f.calls.length, 1);
  }
  await assert.rejects(fixture({ title: null }).run(session), { status: 409 });
  for (const title of ['已归档', '默认工作区', 'a/b', 'x'.repeat(25), 'sTUdio']) {
    const f = fixture({ title }, [terminal(), terminal('t2', 'other', { 'supera.category': 'Studio' })]);
    await assert.rejects(f.run(folder));
  }
  const f = fixture(() => { f.controller.abort(); return { title: 'too late' }; });
  await assert.rejects(f.run(session), { name: 'AbortError' });
});

test('the title endpoint checks origin, uses the configured model and never writes labels', async t => {
  const home = await realpath(await mkdtemp(join(tmpdir(), 'supera-rename-')));
  const env = await coreEnvironment(home);
  const saved = process.env;
  const send = globalThis.fetch;
  let app;
  t.after(async () => {
    process.env = saved;
    await app?.close();
    await rm(env.XDG_RUNTIME_DIR, { recursive: true, force: true });
    await rm(home, { recursive: true, force: true });
  });
  process.env = { HOME: home, PATH: home, SUPERA_HC: process.execPath, SUPERA_ROUTE_ALTERNATES: '',
    SUPERA_CLAUDE_HOOKS: '0', SUPERA_ROUTE_BASE_URL: 'https://example.invalid/v1', SUPERA_ROUTE_MODEL: 'demo' };
  const methods = [], calls = [];
  t.mock.method(HerdrClient.prototype, 'connect', async () => {});
  t.mock.method(HerdrClient.prototype, 'request', async method => {
    methods.push(method);
    return { terminals: [terminal()] };
  });
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(url, 'https://example.invalid/v1/chat/completions');
    calls.push(JSON.parse(options.body));
    return Response.json({ choices: [{ message: { content: JSON.stringify({ title: '侧栏搜索' }) } }] });
  });
  app = await createSuperA({ port: 0, home, defaultCwd: home });
  const preview = (target, origin = app.url) => send(app.url + '/api/title-suggestion', {
    method: 'POST', headers: { 'Content-Type': 'application/json', Origin: origin },
    body: JSON.stringify({ ...target, provider: 'http', model: 'demo' }),
  });
  assert.equal((await preview(session, 'https://example.invalid')).status, 403);
  assert.deepEqual(calls, []);
  for (const target of [session, folder]) {
    const response = await preview(target);
    assert.deepEqual(await response.json(), { title: '侧栏搜索' });
  }
  assert.deepEqual(calls.map(c => JSON.parse(c.messages[1].content).kind), ['session', 'category']);
  assert.ok(methods.includes('terminal.list'));
  assert.ok(!methods.includes('terminal.label'));
});
