import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  detailSelection, directRoute, includesHistory, inboxRows, latestDelivery, nextHistoryReads, sameSession, sameTurnMessages,
  deliveryNotice, explainRoute, routeIdentity, routingModel, turnPresentation, visibleRouteProfiles,
} from '../public/inbox.mjs';
import { inlinePanelSize, modelChoices, panelWidthBounds } from '../public/controls.mjs';
import { createRouteControl } from '../src/routing/route-control.mjs';
import { sameTrace } from '../public/activity-view.mjs';
import { conversation } from '../public/extensions.mjs';

test('the model picker groups routing titles without conflating provider keys or model IDs', () => {
  const entries = [
    { provider: 'magpie', model: 'traex/deepseek-v4.1-flash' },
    { provider: 'magpie:studio/ds', model: 'studio/ds', displayName: 'DeepSeek Flash' },
    { provider: 'dsh', model: 'deepseek-flash' },
    { provider: 'deepseek:api', model: 'deepseek-flash' },
    { provider: 'codex', model: 'gpt-6.3-astra' },
    { provider: 'ollama:alpha', model: 'alpha' },
  ].map(profile => routingModel(profile, true));
  const choices = modelChoices(entries);
  assert.deepEqual(choices.map(row => row.title), ['DeepSeek Flash', 'GPT-6.3 Astra', 'alpha']);
  assert.deepEqual(choices[0].options.map(row => row.targetId), ['magpie', 'magpie:studio/ds', 'dsh', 'deepseek:api']);
  assert.deepEqual(modelChoices(entries, 'Magpie studio')[0].options, [entries[1]]);
  assert.deepEqual(modelChoices(entries, 'traex/deepseek-v4.1-flash')[0].options, [entries[0]]);
  assert.equal(entries[4].source.detail, '本机模型目录');
  assert.deepEqual(entries.map(row => row.source.kind), ['magpie', 'magpie', 'client', 'api', 'client', 'local']);
});

test('the route and category pickers each preserve a saved Flash pin without duplicate rows', () => {
  const alias = { provider: 'magpie', model: 'traex/deepseek-v4.1-flash-1214' };
  const pin = { provider: 'magpie:' + alias.model, model: alias.model };
  const other = { provider: 'magpie:other/flash', model: 'other/flash' };
  const all = [alias, pin, other];
  assert.deepEqual(visibleRouteProfiles(all), [alias, other]);
  assert.deepEqual(visibleRouteProfiles(all, 'magpie'), [alias, other]);
  assert.deepEqual(visibleRouteProfiles(all, pin.provider), [pin, other]);
  assert.deepEqual(visibleRouteProfiles([pin, other]), [pin, other]);
});

test('dispatch warnings distinguish an unsent turn from an unacknowledged one', () => {
  for (const [delivery, message] of [['not_sent', '消息未发送。终端暂不可用。'], ['unknown', '请先检查目标会话。']]) {
    assert.equal(deliveryNotice({ delivery, message }), message);
  }
  const warning = deliveryNotice(new Error('herdr-core terminal.run failed (unavailable)'));
  assert.match(warning, /投递未确认.*原文已保留/);
  assert.doesNotMatch(warning, /herdr|terminal/);
});

test('routing explanations identify the real fallback and never suggest disabled inference ran', () => {
  const reason = '命中西湖日落';
  const plan = { durationMs: 1270, reason };
  const model = { modelMs: 1200, model: 'deepseek-flash', provider: 'dsh' };
  assert.equal(explainRoute(plan), reason);
  assert.equal(explainRoute({ ...plan, timing: model }), reason + '\nDeepSeek Flash 1.2 秒 · 共 1.3 秒');
  assert.equal(explainRoute({ timing: model, durationMs: 1200 }), 'DeepSeek Flash 1.2 秒');
  assert.match(explainRoute({ durationMs: 1350, timing: model }), /^准备候选 150 ms/);
  assert.equal(explainRoute({ source: 'context', durationMs: 3, timing: {} }), '本机续聊 · 共 3 ms');
  assert.equal(explainRoute({ source: 'title', durationMs: 0, timing: {} }), '本机匹配 · 共 <1 ms');
});

