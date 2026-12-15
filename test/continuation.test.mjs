import assert from 'node:assert/strict';
import { test } from 'node:test';
import { bypassWorkspaceShortcut, continuation } from '../src/routing/continuation.mjs';
import { retrieveRecent } from '../src/routing/recent-routes.mjs';
import { createRouteControl } from '../src/routing/route-control.mjs';

const trip = { id: 't2', category: '旅行', title: '青舟 · 杭州西湖日落地点推荐', harness: 'codex', cwd: '/private', summary: 'private' };
const drink = { id: 't3', category: '饮品', title: '晨雾咖啡豆冰拿铁配比', harness: 'codex' };
const sessions = [trip, drink];
const check = (text, overrides = {}) => continuation({ text, sessions, foreground: drink, ...overrides });

test('a single explicit continuation can switch tasks before model routing', async () => {
  assert.deepEqual(await check('刚才杭州日落那趟行程的代号是什么？'), { id: trip.id, source: 'title' });
  assert.deepEqual(await check('上次的冰拿铁怎么做？'), { id: drink.id, source: 'title' });
  assert.deepEqual(await check('再短一点'), { id: drink.id, source: 'context' });
  assert.equal(await check('继续', { defaultHarness: 'claude' }), undefined);
  assert.equal(await check('刚才的西湖日落', { defaultHarness: 'claude' }), undefined);
});

test('workspace and topic shortcuts share the same compound, dismissal and external action checks', async () => {
  for (const text of ['帮我看看 SuperA 的登录问题', '继续检查 SuperA', '上次的西湖日落好了没？',
    'Review the SuperA login flow', 'Back to Redis timeout']) {
    assert.equal(bypassWorkspaceShortcut(text), false, text);
  }
  for (const text of [
    '上次西湖日落先放着，晚饭吃啥？', '西湖日落查完了，机票呢？', '西湖日落说完了，聊聊龙井',
    '先暂停西湖日落，晚饭吃什么？', '先看 SuperA 再查机票', '切换到另一个项目', '新建 SuperA 项目',
    '把上次西湖日落发给小王', '把上次西湖日落的修改直接合并吧', '之前的冰拿铁帮我下单',
    '继续晨雾冰拿铁，给我订机票', '上次的冰拿铁，帮我查查天气', 'Back to Redis, find me a restaurant',
    'Pause Redis timeout', 'Please forward the previous SuperA conversation',
    'Back to SuperA, merge the changes', 'Forget SuperA and work on something else',
  ]) {
    assert.equal(bypassWorkspaceShortcut(text), true, text);
    assert.equal(await check(text), undefined, text);
  }
});

test('ambiguous, conflicting or unrelated messages never take the shortcut', async () => {
  for (const text of ['先不聊之前的冰拿铁，帮我订机票', '忘掉之前的冰拿铁，看看日落', '先放下之前的冰拿铁，帮我订机票']) {
    assert.equal(await check(text), undefined);
  }
  for (const text of ['上海看日出推荐几个地方', '别用之前的冰拿铁配比', '之前的西湖日落和冰拿铁',
    '新建一个冰拿铁任务', '之前的冰拿铁，另外帮我看看航班', '之前的那个呢', '杭州西湖日落']) {
    assert.equal(await check(text), undefined);
  }
  assert.equal(await check('之前的冰拿铁', { sessions: [drink, { ...drink, id: 't4' }] }), undefined);
});

test('shared follow-up language in a renamed title does not count as topic evidence', async () => {
  for (const [title, text] of [
    ['刚刚那份文档', '刚刚那份咖啡原料是多少？'],
    ['回到上面那个提案', '回到上面那个餐厅，几点开门？'],
    ['Continue the last conversation', 'Back to last conversation on GitHub'],
  ]) assert.equal(await check(text, { sessions: [{ ...trip, title }] }), undefined);
  const renamed = { ...trip, title: '回到上面那个西湖日落' };
  assert.deepEqual(await check('之前说的西湖日落', { sessions: [renamed] }), { id: trip.id, source: 'title' });
});

test('weak evidence and images reach the selected router once, cancellation stops planning', async () => {
  let fallback = 0;
  const controller = new AbortController();
  const api = createRouteControl({
    router: { decide() { fallback++; return { action: 'create' }; } },
    inventory: async () => ({ sessions }),
    harnesses: [{ id: 'codex', executable: '/codex' }],
  });
  const body = { text: '上次说的西湖呢', currentSessionId: drink.id, inbox: true };
  for (const extra of [{}, { local: false }, { imageCount: 1 }]) assert.equal((await api.plan({ ...body, ...extra })).action, 'create');
  controller.abort();
  await assert.rejects(api.plan(body, controller.signal), { name: 'AbortError' });
  assert.equal(fallback, 3);
});

test('explicit follow-ups do not depend on a background folder assignment', async () => {
  const foreground = { ...drink, category: undefined };
  for (const text of ['继续', '接着做', '继续吧！', '继续处理', '再详细点', '展开讲讲',
    '请继续', '展开说', '再具体一点', '继续讲吧', '请接着做', '继续下去']) {
    assert.deepEqual(await check(text, { foreground }), { id: drink.id, source: 'context' });
  }
  assert.equal(await check('继续', { foreground: null }), undefined);
  assert.equal(await check('继续处理登录问题', { foreground }), undefined);
  assert.equal(await check('请继续检查上次的权限', { foreground }), undefined);
  assert.equal(await check('再具体一点，展开说一下代码', { foreground }), undefined);
  assert.equal(await check('接着做', { foreground, defaultHarness: 'claude' }), undefined);
});

