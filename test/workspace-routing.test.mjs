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
