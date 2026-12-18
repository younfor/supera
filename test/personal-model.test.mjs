import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtemp, symlink, writeFile, chmod, link, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { readPersonalModel, normalizeSummary } from '../src/workspace/personal-model.mjs';
import { sessionDays, analyzeDay } from '../public/personal-model.mjs';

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
