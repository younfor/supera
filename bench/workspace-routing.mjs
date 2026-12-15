import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { measure, nativeFixture, samples } from './native-fixture.mjs';

// SUPERA_HC=/path/to/hc node bench/workspace-routing.mjs
// Real hc, temporary projects, idle cat PTYs. No model or agent transport.
await nativeFixture(async ({ request, cwd }) => {
  async function open(folder, title) {
    const path = join(cwd, folder);
    await mkdir(path, { recursive: true });
    const { session } = await request('sessions', { cwd: path, harness: 'codex', title, category: '基准' });
    assert.equal(session.cwd, path);
    assert.ok(!session.chat);
    return session;
  }
  async function toggle(id, enabled) {
    const data = await request('settings/extensions/' + id, { enabled }, { method: 'PATCH' });
    assert.equal(data[id], enabled);
  }
  const project = await open('work/supera', '界面调整');
  const current = await open('work/studio', '晨雾冰拿铁');
  const plan = (text, localOnly = false) => request('route/plan', {
    text, inbox: true, localOnly, currentSessionId: current.id, currentCreatedAt: current.createdAt,
    currentRevision: current.revision || '', currentHarness: current.harness,
  });
  async function expectManual(text) {
    const route = await plan(text);
    assert.equal(route.mode, 'manual', text);
    assert.equal(route.sessionId, undefined, text);
    return route;
  }
  async function expectDraft(route, target, selection = {}) {
    const result = await request('route/dispatch', { routeId: route.routeId, ...selection });
    assert.equal(result.delivery, 'draft');
    assert.equal(result.session.id, target.id);
    assert.equal(result.session.cwd, target.cwd);
    assert.equal(result.session.harness, target.harness);
  }
  async function benchmark(source, cases) {
    async function match(n, draft) {
      const [text, target] = cases[n % cases.length];
      const route = await plan(text);
      assert.equal(route.action, 'continue', text);
      assert.equal(route.source, source, text);
      assert.equal(route.sessionId, target.id, text);
      assert.equal(route.timing.modelMs, undefined);
      assert.equal(route.timing.jevMs, undefined);
      if (draft) await expectDraft(route, target);
    }
    const planMs = await measure(n => match(n, false));
    const planToDraftMs = await measure(n => match(n, true));
    console.log({ source, samples, planMs, planToDraftMs });
  }

  // 01. No title mentions SuperA. Only the project directory can match.
  const query = '帮我看看 SuperA 的登录问题';
  await benchmark('workspace', [[query, project], ['Review the SuperA login flow', project]]);
  await toggle('workspace-routing', false);
  assert.ok(!(await expectManual(query)).workspace);
  await toggle('workspace-routing', true);
  const pending = await plan(query);
  assert.equal(pending.source, 'workspace');
  const other = await open('fork/supera', '自动化脚本');
  const stale = await request('route/dispatch', { routeId: pending.routeId }, { status: 409 });
  assert.equal(stale.delivery, 'not_sent');
  const ambiguous = await expectManual(query);
  assert.equal(ambiguous.action, 'clarify');
  assert.equal(ambiguous.ambiguous, true);
  assert.equal(ambiguous.workspace, true);
  assert.deepEqual(ambiguous.candidates.map(s => s.id).sort(), [project.id, other.id].sort());
  await request('route/dispatch', { routeId: ambiguous.routeId }, { status: 400 });
  await expectDraft(ambiguous, other, { sessionId: other.id });

  // 02. Switch topics inside one project. A partial title, a dismissal or
  // a second instruction must not be treated as consent to resume a task.
  const blue = await open('work/studio', '青空支付回调');
  const hills = await open('work/studio', '远山支付回调');
  const redis = await open('work/studio', 'Redis timeout');
  const nginx = await open('work/studio', 'Nginx timeout');
  const followup = '继续青空支付回调';
  await benchmark('title', [
    [followup, blue], ['远山支付回调怎么改？', hills],
    ['Back to Redis timeout', redis], ['How is Nginx timeout?', nginx],
  ]);
  const uncertain = [
    '支付回调好了没？', '青空支付回调和远山支付回调', '不要聊青空支付回调，查一下机票',
    '新建青空支付回调', '上次青空支付回调先放着，晚饭吃啥？', '把上次远山支付回调发给小王',
    '继续晨雾冰拿铁，给我订机票', 'What about timeout?', 'Pause Redis timeout',
  ];
  for (const text of uncertain) await expectManual(text);
  // No configured router, no shared title terms, several competing sessions.
  for (const text of ['好吧', '那怎么办？', '测试完了就能跑，你让他跑']) {
    const route = await plan(text, true);
    assert.equal(route.source, 'context');
    assert.equal(route.sessionId, current.id);
    assert.equal(route.action, 'continue');
    await expectDraft(route, current);
  }
  assert.equal((await plan('好吧，另开一个任务', true)).action, 'clarify');
  await toggle('retrieval', false);
  await expectManual(followup);
  const { sessions } = await request('sessions');
  assert.equal(sessions.length, 7);
  assert.ok(sessions.every(s => !s.chat && s.state !== 'finished'));
  console.log({ sessions: sessions.length, duplicateProject: 'manual', stalePlan: 'not_sent',
    uncertain: uncertain.length, disabled: ['workspace-routing', 'retrieval'] });
}, { stubCodex: true });
