import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createRouteControl } from '../src/routing/route-control.mjs';
import { readClaudeRoutingRecaps } from '../server.mjs';

const harnesses = ['codex', 'claude', 'pi', 'trae', 'antigravity', 'shell'].map(id => ({ id, executable: '/' + id }));
const pi = { id: 't1', title: '登录回归', harness: 'pi', cwd: '/work', state: 'idle', summary: '登录超时' };
const claude = { id: 't2', title: '晚饭', harness: 'claude', cwd: '/work', state: 'idle', summary: '我刚饿了' };
const shell = { id: 't3', title: 'Shell', harness: 'shell', cwd: '/work', state: 'live' };
const stopped = { id: 't4', title: '旧任务', harness: 'codex', cwd: '/work', state: 'finished' };
const png = { type: 'image/png', data: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+wltEAAAAASUVORK5CYII=' };
const jpeg = { type: 'image/jpeg', data: Buffer.from([0xff, 0xd8, 0xff, 0xd9]).toString('base64') };
const webp = { type: 'image/webp', data: Buffer.from('RIFF\x04\0\0\0WEBP', 'latin1').toString('base64') };

function fixture(decision, delivery = 'draft', readProject, recaps = {}, options = {}) {
  let seen;
  const launches = [];
  const deliveries = [];
  const remembered = [];
  const inventoryReads = [];
  const recapReads = [];
  const entries = [pi, claude, shell, stopped];
  const api = createRouteControl({
    explicitTargetsOnly: options.explicitTargetsOnly,
    router: { async decide(input) { seen = input; return decision; }, ...options.primary }, harnesses, readProject,
    alternatives: options.alternatives, primaryProvider: options.primaryProvider, saveCategory: options.saveCategory,
    async inventory(options) {
      inventoryReads.push(options);
      return { sessions: entries, loadRecaps: options?.includeRecaps ? async ids => {
        recapReads.push([...ids]);
        return new Map(Object.entries(recaps).filter(([id]) => ids.has(id)));
      } : undefined };
    },
    async launch(input, launchOptions) {
      launches.push({ input, options: launchOptions });
      return { id: 't5', title: input.title, harness: input.harness, cwd: input.cwd, state: 'live',
        ...(options.chat && { chat: true }) };
    },
    async deliver(session, text, images, deliveryOptions) {
      deliveries.push({ session, text, ...(images && { images }), ...(deliveryOptions && { options: deliveryOptions }) });
      if (typeof delivery === 'function') return delivery();
      return typeof delivery === 'string' ? { delivery } : delivery;
    },
    async remember(id, summary) { remembered.push({ id, summary }); },
  });
  return { api, launches, deliveries, remembered, inventoryReads, recapReads, entries, get seen() { return seen; } };
}

test('explicit delivery never consults a routing model or picks a different thread', async () => {
  const state = fixture(null, 'sent', null, {}, {
    explicitTargetsOnly: true, primary: { configured: true, decide: assert.fail, isFollowup: assert.fail },
  });
  const draft = { text: '接着做晚饭，切换到 Claude', inbox: true };
  for (const stale of [{}, { currentSessionId: pi.id }, { localOnly: true }, { imageCount: 1 }]) {
    await assert.rejects(state.api.plan({ ...draft, ...stale }), { status: 409 });
  }
  const direct = await state.api.plan({ ...draft, currentOnly: true, currentSessionId: pi.id });
  assert.equal(direct.sessionId, pi.id);
  assert.equal(direct.action, 'continue');
  const fresh = await state.api.plan({ ...draft, createOnly: true, defaultHarness: 'codex' });
  assert.equal(fresh.action, 'create');
  assert.equal(fresh.harness, 'codex');
  const empty = createRouteControl({ explicitTargetsOnly: true, harnesses,
    router: { configured: true, decide: assert.fail }, inventory: async () => ({ sessions: [] }) });
  assert.equal((await empty.plan(draft)).source, 'first');
});

test('plan never delivers and continuation immediately binds the selected harness to the original text', async () => {
  const state = fixture({ mode: 'model', action: 'continue', sessionId: claude.id, candidates: [] });
  const text = '  我晚饭吃什么？\n  ';
  const { routeId } = await state.api.plan({ text, currentSessionId: pi.id });
  assert.deepEqual(state.seen.sessions.map(item => item.id), [pi.id, claude.id]);
  assert.equal(state.seen.currentSessionId, pi.id);
  assert.equal(state.seen.defaultHarness, 'pi');
  assert.equal(state.deliveries.length, 0);
  const [first, second] = await Promise.all([state.api.dispatch({ routeId }), state.api.dispatch({ routeId })]);
  assert.deepEqual(first, second);
  assert.equal(first.session.id, claude.id);
  assert.equal(first.session.summary, undefined);
  assert.deepEqual(state.deliveries, [{ session: claude, text }]);
  assert.deepEqual(state.remembered, []);
});

test('retired harness sessions are never routing candidates or new launch targets', async () => {
  const state = fixture({ mode: 'model', action: 'continue', sessionId: claude.id, candidates: [] });
  const old = { ...pi, id: 't8', harness: 'gemini', chat: true };
  state.entries.push(old);
  const text = '我晚饭吃什么？';
  await state.api.plan({ text, currentSessionId: pi.id });
  assert.ok(!state.seen.sessions.some(s => s.id === old.id));
  assert.ok(!state.seen.harnesses.includes(old.harness));
  await assert.rejects(state.api.plan({ text, currentOnly: true, currentSessionId: old.id }), { status: 409 });
  await assert.rejects(state.api.plan({ text, inbox: true, createOnly: true, defaultHarness: old.harness }), { status: 400 });
  assert.equal(state.launches.length + state.deliveries.length, 0);
});

test('only confirmed delivery becomes future routing context', async () => {
  const state = fixture({ mode: 'model', action: 'continue', sessionId: claude.id, candidates: [] }, 'sent');
  const { routeId } = await state.api.plan({ text: '晚饭吃什么' });
  assert.equal((await state.api.dispatch({ routeId })).delivery, 'sent');
  assert.deepEqual(state.remembered, [{ id: claude.id, summary: '我刚饿了 · 晚饭吃什么' }]);
});

test('native queue receipts are replayable without treating a queued message as processed', async () => {
  const receipt = { delivery: 'sent', queued: true, message: '等待 Claude 处理。' };
  const state = fixture({ mode: 'model', action: 'continue', sessionId: claude.id, candidates: [] }, receipt);
  const text = '  搞的咋样了  ';
  const { routeId } = await state.api.plan({ text, currentSessionId: claude.id });
  const result = await state.api.dispatch({ routeId });
  assert.deepEqual(result, { session: { id: claude.id, title: claude.title, harness: claude.harness, cwd: claude.cwd, state: claude.state }, ...receipt });
  assert.deepEqual(await state.api.dispatch({ routeId }), result);
  assert.deepEqual(state.deliveries, [{ session: claude, text }]);
  assert.deepEqual(state.remembered, []);
});

test('prefill waits for pinned dispatch, replays one write and preserves the original draft outcome', async () => {
  const delivery = Promise.withResolvers();
  const writing = Promise.withResolvers();
  const decision = { mode: 'model', action: 'continue', sessionId: claude.id, candidates: [] };
  const state = fixture(decision, () => delivery.promise);
  const text = '  第一行\n第二行  ';
  const { routeId } = await state.api.plan({ text });
  const body = { routeId, sessionId: claude.id, text: '请求正文不能覆盖原文' };
  const writes = [];
  const write = async (session, nativeInput) => {
    writes.push({ id: session.id, nativeInput });
    writing.resolve();
    return { status: 'filled' };
  };
  await assert.rejects(state.api.prefill(body, write), { status: 404 });
  const dispatch = state.api.dispatch({ routeId });
  const first = state.api.prefill(body, write);
  const concurrent = state.api.prefill(body, write);
  const wrong = assert.rejects(state.api.prefill({ ...body, sessionId: pi.id }, write), { status: 409 });
  assert.deepEqual(writes, []);
  delivery.resolve({ delivery: 'draft', autoFill: true, nativeInput: '文本消息忽略这个字段' });
  await writing.promise;
  const receipt = { status: 'filled' };
  assert.deepEqual(await first, receipt);
  assert.deepEqual(await concurrent, receipt);
  assert.deepEqual(await state.api.prefill(body, write), receipt);
  await wrong;
  assert.deepEqual(writes, [{ id: claude.id, nativeInput: text }]);
  assert.equal((await dispatch).delivery, 'draft');
  assert.equal((await state.api.dispatch({ routeId })).delivery, 'draft');
  assert.deepEqual(state.remembered, []);
});

test('prefill refuses an unknown route, deliveries marked ineligible and unstaged images', async () => {
  const decision = { mode: 'model', action: 'continue', sessionId: claude.id, candidates: [] };
  const write = () => assert.fail('ineligible route tried to write to a terminal');
  for (const [delivery, images] of [
    [{ delivery: 'draft' }],
    [{ delivery: 'sent', autoFill: true }],
    [{ delivery: 'draft', autoFill: true }, [png]],
    [{ delivery: 'draft', autoFill: true, nativeInput: '看图' }, [png]],
  ]) {
    const state = fixture(decision, delivery);
    const { routeId } = await state.api.plan({ text: '看图', imageCount: images?.length });
    await state.api.dispatch({ routeId, images });
    await assert.rejects(state.api.prefill({ routeId, sessionId: claude.id }, write), { status: 409 });
    await assert.rejects(state.api.prefill({ routeId: 'unknown', sessionId: claude.id }, write), { status: 404 });
  }
});

test('prefill uses authoritative prepared image paths and does not repeat a known fallback', async () => {
  const target = { mode: 'model', action: 'continue', sessionId: claude.id, candidates: [] };
  const nativeInput = '看图 @/fixture/prepared.png';
  const state = fixture(target, { delivery: 'draft', autoFill: true, nativeInput });
  const { routeId } = await state.api.plan({ text: '看图', imageCount: 1 });
  await state.api.dispatch({ routeId, images: [png] });
  let writes = 0;
  const write = (session, text) => {
    writes++;
    assert.equal(session.id, claude.id);
    assert.equal(text, nativeInput);
    return { status: 'draft', message: '输入框尚未准备好。' };
  };
  const request = { routeId, sessionId: claude.id, nativeInput: '@/fixture/replacement.png' };
  assert.deepEqual(await state.api.prefill(request, write), { status: 'draft', message: '输入框尚未准备好。' });
  assert.deepEqual(await state.api.prefill(request, write), { status: 'draft', message: '输入框尚未准备好。' });
  assert.equal(writes, 1);
  assert.deepEqual(state.remembered, []);
});

test('prefill caches a thrown or invalid callback result as uncertain without replaying input', async () => {
  const decision = { mode: 'model', action: 'continue', sessionId: claude.id, candidates: [] };
  for (const write of [() => { throw new Error('connection lost'); }, () => ({ status: 'sent' })]) {
    const state = fixture(decision, { delivery: 'draft', autoFill: true });
    const { routeId } = await state.api.plan({ text: '继续' });
    await state.api.dispatch({ routeId });
    const request = { routeId, sessionId: claude.id };
    const receipt = await state.api.prefill(request, write);
    assert.equal(receipt.status, 'unknown');
    let repeats = 0;
    assert.deepEqual(await state.api.prefill(request, () => { repeats++; }), receipt);
    assert.equal(repeats, 0);
    assert.deepEqual(state.remembered, []);
  }
});

test('planning includes a nonactive candidate recap without carrying it into delivery or history', async () => {
  const recap = '讨论看不到代码时如何规划';
  const state = fixture({ mode: 'model', action: 'continue', sessionId: claude.id, candidates: [] },
    'sent', undefined, { [claude.id]: recap });
  const text = '看不到代码咋规划啊';
  const { routeId } = await state.api.plan({ text, currentSessionId: pi.id });
  assert.deepEqual(state.seen.sessions, [pi, { ...claude, recap }]);
  assert.deepEqual(state.recapReads, [[pi.id, claude.id]]);

  const result = await state.api.dispatch({ routeId });
  assert.equal(result.session.recap, undefined);
  assert.deepEqual(state.deliveries, [{ session: claude, text }]);
  assert.deepEqual(state.inventoryReads, [{ currentSessionId: pi.id, includeRecaps: true }, undefined]);
  assert.deepEqual(state.remembered, [{ id: claude.id, summary: '我刚饿了 · ' + text }]);
});

test('recap reads prefer the active Claude session, cap recent candidates, and skip unverified screens', async () => {
  const terminal = (address, status_ms, fields = {}) => ({
    address, status_ms, labels: { 'supera.owner': 'native', 'supera.harness': 'claude' },
    state: 'live', status: { app: 'claude-code', state: 'done' }, turn: 1, ...fields,
  });
  const terminals = [
    terminal('active', 1), terminal('old', 2), terminal('latest', 100), terminal('timeout', 90),
    terminal('partial', 80), terminal('middle', 70), terminal('finished', 200, { state: 'finished' }),
    terminal('busy', 190, { status: { app: 'claude-code', state: 'working' } }),
    terminal('idle-new', 180, { status: { app: 'claude-code', state: 'idle' }, turn: 0 }),
    terminal('foreign', 170, { labels: { 'supera.harness': 'claude' } }),
  ];
  const calls = [];
  async function request(method, params, timeout) {
    calls.push({ method, ...params, timeout });
    if (params.terminal === 'timeout') throw new Error('fixture timeout');
    return { complete: params.terminal !== 'partial', how: 'screen',
      text: `Other output\n※ recap: Task ${params.terminal} (turn off recaps in /config)` };
  }
  const withActive = await readClaudeRoutingRecaps(terminals, 'active', request);
  assert.deepEqual(calls, ['active', 'latest', 'timeout', 'partial'].map(terminal =>
    ({ method: 'terminal.read', terminal, lines: 0, timeout: 650 })));
  assert.deepEqual([...withActive], [['active', 'Task active'], ['latest', 'Task latest']]);

  calls.length = 0;
  const noActive = await readClaudeRoutingRecaps(terminals, undefined, request);
  assert.deepEqual(calls.map(call => call.terminal), ['latest', 'timeout', 'partial', 'middle']);
  assert.deepEqual([...noActive], [['latest', 'Task latest'], ['middle', 'Task middle']]);
});

test('a new task creates one isolated target and returns the unsent original as a user draft', async () => {
  const state = fixture({ mode: 'model', action: 'create', title: '徒步路线', harness: 'pi', category: '生活', candidates: [] });
  const { routeId } = await state.api.plan({ text: '规划徒步', currentSessionId: claude.id });
  const result = await state.api.dispatch({ routeId });
  assert.equal((await state.api.dispatch({ routeId })).session.id, result.session.id);
  assert.equal(result.delivery, 'draft');
  assert.deepEqual(state.launches, [{
    input: { harness: 'pi', title: '徒步路线', cwd: '/work', category: '生活' },
    options: { automaticTitle: true },
  }]);
  assert.equal(state.deliveries.length, 0);
});

test('new-task classification uses the same workspace project as session launch', async () => {
  const project = { name: 'SuperA', purpose: '管理原生终端会话' };
  const paths = [];
  const state = fixture({ mode: 'model', action: 'create', title: '修复终端重连', harness: 'pi', category: 'SuperA' }, 'draft', async cwd => {
    paths.push(cwd);
    return project;
  });
  const { routeId } = await state.api.plan({ text: '修一下终端断线重连', currentSessionId: claude.id });
  assert.deepEqual(state.seen.project, project);
  assert.deepEqual(paths, [claude.cwd]);
  await state.api.dispatch({ routeId });
  assert.equal(state.launches[0].input.cwd, claude.cwd);
  assert.equal(state.launches[0].input.category, 'SuperA');
});

test('only an eligible candidate or explicit new task can resolve clarification', async () => {
  const state = fixture({ mode: 'manual', action: 'clarify', candidates: [{ id: pi.id, title: pi.title, harness: pi.harness }] });
  const { routeId } = await state.api.plan({ text: '那个怎么样', currentSessionId: pi.id });
  await assert.rejects(state.api.dispatch({ routeId, sessionId: shell.id }), { status: 400 });
  assert.equal((await state.api.dispatch({ routeId, sessionId: pi.id })).session.id, pi.id);
  await assert.rejects(state.api.dispatch({ routeId, create: true, harness: 'claude' }), { status: 409 });
  assert.equal(state.deliveries.length, 1);
});

test('image-only messages continue the selected harness without asking the router to infer a topic', async () => {
  const state = fixture(null, 'sent');
  const plan = await state.api.plan({ text: '  ', imageCount: 1, currentSessionId: claude.id });
  assert.equal(plan.sessionId, claude.id);
  assert.equal(plan.action, 'continue');
  assert.equal(state.seen, undefined);
  const first = await state.api.dispatch({ routeId: plan.routeId, images: [png] });
  assert.equal(first.delivery, 'sent');
  assert.equal(first.images, undefined);
  assert.deepEqual(first, await state.api.dispatch({ routeId: plan.routeId, images: [png] }));
  await assert.rejects(state.api.dispatch({ routeId: plan.routeId, images: [jpeg] }), { status: 409 });
  assert.deepEqual(state.deliveries, [{ session: claude, text: '  ', images: [png] }]);
  assert.deepEqual(state.remembered, [{ id: claude.id, summary: '我刚饿了 · 图片消息' }]);
});

test('routing uses text without image bytes and validates the count, encoding, and type before dispatch', async () => {
  const state = fixture({ mode: 'model', action: 'continue', sessionId: claude.id, candidates: [] });
  const text = '  看看这里  ';
  for (const imageCount of [-1, 5, 1.5, '1', null]) {
    await assert.rejects(state.api.plan({ text, imageCount }), { status: 400 });
  }
  const { routeId } = await state.api.plan({ text, imageCount: 3 });
  assert.equal(state.seen.text, text);
  assert.equal(state.seen.images, undefined);
  for (const images of [undefined, [png], [png, jpeg, { ...webp, type: 'image/png' }],
    [png, jpeg, { ...webp, data: webp.data.slice(0, -1) }], [png, jpeg, { ...webp, data: webp.data + '\n' }]]) {
    await assert.rejects(state.api.dispatch({ routeId, images }), { status: 400 });
  }
  const oversized = { ...png, data: 'A'.repeat(7_000_000) };
  await assert.rejects(state.api.dispatch({ routeId, images: [png, jpeg, oversized] }), { status: 413 });
  const large = { ...jpeg, data: Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.alloc(4 * 1024 * 1024)]).toString('base64') };
  await assert.rejects(state.api.dispatch({ routeId, images: [large, large, large] }), { status: 413 });
  assert.deepEqual(state.deliveries, []);
  const images = [png, jpeg, webp];
  const [first, second] = await Promise.all([state.api.dispatch({ routeId, images }), state.api.dispatch({ routeId, images })]);
  assert.deepEqual(first, second);
  assert.deepEqual(state.deliveries, [{ session: claude, text, images }]);
});

