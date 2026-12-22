import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createRecentIndex, retrieveRecent, withRecentReplies } from '../src/routing/recent-routes.mjs';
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
  const terminal = { address: 'a', cwd: sessions[0].cwd, turn: 1, labels: { 'supera.chat': 'local', 'supera.harness': 'codex' } };
  const reply = (text, completedAt = Date.now()) => index.observe(terminal, {
    status: 'ready', timeline: [{ status: 'completed', completedAt, messages: [{ role: 'assistant', text }] }],
  }, text);
  const requests = [], events = [], writes = [];
  const next = { followup: true, delivery: 'sent', retrieval: true,
    destination: { action: 'continue', sessionId: 'b', match: 'topic', evidence: 'SuperA 登录' } };
  const router = createRouter({
    environment: { SUPERA_ROUTE_PROVIDER: 'magpie' },
    gateway: { available: true, model: 'fixture', async complete(prompt, data) {
      requests.push(JSON.parse(JSON.stringify(data)));
      events.push(data.current ? 'check' : 'choose');
      if (next.error) throw next.error;
      return data.current ? { followup: next.followup } : next.destination;
    } },
  });
  const api = createRouteControl({
    router, primaryProvider: 'magpie', harnesses: [{ id: 'codex', executable: 'codex' }],
    workspaceRouting: () => { events.push('directory'); return true; },
    inventory: async () => ({
      sessions, loadRecaps: assert.fail,
      ...(next.retrieval && {
        currentContext: (s, query) => index.context(s, terminal, query),
        readCurrent: async session => {
          assert.equal(session.id, 'a');
          events.push('history');
          return next.snapshot;
        },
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
  return { api, sessions, plan, send, next, requests, events, writes, reply, terminal };
}

const align = '和 upstream 对齐吧，顺便测一下';

test('a new constraint can depend on the last question before the first answer arrives', async t => {
  const { api, plan, send, next, requests, sessions, writes, events } = fixture(t);
  sessions[0].title = '最近的咨询';
  const question = '业界是怎么实现实时语音交互的？';
  await send(question);
  sessions[0].state = 'working';
  next.followup = false;
  next.destination = { action: 'create', title: '新任务' };
  const line = '就是不使用 GPU 那种专用硬件的情况下，怎么尽可能做到';
  const stay = await plan(line);
  assert.equal(stay.sessionId, 'a');
  assert.deepEqual(requests[0], { text: line, current: {
    title: sessions[0].title, turns: [{ text: question }], inProgress: true,
  } });
  assert.deepEqual(events, ['check']);
  assert.equal(writes.length, 1);
  for (const follow of ['只靠本地算力，如何实现？', '如果没有网络还能不能做到', 'Without a GPU, how can we do that?']) {
    assert.equal((await plan(follow)).sessionId, 'a', follow);
  }
  assert.equal((await plan(line, { localOnly: true })).sessionId, 'a');
  assert.deepEqual(events, Array(4).fill('check'));
  for (const other of ['不使用云服务的情况下，怎么实现家庭相册？', '换个话题，不用网络怎么做到',
    '不使用 GPU，怎么做到？顺便查一下账单', 'Without a GPU, how can I implement a search engine?']) {
    assert.equal((await plan(other)).action, 'create', other);
  }
  assert.equal((await plan(line, { imageCount: 1 })).action, 'create');
  await Promise.all([api.dispatch(stay), api.dispatch(stay)]);
  assert.deepEqual(writes, [['a', question], ['a', line]]);
});

test('an unavailable router can only keep a constraint when the goal has recent evidence', async t => {
  const { plan, send, next, writes } = fixture(t);
  next.error = Object.assign(new Error(), { status: 503 });
  const line = '不用外部服务，怎么做到？';
  assert.equal((await plan(line)).mode, 'manual');
  await send('如何实现实时字幕？');
  assert.equal((await plan(line)).sessionId, 'a');
  assert.equal((await plan('不用外部服务，怎么搭建相册？')).mode, 'manual');
  assert.equal(writes.length, 1);
});

test('a missing goal without recent evidence cannot silently open an empty session', async t => {
  const { plan, send, next, sessions, events, writes } = fixture(t);
  next.followup = false;
  sessions[0].state = 'working';
  const line = '那不用外部服务，怎么才能做到？';
  assert.equal((await plan(line)).mode, 'manual');
  next.followup = true;
  assert.equal((await plan(line)).mode, 'manual');
  next.followup = false;
  next.delivery = 'draft';
  await send('这条没发出去');
  assert.equal((await plan(line)).mode, 'manual');
  next.delivery = 'sent';
  await send('怎么实现实时语音交互');
  next.retrieval = false;
  assert.equal((await plan(line)).mode, 'manual');
  next.retrieval = true;
  sessions[0].revision = 'different';
  assert.equal((await plan(line)).mode, 'manual');
  assert.deepEqual(events, Array(5).fill('check'));
  assert.equal(writes.length, 2);
});

const consent = { replyContext: { provider: 'magpie', model: 'fixture' } };
function visibleTurn(question, answer, startedAt = Date.now()) {
  return { status: answer ? 'completed' : 'inProgress', startedAt, messages: [
    { role: 'user', text: question }, { role: 'tool', text: 'TOOLRESULT' },
    ...(answer ? [{ role: 'assistant', text: answer }] : []),
  ], steps: [{ detail: 'PRIVATEOUTPUT' }], summary: 'PRIVATETHOUGHT', progress: ['PRIVATEPROGRESS'] };
}

test('opted-in recent replies go only to the exact continuity model, even with a pending question', async t => {
  const { plan, send, next, requests, events, sessions } = fixture(t);
  const question = '怎么实现实时字幕？';
  const pending = '有开源的办法吗？';
  await send(question);
  await send(pending);
  sessions[0].state = 'working';
  next.snapshot = { status: 'busy', threadId: 'private-thread', timeline: [
    visibleTurn('先前的问题', '早期的答案'), visibleTurn(question, '建议用时间标记。'), visibleTurn(pending),
  ] };
  await plan('继续', consent);
  assert.deepEqual(events, []);
  await plan('时间标记是什么意思？', consent);
  assert.deepEqual(events, ['history', 'check']);
  assert.deepEqual(requests[0].current.turns, [
    { text: '先前的问题', reply: '早期的答案' }, { text: question, reply: '建议用时间标记。' }, { text: pending },
  ]);
  assert.equal(requests[0].current.inProgress, true);
  assert.doesNotMatch(JSON.stringify(requests), /PRIVATE|TOOLRESULT|private-thread/);
  next.followup = false;
  await plan('回到 SuperA 登录排查', consent);
  assert.doesNotMatch(JSON.stringify(requests[2]), /字幕|时间标记|开源|早期/);
  for (const opts of [{}, { replyContext: { provider: 'magpie', model: 'changed' } },
    { replyContext: { provider: 'other', model: 'fixture' } }]) {
    next.followup = true;
    await plan('继续介绍时间同步', opts);
    assert.doesNotMatch(JSON.stringify(requests.at(-1)), /时间标记|早期/);
  }
  next.retrieval = false;
  await plan('继续介绍时间同步', consent);
  assert.equal(events.filter(e => e === 'history').length, 2);
});

test('recent context is bounded, excludes private material and preserves a queued question', () => {
  const now = Date.now();
  const snapshot = { status: 'ready', threadId: 'one', timeline: [
    visibleTurn('outside window', 'not shown'),
    visibleTurn('expired', 'stale', now - 1800001),
    visibleTurn('字幕同步', '建议先测量。\n密码 hidden\n```js\nsecretCode()\n```\n`inlineCode` 延迟补偿。\nhttps://private.invalid'),
    visibleTurn('下一步', '文'.repeat(400)),
  ] };
  const context = { turns: [{ text: '下一步' }, { text: '刚入队' }] };
  const view = withRecentReplies(context, snapshot, now + 100);
  assert.deepEqual(view.turns, [
    { text: '字幕同步', reply: '建议先测量。 延迟补偿。' },
    { text: '下一步', reply: '文'.repeat(240) }, { text: '刚入队' },
  ]);
  assert.equal(context.turns.length, 2);
  for (const change of [{ status: 'unavailable' }, { threadId: '' }, { timeline: [visibleTurn('unrelated', 'foreign')] }]) {
    assert.equal(withRecentReplies(context, { ...snapshot, ...change }), context);
  }
  assert.deepEqual(withRecentReplies({}, { ...snapshot, timeline: [visibleTurn('实时字幕', '先做时间同步')] }).turns,
    [{ text: '实时字幕', reply: '先做时间同步' }]);
});

test('a follow-up uses the previous answer locally without copying it into either model call', async t => {
  const { reply, plan, send, next, requests, events } = fixture(t);
  await send('请合入这批改动');
  reply('4 个 MR 已全部合入 main。PRIVATEANSWER 和 upstream 的差异仍待验证。');
  assert.equal((await plan(align)).sessionId, 'a');
  assert.deepEqual(requests[0].current, {
    title: '弹窗布局', turns: [{ text: '请合入这批改动' }], lastOutcome: 'merged', mentionsReply: true,
  });
  assert.deepEqual(events, ['check']);
  next.followup = false;
  assert.equal((await plan('回到 SuperA 登录排查')).sessionId, 'b');
  assert.deepEqual(events, ['check', 'check', 'directory', 'retrieve', 'choose']);
  assert.doesNotMatch(JSON.stringify(requests), /PRIVATEANSWER|待验证/);
  assert.doesNotMatch(JSON.stringify(requests[2]), /merged|mentionsReply|请合入/);
});

test('a missing model keeps a supported next step in place without dispatching during planning', async t => {
  const { api, reply, next, plan, events, writes, terminal } = fixture(t);
  next.error = Object.assign(new Error('private gateway body'), { status: 404 });
  assert.equal((await plan(align)).mode, 'manual');
  reply('4 个 MR 已全部合入 main。');
  const stay = await plan(align, { defaultHarness: 'claude' });
  assert.equal(stay.sessionId, 'a');
  assert.equal(stay.source, 'context');
  assert.deepEqual(events, ['check', 'check']);
  assert.deepEqual(writes, []);
  await Promise.all([api.dispatch(stay), api.dispatch(stay)]);
  assert.deepEqual(writes, [['a', align]]);
  for (const line of ['换个话题，和 upstream 对齐吧', '查一下另一个项目，顺便测一下', '回到支付回调', '再部署一下', '给我发到群里', '和 upstream 对齐吧，顺便删掉分支']) {
    const result = await plan(line);
    assert.equal(result.mode, 'manual');
    assert.match(result.reason, /Magpie/);
    assert.doesNotMatch(JSON.stringify(result), /private gateway body/);
  }
  assert.equal((await plan(align, { imageCount: 1 })).mode, 'manual');
  next.error = Object.assign(new Error(), { status: 503 });
  assert.equal((await plan('再跑一下测试')).sessionId, 'a');
  assert.equal((await plan(align, { localOnly: true })).sessionId, 'a');
  terminal.turn++;
  assert.equal((await plan(align)).mode, 'manual');
});

test('only fresh public reply evidence can support local continuity and a model veto still wins', async t => {
  const { reply, next, plan, requests } = fixture(t);
  next.error = Object.assign(new Error(), { status: 404 });
  reply('已更新 PRIVATEANSWER', Date.now() - 31 * 60_000);
  assert.equal((await plan(align)).mode, 'manual');
  reply('建议先检查 `已更新`。\n```\n已全部合入\n```');
  assert.equal((await plan(align)).mode, 'manual');
  reply('代码已经修改。');
  next.retrieval = false;
  assert.equal((await plan(align)).mode, 'manual');
  assert.deepEqual(requests.at(-1).current, { title: '弹窗布局' });
  next.retrieval = true;
  next.error = undefined;
  next.followup = 'false';
  assert.equal((await plan(align)).mode, 'manual');
  next.followup = false;
  next.destination = { action: 'create', title: '新任务' };
  assert.equal((await plan(align)).action, 'create');
});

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

test('a standalone deliverable cannot ride a bare follow-up verdict back into an unrelated task', async t => {
  const { api, plan, send, next, requests, sessions, writes, events } = fixture(t);
  sessions[0].title = '云端构建复测';
  await send('帮我写一个部署验证方案');
  await send('完成了');
  const text = '我想在科普专栏里再写一个视频脚本，讲从之前的静态图片到互动网页，主题是大模型的演进';
  next.destination = { action: 'create', title: '科普视频脚本' };
  const fresh = await plan(text);
  assert.equal(fresh.action, 'create');
  assert.deepEqual(events, ['check', 'directory', 'retrieve', 'choose']);
  assert.equal(requests[1].currentSessionId, null);
  assert.doesNotMatch(JSON.stringify(requests[1]), /云端构建|部署验证/);
  assert.equal(writes.length, 2);

  sessions[2].title = '科普专栏视频脚本';
  next.destination = { action: 'continue', sessionId: 'c', match: 'topic', evidence: '科普专栏' };
  const resume = await plan(text);
  assert.equal(resume.sessionId, 'c');
  await Promise.all([api.dispatch(resume), api.dispatch(resume)]);
  assert.deepEqual(writes.slice(2), [['c', text]]);

  next.destination = { action: 'continue', sessionId: 'a', match: 'followup' };
  assert.equal((await plan('帮我写一份天文观测手册，介绍南半球冬季星空和行星摄影')).mode, 'manual');
  assert.equal(writes.length, 3);
});

test('keep grounded edits, short answers and explicit targets in place without extra model calls', async t => {
  const { plan, send, next, sessions, events, reply } = fixture(t);
  sessions[0].title = '云端构建复测';
  await send('确认网关恢复状态');
  for (const line of [
    '帮我写一篇文章，把这次的结果整理成可交互的图文教程',
    '我想写一份网关恢复手册，列出操作步骤和回滚条件',
    '帮我写一份云端构建的复测报告，包括过程和建议',
    'Write an article about the above in accessible language',
    '好了没',
  ]) assert.equal((await plan(line)).sessionId, 'a', line);
  reply('后续可以检查星空摄影指南。');
  assert.equal((await plan('帮我写一篇星空摄影指南，介绍镜头选取和曝光时间')).sessionId, 'a');
  assert.equal((await plan('继续')).sessionId, 'a');
  const text = 'Please write a travel guide to historic gardens in Kyoto';
  assert.equal((await plan(text, { currentOnly: true })).sessionId, 'a');
  assert.equal((await plan(text, { imageCount: 1 })).sessionId, 'a');
  assert.deepEqual(events, Array(7).fill('check'));
  next.destination = { action: 'create', title: 'Kyoto gardens' };
  assert.equal((await plan(text)).action, 'create');
  next.error = Object.assign(new Error(), { status: 503 });
  assert.equal((await plan(text)).mode, 'manual');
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
