import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { reviewRelated } from '../src/sessions/related.mjs';
import { workspaceExtensions } from '../src/workspace/workspace-extensions.mjs';
import { bootPlan } from '../public/extensions.mjs';
import { canGroup } from '../public/extensions/related.mjs';

function task(address, title, category = '') {
  return {
    address, state: 'live', cwd: '/demo/private/project', created_ms: 50, turn: 7,
    labels: {
      'supera.owner': 'native', 'supera.harness': 'codex', 'supera.title': title,
      'supera.category': category, 'supera.lastDelivered': 'Private user prompt',
    },
  };
}

function fixture() {
  const anchor = task('t0', 'SuperA 登录回归', '开发');
  anchor.labels['supera.manualCategory'] = 'SuperA';
  const match = task('t1', 'SuperA 终端重连', '编程');
  const other = task('t2', '咖啡配方');
  const all = [anchor, other, match, task('t3', 'SuperA 主题设置', 'SuperA')];
  const busy = new Set();
  const writes = [];
  const controller = new AbortController();
  const options = {
    list: async () => all, read: async id => all.find(t => t.address === id),
    unavailable: id => busy.has(id), categoryRevision: 1,
    write(id, labels) {
      writes.push({ id, labels });
      Object.assign(all.find(t => t.address === id).labels, labels);
    },
  };
  const run = body => reviewRelated(anchor, body, controller.signal, options);
  const preview = patch => run({ action: 'preview', createdAt: 50, cwd: anchor.cwd, harness: 'codex',
    title: 'SuperA 登录回归', category: 'SuperA', ...patch });
  const apply = ({ id, proof, expires }, patch) => run({ action: 'apply', id, proof, expires, ...patch });
  return { anchor, match, other, all, busy, writes, options, controller, preview, apply };
}

test('grouping is opt-in per workspace and stale tabs cannot apply after it is disabled', async t => {
  const { entry } = bootPlan(() => null).find(({ entry }) => entry.id === 'related');
  assert.equal(entry.defaultOn, false);
  assert.equal(entry.workspace, true);
  assert.equal(entry.apiVersion, (await entry.load()).apiVersion);
  const home = await mkdtemp(join(tmpdir(), 'supera-related-'));
  t.after(() => rm(home, { recursive: true, force: true }));
  const f = fixture();
  const runners = { related: (session, body, signal) => reviewRelated(session, body, signal, f.options) };
  const host = await workspaceExtensions(home, {}, runners);
  let reads = 0;
  const invoke = body => host.invoke('related', () => { reads++; return f.anchor; }, body, f.controller.signal);
  assert.equal(host.preferences().related, false);
  await assert.rejects(invoke({ action: 'preview' }), { status: 403 });
  assert.equal(reads, 0);
  await host.configure('related', true);
  assert.equal((await workspaceExtensions(home, {}, runners)).preferences().related, true);
  const { rows: [{ id, proof, expires }] } = await invoke({
    action: 'preview', createdAt: 50, cwd: f.anchor.cwd, harness: 'codex', title: 'SuperA 登录回归', category: 'SuperA',
  });
  await host.configure('related', false);
  await assert.rejects(invoke({ action: 'apply', id, proof, expires }), { status: 403 });
  assert.equal(reads, 1);
  assert.deepEqual(f.writes, []);
});

test('a local title-only preview orders suggestions first without touching prompts or histories', async () => {
  const f = fixture();
  const before = structuredClone(f.all);
  const { rows } = await f.preview();
  assert.deepEqual(rows.map(t => [t.id, t.suggested]), [['t1', true], ['t2', false]]);
  assert.doesNotMatch(JSON.stringify(rows), /Private user prompt|private|project/);
  assert.deepEqual(f.all, before);
  assert.deepEqual(f.writes, []);
  assert.deepEqual(await f.apply(rows[0]), { applied: true });
  assert.deepEqual(f.writes, [{ id: 't1', labels: { 'supera.category': 'SuperA', 'supera.categorySource': 'selected' } }]);
  assert.deepEqual(f.anchor, before[0]);
  assert.deepEqual(f.other, before[1]);
  await assert.rejects(f.apply(rows[0]), { status: 409 });
  assert.deepEqual((await f.preview()).rows.map(row => row.id), ['t2']);
});

test('the menu and preview exclude ineligible sessions and other checkouts', async () => {
  const session = { category: '工作', harness: 'codex' };
  assert.equal(canGroup({ ...session, categoryLocked: true }), true);
  for (const patch of [{ category: '' }, { harness: 'shell' }, { revision: 'v2' }, { temporary: true },
    { state: 'finished' }, { archived: true }]) assert.equal(canGroup({ ...session, ...patch }), false);
  const f = fixture();
  for (const patch of [{ 'supera.owner': 'other' }, { 'supera.parent': 't0' }, { 'supera.archive': 'workspace' },
    { 'supera.manualCategory': '自定义' }, { 'supera.harness': 'shell' }, { 'supera.temporary': '1' }]) {
    const t = task('t' + f.all.length, 'SuperA 登录回归');
    Object.assign(t.labels, patch);
    f.all.push(t);
  }
  f.all.push({ ...task('tc', 'SuperA 登录回归'), cwd: '/other/project' },
    { ...task('td', 'SuperA 登录回归'), state: 'finished' }, { ...task('te', 'SuperA 登录回归'), link: {} });
  f.busy.add('t2');
  assert.deepEqual((await f.preview()).rows.map(row => row.id), ['t1']);
  for (const patch of [{ createdAt: 51 }, { title: '变动' }, { category: '更改' }, { cwd: '/other' }, { harness: 'pi' }]) {
    await assert.rejects(f.preview(patch), { status: 409 });
  }
  f.anchor.labels['supera.temporary'] = '1';
  await assert.rejects(f.preview(), { status: 409 });
  assert.deepEqual(f.writes, []);
});

test('signed moves cannot be repurposed for another session, arbitrary category, or stale revision', async () => {
  const f = fixture();
  const { rows } = await f.preview();
  for (const patch of [{ id: 't2' }, { proof: 'forged' }, { expires: Date.now() - 1 }, { category: '其他分类' }]) {
    await assert.rejects(f.apply(rows[0], patch));
  }
  f.options.categoryRevision++;
  await assert.rejects(f.apply(rows[0]), { status: 409 });
  assert.deepEqual(f.writes, []);
  for (const field of ['anchor', 'match']) {
    for (const change of [
      t => t.created_ms++, t => t.turn++, t => { t.cwd = '/elsewhere'; }, t => { t.link = {}; },
      t => { t.labels['supera.harness'] = 'gemini'; }, t => { t.labels['supera.manualTitle'] = '已改名'; },
      t => { t.labels['supera.manualCategory'] = '已改名'; }, t => { t.labels['supera.archive'] = 'workspace'; },
      t => { t.labels['supera.temporary'] = '1'; }, (t, busy) => busy.add(t.address),
    ]) {
      const g = fixture();
      const preview = await g.preview();
      change(g[field], g.busy);
      await assert.rejects(g.apply(preview.rows[0]), { status: 409 });
      assert.deepEqual(g.writes, []);
    }
  }
});

test('aborting during the fresh candidate read prevents the write', async () => {
  const f = fixture();
  const { rows } = await f.preview();
  f.options.read = async () => {
    f.controller.abort();
    return f.match;
  };
  await assert.rejects(f.apply(rows[0]), { name: 'AbortError' });
  assert.deepEqual(f.writes, []);
});