test('new chats and native terminals route attachments through guarded delivery exactly once', async () => {
  const codex = fixture({ mode: 'model', action: 'create', harness: 'codex', title: '识别图片', candidates: [] },
    'sent', undefined, {}, { chat: true });
  const { routeId } = await codex.api.plan({ text: '', imageCount: 1 });
  assert.equal(codex.seen.text, '看看这张图片');
  const result = await codex.api.dispatch({ routeId, images: [png] });
  assert.equal(result.delivery, 'sent');
  assert.deepEqual(codex.deliveries, [{ session: result.session, text: '', images: [png], options: { created: true } }]);

  for (const harness of ['claude', 'pi', 'trae', 'antigravity']) {
    const native = fixture({ mode: 'model', action: 'create', harness, title: '识别图片', candidates: [] }, 'sent');
    const plan = await native.api.plan({ text: '读截图', imageCount: 1 });
    const body = { routeId: plan.routeId, images: [png] };
    const reply = await native.api.dispatch(body);
    assert.equal(reply.delivery, 'sent');
    assert.deepEqual(await native.api.dispatch(body), reply);
    assert.deepEqual(native.deliveries, [{ session: reply.session, text: '读截图', images: [png], options: { created: true } }]);
  }
});

test('the first Claude text goes through guarded startup once, even on repeated dispatch', async () => {
  const state = fixture({ mode: 'model', action: 'create', harness: 'claude', title: '检查代码' }, 'sent');
  const { routeId } = await state.api.plan({ text: '检查代码', defaultHarness: 'claude' });
  const result = await state.api.dispatch({ routeId });
  assert.equal(result.delivery, 'sent');
  assert.deepEqual(await state.api.dispatch({ routeId }), result);
  assert.equal(state.launches.length, 1);
  assert.deepEqual(state.deliveries, [{ session: result.session, text: '检查代码', images: [], options: { created: true } }]);
});

