import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createRouteControl } from '../src/routing/route-control.mjs';
import { directRoute, routeIdentity } from '../public/inbox.mjs';
import { workspaceFolders } from '../public/choice-folders.mjs';

const text = '帮我看看 SuperA 的登录问题';
const app = { id: 't1', title: '登录问题', harness: 'codex', cwd: '/work/supera', createdAt: 1 };
const other = { ...app, id: 't2', cwd: '/work/bookshop' };
const input = { text, inbox: true, ...routeIdentity(other) };

function fixture(extra = [], decide = assert.fail) {
  const sessions = [app, other, ...extra];
  const tracker = { enabled: true, sessions, deliveries: [], launches: [], projects: [], reads: [] };
  const api = createRouteControl({
    workspaceRouting: () => tracker.enabled,
    harnesses: ['codex', 'claude'].map(id => ({ id, executable: id })),
    router: { configured: true, decide },
    inventory: async () => ({ sessions, loadRecaps: ids => tracker.reads.push([...ids]) }),
    readProject: cwd => { tracker.projects.push(cwd); },
    launch: async (session, options) => {
      tracker.launches.push({ session, options });
      return { id: 't9', ...session };
    },
    deliver: async (session, body) => {
      tracker.deliveries.push([session.id, body]);
      return { delivery: 'sent' };
    },
    remember: async () => {},
  });
  return { api, tracker };
}

test('a named workspace beats an unrelated foreground without reading recaps or consulting a model', async () => {
  const { api, tracker } = fixture([
    { ...app, id: 't3', cwd: '/old/supera', state: 'finished' },
    { ...app, id: 't4', cwd: '/archive/supera', archived: true },
    { ...app, id: 't5', cwd: '/shell/supera', harness: 'shell' },
  ]);
  const route = await api.plan(input);
  assert.equal(route.source, 'workspace');
  assert.equal(route.sessionId, app.id);
  assert.equal(route.workspace, true);
  assert.deepEqual(tracker.reads, []);
  assert.deepEqual(tracker.projects, []);
  assert.deepEqual(tracker.deliveries, []);
  await api.dispatch({ routeId: route.routeId });
  assert.deepEqual(tracker.deliveries, [[app.id, text]]);
  assert.equal((await api.plan({ ...input, localOnly: true })).sessionId, app.id);
});

test('same-named checkouts ask before sending and show distinguishing folders regardless of the title', async () => {
  const peer = { ...app, id: 't3', title: '文档', cwd: '/beta/supera' };
  const { api, tracker } = fixture([peer, { ...app, id: 't4' }]);
  const route = await api.plan(input);
  assert.equal(route.mode, 'manual');
  assert.equal(route.ambiguous, true);
  assert.deepEqual(route.candidates.map(c => c.id), ['t1', 't3', 't4']);
  assert.ok(route.candidates.every(c => !c.cwd));
  const folders = workspaceFolders(tracker.sessions.filter(s => s !== other));
  assert.deepEqual([...folders.values()], ['work/supera · #t1', 'beta/supera', 'work/supera · #t4']);
  await assert.rejects(api.dispatch({ routeId: route.routeId, create: true }), { status: 409, delivery: 'not_sent' });
  assert.deepEqual(tracker.launches, []);
  assert.deepEqual(tracker.deliveries, []);
  assert.equal((await api.plan({ ...input, text: '检查 beta/supera' })).sessionId, peer.id);
});

test('a multi-session project scopes candidate recaps, project lookup and new native launches', async () => {
  const { api, tracker } = fixture([{ ...app, id: 't3', title: '文档' }], async context => {
    assert.equal(context.currentSessionId, undefined);
    assert.deepEqual(context.sessions.map(s => s.id).sort(), ['t1', 't3']);
    return { mode: 'model', action: 'create', title: '登录排查', harness: 'codex', candidates: [] };
  });
  const route = await api.plan(input);
  assert.deepEqual(tracker.projects, [app.cwd]);
  assert.deepEqual(tracker.reads[0].sort(), ['t1', 't3']);
  await api.dispatch({ routeId: route.routeId });
  assert.equal(tracker.launches[0].session.cwd, app.cwd);
  assert.equal(tracker.launches[0].options.verifyDirectory, true);
  const manual = await api.plan({ ...input, localOnly: true });
  assert.equal(manual.mode, 'manual');
  assert.deepEqual(manual.candidates.map(s => s.id), ['t1', 't3']);
  assert.equal(tracker.reads.length, 1);
});

