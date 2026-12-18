import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtemp, symlink, writeFile, chmod, link, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { readPersonalModel, normalizeSummary } from '../src/workspace/personal-model.mjs';
import { sessionDays, analyzeDay, estimateImpact } from '../public/personal-model.mjs';

const beforeArm = { correct: 8, proposals: 0, misreads: 0, remote: 1000, local: 0,
  input: 900, cached: 800, meanMs: 3000, p50Ms: 2000, p95Ms: 4000 };
const group = { name: 'Lookup', total: 10, local: 7, direct: 2, fallback: 1, baseline: beforeArm,
  candidate: { ...beforeArm, remote: 200, input: 170, cached: 140, local: 1240, meanMs: 1700, p50Ms: 1200 } };
const study = { name: 'Run A', baseline: 'A', candidate: 'B', scope: 'simulation', timing: 'model',
  note: 'Paired fixture', steps: [{ name: 'Fetch', owner: 'Verifier', detail: 'Read only' }], categories: [group] };

test('matched estimates distinguish mean time from median and remote from local tokens', () => {
  assert.deepEqual(estimateImpact(group, 20), {
    saved: 800, remoteChange: 0.8, medianChange: 0.4, projectedTokens: 1600, projectedSeconds: 26,
  });
  const reverse = estimateImpact({ ...group, baseline: group.candidate, candidate: group.baseline }, 10);
  assert.equal(reverse.projectedTokens, -800);
  assert.equal(reverse.projectedSeconds, -13);
  const zero = estimateImpact({ ...group, baseline: { ...beforeArm, remote: 0, p50Ms: 0 } }, 1);
  assert.equal(zero.medianChange, null);
  assert.equal(zero.remoteChange, null);
  for (const bad of [NaN, -1, 0, 1.4, 1000001]) assert.equal(estimateImpact(group, bad), null);
});

test('installation never implies loading or successful use, only allowed fields reach the view', () => {
  const skill = { name: 'demo', agent: 'A', installed: true };
  const result = normalizeSummary({ version: 1, days: [], handoffs: [{ ...study, command: 'private' }],
    skills: [{ ...skill, path: 'private' }, { ...skill, agent: 'B', installed: false, loaded: false, calls: 0 }] });
  assert.deepEqual(result.skills[0], { ...skill, loaded: null, calls: null });
  assert.equal(result.skills[1].calls, 0);
  assert.deepEqual(result.handoffs, [study]);
  assert.doesNotMatch(JSON.stringify(result), /private/);
  assert.deepEqual(normalizeSummary({ version: 1, days: [] }).skills, []);
});

test('reject inconsistent task counts, invalid metrics, unknown study types and fake loading flags', () => {
  const valid = { version: 1, days: [] };
  for (const bad of [ { fallback: 2 }, { total: 0 },
    ...[{ cached: 901 }, { p95Ms: 2 }, { meanMs: -1 }, { correct: 11 }, { input: 1200 }]
      .map(change => ({ baseline: { ...beforeArm, ...change } })),
  ]) assert.throws(() => normalizeSummary({ ...valid, handoffs: [{ ...study, categories: [{ ...group, ...bad }] }] }));
  assert.throws(() => normalizeSummary({ ...valid, handoffs: [{ ...study, scope: 'guess' }] }));
  assert.throws(() => normalizeSummary({ ...valid, skills: [{ name: 'x', agent: 'Y', loaded: 'no' }] }));
});

const first = { date: '2026-06-01', sources: [{ name: 'X', count: 5 }],
  operations: [{ name: 'map', source: 'X', count: 1 }] };
const next = { date: '2026-06-03', sources: [{ name: 'X', count: 5 }, { name: 'Y', count: 1 }],
  operations: [{ name: 'map', source: 'X', count: 1 },
    { name: 'locate', source: 'X', count: 4, fields: ['key', 'id'] },
    { name: 'locate', source: 'Y', count: 1, fields: ['key'] }],
  samples: [{ operation: 'locate', input: 'synthetic', output: 'ok', secret: 'private' }] };
const result = { suite: 'demo', category: 'tools', model: 'custom', correct: 3, total: 5 };
const doc = { version: 1, days: [next, first], results: [result], secret: 'private' };

