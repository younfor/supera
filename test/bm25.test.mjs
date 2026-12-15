import assert from 'node:assert/strict';
import { test } from 'node:test';
import { rankTopics } from '../src/routing/bm25.mjs';
import { createRouteControl } from '../src/routing/route-control.mjs';
import { retrieveRecent } from '../src/routing/recent-routes.mjs';
import { explainRoute } from '../public/inbox.mjs';

const tasks = [
  ['a', '图片工具', '粘贴和自动填入验收', '截图粘贴后，图片自动填入终端。使用图片自动填入功能。'],
  ['b', '旅行', '巴黎计划', '查看路线。'],
  ['c', '通信', '消息队列', '自动重试。'],
  ['d', '支付平台', '支付回调超时', '回调超时处理。'],
  ['e', '智能助手', '快速模式和推理强度', '订阅支持推理强度。'],
  ['f', '图片工具', '终端预览', '预览渲染。'],
].map(([id, category, title, summary]) => ({
  id, category, title, summary, cwd: '/work', updatedAt: Date.now(), harness: 'codex', state: 'done',
}));

function fixture(sessions = tasks, options = {}) {
  const requests = [];
  const router = { configured: true, model: 'fixture', decide(input) {
    requests.push(input);
    return { action: 'clarify', mode: 'manual', candidates: [] };
  } };
  const api = createRouteControl({
    router, primaryProvider: 'magpie', harnesses: [{ id: 'codex', executable: 'codex' }],
    inventory: async () => ({ sessions, retrieve: retrieveRecent, loadRecaps: assert.fail }),
    launch: assert.fail, deliver: assert.fail, ...options,
  });
  const ask = (text, overrides) => api.plan({ text, inbox: true, currentSessionId: 'b', ...overrides });
  return { ask, requests, api };
}

test('BM25 requires independent evidence, query coverage, a strong lead and a fresh distinct title', () => {
  const example = '自动填入验收通过了吗';
  const hit = rankTopics(example, tasks);
  assert.equal(hit.winner, 'a');
  assert.ok(hit.score >= 3);
  assert.equal(hit.coverage, .75);
  assert.equal(rankTopics('智能助手 推理强度', tasks).winner, 'e');
  for (const text of ['自动自动自动', 'Excel 里怎么自动填入？', '怎么在 Excel 里自动填入日期',
    '新项目怎么自动填入', '订单服务的失败重试机制', '怎么处理', 'Hello, world']) {
    assert.equal(rankTopics(text, tasks).winner, undefined, text);
  }
  const recent = { ...tasks[0], id: 'g', cwd: '/other' };
  assert.equal(rankTopics(example, [...tasks, recent]).winner, undefined);
  assert.equal(rankTopics(example, [...tasks, { ...recent, title: '另一个', summary: '自动填入验收' }]).winner, undefined);
  assert.equal(rankTopics(example, [...tasks, { ...recent, summary: '', title: '  ' + recent.title + ' ' }]).winner, undefined);
  assert.equal(rankTopics(example, tasks, Date.now() + 15 * 86400_000).winner, undefined);
  assert.equal(rankTopics('自动填入验收'.repeat(40), tasks).winner, undefined);
});

