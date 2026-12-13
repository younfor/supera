import assert from 'node:assert/strict';
import { mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { directRoute, routeIdentity } from '../public/inbox.mjs';
import { createRouteControl } from '../src/routing/route-control.mjs';
import { reviewCategory } from '../src/sessions/category-review.mjs';
import { workspaceExtensions } from '../src/workspace/workspace-extensions.mjs';
import { HerdrClient } from '../src/native/herdr.mjs';
import { coreEnvironment, createSuperA } from '../server.mjs';

const plain = { id: 't1', cwd: '/work/supera', harness: 'codex', chat: true, createdAt: 1, state: 'idle', title: '登录' };
const temp = { ...plain, id: 't2', temporary: true, title: '不应出现在普通会话的标题', category: '隐藏分类' };
const create = { inbox: true, createOnly: true, temporary: true, defaultHarness: 'codex', text: '这段文字不应成为标题' };
const direct = { inbox: true, ...directRoute(temp), text: '继续' };

function routes(sessions = [plain, temp]) {
  const calls = { enabled: true, sessions, launches: [], delivered: [], categories: [], remembered: [], references: [] };
  const api = createRouteControl({
    canCreateTemporary: () => calls.enabled,
    workspaceRouting: () => true,
    router: {
      configured: true,
      async decide({ sessions }) {
        calls.context = sessions;
        return { mode: 'manual', action: 'clarify', candidates: sessions };
      },
      async classifyMessage(text, categories) { calls.categories.push(categories); },
    },
    inventory: async () => ({
      sessions: calls.sessions,
      retrieve: (_, sessions) => { calls.retrieved = sessions; },
      loadRecaps: ids => { calls.recaps = [...ids]; },
    }),
    harnesses: [{ id: 'codex', executable: 'fake' }],
    launch: async (body, options) => {
      calls.launches.push({ body, options });
      return { ...plain, ...body, id: 't3' };
    },
    deliver: async (session, text) => {
      calls.delivered.push([session.id, text]);
      return { delivery: 'sent' };
    },
    canReference: () => true,
    readReference: async source => calls.references.push(source.id),
    remember: async id => { calls.remembered.push(id); },
    saveCategory: assert.fail,
  });
  return { ...api, calls };
}

test('temporary creation is explicit and opt-in, including when disabled after planning', async () => {
  const api = routes();
  for (const invalid of [{ temporary: 'true' }, { temporary: null }, { createOnly: false }, { inbox: false }]) {
    await assert.rejects(api.plan({ ...create, ...invalid }), { status: 400 });
  }
  const pending = await api.plan(create);
  assert.equal(pending.title, '临时会话');
  api.calls.enabled = false;
  await assert.rejects(api.plan(create), { status: 403 });
  await assert.rejects(api.dispatch(pending), { status: 403, delivery: 'not_sent' });
  assert.equal(api.calls.launches.length, 0);
  api.calls.enabled = true;
  const named = await api.plan({ ...create, title: '单独试一下' });
  const result = await api.dispatch(named);
  assert.equal(result.session.temporary, true);
  assert.equal(result.session.title, '单独试一下');
  assert.equal(api.calls.launches[0].options.automaticTitle, false);
  assert.deepEqual(api.calls.delivered, [['t3', create.text]]);
  assert.deepEqual(api.calls.remembered, []);
  assert.deepEqual(api.calls.categories, []);
  assert.equal(api.calls.context, undefined);
});

test('temporary conversations stay out of workspaces, recaps, retrieval, classifications and manual choices', async () => {
  const api = routes();
  const workspace = await api.plan({ inbox: true, text: '帮我看看 SuperA 的登录问题' });
  assert.equal(workspace.source, 'workspace');
  assert.equal(workspace.sessionId, plain.id);
  await api.dispatch(workspace);
  const normal = await api.plan({ inbox: true, text: '怎么用 Codex 做图片配色？' });
  assert.deepEqual(api.calls.context, [plain]);
  assert.deepEqual(api.calls.retrieved, [plain]);
  assert.deepEqual(api.calls.recaps, [plain.id]);
  assert.deepEqual(normal.candidates, [plain]);
  assert.deepEqual((await api.plan({ inbox: true, localOnly: true, text: '怎么用 Codex 做图片配色？' })).candidates.map(s => s.id), [plain.id]);
  await api.dispatch(await api.plan({ ...create, temporary: false }));
  assert.deepEqual(api.calls.categories, [[]]);
  assert.equal((await routes([temp]).plan({ text: '你好', inbox: true })).source, 'first');
});

test('temporary messages remain direct-only after disabling, and scope changes invalidate a pending send', async () => {
  const api = routes();
  api.calls.enabled = false;
  for (const invalid of [{ ...routeIdentity(temp) }, { currentSessionId: temp.id }, { ...direct, cwd: undefined }]) {
    await assert.rejects(api.plan({ text: '继续', inbox: true, ...invalid }), { status: 409 });
  }
  const pending = await api.plan(direct);
  assert.equal((await api.dispatch(pending)).session.temporary, true);
  assert.deepEqual(api.calls.remembered, []);
  assert.deepEqual(api.calls.delivered, [[temp.id, direct.text]]);
  assert.equal(api.calls.context, undefined);
  const changed = await api.plan(direct);
  const normal = await api.plan({ ...direct, ...directRoute(plain) });
  api.calls.sessions = [{ ...temp, temporary: false }, { ...plain, temporary: true }];
  for (const old of [changed, normal]) {
    await assert.rejects(api.dispatch(old), { status: 409, delivery: 'not_sent' });
  }
  assert.equal(api.calls.delivered.length, 1);
});

test('neither side of a cross-session excerpt can be temporary, even with a valid native identity', async () => {
  const api = routes();
  const now = Date.now();
  for (const input of [create, direct]) await assert.rejects(api.plan({ ...input, reference: {} }), { status: 409 });
  for (const [from, to] of [[temp, plain], [plain, temp]]) {
    const source = { ...from, createdAt: now - 180_000 };
    const target = { ...to, createdAt: now - 180_000 };
    api.calls.sessions = [source, target];
    const job = await api.plan({ inbox: true, text: '参考另一个任务的建议，适合去哪里喝？', ...directRoute(target) });
    const reference = { source: source.id, created: source.createdAt, target: target.id, targetCreated: target.createdAt,
      sourceThreadId: '01901234-2222-789a-8cde-123456789abc', threadId: '01901234-1234-789a-8cde-123456789abc',
      question: '咖啡豆怎么选？', answer: '试试晨雾。', startedAt: now - 120_000, turnId: 'turn', language: 'zh-CN' };
    await assert.rejects(api.dispatch({ ...job, reference }), { status: 409 });
  }
  assert.deepEqual(api.calls.references, []);
  assert.deepEqual(api.calls.delivered, []);
});

test('manual category review cannot submit a temporary session to a model', async () => {
  const terminal = { state: 'live', labels: { 'supera.owner': 'native', 'supera.temporary': '1', 'supera.title': '西湖日落' } };
  const router = { configured: true, model: 'fake', generateCategory: assert.fail };
  await assert.rejects(reviewCategory(terminal, { action: 'preview', provider: 'fake', model: 'fake', title: '西湖日落' },
    new AbortController().signal, { routes: { current: () => ({ provider: 'fake', configured: true }), router } }), { status: 409 });
});

test('temporary settings persist and native labels survive draft, disable, rename, archive and restore without closing a terminal', async t => {
  const home = await realpath(await mkdtemp(join(tmpdir(), 'supera-temp-')));
  const saved = process.env;
  process.env = {
    HOME: home, PATH: home, XDG_CONFIG_HOME: home,
    SUPERA_HC: process.execPath, SUPERA_DSH: 'missing', SUPERA_ROUTE_ALTERNATES: '',
  };
  const env = await coreEnvironment(home);
  let app;
  t.after(async () => {
    await app?.close();
    process.env = saved;
    await rm(env.XDG_RUNTIME_DIR, { recursive: true, force: true });
    await rm(home, { recursive: true, force: true });
  });
  for (const tool of ['claude', 'codex']) await writeFile(join(home, tool), '', { mode: 0o700 });
  const terminals = [], requests = [], sent = [];
  t.mock.method(HerdrClient.prototype, 'connect', async () => {});
  t.mock.method(HerdrClient.prototype, 'request', async (method, params) => {
    requests.push(method);
    if (method === 'terminal.run') {
      const n = terminals.length + 1;
      const terminal = {
        address: 't' + n, state: 'live', cwd: params.cwd, created_ms: n, pid: 42, cols: 80, rows: 30,
        labels: params.labels, foreground: { name: 'claude', pid: 42 }, status: { app: 'claude-code', state: 'idle' },
      };
      terminals.push(terminal);
      return terminal;
    }
    if (method === 'terminal.list') return { terminals };
    const current = terminals.find(s => s.address === params.terminal);
    if (method === 'terminal.get') return current;
    if (method === 'terminal.label') {
      Object.assign(current.labels, params.labels);
      return current;
    }
    if (method === 'terminal.read') {
      const line = '─'.repeat(80);
      return { how: 'screen', complete: true, text: [line, '❯', line, '? for shortcuts'].join('\n') };
    }
    if (method === 'terminal.send') {
      sent.push(params);
      return { started: true };
    }
    throw new Error('Unexpected RPC ' + method);
  });
  app = await createSuperA({ port: 0, home, defaultCwd: home });
  async function api(path, body, method = body ? 'POST' : 'GET', status = 200) {
    const response = await fetch(app.url + '/api/' + path, {
      method, headers: { Origin: app.url, 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    });
    const result = await response.json();
    assert.equal(response.status, status, JSON.stringify(result));
    return result;
  }
  async function configure(enabled) {
    await api('settings/extensions/temporary', { enabled }, 'PATCH');
    assert.equal((await workspaceExtensions(home)).preferences().temporary, enabled);
  }
  const launch = { temporary: true, harness: 'codex', category: '忽略', cwd: home };
  assert.equal((await api('sessions')).extensions.temporary, false);
  await api('sessions', launch, 'POST', 403);
  await api('route/plan', create, 'POST', 403);
  assert.equal(terminals.length, 0);
  await configure(true);
  await api('sessions', { ...launch, reference: {} }, 'POST', 409);
  const plan = await api('route/plan', { ...create, defaultHarness: 'claude' });
  const { session, delivery } = await api('route/dispatch', { routeId: plan.routeId });
  assert.equal(delivery, 'draft');
  assert.equal(session.temporary, true);
  assert.equal(terminals[0].labels['supera.temporary'], '1');
  assert.equal(session.title, '临时会话');
  assert.equal(sent.length, 0);
  const { session: second } = await api('sessions', launch, 'POST', 201);
  assert.equal(second.temporary, true);
  assert.equal(terminals[1].labels['supera.category'], undefined);
  await configure(false);
  assert.equal((await api('sessions')).sessions.every(s => s.temporary), true);
  assert.equal((await api('sessions?view=activity')).sessions.every(s => s.temporary), true);
  const next = await api('route/plan', { ...directRoute(session), inbox: true, text: '继续' });
  assert.equal((await api('route/dispatch', { routeId: next.routeId })).delivery, 'sent');
  assert.equal(sent.length, 1);
  assert.equal(sent[0].terminal, session.id);
  assert.equal(sent[0].text, '继续');
  assert.equal(requests.includes('terminal.label'), false);
  assert.equal((await api('route/plan', { inbox: true, text: '你好' })).source, 'first');
  await api('sessions/t1/handoff', { action: 'preview' }, 'POST', 409);
  assert.equal((await api('sessions/t1', { title: '新标题' }, 'PATCH')).session.title, '新标题');
  terminals[1].status.state = 'working';
  const archive = archived => api('sessions/t2/archive', { archived }, 'PATCH');
  assert.equal((await archive(true)).session.archiveScope, 'workspace');
  await api('route/plan', { currentSessionId: second.id, text: '继续', inbox: true }, 'POST', 409);
  const restored = (await archive(false)).session;
  assert.equal(restored.archived, false);
  assert.equal(restored.temporary, true);
  assert.equal(restored.state, 'working');
  assert.equal(terminals.length, 2);
  assert.ok(requests.every(name => ['terminal.run', 'terminal.list', 'terminal.get', 'terminal.label', 'terminal.read', 'terminal.send'].includes(name)));
});