test('model timing excludes candidate preparation and clear replies skip the router', async t => {
  let clock = 100;
  t.mock.method(Date, 'now', () => clock);
  const api = createRouteControl({
    router: {
      model: 'deepseek-flash', configured: true,
      decide() { clock += 1200; return { mode: 'model', action: 'continue', sessionId: trip.id }; },
    },
    primaryProvider: 'dsh',
    inventory: async () => { clock += 5; return { sessions }; },
    harnesses: [{ id: 'codex', executable: '/codex' }],
  });
  const body = { text: '之前说的西湖是哪里？', currentSessionId: drink.id, inbox: true };
  const direct = { model: 'deepseek-flash', provider: 'dsh', modelMs: 1200 };
  assert.deepEqual((await api.plan(body)).timing, direct);
  assert.deepEqual((await api.plan({ ...body, text: '独立问题' })).timing, direct);
  assert.deepEqual((await api.plan({ ...body, imageCount: 1 })).timing, direct);
  assert.deepEqual((await api.plan({ ...body, local: false })).timing, direct);
  assert.equal((await api.plan({ ...body, currentOnly: true })).timing, undefined);
  const fallback = await api.plan(body);
  assert.deepEqual(fallback.timing, direct);
  assert.equal(fallback.durationMs, 1205);
  const fast = await api.plan({ ...body, text: '请继续' });
  assert.equal(fast.source, 'context');
  assert.equal(fast.durationMs, 5);
});

test('tool names and repeated two-character terms alone cannot cause a topic switch', async () => {
  for (const title of ['Claude Code', 'Codex · work', 'Gemini 任务', '咖啡 咖啡']) {
    const candidate = { ...trip, title };
    assert.equal(await check('之前的' + title + '呢', { sessions: [candidate] }), undefined);
  }
  const title = 'ＳｕｐｅｒＡ 主题';
  assert.equal((await check('刚才的 SuperA 呢', { sessions: [{ ...trip, title }] })).id, trip.id);
});

test('weak and conflicting retrieval results require further judgment', async () => {
  const retrieval = { ordered: sessions, winner: trip.id, strong: false };
  assert.equal(await check('西湖日落还有哪些要准备的', { retrieval }), undefined);
  assert.equal(await check('西湖日落还剩什么', { retrieval: { ...retrieval, conflict: true } }), undefined);
});

test('local-only replies stick to the bound task without a title match', async () => {
  const current = { id: 't4', harness: 'codex', title: '检查待评审的变更', createdAt: 42, revision: 'r1', state: 'done' };
  const sent = [];
  const api = createRouteControl({
    harnesses: [{ id: 'codex', executable: '/codex' }], workspaceRouting: () => true,
    router: { configured: false, decide: assert.fail }, launch: assert.fail, remember: async () => {},
    inventory: async () => ({ sessions: [...sessions, current], loadRecaps: assert.fail,
      retrieve: retrieveRecent }),
    deliver: async (target, text) => { sent.push([target.id, text]); return { delivery: 'sent' }; },
  });
  const input = { inbox: true, localOnly: true, currentSessionId: current.id, currentHarness: current.harness,
    currentCreatedAt: current.createdAt, currentRevision: current.revision };
  for (const text of ['好吧', '嗯嗯', '那怎么办？', '搞得咋样了', '你让他看一下', '那就让她试试',
    'CR 完了可以点啊，你让他点', '测完了就能跑了，让他们跑吧']) {
    const planned = await api.plan({ ...input, text });
    assert.equal(planned.source, 'context', text);
    assert.equal(planned.sessionId, current.id);
    assert.equal(planned.action, 'continue');
    assert.deepEqual(planned.candidates, []);
  }
  assert.deepEqual(sent, []);
  const text = '  评审完了就可以点，你让他点一下  ';
  const plan = await api.plan({ ...input, text });
  await api.dispatch({ routeId: plan.routeId });
  await api.dispatch({ routeId: plan.routeId });
  assert.deepEqual(sent, [[current.id, text]]);
  const stale = await api.plan({ ...input, text });
  current.revision = 'r2';
  await assert.rejects(api.dispatch({ routeId: stale.routeId }), { status: 409, delivery: 'not_sent' });
  assert.equal(sent.length, 1);
});

test('context replies do not claim other topics, ambiguous tasks or a configured router’s decision', async () => {
  const local = { localOnly: true };
  for (const text of ['好吧，新开一个', '继续看看其他项目', '他是谁', '那明天天气怎么样？',
    '让他点这个链接', '叫他批准', '直接把内容发给他', '另一个也能点，让他点', '取消后让他点',
    '今天能看电影吗，你让他看', '任务做完了，帮我查下机票', '你让他看\n再去订票']) {
    assert.equal(await check(text, local), undefined, text);
  }
  for (const options of [{ foreground: null }, { defaultHarness: 'claude' },
    { retrieval: { conflict: true } }, { retrieval: { winner: trip.id } }, { retrieval: { titleCandidate: trip.id } }]) {
    assert.equal(await check('你让他看一下', { ...local, ...options }), undefined);
  }
  assert.equal(await check('你让他看一下'), undefined);
});

test('a less explicit reply cannot rely on a weak foreground match alone', async () => {
  const text = '那他觉得冰拿铁还得再调';
  const current = { ...drink, category: undefined, updatedAt: Date.now() };
  const candidates = [trip, current];
  const retrieval = retrieveRecent(text, candidates);
  assert.equal(retrieval.winner, current.id);
  const input = { localOnly: true, retrieval, sessions: candidates, foreground: current };
  assert.equal(await check(text, { ...input, retrieval: { ...retrieval, conflict: true } }), undefined);
  assert.equal(await check(text, input), undefined);
});