test('a strong switch and whole acknowledgements avoid every classifier, dispatch original text only once', async () => {
  const sent = [];
  const { ask, api, requests } = fixture(tasks, {
    alternatives: new Map([['separate', { configured: true, classifyMessage: assert.fail }]]),
    saveCategory: assert.fail, remember: async () => {}, deliver: async (s, text) => {
      sent.push([s.id, text]); return { delivery: 'sent' };
    },
  });
  for (const text of ['好吧', '接着弄', '嗯，再试一次']) {
    const plan = await ask(text);
    assert.equal(plan.source, 'context');
    assert.equal(plan.sessionId, 'b');
  }
  const text = '  自动填入验收通过了吗  ';
  const plan = await ask(text, { categoryProvider: 'separate' });
  assert.equal(plan.sessionId, 'a');
  assert.equal(plan.source, 'bm25');
  assert.equal(plan.match, 'topic');
  assert.match(explainRoute(plan), /BM25/);
  assert.equal(plan.timing.modelMs, undefined);
  assert.deepEqual(sent, []);
  await Promise.all([api.dispatch(plan), api.dispatch(plan)]);
  assert.deepEqual(sent, [['a', text]]);
  assert.equal(requests.length, 0);
  assert.equal((await ask(text, { localOnly: true })).sessionId, 'a');
  assert.equal((await ask(text, { currentOnly: true })).sessionId, 'b');
  assert.equal((await ask(text, { createOnly: true, currentSessionId: undefined, defaultHarness: 'codex' })).action, 'create');
  assert.equal(requests.length, 0);
});

test('uncertain text sends only foreground and top candidates to the chosen model and retains local ambiguity checks', async () => {
  const { ask, requests } = fixture([...tasks, ...['archived', 'temporary'].map(key => ({ ...tasks[0], id: key, [key]: true })),
    { ...tasks[0], state: 'finished', id: 'finished' }]);
  for (const text of ['请删除自动填入验收', '先不聊自动填入，看看午餐', '好吧，换个话题', 'Excel 里怎么自动填入？',
    '新项目的自动填入验收', '用 Claude 做自动填入验收', '查看那几个分支的进度']) {
    const plan = await ask(text);
    assert.equal(plan.action, 'clarify', text);
    assert.match(explainRoute(plan), /BM25 → DeepSeek Flash · Magpie/);
    const { sessions, workspace } = requests.at(-1);
    assert.equal(sessions[0].id, 'b');
    assert.ok(sessions.length <= 3);
    assert.deepEqual(workspace.map(s => s.id), tasks.map(s => s.id));
  }
  assert.deepEqual(requests[3].sessions.map(s => s.id), ['b', 'a', 'c']);
  assert.equal((await ask('自动填入验收', { imageCount: 1 })).action, 'clarify');
  assert.equal((await ask('自动填入验收', { cwd: '/other' })).action, 'clarify');
  assert.deepEqual(requests.at(-1).sessions, []);
  assert.equal((await ask('自动填入验收', { defaultHarness: 'claude' })).action, 'clarify');
  const disabled = fixture(tasks, { inventory: async () => ({ sessions: tasks }) });
  assert.equal((await disabled.ask('自动填入验收')).action, 'clarify');
  assert.ok(disabled.requests[0].sessions.length <= 3);
});

test('a removed or re-bound destination cannot receive the BM25 plan', async () => {
  const sessions = structuredClone(tasks);
  const { ask, api } = fixture(sessions);
  const plan = await ask('推理强度能调低吗');
  assert.equal(plan.sessionId, 'e');
  sessions[4].revision = 'next';
  await assert.rejects(api.dispatch(plan), { status: 409, delivery: 'not_sent' });
});

test('selecting a different provider keeps local replies and BM25 ahead of model calls', async () => {
  const calls = [];
  const alternative = {
    configured: true, model: 'chosen',
    decide: async input => { calls.push(input); return { mode: 'manual', action: 'clarify', candidates: [] }; },
  };
  const { ask, requests } = fixture(tasks, {
    inventory: async () => ({ sessions: tasks, retrieve: retrieveRecent }),
    alternatives: new Map([['codex:chosen', alternative]]),
  });
  const choice = { provider: 'codex:chosen' };
  assert.equal((await ask('好吧', choice)).source, 'context');
  assert.equal((await ask('自动填入验收通过了吗', choice)).source, 'bm25');
  assert.equal(calls.length, 0);
  const unclear = await ask('Excel 里怎么自动填入？', choice);
  assert.equal(unclear.timing.provider, choice.provider);
  assert.equal(unclear.timing.bm25, true);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].sessions.length, 3);
  assert.equal(requests.length, 0);
});
