import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createRouteControl } from '../route-control.mjs';

const harnesses = ['codex', 'claude', 'pi', 'shell'].map(id => ({ id, executable: '/' + id }));
const pi = { id: 't1', title: '登录回归', harness: 'pi', cwd: '/work', state: 'idle', summary: '登录超时' };
const claude = { id: 't2', title: '晚饭', harness: 'claude', cwd: '/work', state: 'idle', summary: '我刚饿了' };
const shell = { id: 't3', title: 'Shell', harness: 'shell', cwd: '/work', state: 'live' };
const stopped = { id: 't4', title: '旧任务', harness: 'codex', cwd: '/work', state: 'finished' };

function fixture(decision, delivery = 'draft', readProject, activeRecap) {
  let seen;
  const launches = [];
  const deliveries = [];
  const remembered = [];
  const inventoryReads = [];
  const entries = [pi, claude, shell, stopped];
  const api = createRouteControl({
    router: { async decide(input) { seen = input; return decision; } }, harnesses, readProject,
    async inventory(options) {
      inventoryReads.push(options);
      return entries.map(session => activeRecap && session.id === options?.currentSessionId
        ? { ...session, summary: session.summary + ' · ' + activeRecap }
        : session);
    },
    async launch(input, options) {
      launches.push({ input, options });
      return { id: 't5', title: input.title, harness: input.harness, cwd: input.cwd, state: 'live' };
    },
    async deliver(session, text) {
      deliveries.push({ session, text });
      return { delivery };
    },
    async remember(id, summary) { remembered.push({ id, summary }); },
  });
  return { api, launches, deliveries, remembered, inventoryReads, entries, get seen() { return seen; } };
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

test('planning can read the active session topic without carrying its native context into dispatch', async () => {
  const recap = '讨论看不到代码时如何规划';
  const state = fixture({ mode: 'model', action: 'continue', sessionId: claude.id, candidates: [] }, 'sent', undefined, recap);
  const text = '看不到代码咋规划啊';
  const { routeId } = await state.api.plan({ text, currentSessionId: claude.id });
  assert.deepEqual(state.seen.sessions, [{ ...claude, summary: claude.summary + ' · ' + recap }, pi]);

  await state.api.dispatch({ routeId });
  assert.deepEqual(state.inventoryReads, [{ currentSessionId: claude.id }, undefined]);
  assert.deepEqual(state.remembered, [{ id: claude.id, summary: '我刚饿了 · ' + text }]);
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
