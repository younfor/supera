import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { extensionEnabled, lifecycle } from '../public/extensions.mjs';
import { workspaceExtensions } from '../src/workspace/workspace-extensions.mjs';
import { quotedDraft } from '../public/extensions/quote.mjs';
import { chatReadDelay } from '../public/workspace.mjs';

test('new browser extensions start enabled, explicit switches and server decisions take precedence', () => {
  assert.equal(extensionEnabled({}, null), true);
  assert.equal(extensionEnabled({}, 'off'), false);
  assert.equal(extensionEnabled({ defaultOn: true }, 'off'), false);
  assert.equal(extensionEnabled({ defaultOn: false }, null), false);
  assert.equal(extensionEnabled({ defaultOn: false }, 'on'), true);
  assert.equal(extensionEnabled({ workspace: true }, null), false);
  assert.equal(extensionEnabled({ workspace: true }, 'on'), true);
});

test('workspace defaults keep both opt-ins and explicit opt-outs across restarts', async t => {
  const home = await mkdtemp(join(tmpdir(), 'supera-defaults-'));
  t.after(() => rm(home, { recursive: true, force: true }));
  const open = () => workspaceExtensions(home, { example: null }, { related: null });
  const host = await open();
  assert.equal(host.preferences().example, true);
  assert.equal(host.preferences().related, false);
  assert.equal(host.preferences().temporary, false);
  await host.configure('example', false);
  await host.configure('temporary', true);
  const restarted = await open();
  assert.equal(restarted.preferences().example, false);
  assert.equal(restarted.preferences().temporary, true);
  await restarted.configure('example', true);
  assert.equal((await open()).preferences().example, true);
});

test('workspace opt-in persists, disable cancels pending requests and rejects stale tabs', async t => {
  const home = await mkdtemp(join(tmpdir(), 'supera-optin-'));
  t.after(() => rm(home, { recursive: true, force: true }));
  const open = () => workspaceExtensions(home, {}, {
    sample: async (terminal, body) => ({ cwd: terminal.cwd, echo: body.value }),
  });
  const init = await open();
  const signal = new AbortController().signal;
  assert.equal(init.preferences().sample, false);
  await assert.rejects(init.invoke('sample', assert.fail, {}, signal), { status: 403 });
  await assert.rejects(init.configure('other', true), { status: 404 });
  await assert.rejects(init.configure('sample', 'true'), { status: 400 });
  await init.configure('sample', true);
  const next = await open();
  assert.equal(next.preferences().sample, true);
  const data = await next.invoke('sample', async () => ({ cwd: home }), { value: 7 }, signal);
  assert.deepEqual(data, { cwd: home, echo: 7 });
  const wait = Promise.withResolvers();
  const pending = next.invoke('sample', () => wait.promise, {}, signal);
  await next.configure('sample', false);
  wait.resolve({ cwd: home });
  await assert.rejects(pending, { name: 'AbortError' });
  await assert.rejects(next.invoke('sample', assert.fail, {}, signal), { status: 403 });
  assert.equal((await open()).preferences().sample, false);
});

test('disabled extensions do not load, late imports cannot reactivate a disabled module', async () => {
  const imports = [];
  let active = 0;
  const set = lifecycle({ load: () => new Promise(resolve => imports.push(resolve)), error: assert.fail });
  await set(false);
  assert.equal(imports.length, 0);
  const first = set(true);
  await set(false);
  const next = set(true);
  const plugin = { activate({ signal }) {
    active++;
    signal.addEventListener('abort', () => active--);
  } };
  imports[0](plugin);
  await first;
  assert.equal(active, 0);
  imports[1](plugin);
  await next;
  assert.equal(active, 1);
  await set(true);
  assert.equal(imports.length, 2);
  await set(false);
  assert.equal(active, 0);
});

