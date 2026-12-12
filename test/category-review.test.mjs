import test from 'node:test';
import assert from 'node:assert/strict';
import { reviewCategory } from '../src/sessions/category-review.mjs';
import { createRouter } from '../src/routing/router.mjs';
import { candidates } from '../public/extensions/category-review.mjs';

function fixture(classify = () => ({ category: '旅行' })) {
  const calls = [], writes = [];
  const terminal = {
    address: 't1', created_ms: 30, turn: 4, state: 'live', cwd: '/private/project',
    title: 'private output', status: { title: 'private terminal' },
    labels: {
      'supera.owner': 'native', 'supera.harness': 'codex', 'supera.title': '西湖日落',
      'supera.category': '兴趣', 'supera.lastDelivered': '西湖看日落 · 好的',
    },
  };
  const router = createRouter({
    environment: { SUPERA_ROUTE_PROVIDER: 'codex', SUPERA_ROUTE_MODEL: 'luna' },
    classify: options => { calls.push(options); return classify(options); },
  });
  const routes = {
    current: () => ({ provider: 'http', configured: false }),
    alternatives: new Map([['codex:luna', router]]),
  };
  const request = { provider: 'codex:luna', model: 'luna', title: '西湖日落', previous: '兴趣' };
  const controller = new AbortController();
  const run = body => reviewCategory(terminal, { ...request, ...body }, controller.signal, {
    routes, categoryRevision: routes.revision, defaultTitle: () => 'Codex · project', read: async () => terminal,
    write(id, labels) { writes.push({ id, labels }); Object.assign(terminal.labels, labels); },
  });
  return {
    calls, writes, terminal, routes, router, controller, run,
    preview: () => run({ action: 'preview', categories: ['兴趣', '旅行', '兴趣'] }),
    apply: proposal => run({ action: 'apply', ...proposal }),
  };
}

test('explicit category review uses the selected model and sends only bounded title, excerpt and labels', async () => {
  const f = fixture();
  const proposal = await f.preview();
  assert.equal(proposal.category, '旅行');
  assert.deepEqual(f.writes, []);
  assert.equal(f.calls[0].model, 'luna');
  assert.deepEqual(f.calls[0].data, { context: '西湖日落\n西湖看日落', categories: ['兴趣', '旅行'] });
  assert.deepEqual(await f.apply(proposal), { applied: true });
  assert.equal(f.calls.length, 1);
  assert.deepEqual(f.writes, [{ id: 't1', labels: { 'supera.category': '旅行', 'supera.categorySource': 'selected' } }]);
  await assert.rejects(f.apply(proposal), { status: 409 });
});

test('approval is bound to one unchanged session and move, never to an arbitrary category', async () => {
  const f = fixture();
  const proposal = await f.preview();
  for (const patch of [{ category: '任意目标' }, { expires: 1 }, { proof: 'bad' }, { provider: 'http' }, { model: 'other' }]) {
    await assert.rejects(f.apply({ ...proposal, ...patch }), { status: 409 });
  }
  f.routes.revision = 1;
  await assert.rejects(f.apply(proposal), { status: 409 });
  for (const alter of [
    t => t.address = 't2', t => t.turn++, t => t.created_ms++, t => t.state = 'finished',
    t => t.link = {}, t => t.cwd = '/elsewhere', t => t.labels['supera.parent'] = 't3',
    t => t.labels['supera.archive'] = 'workspace', t => t.labels['supera.owner'] = 'other',
    t => t.labels['supera.manualCategory'] = '旅行计划', t => t.labels['supera.manualTitle'] = '新标题',
    t => t.labels['supera.category'] = '风景', t => t.labels['supera.harness'] = 'claude',
    t => t.labels['supera.lastDelivered'] = '新消息',
  ]) {
    const g = fixture();
    alter(g.terminal);
    await assert.rejects(g.apply(proposal), { status: 409 });
    assert.deepEqual(g.writes, []);
  }
  assert.deepEqual(f.writes, []);
});

test('manual names, missing clues and stale previews are protected before invoking the model', async () => {
  const f = fixture();
  f.terminal.labels['supera.manualCategory'] = '保留';
  assert.deepEqual(await f.preview(), { skipped: true });
  delete f.terminal.labels['supera.manualCategory'];
  f.terminal.labels['supera.titleSource'] = 'default';
  f.terminal.labels['supera.lastDelivered'] = '好的';
  assert.deepEqual(await f.preview(), { skipped: true });
  f.routes.alternatives.clear();
  await assert.rejects(f.preview(), { status: 409 });
  assert.equal(f.calls.length, 0);
  assert.deepEqual(candidates([
    { id: 'one', harness: 'pi' }, { archived: true }, { state: 'finished' },
    { revision: 'handoff' }, { categoryLocked: true }, { harness: 'shell' },
  ]), [{ id: 'one', harness: 'pi' }]);
});

test('follow mode respects primary model availability and checks for concurrent changes', async () => {
  const f = fixture(() => {
    f.terminal.labels['supera.manualCategory'] = '保留';
    return { category: '旅行' };
  });
  const request = { action: 'preview', provider: 'http', categories: [] };
  f.routes.router = f.router;
  await assert.rejects(f.run(request), { status: 409 });
  f.routes.current = () => ({ provider: 'http', configured: true });
  assert.deepEqual(await f.run(request), { skipped: true });
  assert.deepEqual(f.writes, []);
});

test('model failure can be retried and a null or identical answer means no changes', async () => {
  const answers = [null, '兴趣', '/invalid', '旅行'];
  const f = fixture(() => ({ category: answers.shift() }));
  assert.deepEqual(await f.preview(), { unchanged: true });
  assert.deepEqual(await f.preview(), { unchanged: true });
  await assert.rejects(f.preview(), { status: 502 });
  assert.equal((await f.preview()).category, '旅行');
  assert.deepEqual(f.writes, []);
});

test('closing the preview aborts the underlying classifier without changing labels', async () => {
  const f = fixture(({ signal }) => new Promise((_, reject) => {
    signal.addEventListener('abort', () => reject(signal.reason), { once: true });
  }));
  const pending = f.preview();
  f.controller.abort();
  await assert.rejects(pending, { name: 'AbortError' });
  assert.equal(f.calls[0].signal.aborted, true);
  assert.deepEqual(f.writes, []);
});
