import { test } from 'node:test';
import assert from 'node:assert/strict';
import { lifecycle } from '../public/extensions.mjs';
import { quotedDraft } from '../public/extensions/quote.mjs';
import { chatReadDelay } from '../public/workspace.mjs';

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