test('activation errors clean up and allow manual retry', async () => {
  let attempts = 0;
  let errors = 0;
  let listeners = 0;
  const set = lifecycle({
    load: async () => ({ activate({ signal }) {
      listeners++;
      signal.addEventListener('abort', () => listeners--);
      if (++attempts === 1) throw Error('test failure');
    } }),
    error: () => errors++,
  });
  await set(true);
  assert.equal(errors, 1);
  assert.equal(listeners, 0);
  await set(true);
  assert.equal(listeners, 1);
  await set(false);
  assert.equal(listeners, 0);
});

test('legacy and explicit v1 extensions receive the same host contract', async () => {
  const activations = [];
  for (const version of [undefined, 1]) {
    const set = lifecycle({
      apiVersion: version,
      context: { name: 'example' },
      load: async () => ({
        apiVersion: version,
        activate(context) { activations.push(context); },
      }),
      error: assert.fail,
    });
    await set(true);
    assert.equal(activations.at(-1).apiVersion, 1);
    assert.equal(activations.at(-1).name, 'example');
    await set(false);
    assert.ok(activations.at(-1).signal.aborted);
  }
  assert.equal(activations.length, 2);
});

test('incompatible catalog versions skip the import and incompatible modules never activate', async () => {
  for (const [apiVersion, module] of [[2, {}], [1, { apiVersion: 2 }], [1, { apiVersion: '1' }], [1, { activate: null }]]) {
    let imports = 0;
    let activations = 0;
    const errors = [];
    const set = lifecycle({
      apiVersion,
      load: async () => {
        imports++;
        return { activate() { activations++; }, ...module };
      },
      error: reason => errors.push(reason),
    });
    await set(true);
    assert.equal(imports, apiVersion === 1 ? 1 : 0);
    assert.equal(activations, 0);
    assert.equal(errors.length, 1);
    assert.match(errors[0].message, /扩展/);
  }
});

test('a rejected activation cleans up its own resources and a late failure cannot stop a replacement', async () => {
  const errors = [];
  const activations = [];
  const set = lifecycle({
    load: async () => ({
      activate: ({ signal }) => new Promise((resolve, reject) => activations.push({ signal, resolve, reject })),
    }),
    error: reason => errors.push(reason.message),
  });
  const initial = set(true);
  await Promise.resolve();
  activations[0].reject(Error('init'));
  await initial;
  assert.ok(activations[0].signal.aborted);
  const stale = set(true);
  await Promise.resolve();
  await set(false);
  const next = set(true);
  await Promise.resolve();
  activations[1].reject(Error('stale'));
  activations[2].resolve();
  await Promise.all([stale, next]);
  assert.deepEqual(errors, ['init']);
  assert.equal(activations[2].signal.aborted, false);
  await set(false);
});

test('registered render callbacks isolate sync and async failures without blocking other extensions', async () => {
  const errors = [];
  const callbacks = [];
  const plugins = [
    () => { throw Error('broken'); },
    async () => { throw Error('rejected'); },
    text => text.toUpperCase(),
  ].map(render => lifecycle({
    context: ({ guard }) => ({ register: fn => guard(fn, () => '') }),
    load: async () => ({
      activate({ register, signal }) { callbacks.push({ render: register(render), signal }); },
    }),
    error: reason => errors.push(reason.message),
  }));
  for (const set of plugins) await set(true);
  assert.equal(callbacks[0].render(), '');
  await callbacks[1].render();
  assert.equal(callbacks[0].render(), '');
  assert.equal(callbacks[2].render('visible'), 'VISIBLE');
  assert.deepEqual(errors, ['broken', 'rejected']);
  assert.deepEqual(callbacks.map(c => c.signal.aborted), [true, true, false]);
  for (const set of plugins) await set(false);
});

test('selection quotes every line, keeps the complete draft and never truncates', () => {
  assert.equal(quotedDraft(' 示例\r\n第二行 ', '原草稿\n', 30), '> 示例\n> 第二行\n\n原草稿\n');
  assert.equal(quotedDraft('abc', 'def', 10), '> abc\n\ndef');
  assert.equal(quotedDraft('abc', 'def', 9), null);
});