test('native order determines the latest reply when timestamps are equal or missing', () => {
  const sessions = [{ id: 't2' }, { id: 't1' }];
  for (const startedAt of [undefined, 100]) {
    const snapshots = new Map(sessions.map(s => [s.id, { timeline: [
      { id: 'z', startedAt, status: 'completed' }, { id: 'a', startedAt, status: 'failed' },
    ] }]));
    const rows = inboxRows(sessions, snapshots, new Map());
    assert.deepEqual(rows.map(r => r.key), ['t1/z', 't1/a', 't2/z', 't2/a']);
    assert.equal(rows.at(-1).status, 'failed');
  }
});

test('receipts merge by session and native turn ID, even with identical prompts and out-of-order replies', () => {
  const [a, b, archived] = [{ id: 't1' }, { id: 't2' }, { id: 't3', archived: true }];
  const user = { role: 'user', text: '继续' };
  const answer = { role: 'assistant', text: '出发' };
  const snapshots = new Map([
    ['t2', { timeline: [{ id: 'id', startedAt: 30, messages: [user] }] }],
    ['t1', { timeline: [{ id: 'id', startedAt: 40, messages: [answer] }] }],
    ['t3', { timeline: [{ id: 'old', startedAt: 1, messages: [user] }] }],
  ]);
  const receipt = { session: a, messages: [user], startedAt: 10, reason: '承接旅行' };
  const receipts = new Map(['id', 'other', 'expired'].map(id => {
    const key = 't1/' + id;
    return [key, { ...receipt, key, seen: id === 'expired' }];
  }));
  const rows = inboxRows([a, b, archived], snapshots, receipts, { key: 'pending' });
  assert.deepEqual(rows.map(row => row.key), ['t1/id', 't1/other', 't2/id', 'pending']);
  assert.deepEqual(rows[0].messages, [user, answer]);
  assert.equal(rows[0].reason, receipt.reason);
  assert.equal(inboxRows([b], snapshots, receipts).length, 1);
});

test('a handoff neither relabels a pending receipt nor merges it into a reused native turn ID', () => {
  const session = { id: 't1', harness: 'codex', cwd: '/a', title: 'First' };
  const key = 't1/turn';
  const receipts = new Map([[key, { session, key, startedAt: 1, reason: 'old', messages: [{ role: 'user', text: 'private draft' }] }]]);
  const turn = { id: 'turn', startedAt: 2, messages: [{ role: 'assistant', text: 'new reply' }] };
  const snapshots = new Map([['t1', { timeline: [turn] }]]);
  for (const change of [{ revision: 'v1' }, { harness: 'claude' }, { cwd: '/b' }]) {
    const next = { ...session, ...change };
    assert.equal(sameSession(session, next), false);
    assert.deepEqual(inboxRows([next], new Map(), receipts), []);
    const [visible] = inboxRows([next], snapshots, receipts);
    assert.deepEqual(visible.messages, turn.messages);
    assert.equal(visible.reason, undefined);
    assert.equal(visible.startedAt, 2);
  }
  const renamed = { ...session, title: 'Second' };
  assert.ok(sameSession(session, renamed));
  assert.equal(inboxRows([renamed], snapshots, receipts)[0].messages.length, 2);
});

test('explicit targets pin the terminal generation, tool, revision and directory before planning and dispatch', async () => {
  const original = { id: 't1', harness: 'codex', createdAt: 100, cwd: '/a', state: 'done' };
  const request = { ...directRoute(original), inbox: true, text: '继续' };
  assert.deepEqual(request, { currentOnly: true, currentSessionId: 't1', currentRevision: '',
    currentCreatedAt: 100, currentHarness: 'codex', cwd: '/a', inbox: true, text: '继续' });
  let current = original;
  const control = createRouteControl({
    harnesses: [{ id: 'codex', executable: '/codex' }, { id: 'claude', executable: '/claude' }],
    router: { decide: assert.fail },
    async inventory() { return { sessions: [current] }; },
    async deliver() { assert.fail('a changed destination must not receive the message'); },
  });
  for (const change of [{ cwd: '/b' }, { revision: 'next' }, { createdAt: 101 }, { harness: 'claude' }]) {
    current = original;
    const plan = await control.plan(request);
    current = { ...original, ...change };
    await assert.rejects(control.plan(request), { status: 409 });
    await assert.rejects(control.dispatch(plan), { status: 409 });
  }
  current = { ...original, title: 'Renamed' };
  assert.equal((await control.plan(request)).sessionId, original.id);
  for (const missing of ['currentCreatedAt', 'currentHarness', 'currentRevision']) {
    await assert.rejects(control.plan({ ...request, [missing]: undefined }), { status: 409 });
  }
  current = { ...original, createdAt: 101 };
  await assert.rejects(control.plan({ ...routeIdentity(original), text: '继续', inbox: true }), { status: 409 });
});

