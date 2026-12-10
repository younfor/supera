import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { once } from 'node:events';
import { mkdir, mkdtemp, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { promisify } from 'node:util';
import WebSocket from 'ws';
import { coreEnvironment, createSuperA } from '../server.mjs';

const execute = promisify(execFile);

async function openTerminal(url, id, cols = 93, rows = 27) {
  const address = new URL('/terminal', url);
  address.protocol = 'ws:';
  address.search = new URLSearchParams({ sessionId: id, cols, rows });
  const socket = new WebSocket(address, { origin: url });
  const chunks = [];
  let status;
  let failure;
  socket.on('error', error => { failure = error; });
  socket.on('message', (data, binary) => {
    if (binary) {
      chunks.push(data);
      socket.send(JSON.stringify({ type: 'credit', bytes: data.length }));
    } else {
      const event = JSON.parse(data);
      if (event.type === 'status') status = event.status;
      if (event.type === 'error') failure = new Error(event.error);
    }
  });
  async function waitUntil(condition) {
    for (let attempt = 0; attempt < 120; ++attempt) {
      if (failure) throw failure;
      if (condition()) return;
      await delay(50);
    }
    throw new Error('Timed out waiting for PTY output or acknowledgment');
  }
  try {
    await waitUntil(() => status === 'attached');
  } catch (error) {
    socket.terminate();
    throw error;
  }
  return {
    send: text => socket.send(Buffer.from(text)),
    resize: (cols, rows) => socket.send(JSON.stringify({ type: 'resize', cols, rows })),
    wait: pattern => waitUntil(() => pattern.test(Buffer.concat(chunks).toString('utf8'))),
    async close() {
      if (socket.readyState === WebSocket.CLOSED) return;
      const closed = once(socket, 'close');
      socket.close();
      await closed;
    },
  };
}

test('real herdr-core preserves isolated PTYs through attach, resize, detach and server restart', {
  skip: process.env.SUPERA_TEST_NATIVE !== '1',
  timeout: 45_000,
}, async () => {
  const home = await mkdtemp(join(tmpdir(), 'supera-test-'));
  const work = join(home, 'project with spaces');
  await mkdir(work);
  const env = await coreEnvironment(home);
  const originalShell = process.env.SHELL;
  process.env.SHELL = '/bin/sh';
  let app;
  let first;
  let second;
  try {
    app = await createSuperA({ port: 0, home, defaultCwd: work });
    async function launch(title) {
      const response = await fetch(app.url + '/api/sessions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: app.url },
        body: JSON.stringify({ harness: 'shell', title, cwd: work }),
      });
      const result = await response.json();
      assert.equal(response.status, 201, JSON.stringify(result));
      return result.session;
    }
    const blocked = await fetch(app.url + '/api/sessions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: 'https://example.invalid' },
      body: '{"harness":"shell"}',
    });
    assert.equal(blocked.status, 403);
    const alpha = await launch('终端甲');
    const beta = await launch('终端乙');
    assert.notEqual(alpha.id, beta.id);
    assert.equal(alpha.title, '终端甲');
    assert.equal(alpha.cwd, await realpath(work));
    const initialList = await (await fetch(app.url + '/api/sessions')).json();
    assert.equal(initialList.sessions.length, 2);

    first = await openTerminal(app.url, alpha.id);
    first.send('stty -echo; printf "SIZE:%s\\n" "$(stty size)"\r');
    await first.wait(/SIZE:27 93/);
    first.resize(102, 34);
    first.send('printf "RESIZED:%s\\n" "$(stty size)"\r');
    await first.wait(/RESIZED:34 102/);
    first.send('export SUPERA_MARKER="终端还在"; printf "SCOPED:%s\\n" "$SUPERA_MARKER"\r');
    await first.wait(/SCOPED:终端还在/);
    first.send('sleep 40\r');
    await delay(150);
    first.send('\x03');
    first.send('printf "INTERRUPTED:%s\\n" "$SUPERA_MARKER"\r');
    await first.wait(/INTERRUPTED:终端还在/);
    await first.close();
    first = null;

    second = await openTerminal(app.url, beta.id);
    second.send('printf "OTHER:[%s]\\n" "$SUPERA_MARKER"\r');
    await second.wait(/OTHER:\[\]/);
    await second.close();
    second = null;
    await app.close();
    app = await createSuperA({ port: 0, home, defaultCwd: work });
    const resumed = await (await fetch(app.url + '/api/sessions')).json();
    assert.deepEqual(new Set(resumed.sessions.map(session => session.id)), new Set([alpha.id, beta.id]));
    first = await openTerminal(app.url, alpha.id);
    first.send('printf "RESUMED:%s\\n" "$SUPERA_MARKER"\r');
    await first.wait(/RESUMED:终端还在/);
  } finally {
    await first?.close();
    await second?.close();
    await app?.close();
    if (originalShell === undefined) delete process.env.SHELL;
    else process.env.SHELL = originalShell;
    await execute(process.env.SUPERA_HC || 'hc', ['server', 'stop'], { env, timeout: 8000 }).catch(() => {});
    await rm(env.XDG_RUNTIME_DIR, { recursive: true, force: true });
    await rm(home, { recursive: true, force: true });
  }
});
