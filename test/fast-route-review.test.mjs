import assert from 'node:assert/strict';
import { test } from 'node:test';
import { continuation } from '../src/routing/continuation.mjs';
import { retrieveRecent } from '../src/routing/recent-routes.mjs';
import { createRouteControl } from '../src/routing/route-control.mjs';

const harnesses = [{ id: 'codex', executable: '/fixture/codex' }];
const create = { inbox: true, text: 'Review the changes', createOnly: true, defaultHarness: 'codex', cwd: '/work' };

test('an explicit new session skips discovery only when no category choices are needed', async () => {
  const api = createRouteControl({
    harnesses, inventory: assert.fail, readProject: assert.fail, saveCategory: assert.fail,
    router: { configured: false, decide: assert.fail },
    alternatives: new Map([['model', { configured: true, decide: assert.fail, classifyMessage: assert.fail }]]),
    launch: async input => ({ ...input, id: 't1', state: 'live' }),
  });
  for (const options of [{}, { provider: 'model', skipCategory: true },
    { provider: 'model', text: '', imageCount: 1 }]) {
    const plan = await api.plan({ ...create, ...options });
    assert.equal(plan.action, 'create');
    assert.equal(plan.harness, 'codex');
    if (!options.imageCount) assert.equal((await api.dispatch(plan)).session.cwd, create.cwd);
  }
  await assert.rejects(api.plan({ ...create, defaultHarness: 'shell' }), { status: 400 });
  await assert.rejects(api.plan({ ...create, currentSessionId: 't1' }), { status: 400 });
});

test('the new session fast path still checks the actual working directory before delivering', async () => {
  const api = createRouteControl({
    harnesses, inventory: assert.fail, router: { configured: false },
    launch: async input => ({ ...input, id: 't1', cwd: '/changed', chat: true }),
    deliver: assert.fail,
  });
  await assert.rejects(api.dispatch(await api.plan(create)), { status: 409, delivery: 'not_sent' });
});

test('an enabled folder model sees only categories from eligible sessions in the chosen directory', async () => {
  const saved = Promise.withResolvers();
  let reads = 0;
  const api = createRouteControl({
    harnesses,
    inventory: async () => {
      reads++;
      const session = { id: 't1', cwd: create.cwd, harness: 'codex', state: 'live', category: 'Review' };
      return { sessions: [session, { ...session, id: 't2', cwd: '/other', category: 'Other' },
        { ...session, id: 't3', state: 'finished', category: 'Old' }], loadRecaps: assert.fail };
    },
    router: { configured: true, decide: assert.fail, classifyMessage(text, categories) {
      saved.resolve({ text, categories });
    } },
    launch: async input => ({ ...input, id: 't4', state: 'live' }),
    saveCategory: assert.fail,
  });
  await api.dispatch(await api.plan(create));
  assert.equal(reads, 1);
  assert.deepEqual(await saved.promise, { text: create.text, categories: ['Review'] });
});

test('no search terms preserves recency order without reading the index or matching a generic question', async () => {
  const sessions = [1, 2, 3].map(id => ({
    id: 't' + id, updatedAt: id === 1 ? 10 : 20, harness: 'codex',
    get title() { assert.fail('no title scan without a searchable clue'); },
  }));
  const result = retrieveRecent('怎么操作？', sessions, assert.fail);
  assert.deepEqual(result.ordered.map(s => s.id), ['t3', 't2', 't1']);
  assert.equal(result.candidates, 0);
  assert.equal(result.winner, undefined);
  const input = { sessions, foreground: sessions[0], score: assert.fail, retrieval: result };
  assert.equal(await continuation({ ...input, text: '怎么操作？' }), undefined);
  assert.deepEqual(await continuation({ ...input, text: '请继续' }), { id: 't1', source: 'context' });
});
