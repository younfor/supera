import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createRecentIndex, retrieveRecent } from '../src/routing/recent-routes.mjs';
import { createRouteControl } from '../src/routing/route-control.mjs';
import { createRouter } from '../src/routing/router.mjs';
import { explainRoute } from '../public/inbox.mjs';

const png = { type: 'image/png', data: 'iVBORw0KGgo=' };
const text = 'SuperA 登录报错';

function fixture(t) {
  const sessions = [
    ['a', '弹窗布局', '设计', 'layout'],
    ['b', 'SuperA 登录排查', '账号', 'supera'],
    ['c', '西湖日落', '旅行', 'trip'],
    ['d', '支付回调超时', '支付', 'billing'],
  ].map(([id, title, category, dir]) => ({
    id, title, category, cwd: '/private/' + dir, updatedAt: Date.now(), harness: 'codex', state: 'done',
  }));
  const index = createRecentIndex();
  t.after(index.clear);
  const requests = [], events = [], writes = [];
  const next = { followup: true, delivery: 'sent', retrieval: true,
    destination: { action: 'continue', sessionId: 'b', match: 'topic', evidence: 'SuperA 登录' } };
  const router = createRouter({
    environment: { SUPERA_ROUTE_PROVIDER: 'magpie' },
    gateway: { available: true, model: 'fixture', async complete(prompt, data) {
      requests.push(JSON.parse(JSON.stringify(data)));
      events.push(data.current ? 'check' : 'choose');
      return data.current ? { followup: next.followup } : next.destination;
    } },
  });
  const api = createRouteControl({
    router, primaryProvider: 'magpie', harnesses: [{ id: 'codex', executable: 'codex' }],
    workspaceRouting: () => { events.push('directory'); return true; },
    inventory: async () => ({
      sessions, loadRecaps: assert.fail,
      ...(next.retrieval && {
        currentContext: s => index.context(s),
        retrieve(query, candidates) {
          events.push('retrieve');
          assert.ok(!candidates.some(s => s.id === 'a'));
          return retrieveRecent(query, candidates);
        },
      }),
    }),
    launch: assert.fail, readProject: assert.fail,
    deliver: async (s, line) => { writes.push([s.id, line]); return { delivery: next.delivery, queued: next.queued }; },
    recordTurn: index.record, remember: async () => {},
  });
  const plan = (line, opts) => api.plan({ text: line, inbox: true, currentSessionId: 'a', ...opts });
  const send = async (line, image = false) => {
    const job = await plan(line, { currentOnly: true, imageCount: +image });
    return api.dispatch({ routeId: job.routeId, ...(image && { images: [png] }) });
  };
  return { api, sessions, plan, send, next, requests, events, writes };
}

test('same words can answer a screenshot question or switch tasks, without leaking candidates into stage one', async t => {
  const { api, send, plan, requests, events, next, writes, sessions } = fixture(t);
  await send('old text');
  await send('弹窗显示不完整');
  await send('我补一下标题', true);
  next.queued = true;
  await send('等我一下');
  next.delivery = 'draft';
  await send('unsent draft');
  next.delivery = 'sent';
  next.queued = false;
  const stay = await plan(text, { defaultHarness: 'claude' });
  assert.equal(stay.sessionId, 'a');
  assert.equal(stay.source, 'continuity');
  assert.match(explainRoute(stay), /续聊判断/);
  assert.deepEqual(events, ['check']);
  assert.deepEqual(requests[0], { text, current: { title: '弹窗布局',
    turns: [{ text: '弹窗显示不完整' }, { text: '我补一下标题', image: true }, { text: '等我一下' }] } });
  await Promise.all([api.dispatch(stay), api.dispatch(stay)]);
  assert.deepEqual(writes.filter(([, line]) => line === text), [['a', text]]);
  sessions[0].revision = 'new';
  sessions[0].title = '旅游规划';
  next.followup = false;
  const move = await plan(text);
  assert.equal(move.sessionId, 'b');
  assert.deepEqual(events, ['check', 'check', 'directory', 'retrieve', 'choose']);
  assert.deepEqual(requests[1], { text, current: { title: '旅游规划' } });
  assert.deepEqual(requests[2].sessions.map(s => s.id), ['b']);
  assert.equal(requests[2].text, text);
  assert.equal(requests[2].currentSessionId, null);
  assert.doesNotMatch(JSON.stringify(requests[2]), /弹窗|旅游规划|等我一下|private/);
  assert.match(explainRoute(move), /续聊判断.*BM25/);
  await api.dispatch(move);
  assert.deepEqual(writes.at(-1), ['b', text]);
});

test('a topic change retrieves before model selection, rejects the original session and allows independent work', async t => {
  const { plan, requests, next, writes, events } = fixture(t);
  next.followup = false;
  next.destination = { action: 'continue', sessionId: 'a', match: 'followup' };
  assert.equal((await plan('支付回调超时')).mode, 'manual');
  assert.deepEqual(events, ['check', 'directory', 'retrieve', 'choose']);
  assert.equal(requests[1].sessions[0].id, 'd');
  next.destination = { action: 'create', title: '月相' };
  assert.equal((await plan('为什么月亮会有盈亏？')).action, 'create');
  assert.ok(requests[3].sessions.length <= 2);
  assert.deepEqual(writes, []);
});

test('uncertain checks stop, while clear acknowledgements, direct and new targets bypass both stages', async t => {
  const { plan, next, events, writes } = fixture(t);
  assert.equal((await plan('好吧')).sessionId, 'a');
  assert.equal((await plan(text, { currentOnly: true, currentSessionId: 'b' })).sessionId, 'b');
  assert.equal((await plan(text, { createOnly: true, defaultHarness: 'codex', currentSessionId: undefined })).action, 'create');
  assert.deepEqual(events, []);
  next.followup = 'false';
  assert.equal((await plan(text)).mode, 'manual');
  assert.deepEqual(events, ['check']);
  assert.deepEqual(writes, []);
});

test('only confirmed excerpts and a yes/no question hint are available, scoped and expiring', t => {
  let clock = 1;
  const index = createRecentIndex(() => clock);
  t.after(index.clear);
  const session = { id: 's', createdAt: 8, cwd: '/test', harness: 'claude' };
  const terminal = { address: 's', created_ms: 8, turn: 3, labels: { 'supera.claude': 'protected' } };
  index.observe(terminal, { status: 'ready', messages: [{ role: 'assistant', text: 'private words?' }] }, 'first');
  index.record(session, '😀'.repeat(200), false);
  const view = index.context(session, terminal);
  assert.deepEqual(view, { turns: [{ text: '😀'.repeat(80) }], awaitingReply: true });
  for (const key of ['id', 'createdAt', 'revision', 'harness', 'cwd']) {
    assert.deepEqual(index.context({ ...session, [key]: 'different' }), {});
  }
  assert.equal(index.context({ ...session, temporary: true }), undefined);
  clock += 29 * 60_000;
  index.record(session, 'new', false);
  clock += 2 * 60_000;
  assert.deepEqual(index.context(session, terminal), { turns: [{ text: 'new' }] });
  index.clear();
  assert.deepEqual(index.context(session, terminal), {});
});
