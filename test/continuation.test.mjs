import assert from 'node:assert/strict';
import { test } from 'node:test';
import { bypassWorkspaceShortcut, continuation, localScorer } from '../src/routing/continuation.mjs';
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
    assert.equal(await check(text, { score: assert.fail }), undefined, text);
  }
});

test('ambiguous, conflicting or unrelated messages never take the shortcut', async () => {
  for (const text of ['先不聊之前的冰拿铁，帮我订机票', '忘掉之前的冰拿铁，看看日落', '先放下之前的冰拿铁，帮我订机票']) {
    assert.equal(await check(text, { score: assert.fail }), undefined);
  }
  for (const text of ['上海看日出推荐几个地方', '别用之前的冰拿铁配比', '之前的西湖日落和冰拿铁',
    '新建一个冰拿铁任务', '之前的冰拿铁，另外帮我看看航班', '之前的那个呢', '杭州西湖日落']) {
    assert.equal(await check(text, { score: assert.fail }), undefined);
  }
  assert.equal(await check('之前的冰拿铁', { sessions: [drink, { ...drink, id: 't4' }] }), undefined);
});

test('shared follow-up language in a renamed title does not count as topic evidence', async () => {
  for (const [title, text] of [
    ['刚刚那份文档', '刚刚那份咖啡原料是多少？'],
    ['回到上面那个提案', '回到上面那个餐厅，几点开门？'],
    ['Continue the last conversation', 'Back to last conversation on GitHub'],
  ]) assert.equal(await check(text, { sessions: [{ ...trip, title }], score: assert.fail }), undefined);
  const renamed = { ...trip, title: '回到上面那个西湖日落' };
  assert.deepEqual(await check('之前说的西湖日落', { sessions: [renamed] }), { id: trip.id, source: 'title' });
});

const route = { type: 'choice', choice: 'a', probabilities: { a: .96, b: .02, new: .02 }, confidence: .91 };

test('a local choice needs independent title evidence and cannot route to another ID', async () => {
  const weak = '之前说的西湖是哪里？';
  for (const override of [{}, { confidence: .32 }, { choice: 'b' }, { choice: 'new' }, { choice: 't2' }, { probabilities: { a: .7 } }]) {
    let calls = 0;
    const score = localScorer(async (text, options) => {
      assert.equal(text, weak);
      assert.doesNotMatch(JSON.stringify(options), /private|t2|t3/);
      calls++;
      return { ...route, ...override };
    });
    const result = await check(weak, { score });
    assert.equal(calls, 1);
    if (Object.keys(override).length) assert.equal(result, undefined);
    else assert.deepEqual(result, { id: trip.id, source: 'jev' });
  }
});

test('a stopped scorer, opt-out and images fall back once, while cancellation stops planning', async () => {
  let calls = 0;
  let fallback = 0;
  const controller = new AbortController();
  const api = createRouteControl({
    score: localScorer(async () => {
      if (++calls === 2) controller.abort();
      throw new Error('offline');
    }),
    router: { decide() { fallback++; return { action: 'create' }; } },
    inventory: async () => ({ sessions }),
    harnesses: [{ id: 'codex', executable: '/codex' }],
  });
  const body = { text: '上次说的西湖呢', currentSessionId: drink.id, inbox: true };
  for (const extra of [{}, { local: false }, { imageCount: 1 }]) assert.equal((await api.plan({ ...body, ...extra })).action, 'create');
  assert.equal(calls, 1);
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

test('only a real local request counts as a fallback and model timing excludes preparation', async t => {
  let clock = 100;
  t.mock.method(Date, 'now', () => clock);
  let state = 'off';
  const api = createRouteControl({
    score: localScorer(async (text, criteria, signal, onLocal) => {
      onLocal(state === 'off' ? 'off' : 'started');
      if (state === 'off') return;
      clock += 60;
      return state === 'match' ? route : { ...route, confidence: .25 };
    }),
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
  assert.deepEqual((await api.plan(body)).timing, { ...direct, jevSkipped: 'off' });
  state = 'weak';
  assert.deepEqual((await api.plan({ ...body, text: '独立问题' })).timing, direct);
  assert.deepEqual((await api.plan({ ...body, imageCount: 1 })).timing, direct);
  assert.deepEqual((await api.plan({ ...body, local: false })).timing, direct);
  assert.equal((await api.plan({ ...body, currentOnly: true })).timing, undefined);
  const fallback = await api.plan(body);
  assert.deepEqual(fallback.timing, { ...direct, jevMs: 60 });
  assert.equal(fallback.durationMs, 1265);
  state = 'match';
  const local = await api.plan(body);
  assert.deepEqual(local.timing, { jevMs: 60 });
  assert.equal(local.source, 'jev');
  assert.equal(local.durationMs, 65);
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

test('a remaining-work question without punctuation can reach the local scorer with a retrieval candidate', async () => {
  const retrieval = { ordered: sessions, winner: trip.id, strong: false };
  let calls = 0;
  const score = async () => { calls++; return trip.id; };
  assert.deepEqual(await check('西湖日落还有哪些要准备的', { score, retrieval }), { id: trip.id, source: 'jev' });
  assert.equal(await check('西湖日落还剩什么', { score, retrieval: { ...retrieval, conflict: true } }), undefined);
  assert.equal(calls, 1);
});