test('a newer side-panel send sets the next continuation even if an older send finishes later', async () => {
  const a = { id: 't1', harness: 'codex', cwd: '/a', state: 'done' };
  const b = { ...a, id: 't2', cwd: '/b', revision: 'next', createdAt: 101 };
  const last = latestDelivery(latestDelivery(null, a, 1), b, 3);
  assert.equal(latestDelivery(last, a, 2), last);
  assert.equal(directRoute(last).currentRevision, 'next');
  assert.equal(directRoute(last).currentCreatedAt, b.createdAt);
  assert.equal(directRoute(last).cwd, '/b');
  const control = createRouteControl({
    harnesses: [{ id: 'codex', executable: '/codex' }],
    async inventory() { return { sessions: [a, b] }; },
  });
  const plan = await control.plan({ inbox: true, text: '继续', ...routeIdentity(last) });
  assert.equal(plan.sessionId, b.id);
  assert.equal(plan.source, 'context');
});

test('manual task inspection replaces the side preview for only the current main send', () => {
  const a = { id: 'a' };
  const b = { id: 'b' };
  const request = { key: 'sending-1', order: 1, session: null };
  assert.deepEqual(detailSelection(b, request), { session: null, pending: request });
  const inspect = request.order;
  assert.deepEqual(detailSelection(b, request, inspect), { session: b, pending: null });
  request.session = a;
  assert.deepEqual(detailSelection(b, request, inspect), { session: b, pending: null });
  assert.equal(inboxRows([a, b], new Map(), new Map(), request).at(-1), request);
  assert.deepEqual(detailSelection(b, null, inspect), { session: b, pending: null });
  const next = { ...request, key: 'sending-2', order: 2 };
  assert.deepEqual(detailSelection(b, next, inspect), { session: a, pending: next });
});

test('history prioritizes the inspected task and waiting requests without a full idle scan', () => {
  const sessions = Array.from({ length: 30 }, (_, i) => ({ id: i + 1, chat: true, state: 'live' }));
  sessions[25].state = 'working';
  sessions[28].state = 'waiting';
  sessions[29].state = 'blocked';
  const selected = 29;
  const queue = new Set(sessions.filter((s, index) => includesHistory(s, index, selected)).map(s => s.id));
  const byId = new Map(sessions.map(s => [s.id, s]));
  assert.equal(queue.size, 27);
  assert.deepEqual(nextHistoryReads(queue, byId, new Set(), selected), [29, 30, 26]);
  const inflight = new Set([1, 2, 3]);
  assert.deepEqual(nextHistoryReads(queue, byId, inflight, selected), []);
  inflight.delete(1);
  assert.deepEqual(nextHistoryReads(queue, byId, inflight, selected), [29]);
  inflight.add(29);
  inflight.delete(2);
  assert.deepEqual(nextHistoryReads(queue, byId, inflight, 6), [6]);
  assert.ok(includesHistory({ ...sessions[25], state: 'done' }, 25, selected, sessions[25]));
  assert.ok(!includesHistory({ ...sessions[25], chat: false }, 25, selected));
});

