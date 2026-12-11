import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createRouteControl } from '../route-control.mjs';
import { readClaudeRoutingRecaps } from '../server.mjs';

const harnesses = ['codex', 'claude', 'pi', 'shell'].map(id => ({ id, executable: '/' + id }));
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
  const handoffs = [];
  const remembered = [];
  const inventoryReads = [];
  const entries = [pi, claude, shell, stopped];
  const api = createRouteControl({
    router: { async decide(input) { seen = input; return decision; } }, harnesses, readProject,
    async inventory(options) {
      inventoryReads.push(options);
      return entries.map(session => options?.includeRecaps && recaps[session.id]
        ? { ...session, recap: recaps[session.id] }
        : session);
    },
    async launch(input, launchOptions) {
      launches.push({ input, options: launchOptions });
      return { id: 't5', title: input.title, harness: input.harness, cwd: input.cwd, state: 'live',
        ...(options.chat && { chat: true }) };
    },
    async deliver(session, text, images, deliveryOptions) {
      deliveries.push({ session, text, ...(images && { images }), ...(deliveryOptions && { options: deliveryOptions }) });
      return typeof delivery === 'string' ? { delivery } : delivery;
    },
    async prepareDraft(session, text, images) {
      handoffs.push({ session, text, images });
      if (options.handoffError) throw new Error('fixture storage unavailable');
      return { nativeInput: text + ' @/tmp/example.png' };
    },
    async remember(id, summary) { remembered.push({ id, summary }); },
  });
  return { api, launches, deliveries, handoffs, remembered, inventoryReads, entries, get seen() { return seen; } };
}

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

test('planning includes a nonactive candidate recap without carrying it into delivery or history', async () => {
  const recap = '讨论看不到代码时如何规划';
  const state = fixture({ mode: 'model', action: 'continue', sessionId: claude.id, candidates: [] },
    'sent', undefined, { [claude.id]: recap });
  const text = '看不到代码咋规划啊';
  const { routeId } = await state.api.plan({ text, currentSessionId: pi.id });
  assert.deepEqual(state.seen.sessions, [pi, { ...claude, recap }]);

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

test('new chats can accept image-only prompts while a new native terminal prepares its attachments for handoff', async () => {
  const codex = fixture({ mode: 'model', action: 'create', harness: 'codex', title: '识别图片', candidates: [] },
    'sent', undefined, {}, { chat: true });
  const { routeId } = await codex.api.plan({ text: '', imageCount: 1 });
  assert.equal(codex.seen.text, '看看这张图片');
  const result = await codex.api.dispatch({ routeId, images: [png] });
  assert.equal(result.delivery, 'sent');
  assert.deepEqual(codex.deliveries, [{ session: result.session, text: '', images: [png], options: { created: true } }]);

  const native = fixture({ mode: 'model', action: 'create', harness: 'pi', title: '识别图片', candidates: [] });
  const plan = await native.api.plan({ text: '读截图', imageCount: 1 });
  const draft = await native.api.dispatch({ routeId: plan.routeId, images: [png] });
  assert.equal(draft.delivery, 'draft');
  assert.equal(draft.nativeInput, '读截图 @/tmp/example.png');
  assert.deepEqual(native.handoffs, [{ session: draft.session, text: '读截图', images: [png] }]);
  assert.deepEqual(native.deliveries, []);
});

test('attachment staging failure preserves the newly created session and draft receipt', async () => {
  const state = fixture({ mode: 'model', action: 'create', harness: 'pi', title: '识别图片', candidates: [] },
    'draft', undefined, {}, { handoffError: true });
  const plan = await state.api.plan({ text: '读截图', imageCount: 1 });
  const body = { routeId: plan.routeId, images: [png] };
  const draft = await state.api.dispatch(body);
  assert.deepEqual(await state.api.dispatch(body), draft);
  assert.equal(draft.delivery, 'draft');
  assert.equal(draft.session.id, 't5');
  assert.equal(draft.nativeInput, undefined);
  assert.equal(state.launches.length, 1);
});
