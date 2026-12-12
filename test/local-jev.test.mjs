import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { test } from 'node:test';
import { createLocalModel } from '../src/routing/local-jev.mjs';

function fixture() {
  const workers = [];
  const model = createLocalModel('/fixture', () => {
    const worker = Object.assign(new EventEmitter(), { stdin: new PassThrough(), stdout: new PassThrough() });
    worker.send = data => worker.stdout.write(JSON.stringify(data) + '\n');
    workers.push(worker);
    return worker;
  });
  return { workers, model };
}

test('local scoring only starts by opt-in and ignores late progress after cancel', async () => {
  const { model, workers } = fixture();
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

test('routing metrics distinguish disabled, warming, running and busy without a second inference', async () => {
  const { model, workers } = fixture();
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

test('a failed download is retryable and stopping a pending score releases the caller', async () => {
  const { model, workers } = fixture();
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
