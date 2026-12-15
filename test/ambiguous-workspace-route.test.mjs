import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createRouteControl } from '../src/routing/route-control.mjs';
import { createRouter } from '../src/routing/router.mjs';
import { retrieveRecent } from '../src/routing/recent-routes.mjs';

const title = '登录回归';
const ask = { text: '上次登录回归进展怎样？', currentSessionId: 't3', inbox: true };
function fixture({ target = 't1', evidence = title, retrieve = retrieveRecent } = {}) {
  const now = Date.now();
  const sessions = ['/private/alpha', '/private/beta', '/private/other'].map((cwd, i) => ({
    id: 't' + (i + 1), cwd, harness: 'codex', category: '开发', state: 'idle', updatedAt: now - i,
    title: i === 2 ? '咖啡配比' : title, summary: ['重置密码流程', '扫码授权流程', '咖啡豆'][i],
  }));
  const prompts = [], deliveries = [];
  const router = createRouter({
    environment: { SUPERA_ROUTE_PROVIDER: 'codex' },
    classify({ data }) {
      prompts.push(data);
      if (data.current) return { followup: false };
      return { action: 'continue', sessionId: target, match: 'topic', evidence };
    },
    fetchImpl: assert.fail,
  });
  const api = createRouteControl({
    router, harnesses: [{ id: 'codex', executable: '/fixture' }],
    inventory: async () => ({ sessions, retrieve }),
    deliver: async session => { deliveries.push(session.id); return { delivery: 'draft' }; },
    launch: assert.fail,
  });
  return { api, sessions, prompts, deliveries };
}

test('a shared title in different folders requires a choice regardless of the model’s preferred ID', async () => {
  for (const target of ['t1', 't2']) {
    const { api, sessions, prompts, deliveries } = fixture({ target });
    const plan = await api.plan(ask);
    assert.equal(plan.mode, 'manual');
    assert.equal(plan.action, 'clarify');
    assert.deepEqual(plan.candidates.map(s => s.id).sort(), ['t1', 't2']);
    assert.equal(prompts.length, 2);
    assert.doesNotMatch(JSON.stringify(prompts), /private|cwd/);
    assert.doesNotMatch(JSON.stringify(plan), /private|扫码授权|重置密码/);
    await assert.rejects(api.dispatch({ routeId: plan.routeId }), { status: 400 });
    await assert.rejects(api.dispatch({ routeId: plan.routeId, sessionId: 't3' }), { status: 400 });
    const chosen = sessions.find(s => s.id !== target && s.id !== 't3');
    await api.dispatch({ routeId: plan.routeId, sessionId: chosen.id });
    assert.deepEqual(deliveries, [chosen.id]);
  }
});

test('a unique summary quote, an explicit folder or a plain continuation still selects the right session', async () => {
  const { api, prompts } = fixture({ target: 't2', evidence: '扫码授权' });
  assert.equal((await api.plan({ ...ask, text: '上次登录回归的扫码授权怎么样？' })).sessionId, 't2');
  assert.equal(prompts.length, 2);
  const scoped = await api.plan({ ...ask, cwd: '/private/alpha' });
  assert.equal(scoped.sessionId, 't1');
  const same = await api.plan({ ...ask, text: '请继续', currentSessionId: 't1' });
  assert.equal(same.sessionId, 't1');
  assert.equal(same.source, 'context');
  assert.equal(prompts.length, 2);
  await assert.rejects(api.plan({ ...ask, currentSessionId: 't2', currentOnly: true, cwd: '/private/alpha' }), { status: 409 });
});

test('an older same-title peer missing from the model window can veto a move without leaving the device', async () => {
  const { api, sessions, prompts, deliveries } = fixture({ retrieve: null, evidence: 'Apollo' });
  sessions[0].title = 'Apollo  Review';
  sessions[1].title = 'ＡＰＯＬＬＯ Review';
  sessions[1].updatedAt = 1;
  sessions[1].summary = 'not-in-prompt';
  for (let i = 4; i <= 25; i++) sessions.push({ ...sessions[2], id: 't' + i, updatedAt: i });
  const plan = await api.plan({ ...ask, text: '上次的进展怎么样？' });
  assert.equal(prompts[0].current.title, '咖啡配比');
  assert.equal(prompts[1].sessions.length, 2);
  assert.doesNotMatch(JSON.stringify(prompts), /not-in-prompt|private/);
  assert.equal(plan.action, 'clarify');
  assert.deepEqual(plan.candidates.map(c => c.id), ['t1', 't2']);
  sessions[1].cwd = '/private/changed';
  await assert.rejects(api.dispatch({ routeId: plan.routeId, sessionId: 't2' }), { status: 409 });
  assert.deepEqual(deliveries, []);
});
