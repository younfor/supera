import assert from 'node:assert/strict';
import { once } from 'node:events';
import { PassThrough } from 'node:stream';
import { test } from 'node:test';
import { runHost } from './host.mjs';

test('desktop starts its own listener and shuts down on launcher EOF', async () => {
  const input = new PassThrough();
  const output = new PassThrough();
  let stopped = 0;
  const attempts = [];
  const ready = once(output, 'data');
  const running = runHost({
    input, output, env: { SUPERA_WORKDIR: '/demo project' },
    async create(options) {
      attempts.push(options);
      if (attempts.length === 1) throw Object.assign(new Error('busy'), { code: 'EADDRINUSE' });
      return { url: 'http://127.0.0.1:48522', async close() { stopped++; } };
    },
  });
  const line = JSON.parse((await ready)[0]);
  assert.match(line.proof, /^[a-f0-9]{64}$/);
  assert.equal(line.url, 'http://127.0.0.1:48522');
  assert.deepEqual(attempts, [43180, 0].map(port => ({
    defaultCwd: '/demo project', port, desktopProof: line.proof,
  })));
  assert.equal(stopped, 0);
  input.end();
  await running;
  assert.equal(stopped, 1);
});

test('desktop startup cancellation closes the service before advertising its URL', async () => {
  const input = new PassThrough();
  const output = new PassThrough();
  const controller = new AbortController();
  let stopped = false;
  await runHost({
    input, output, signal: controller.signal, env: { SUPERA_PORT: '0' },
    async create({ port }) {
      assert.equal(port, 0);
      controller.abort();
      return { close() { stopped = true; } };
    },
  });
  assert.equal(output.readableLength, 0);
  assert.ok(stopped);
});

test('desktop never switches to an unrelated workspace on failures', async () => {
  const input = new PassThrough();
  const output = new PassThrough();
  let calls = 0;
  await assert.rejects(runHost({
    input, output, env: {},
    async create() { calls++; throw Object.assign(Error('workspace denied'), { code: 'EACCES' }); },
  }), /workspace denied/);
  assert.equal(calls, 1);
  assert.equal(output.readableLength, 0);
});