test('attachment staging failure preserves the newly created session and draft receipt', async () => {
  const state = fixture({ mode: 'model', action: 'create', harness: 'pi', title: '识别图片', candidates: [] },
    { delivery: 'draft', message: '会话已新建。暂时无法准备图片，图片和原文已保留。' });
  const plan = await state.api.plan({ text: '读截图', imageCount: 1 });
  const body = { routeId: plan.routeId, images: [png] };
  const draft = await state.api.dispatch(body);
  assert.deepEqual(await state.api.dispatch(body), draft);
  assert.equal(draft.delivery, 'draft');
  assert.equal(draft.session.id, 't5');
  assert.equal(draft.nativeInput, undefined);
  assert.equal(state.launches.length, 1);
});

test('current-only delivery bypasses the model and never switches to another session', async () => {
  const state = fixture({ action: 'create', harness: 'claude' }, 'sent', () => assert.fail('no project lookup'));
  const plan = await state.api.plan({ currentSessionId: pi.id, text: '继续', currentOnly: true });
  assert.equal(plan.action, 'continue');
  assert.equal(plan.sessionId, pi.id);
  assert.equal(state.seen, undefined);
  assert.equal(state.inventoryReads[0].includeRecaps, false);
  assert.equal(state.deliveries.length, 0);
  await state.api.dispatch({ routeId: plan.routeId, sessionId: claude.id });
  assert.equal(state.deliveries[0].session.id, pi.id);
  assert.equal(state.launches.length, 0);
});