test('unconfirmed sends can sync late by turn ID without timing out actual ongoing work', () => {
  const session = { id: 't1', chat: true, harness: 'codex', cwd: '/a' };
  const key = 't1/turn';
  const messages = [{ role: 'user', text: 'question' }];
  const receipt = { session, key, startedAt: 0, lastActivityAt: 1000, messages, status: 'inProgress' };
  const receipts = new Map([[key, receipt]]);
  const read = (status, timeline = [], now = 90_000) => inboxRows(
    [session], new Map([['t1', { status, timeline }]]), receipts, null, now);
  assert.equal(read('unavailable', [], 60_999)[0].status, 'inProgress');
  for (const status of ['unavailable', 'ready', 'starting']) assert.equal(read(status)[0].status, 'unconfirmed');
  for (const status of ['busy', 'approval']) assert.equal(read(status)[0].status, 'inProgress');
  const answer = { role: 'assistant', text: 'reply' };
  const [result, ...rest] = read('ready', [{ id: 'turn', status: 'completed', messages: [answer] }]);
  assert.equal(result.status, 'completed');
  assert.deepEqual(result.messages, [...messages, answer]);
  assert.equal(rest.length, 0);
  assert.equal(receipt.status, 'inProgress');
  receipt.lastActivityAt = 89_000;
  assert.equal(read('unavailable')[0].status, 'inProgress');
});

test('completed turn signatures skip trace serialization without missing visible changes', () => {
  const row = {
    status: 'completed', summary: '思考摘要', session: { title: '调试' },
    steps: [{ kind: 'command', status: 'completed', count: 1, detail: 'npm test' }],
    progress: [{ id: 'p1', after: 1, text: '检查完毕' }],
  };
  const first = turnPresentation(row, false, false);
  const cloned = structuredClone(row);
  assert.ok(sameTrace(first.trace, turnPresentation(cloned, false, false).trace));
  for (const key of ['steps', 'progress']) {
    const collection = cloned[key];
    collection.toJSON = () => assert.fail('serialized ' + key);
    assert.equal(turnPresentation(cloned, false, false).trace[key], collection);
    collection.push({ ...collection[0] });
    assert.ok(!sameTrace(first.trace, turnPresentation(cloned, false, false).trace));
    collection.pop();
  }
  assert.notEqual(first.signature, turnPresentation({ ...row, session: { title: '改名' } }, false, false).signature);
  assert.ok(!sameTrace(first.trace, turnPresentation({ ...row, summary: '更新' }, false, false).trace));
  assert.equal(turnPresentation(row, true, false).trace, null);
  const running = { ...row, status: 'inProgress' };
  assert.equal(turnPresentation(running, false, false).trace, null);
  assert.ok(turnPresentation({ ...running, approval: true }, false, true).trace);
});

test('a late relay renderer leaves approvals mounted but a different terminal or approval state invalidates them', () => {
  const session = { id: 't1', harness: 'codex', createdAt: 1, revision: '' };
  const row = { session, status: 'inProgress', approval: true };
  const signature = (next = row, side = false) => turnPresentation(next, false, side).signature;
  const before = signature();
  const saved = conversation.relay;
  try {
    conversation.relay = () => {};
    assert.equal(signature(), before);
    assert.notEqual(signature({ ...row, session: { ...session, createdAt: 2 } }), before);
    assert.notEqual(signature({ ...row, session: { ...session, revision: 'switched' } }), before);
    assert.notEqual(signature({ ...row, approval: false }), before);
    assert.notEqual(signature(row, true), before);
  } finally {
    if (saved === undefined) delete conversation.relay;
    else conversation.relay = saved;
  }
});

test('compact running turns ignore hidden assistant fragments but never ignore visible edits', () => {
  const user = { role: 'user', text: 'question' };
  const first = [user, { role: 'assistant', text: 'incomplete' }];
  const next = [{ ...user }, { role: 'assistant', text: 'complete' }];
  assert.ok(sameTurnMessages(first, next, true));
  assert.ok(sameTurnMessages(first, [user], true));
  assert.ok(!sameTurnMessages(first, [{ ...user, text: 'updated' }], true));
  assert.ok(!sameTurnMessages(first, next, false));
  assert.ok(!sameTurnMessages(first, [user], false));
  assert.ok(sameTurnMessages(next, structuredClone(next), false));
  const hidden = { role: 'assistant', get text() { assert.fail('hidden body was read'); } };
  assert.ok(sameTurnMessages(first, [user, hidden], true));
});