test('a new checkout, new competing session, a moved terminal or a disabled extension invalidate a pending match', async () => {
  for (const change of [
    t => t.sessions.push({ ...app, id: 't3', cwd: '/copy/supera' }),
    t => t.sessions.push({ ...app, id: 't3' }),
    t => { t.sessions[0] = { ...app, cwd: '/other/supera' }; },
    t => { t.enabled = false; },
  ]) {
    const { api, tracker } = fixture();
    const { routeId } = await api.plan(input);
    change(tracker);
    await assert.rejects(api.dispatch({ routeId }), { status: 409, delivery: 'not_sent' });
    assert.deepEqual(tracker.deliveries, []);
  }
});

test('manual destinations and explicit new chats take precedence, ambiguous instructions take no shortcut', async () => {
  const { api, tracker } = fixture([], async () => ({ mode: 'manual', action: 'clarify', candidates: [] }));
  const manual = await api.plan({ ...input, ...directRoute(other) });
  assert.equal(manual.sessionId, other.id);
  assert.equal(manual.workspace, undefined);
  const fresh = await api.plan({ text, inbox: true, defaultHarness: 'codex', cwd: other.cwd, createOnly: true });
  await api.dispatch({ routeId: fresh.routeId });
  assert.equal(tracker.launches[0].session.cwd, other.cwd);
  for (const patch of [{ text: '把 SuperA 项目删掉' }, { text: '先放着 SuperA 的登录问题，去看行程' },
    { imageCount: 1 }, { defaultHarness: 'claude' }, { cwd: other.cwd }, { text: '请用 Claude 检查 SuperA' }]) {
    assert.equal((await api.plan({ ...input, ...patch })).mode, 'manual');
  }
  tracker.enabled = false;
  assert.equal((await api.plan(input)).workspace, undefined);
});

test('a project progress question follows the one named project task among unrelated sessions in the same directory', async () => {
  const task = { ...app, id: 't3', title: 'SuperA 收件箱验收', category: 'SuperA', harness: 'claude' };
  const { api, tracker } = fixture([task, { ...app, id: 't4', title: '学习计划' }]);
  const question = 'superA 还有哪些要做的';
  const route = await api.plan({ ...input, text: question, localOnly: true });
  assert.equal(route.sessionId, task.id);
  assert.equal(route.source, 'workspace');
  assert.equal(route.action, 'continue');
  assert.deepEqual(tracker.deliveries, []);
  await api.dispatch({ routeId: route.routeId });
  await api.dispatch({ routeId: route.routeId });
  assert.deepEqual(tracker.deliveries, [[task.id, question]]);
  assert.deepEqual(tracker.launches, []);
  assert.deepEqual(tracker.reads, []);
  for (const text of ['SuperA还有什么没做？', 'supera 的进度怎么样', 'What is left to do on SuperA?']) {
    assert.equal((await api.plan({ ...input, text })).sessionId, task.id, text);
  }
});

test('project follow-ups do not guess between tasks or override an explicit destination', async () => {
  const task = { ...app, id: 't3', title: 'SuperA 重构', category: 'supera' };
  const body = { ...input, text: 'superA 还有哪些要做的', localOnly: true };
  const { api, tracker } = fixture([task]);
  for (const patch of [{ imageCount: 1 }, { defaultHarness: 'claude' }, { text: 'SuperA 和 bookshop 还有哪些要做的' },
    { text: 'SuperA 还有哪些要做的，顺便查一下天气' }, { text: '先别管 SuperA，还有哪些要做的' },
    { text: '给我提交 SuperA 的代码' }, { text: '讲讲 SuperA 还有哪些竞品' }]) {
    assert.equal((await api.plan({ ...body, ...patch })).mode, 'manual');
  }
  assert.equal((await api.plan({ ...body, ...directRoute(other) })).sessionId, other.id);
  tracker.enabled = false;
  assert.equal((await api.plan(body)).mode, 'manual');
  for (const extra of [{ ...task, id: 't4' }, { ...task, id: 't4', cwd: '/fork/supera' }]) {
    const { api } = fixture([task, extra]);
    const result = await api.plan(body);
    assert.equal(result.mode, 'manual');
    assert.doesNotMatch(result.reason, /路由未配置/);
  }
});

test('project matches are checked again at dispatch after a rename, recategorization or a competing task', async () => {
  const body = { ...input, text: 'SuperA 下一步做什么', localOnly: true };
  for (const change of [
    (task) => { task.title = '其他任务'; },
    (task) => { task.category = '其他分组'; },
    (task, tasks) => tasks.push({ ...task, id: 't4' }),
  ]) {
    const task = { ...app, id: 't3', title: 'SuperA 重构', category: 'supera' };
    const { api, tracker } = fixture([task]);
    const route = await api.plan(body);
    assert.equal(route.sessionId, task.id);
    change(task, tracker.sessions);
    await assert.rejects(api.dispatch({ routeId: route.routeId }), { status: 409, delivery: 'not_sent' });
    assert.deepEqual(tracker.deliveries, []);
  }
});