test('current-only refuses invalid destinations and cannot silently fall back to GPT', async () => {
  const state = fixture({ action: 'create' });
  for (const currentSessionId of [null, 'unknown', stopped.id, shell.id]) {
    await assert.rejects(state.api.plan({ text: '消息', currentSessionId, currentOnly: true }), { status: 409 });
  }
  await assert.rejects(state.api.plan({ text: '消息', currentSessionId: pi.id, currentOnly: 'true' }), { status: 400 });
  assert.equal(state.seen, undefined);
});

test('abandoning a pending route cancels classification without creating a dispatchable plan', async () => {
  const controller = new AbortController();
  let called = false;
  const control = createRouteControl({
    harnesses, inventory: async () => ({ sessions: [pi] }),
    router: { async decide({ signal }) {
      called = true;
      assert.equal(signal, controller.signal);
      controller.abort();
      return { mode: 'model', action: 'continue', sessionId: pi.id };
    } },
  });
  await assert.rejects(control.plan({ text: '取消测试' }, controller.signal), { name: 'AbortError' });
  assert.equal(called, true);
});

test('plus starts exactly one new native thread in the chosen workspace without matching an old task', async () => {
  const state = fixture(null, 'sent', null, {}, { chat: true });
  const body = { text: '继续', inbox: true, createOnly: true, cwd: '/new project', defaultHarness: 'codex', title: '标题' };
  const { routeId, action } = await state.api.plan(body);
  assert.equal(action, 'create');
  assert.equal(state.seen, undefined);
  assert.equal(state.launches.length, 0);
  await Promise.all([state.api.dispatch({ routeId }), state.api.dispatch({ routeId })]);
  assert.equal(state.launches.length, 1);
  assert.equal(state.launches[0].input.cwd, body.cwd);
  assert.equal(state.launches[0].input.title, '标题');
  assert.equal(state.launches[0].options.automaticTitle, false);
  assert.equal(state.deliveries[0].text, '继续');
  assert.equal(state.deliveries[0].session.harness, 'codex');
  await assert.rejects(state.api.plan({ ...body, defaultHarness: 'shell' }), { status: 400 });
  await assert.rejects(state.api.plan({ ...body, currentOnly: true, currentSessionId: pi.id }), { status: 400 });
});

