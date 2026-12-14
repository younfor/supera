import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import { test } from 'node:test';
import { createLocalModel } from '../src/routing/local-jev.mjs';

function fixture(t, home) {
  if (!home) {
    home = mkdtempSync(join(tmpdir(), 'supera-jev-'));
    t.after(() => rmSync(home, { recursive: true, force: true }));
  }
  const workers = [];
  const model = createLocalModel(home, () => {
    const worker = Object.assign(new EventEmitter(), { stdin: new PassThrough(), stdout: new PassThrough() });
    worker.send = data => worker.stdout.write(JSON.stringify(data) + '\n');
    workers.push(worker);
    return worker;
  });
  t.after(() => model.close());
  model.restore();
  return { home, workers, model };
}

test('local scoring only starts by opt-in and ignores late progress after cancel', async t => {
  const { model, workers } = fixture(t);
  const { signal } = new AbortController();
  assert.deepEqual(model.status(), { state: 'off' });
  assert.equal(await model.infer('follow', {}, signal), undefined);
  assert.equal(workers.length, 0);
  assert.deepEqual(model.toggle(true), { state: 'install' });
  model.toggle(true);
  assert.equal(workers.length, 1);
  const progress = { state: 'download', received: 25, total: 100, progress: 25 };
  workers[0].send(progress);
  assert.deepEqual(model.status(), progress);
  assert.equal(await model.infer('follow', {}, signal), undefined);
  model.toggle(false);
  workers[0].send({ state: 'ready' });
  workers[0].emit('exit', 0);
  assert.deepEqual(model.status(), { state: 'off' });
});

test('routing metrics distinguish disabled, warming, running and busy without a second inference', async t => {
  const { model, workers } = fixture(t);
  const events = [];
  const run = () => model.infer('test', {}, new AbortController().signal, status => events.push(status));
  await run();
  model.toggle(true);
  await run();
  workers[0].send({ state: 'ready' });
  const pending = run();
  await run();
  workers[0].send({ id: 1, answer: 'ok' });
  assert.equal(await pending, 'ok');
  model.toggle(false);
  assert.deepEqual(events, ['off', 'install', 'started', 'busy']);
});

test('a failed download is retryable and stopping a pending score releases the caller', async t => {
  const { model, workers } = fixture(t);
  model.toggle(true);
  workers[0].send({ state: 'download' });
  workers[0].emit('exit', 1);
  assert.deepEqual(model.status(), { state: 'error', stage: 'download' });
  model.toggle(true);
  const retry = workers[1];
  retry.send({ state: 'ready' });
  const first = new AbortController();
  const pending = model.infer('follow', {}, first.signal);
  first.abort();
  assert.equal(await pending, undefined);
  const { signal } = new AbortController();
  const result = model.infer('new', {}, signal);
  retry.send({ id: 1, answer: 'stale' });
  retry.send({ id: 2, answer: 'correct' });
  assert.equal(await result, 'correct');
  const last = model.infer('last', {}, signal);
  model.toggle(false);
  assert.equal(await last, undefined);
});

test('EdgeJev restores the last explicit choice across restarts, independently of cached weights', t => {
  const first = fixture(t);
  const { home } = first;
  mkdirSync(join(home, 'laya-v1'));
  writeFileSync(join(home, 'laya-v1', 'edgejev.json'), '{}');
  first.model.toggle(true);
  first.workers[0].send({ state: 'ready' });
  first.model.close();
  const second = fixture(t, home);
  assert.equal(second.workers.length, 1);
  second.workers[0].emit('exit', 1);
  assert.equal(second.model.status().state, 'error');
  second.model.close();
  const third = fixture(t, home);
  assert.equal(third.workers.length, 1);
  third.model.toggle(false);
  third.model.close();
  const fourth = fixture(t, home);
  assert.deepEqual(fourth.model.status(), { state: 'off', cached: true });
  assert.equal(fourth.workers.length, 0);
});

test('an invalid opt-in marker does not launch a worker or get overwritten', t => {
  const { home } = fixture(t);
  writeFileSync(join(home, 'edgejev.enabled'), 'unexpected');
  const { model, workers } = fixture(t, home);
  assert.throws(() => model.toggle(true), { code: 'EEXIST' });
  assert.equal(workers.length, 0);
});

test('a worker launch failure during restore leaves the server usable and allows opt-out', t => {
  const { home, model } = fixture(t);
  model.toggle(true);
  model.close();
  const restored = createLocalModel(home, () => { throw new Error('launch failed'); });
  restored.restore();
  assert.deepEqual(restored.status(), { state: 'error', stage: 'install' });
  restored.toggle(false);
  assert.equal(fixture(t, home).workers.length, 0);
});