test('only a known idle chat backs off, activity takes precedence', () => {
  const idle = { status: 'ready', unchanged: 2 };
  assert.equal(chatReadDelay(idle), 15000);
  assert.equal(chatReadDelay({ ...idle, pending: true }), 0);
  assert.equal(chatReadDelay({ ...idle, status: 'busy' }), 850);
  assert.equal(chatReadDelay({ ...idle, failed: true }), 2500);
  assert.equal(chatReadDelay({ ...idle, unchanged: 1 }), 1500);
  for (const status of ['starting', 'approval', 'unavailable']) {
    assert.equal(chatReadDelay({ ...idle, status }), 1500);
  }
});

test('conversation suggestions rank local labels, preserve ties and leave the input list alone', async () => {
  const { rankChoices } = await import('../public/extensions/suggestions.mjs');
  const one = { id: 't1', title: '登录故障', summary: '冰拿铁', cwd: '/coffee' };
  const two = { id: 't2', title: '冲煮比例', category: '咖啡' };
  const three = { id: 't3', title: '晨雾冰拿铁', category: '饮品' };
  const four = { id: 't4', title: 'SuperA composer', category: '软件' };
  const list = [one, two, three, four];
  assert.deepEqual(rankChoices(list, '咖啡冰拿铁'), [three, two, one, four]);
  assert.deepEqual(rankChoices(list, '聊聊 supera'), [four, one, two, three]);
  assert.deepEqual(rankChoices(list, '再试试'), list);
  assert.deepEqual(list, [one, two, three, four]);
});

test('draft recovery keeps only recent bounded text and the newest edit for a slot', async () => {
  const { retainedDrafts } = await import('../public/extensions/drafts.mjs');
  const now = Date.now();
  const backup = retainedDrafts([
    ['main', 'new', now, { token: 'discard' }], ['main', 'old', now - 1],
    ['old', 'expired', now - 12 * 3600 * 1000], ['future', 'wrong clock', now + 1],
    ['empty', '   ', now], ['large', 'x'.repeat(60001), now],
    null, 'x', ['object', {}, now], ['third', 'independent', now - 1],
  ], now);
  assert.deepEqual([...backup.values()], [['main', 'new', now], ['third', 'independent', now - 1]]);
  assert.equal(retainedDrafts({ bad: [] }).size, 0);
  assert.equal(retainedDrafts(Array.from({ length: 12 }, (_, i) => [String(i), 'example', now])).size, 8);
});

test('third-pane drafts are isolated across workspace, task and native handoff changes', async () => {
  const { sessionKey } = await import('../public/inbox.mjs');
  const initial = { id: 't1', cwd: '/cwd', harness: 'codex' };
  const key = sessionKey(initial);
  assert.equal(sessionKey({ ...initial, title: 'Renamed' }), key);
  for (const change of [{ id: 't2' }, { cwd: '/elsewhere' }, { harness: 'claude' }, { revision: 'next' }]) {
    assert.notEqual(sessionKey({ ...initial, ...change }), key);
  }
  assert.equal(sessionKey(null), undefined);
});

test('the first-use guide is scoped to shell-only workspaces without a live assistant', async () => {
  const { needsSetup } = await import('../public/extensions.mjs');
  const shell = { id: 'shell', available: true };
  const codex = { id: 'codex', available: true };
  const assistant = { harness: 'codex', state: 'ready' };
  assert.equal(needsSetup([], []), false);
  assert.equal(needsSetup([codex, shell], []), false);
  assert.equal(needsSetup([shell], [assistant]), false);
  assert.equal(needsSetup([shell], [{ ...assistant, state: 'finished' }]), true);
  assert.equal(needsSetup([shell], [{ ...assistant, archived: true }]), true);
  assert.equal(needsSetup([shell], [{ harness: 'shell', state: 'working' }]), true);
  assert.equal(needsSetup([shell, { ...codex, available: false }], []), true);
});