test('plus delivers before a slow folder scan and only offers categories from the chosen workspace', async () => {
  const scan = Promise.withResolvers();
  const saved = Promise.withResolvers();
  const events = [];
  const api = createRouteControl({
    harnesses,
    router: { configured: true, classifyMessage(text, categories) {
      events.push([text, categories]);
      return 'Work';
    } },
    inventory(options) { events.push(['scan', options]); return scan.promise; },
    async launch(input) { events.push('launch'); return { ...input, id: 'new', state: 'live', chat: true }; },
    async deliver() { events.push('deliver'); return { delivery: 'sent' }; },
    async remember() {},
    saveCategory(id, category) { saved.resolve([id, category]); },
  });
  const plan = await api.plan({ text: 'New task', inbox: true, createOnly: true, defaultHarness: 'claude', cwd: pi.cwd });
  assert.deepEqual(events, []);
  assert.equal((await api.dispatch(plan)).delivery, 'sent');
  assert.deepEqual(events, ['launch', 'deliver', ['scan', { includeRecaps: false }]]);
  scan.resolve({ sessions: [{ ...pi, category: 'Work' }, { ...claude, cwd: '/elsewhere', category: 'Other' },
    { ...stopped, category: 'Old' }] });
  assert.deepEqual(await saved.promise, ['new', 'Work']);
  assert.deepEqual(events.at(-1), ['New task', ['Work']]);
});