test('one composer launches once, switches topics, resumes the first task and fast-paths simple continuations', async () => {
  const sessions = [];
  const sent = [];
  const inputs = [];
  const router = { async decide(data) {
    inputs.push(data);
    if (inputs.length === 2) return { mode: 'model', action: 'continue', sessionId: 't1', category: '旅行' };
    return { mode: 'model', action: 'create', title: data.text, harness: 'codex', category: sessions.length ? '咖啡' : '旅行' };
  } };
  const api = createRouteControl({
    harnesses: [{ id: 'codex', executable: '/codex' }], router,
    async inventory() { return { sessions: [...sessions] }; },
    async launch(data) {
      const session = { ...data, id: 't' + (sessions.length + 1), chat: true };
      sessions.push(session);
      return session;
    },
    async deliver({ id }, text, images, options) {
      sent.push([id, text, Boolean(options?.created)]);
      return { delivery: 'sent', turnId: 'turn' + sent.length };
    },
    async remember(id, summary, category) {
      const session = sessions.find(s => s.id === id);
      session.summary = summary;
      if (category) return (session.category = category);
    },
  });
  for (const text of ['拍西湖日落', '冰拿铁配比', '西湖几点日落', '继续']) {
    if (sent.length === 2) delete sessions[0].category;
    const plan = await api.plan({ text, currentSessionId: sent.at(-1)?.[0], inbox: true });
    const [first, second] = await Promise.all([api.dispatch(plan), api.dispatch(plan)]);
    assert.equal(first.turnId, second.turnId);
    assert.ok(!('summary' in first.session));
  }
  assert.deepEqual(sent, [['t1', '拍西湖日落', true], ['t2', '冰拿铁配比', true], ['t1', '西湖几点日落', false], ['t1', '继续', false]]);
  assert.equal(sessions.length, 2);
  assert.equal(sessions[0].category, '旅行');
  assert.deepEqual(inputs.map(data => data.currentSessionId), ['t1', 't2']);
  assert.ok(inputs.every(data => data.inbox));
});

test('only configured profiles are accepted, and a test never reads real tasks or produces a dispatchable plan', async () => {
  let inventoryReads = 0;
  const api = createRouteControl({
    harnesses: [], async inventory() { inventoryReads++; return { sessions: [] }; },
    alternatives: new Map([['dsh', { async decide(data) {
      assert.equal(data.sessions.length, 2);
      assert.equal(data.currentSessionId, 't2');
      return { action: 'continue', sessionId: 't1' };
    } }]]),
  });
  await assert.rejects(api.plan({ provider: 'untrusted' }), { status: 400 });
  await assert.rejects(api.probe({ provider: 'untrusted' }), { status: 400 });
  const result = await api.probe({ provider: 'dsh' });
  assert.equal(result.matched, true);
  assert.equal(inventoryReads, 0);
  assert.ok(!('routeId' in result));
});

test('one-shot replies require an active target and never fall through to a different task', async () => {
  const session = { id: 't2', harness: 'codex', state: 'idle' };
  const api = createRouteControl({
    harnesses: [{ id: 'codex', executable: '/codex' }],
    async inventory() { return { sessions: [session] }; },
    async deliver() { return { delivery: 'draft' }; },
  });
  const input = { inbox: true, currentOnly: true, text: '那就试试' };
  await assert.rejects(api.plan({ ...input, currentSessionId: 't1' }), { status: 409 });
  const plan = await api.plan({ ...input, currentSessionId: 't2' });
  session.state = 'finished';
  await assert.rejects(api.dispatch(plan), { status: 409 });
});

test('desktop splitters spend only the room left by the main pane and the other sidebar', () => {
  assert.deepEqual(panelWidthBounds(1366, 260, false), { min: 250, max: 626 });
  assert.deepEqual(panelWidthBounds(1366, 396, true), { min: 196, max: 490 });
  assert.equal(panelWidthBounds(1920, 0, false).max, 1440);
  assert.equal(panelWidthBounds(1920, 0, true).max, 1440);
  assert.equal(panelWidthBounds(1000, 250, true).max, 350);
  assert.equal(panelWidthBounds(769, 196, false).max, 253);
  assert.equal(panelWidthBounds(769, 250, true).max, 199);
});