test('summaries support arbitrary sources, coalesce operations and count new ones relative to previous days', () => {
  const projected = normalizeSummary(doc);
  assert.doesNotMatch(JSON.stringify(projected), /private/);
  assert.deepEqual(projected.results, [result]);
  assert.equal(analyzeDay(projected.days, 0).discovered, 0);
  const { operations, calls, discovered } = analyzeDay(projected.days, 1);
  assert.equal(calls, 6);
  assert.equal(discovered, 1);
  assert.equal(operations[0].count, 5);
  assert.equal(operations[0].sources.size, 2);
  assert.deepEqual([...operations[0].fields], ['key', 'id']);
  assert.equal(operations[1].first, false);
});

test('invalid sources, dates, duplicates, counts and unsupported schemas fail closed', () => {
  for (const bad of [
    { results: [result, result] }, { version: 2 }, { days: [next, next] }, { days: [{ date: '2026-02-30' }] },
    { days: [{ ...next, sources: [] }] }, { days: [{ ...first, sources: [...first.sources, ...first.sources] }] },
    { results: [{ ...result, total: 2 }] }, { results: [{ ...result, correct: -1 }] },
    { results: [{ ...result, correct: 1.5 }] }, { results: [{ ...result, model: '\t' }] },
  ]) assert.throws(() => normalizeSummary({ ...doc, ...bad }));
});

test('local fallback counts only live ordinary sessions without retaining bodies or titles', () => {
  const item = { updatedAt: new Date(2026, 5, 1, 0, 1).getTime(), harness: 'agent', title: 'private' };
  assert.deepEqual(sessionDays([item, { ...item, archived: true }, { ...item, temporary: true },
    { ...item, updatedAt: NaN }]), [{ date: '2026-06-01', sources: [{ name: 'agent', count: 1 }], operations: [], samples: [] }]);
});

test('only a bounded private regular file can supply a summary', { skip: process.platform === 'win32' }, async t => {
  const home = await mkdtemp(join(tmpdir(), 'supera-model-'));
  t.after(() => rm(home, { recursive: true, force: true }));
  const file = join(home, 'personal-model.json');
  const target = join(home, 'other');
  assert.equal(await readPersonalModel(home), null);
  await writeFile(target, JSON.stringify(doc), { mode: 0o600 });
  await symlink(target, file);
  await assert.rejects(readPersonalModel(home));
  await rm(file);
  await link(target, file);
  await assert.rejects(readPersonalModel(home));
  await rm(target);
  assert.deepEqual(await readPersonalModel(home), normalizeSummary(doc));
  await chmod(file, 0o644);
  await assert.rejects(readPersonalModel(home));
  await chmod(file, 0o600);
  await writeFile(file, JSON.stringify(doc) + ' '.repeat(4 * 1024 * 1024));
  await assert.rejects(readPersonalModel(home));
});

test('summary endpoint requires the local header, never accepts paths or returns invalid bytes', async t => {
  const { coreEnvironment, createSuperA } = await import('../server.mjs');
  const home = await mkdtemp(join(tmpdir(), 'supera-model-api-'));
  const saved = process.env;
  let app, runtime;
  t.after(async () => {
    process.env = saved;
    await app?.close();
    if (runtime) await rm(runtime, { recursive: true, force: true });
    await rm(home, { recursive: true, force: true });
  });
  process.env = { HOME: home, PATH: home, SHELL: '/bin/sh', SUPERA_HC: process.execPath,
    SUPERA_ROUTE_PROVIDER: 'http', SUPERA_ROUTE_ALTERNATES: '' };
  runtime = (await coreEnvironment(home)).XDG_RUNTIME_DIR;
  app = await createSuperA({ home, defaultCwd: home, port: 0 });
  const url = app.url + '/api/personal-model';
  const local = { headers: { 'X-SuperA-Local': '1' } };
  assert.equal((await fetch(url)).status, 403);
  assert.equal((await fetch(url + '?path=other', local)).status, 400);
  assert.deepEqual(await (await fetch(url, local)).json(), { summary: null });
  const control = url + '/control';
  assert.equal((await fetch(control)).status, 403);
  assert.deepEqual(await (await fetch(control,local)).json(),{control:null});
  const init={method:'POST',headers:{...local.headers,'Content-Type':'application/json'},body:'{"action":"train"}'};
  assert.equal((await fetch(control,init)).status,403);
  init.headers.Origin=app.url;
  assert.equal((await fetch(control,init)).status,409);
  const file = join(home, 'personal-model.json');
  await writeFile(file, 'private', { mode: 0o600 });
  const bad = await fetch(url, local);
  assert.equal(bad.status, 422);
  assert.doesNotMatch(await bad.text(), /private/);
  await writeFile(file, JSON.stringify(doc));
  const response = await fetch(url, local);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  assert.deepEqual(await response.json(), { summary: normalizeSummary(doc) });
});