test('only explicit new sessions can pin a model and dispatch keeps the original choice', async () => {
  const body = { text: '继续', inbox: true, createOnly: true, skipCategory: true };
  for (const [defaultHarness, initialModel] of Object.entries({ claude: 'lab/opus[1m]', pi: 'studio/demo', codex: 'gpt-demo' })) {
    const state = fixture(null, 'sent', null, {}, { chat: defaultHarness === 'codex' });
    const settings = defaultHarness === 'codex' ? { initialEffort: 'xhigh', initialFast: false } : {};
    const { routeId } = await state.api.plan({ ...body, defaultHarness, initialModel, ...settings });
    assert.equal(state.launches.length, 0);
    const result = await state.api.dispatch({ routeId, initialModel: 'other', initialEffort: 'low', initialFast: true });
    await state.api.dispatch({ routeId });
    assert.equal(state.launches.length, 1);
    assert.equal(state.launches[0].input.harness, defaultHarness);
    assert.equal(state.launches[0].input.initialModel, initialModel);
    assert.equal(state.launches[0].input.initialEffort, settings.initialEffort);
    assert.equal(state.launches[0].input.initialFast, settings.initialFast);
    if (defaultHarness === 'pi') {
      assert.equal(result.delivery, 'draft');
      assert.equal(state.deliveries.length, 0);
    } else {
      assert.equal(state.deliveries.length, 1);
      assert.equal(state.deliveries[0].text, body.text);
    }
    assert.equal(state.seen, undefined);
  }
  const { api } = fixture();
  for (const override of [{ createOnly: false }, { defaultHarness: 'antigravity' }, { defaultHarness: 'gemini' },
    { initialModel: undefined, initialFast: true }, { initialFast: 'yes' }, { initialEffort: ['high'] },
    { initialEffort: 'high" --help' }, { defaultHarness: 'claude', initialFast: false },
    { defaultHarness: 'pi', initialEffort: 'high' }, { initialModel: '--flag' }, { initialModel: ['invalid'] }, { initialModel: '' }]) {
    await assert.rejects(api.plan({ ...body, initialModel: 'demo', defaultHarness: 'codex', ...override }), { status: 400 });
  }
});

test('a new-task model is bound to the planned tool, never to an existing conversation', async () => {
  const body = { text: '规划徒步路线', inbox: true, currentSessionId: claude.id, defaultHarness: 'codex',
    newTaskModel: { cwd: '/work', id: 'gpt-demo', effort: 'xhigh', fast: false } };
  const create = { mode: 'model', action: 'create', title: '徒步路线', harness: 'codex', candidates: [] };
  const state = fixture(create, 'sent', null, {}, { chat: true });
  const { routeId } = await state.api.plan(body);
  assert.equal(state.launches.length, 0);
  assert.ok(!JSON.stringify(state.seen).includes('gpt-demo'));
  await state.api.dispatch({ routeId, newTaskModel: { id: 'other' }, initialFast: true });
  await state.api.dispatch({ routeId });
  assert.equal(state.launches.length, 1);
  assert.deepEqual(state.launches[0].input, { title: create.title, category: undefined, harness: 'codex',
    cwd: '/work', initialModel: 'gpt-demo', initialEffort: 'xhigh', initialFast: false });

  const other = fixture({ ...create, harness: 'pi' });
  await other.api.dispatch(await other.api.plan(body));
  assert.equal(other.launches[0].input.harness, 'pi');
  assert.equal(other.launches[0].input.initialModel, undefined);
  assert.equal(other.launches[0].input.initialFast, undefined);

  const follow = fixture({ mode: 'model', action: 'continue', sessionId: claude.id, candidates: [] }, 'sent');
  await follow.api.dispatch(await follow.api.plan(body));
  assert.equal(follow.launches.length, 0);
  assert.equal(follow.deliveries[0].session.id, claude.id);
  assert.ok(!JSON.stringify(follow.deliveries).includes('gpt-demo'));
});

test('new-task model preferences require a live workspace and supported launch options', async () => {
  const body = { text: '规划徒步路线', inbox: true, currentSessionId: claude.id, defaultHarness: 'antigravity',
    newTaskModel: { cwd: '/work', id: 'neon-high' } };
  const state = fixture({ mode: 'model', action: 'create', title: '徒步', harness: 'antigravity', candidates: [] });
  for (const override of [{ createOnly: true }, { inbox: false }, { currentOnly: true }, { cwd: '/work' },
    { currentSessionId: undefined }, { defaultHarness: 'shell' }, { defaultHarness: undefined },
    { newTaskModel: null }, { newTaskModel: { ...body.newTaskModel, fast: true } },
    { defaultHarness: 'codex', newTaskModel: { ...body.newTaskModel, id: '--flag' } },
    { defaultHarness: 'codex', newTaskModel: { ...body.newTaskModel, fast: 'on' } },
    { defaultHarness: 'pi', newTaskModel: { ...body.newTaskModel, effort: 'high' } }]) {
    await assert.rejects(state.api.plan({ ...body, ...override }), { status: 400 });
  }
  await assert.rejects(state.api.plan({ ...body, newTaskModel: { ...body.newTaskModel, cwd: '/other' } }), { status: 409 });
  await state.api.dispatch(await state.api.plan(body));
  assert.equal(state.launches[0].input.antigravityModel, 'neon-high');
  assert.equal(state.launches[0].input.initialModel, undefined);
});

