import { test } from 'node:test';
import assert from 'node:assert/strict';
import { choiceMemory } from '../public/extensions/route-learning.mjs';
import { bootPlan, chatImpact } from '../public/extensions.mjs';

const target = (id, title = '登录回归') => ({
  id, revision: 'v1', createdAt: 20, cwd: '/project/' + id + '/app',
  harness: 'codex', title, state: 'done', summary: 'Private transcript',
});
const alpha = target('alpha');
const beta = target('beta');
const candidates = [alpha, beta];
const ask = '请检查登录回归，私密细节绝不留存。';

function memory(t) {
  const state = choiceMemory();
  t.after(state.clear);
  return state;
}

test('route learning defaults off and is independent of server settings', async () => {
  const { entry } = bootPlan(() => null).find(item => item.entry.id === 'route-learning');
  assert.equal(entry.defaultOn, false);
  assert.ok(!entry.workspace);
  assert.equal((await entry.load()).apiVersion, entry.apiVersion);
  assert.ok(chatImpact[entry.id]);
});

test('an explicit successful choice is a hint only for the same topic and candidate set', t => {
  const state = memory(t);
  const ticket = state.prepare(candidates, ask);
  assert.equal(ticket.previous, undefined);
  assert.equal(state.prepare(candidates, ask).previous, undefined);
  state.remember(ticket, beta, candidates);
  const next = state.prepare([beta, alpha], '登录回归怎么样了？');
  assert.equal(next.previous, 'beta');
  assert.doesNotMatch(JSON.stringify(next), /登录|回归|私密|细节|怎么样|Private transcript/);
  assert.equal(state.prepare([alpha], ask), undefined);
  assert.equal(state.prepare([...candidates, target('other')], ask).previous, undefined);
  assert.equal(state.prepare(candidates, '广州旅游')?.previous, undefined);
  assert.equal(state.prepare(candidates, '在 alpha 下做登录回归')?.previous, undefined);
  assert.equal(state.prepare(candidates, '继续').previous, undefined);
  state.remember(next, alpha, candidates);
  assert.equal(state.prepare(candidates, ask).previous, 'alpha');
});

test('late receipts cannot teach a different, recycled, archived or withdrawn workspace', t => {
  const state = memory(t);
  const ticket = state.prepare(candidates, ask);
  for (const change of [{ revision: 'v2' }, { createdAt: 21 }, { cwd: '/reused' }, { harness: 'claude' },
    { archived: true }, { state: 'finished' }]) {
    state.remember(ticket, { ...beta, ...change }, candidates);
    state.remember(ticket, beta, [{ ...alpha, ...change }, beta]);
    assert.equal(state.prepare(candidates, ask).previous, undefined);
  }
  state.remember(ticket, target('other'), candidates);
  state.remember(ticket, alpha, [alpha]);
  assert.equal(state.prepare(candidates, ask).previous, undefined);
  state.clear();
  state.remember(ticket, beta, candidates);
  assert.equal(state.prepare(candidates, ask).previous, undefined);
  const restarted = memory(t);
  restarted.remember(ticket, beta, candidates);
  assert.equal(restarted.prepare(candidates, ask).previous, undefined);
});

test('memory evicts old groups and expires after 15 minutes without extending on lookup', t => {
  let now = 1000;
  t.mock.method(Date, 'now', () => now);
  const state = memory(t);
  const group = i => [alpha, target('task-' + i)];
  for (let i = 0; i < 17; i++) {
    state.remember(state.prepare(group(i), ask), alpha, group(i));
  }
  assert.equal(state.prepare(group(0), ask).previous, undefined);
  assert.equal(state.prepare(group(1), ask).previous, 'alpha');
  now += 15 * 60_000 - 1;
  assert.equal(state.prepare(group(16), ask).previous, 'alpha');
  now++;
  assert.equal(state.prepare(group(16), ask).previous, undefined);
});