test('stacked task pane keeps its share of the space above the composer', () => {
  assert.equal(inlinePanelSize(660).size, 300);
  assert.equal(inlinePanelSize(660, NaN).size, 300);
  assert.equal(inlinePanelSize(660, 1.25).size, 300);
  assert.equal(inlinePanelSize(660, .60).size, 396);
  assert.equal(inlinePanelSize(840, .60).size, 504);
});

test('both panes remain reachable at the drag limits and with the software keyboard open', () => {
  assert.equal(inlinePanelSize(660, .01).size, 200);
  assert.equal(inlinePanelSize(660, .99).size, 660 - 108);
  for (const height of [150, 220, 270, 360, 660, 1200]) {
    const { min, max, size } = inlinePanelSize(height, .45);
    assert.ok(0 < min && min <= size && size <= max && max < height);
    assert.equal(inlinePanelSize(height, min / height).size, min);
    assert.equal(inlinePanelSize(height, max / height).size, max);
  }
});

test('history validators only reuse an exact in-memory snapshot and never mask request errors', async t => {
  const { readChatSnapshot } = await import('../public/inbox.mjs');
  const tag = '"chat-tag"';
  let status = 200;
  let message = 'one';
  let expected;
  let tagged = true;
  const controller = new AbortController();
  const read = (previous, view = 'inbox') =>
    readChatSnapshot('/api/sessions/t1/chat?view=' + view, previous, controller.signal);
  t.mock.method(globalThis, 'fetch', async (path, { cache, headers }) => {
    assert.equal(cache, 'no-store');
    assert.equal(headers['If-None-Match'], expected);
    if (status === 304) return new Response(null, { status });
    return Response.json(status === 200 ? { message } : { error: message }, {
      status, headers: tagged ? { ETag: tag } : {},
    });
  });

  const first = await read();
  status = 304;
  expected = tag;
  assert.equal(await read(first), first);
  status = 200;
  expected = undefined;
  assert.notEqual(await read(first, 'detail'), first);
  assert.notEqual(await read({ ...first }), first);
  status = 409;
  expected = tag;
  message = '会话已归档';
  await assert.rejects(read(first), /已归档/);
  status = 200;
  message = 'two';
  const updated = await read(first);
  assert.equal(updated.message, 'two');
  assert.notEqual(updated, first);
  tagged = false;
  expected = undefined;
  const legacy = await read();
  assert.equal(await read(legacy), legacy);
});

test('instant-reopen memory is bounded and never replays a different task environment', async () => {
  const { recentChats } = await import('../public/inbox.mjs');
  const chats = recentChats(2, 1200);
  const a = { id: 'a', cwd: '/tmp/a', harness: 'codex' };
  const b = { ...a, id: 'b' };
  const c = { ...a, id: 'c' };
  const entry = { messages: [{ text: '工作记录' }] };
  chats.set(a, entry);
  chats.set(b, entry);
  chats.set(a, entry);
  chats.set(c, entry);
  assert.equal(chats.get(b), undefined);
  assert.equal(chats.get(a), entry);
  assert.equal(chats.get({ ...a, revision: 'next' }), undefined);
  assert.equal(chats.get({ ...a, createdAt: 100 }), undefined);
  assert.equal(chats.get({ ...a, harness: 'claude' }), undefined);
  chats.set(b, { messages: [{ text: 'a'.repeat(400) }] });
  assert.equal(chats.get(a), undefined);
  assert.equal(chats.get(c), undefined);
  chats.set(b, { messages: [{ text: 'a'.repeat(1200) }] });
  assert.equal(chats.get(b), undefined);
  chats.set(a, entry);
  chats.set(b, entry);
  chats.retain([{ ...a, archived: true }, { ...b, cwd: '/tmp/other' }]);
  assert.equal(chats.get(a), undefined);
  assert.equal(chats.get(b), undefined);
});