test('category plus binds the new session to the chosen folder without automatic classification', async () => {
  let classifications = 0;
  const state = fixture(null, 'sent', null, {}, {
    chat: true, primary: { configured: true, classifyMessage() { classifications++; } }, saveCategory() {},
  });
  const body = { text: '继续', inbox: true, createOnly: true, defaultHarness: 'codex', category: 'SuperA' };
  const plan = await state.api.plan(body);
  assert.equal(plan.category, body.category);
  await state.api.dispatch({ routeId: plan.routeId, category: '另一个分类' });
  assert.equal(state.launches[0].input.category, body.category);
  assert.equal(state.launches[0].options.separateCategory, true);
  assert.equal(state.launches[0].options.automaticTitle, true);
  assert.equal(state.deliveries[0].text, body.text);
  assert.equal(state.inventoryReads.length, 0);
  assert.equal(classifications, 0);
  await assert.rejects(state.api.plan({ ...body, category: '../invalid' }), { status: 400 });
  await assert.rejects(state.api.plan({ ...body, createOnly: false }), { status: 400 });
});

test('an empty workspace launches locally without blocking on a remote decision or classifying greetings', async () => {
  let categories = 0;
  const state = fixture(null, 'sent', () => assert.fail('project lookup'), {}, {
    chat: true, primary: { configured: true, classifyMessage() { categories++; } }, saveCategory() {},
  });
  state.entries.length = 0;
  for (const text of ['你好', 'Hello!', '帮我检查代码']) {
    const plan = await state.api.plan({ inbox: true, text });
    assert.equal(plan.source, 'first');
    assert.equal(plan.harness, 'codex');
    assert.equal(state.seen, undefined);
    assert.equal((await state.api.dispatch(plan)).delivery, 'sent');
  }
  assert.equal(categories, 1);
  assert.deepEqual(state.recapReads, []);
  const named = fixture({ mode: 'model', action: 'create', title: '测试', harness: 'claude' });
  named.entries.length = 0;
  assert.equal((await named.api.plan({ inbox: true, text: '交给 Claude 处理' })).harness, 'claude');
  assert.ok(named.seen);
});

test('scoped matching excludes other folders and checks the live directory again at dispatch', async () => {
  const state = fixture({ mode: 'model', action: 'create', title: '新项目', harness: 'pi' });
  const plan = await state.api.plan({ cwd: '/other', text: '继续', currentSessionId: pi.id, inbox: true });
  assert.deepEqual(state.seen.sessions, []);
  const result = await state.api.dispatch(plan);
  assert.equal(result.session.cwd, '/other');
  const direct = await state.api.plan({ cwd: pi.cwd, text: '继续', currentOnly: true, currentSessionId: pi.id });
  state.entries[0] = { ...pi, cwd: '/other' };
  await assert.rejects(state.api.dispatch(direct), { status: 409 });
  assert.equal(state.deliveries.length, 0);
});

test('independent folder model never gates dispatch or overwrites a classified thread', async () => {
  const done = Promise.withResolvers();
  const saved = Promise.withResolvers();
  let calls = 0;
  const categoryModel = { configured: true, classifyMessage(text) {
    ++calls;
    assert.equal(text, '独立测试');
    return done.promise;
  } };
  const state = fixture({ mode: 'model', action: 'create', title: '新标题', harness: 'codex', category: '路由建议' },
    'sent', null, {}, { chat: true, alternatives: new Map([['other', categoryModel]]),
      saveCategory(id, value) { saved.resolve({ id, value }); } });
  const input = { inbox: true, text: '独立测试', categoryProvider: 'other' };
  const plan = await state.api.plan(input);
  assert.equal(plan.category, undefined);
  assert.equal(state.seen.separateCategory, true);
  assert.equal(calls, 0);
  const result = await state.api.dispatch(plan);
  assert.equal(result.delivery, 'sent');
  assert.equal(state.launches[0].input.category, undefined);
  done.resolve('我的分类');
  assert.deepEqual(await saved.promise, { id: result.session.id, value: '我的分类' });
  await state.api.dispatch(plan);
  const direct = await state.api.plan({ ...input, currentOnly: true, currentSessionId: pi.id });
  await state.api.dispatch(direct);
  assert.equal(calls, 1);
  await assert.rejects(state.api.plan({ ...input, categoryProvider: 'missing' }), { status: 400 });
});

test('same model reuses its routing result, plus can classify with the primary while routing elsewhere', async () => {
  let calls = 0;
  const state = fixture({ mode: 'model', action: 'create', title: '任务', harness: 'pi', category: '分类' },
    'draft', null, {}, { primaryProvider: 'main', primary: { configured: true, classifyMessage() { ++calls; } },
      alternatives: new Map([['other', {}]]), saveCategory() {} });
  const body = { inbox: true, text: '新任务测试', categoryProvider: 'main' };
  const plan = await state.api.plan(body);
  await state.api.dispatch(plan);
  assert.equal(state.launches[0].input.category, '分类');
  assert.equal(calls, 0);
  const plus = await state.api.plan({ ...body, provider: 'other', createOnly: true, defaultHarness: 'pi' });
  await state.api.dispatch(plus);
  assert.equal(calls, 1);
});

test('a routing plan cannot silently cross a native tool switch', async () => {
  const state = fixture({ mode: 'model', action: 'continue', sessionId: claude.id, candidates: [] });
  const { routeId } = await state.api.plan({ text: '继续上一轮', currentSessionId: claude.id });
  state.entries[1] = { ...claude, harness: 'codex', revision: 'switched' };
  await assert.rejects(state.api.dispatch({ routeId }), /切换工具/);
  assert.equal(state.deliveries.length, 0);
});

test('an explicit continuation skips all terminal recap reads and project lookups', async () => {
  const state = fixture({}, 'sent', () => assert.fail('project read'), { t2: 'not needed' });
  state.entries[1] = { ...claude, category: '用餐' };
  const plan = await state.api.plan({ inbox: true, text: '继续', currentSessionId: claude.id });
  assert.equal(plan.sessionId, claude.id);
  assert.equal(plan.source, 'context');
  assert.deepEqual(state.recapReads, []);
  assert.equal(state.seen, undefined);
});

test('a separate category provider skips project reads but keeps routing recaps', async () => {
  const state = fixture({ mode: 'model', action: 'continue', sessionId: claude.id },
    'sent', () => assert.fail('unneeded project read'), { t2: '示例摘要' },
    { alternatives: new Map([['other', {}]]) });
  await state.api.plan({ inbox: true, text: '去哪吃晚饭', categoryProvider: 'other' });
  assert.equal(state.seen.separateCategory, true);
  assert.equal(state.seen.project, undefined);
  assert.equal(state.seen.sessions.find(item => item.id === claude.id).recap, '示例摘要');
});

test('the model receives recaps for eligible workspaces only', async () => {
  const state = fixture({ action: 'create', harness: 'pi' }, 'sent', undefined, { t2: 'unrelated information' });
  state.entries[1] = { ...claude, cwd: '/somewhere-else' };
  await state.api.plan({ text: '新问题', currentSessionId: pi.id, cwd: pi.cwd });
  assert.deepEqual(state.recapReads, [[pi.id]]);
  assert.deepEqual(state.seen.sessions, [pi]);
});

test('a stale browser tab cannot submit to a different tool before planning', async () => {
  const state = fixture({}, 'sent');
  state.entries[1] = { ...claude, harness: 'codex', revision: 'new' };
  const body = { text: '接着处理', currentSessionId: claude.id, currentOnly: true };
  await assert.rejects(state.api.plan({ ...body, currentRevision: '' }), /切换工具/);
  await assert.rejects(state.api.plan({ ...body, currentRevision: 'old' }), /切换工具/);
  const plan = await state.api.plan({ ...body, currentRevision: 'new' });
  assert.equal(plan.sessionId, claude.id);
  assert.equal(state.deliveries.length, 0);
});

test('an explicit short continuation never spends a second model request trying to classify "continue"', async () => {
  let calls = 0;
  const state = fixture({}, 'sent', assert.fail, {}, {
    alternatives: new Map([['other', { configured: true, classifyMessage() { calls++; } }]]),
    saveCategory: assert.fail,
  });
  const plan = await state.api.plan({ inbox: true, text: '接着做', currentSessionId: pi.id, categoryProvider: 'other' });
  assert.equal(plan.source, 'context');
  assert.equal(state.seen, undefined);
  assert.equal((await state.api.dispatch(plan)).session.id, pi.id);
  assert.equal(state.deliveries.length, 1);
  assert.equal(state.recapReads.length, 0);
  assert.equal(calls, 0);
});

test('a missing selected category provider also suppresses fallback classification of a new task', async () => {
  const state = fixture({ mode: 'model', action: 'create', title: '任务', harness: 'codex', category: '错误分类' });
  const plan = await state.api.plan({ inbox: true, text: '新建页面', skipCategory: true });
  assert.equal(plan.category, undefined);
  await state.api.dispatch(plan);
  assert.equal(state.launches[0].options.separateCategory, true);
  assert.equal(state.launches[0].input.category, undefined);
});

test('automatic dispatch rechecks the target identity even when no folder was pinned', async () => {
  for (const change of [{ cwd: '/other' }, { createdAt: 22 }, { harness: 'pi' }]) {
    const state = fixture({ mode: 'model', action: 'continue', sessionId: claude.id });
    state.entries[1] = { ...claude, createdAt: 10 };
    const { routeId } = await state.api.plan({ inbox: true, text: '晚饭的菜单做好了吗？', currentSessionId: pi.id });
    Object.assign(state.entries[1], change);
    await assert.rejects(state.api.dispatch({ routeId }), { status: 409 });
    assert.equal(state.deliveries.length, 0);
    assert.equal(state.remembered.length, 0);
  }
});
