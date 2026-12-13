import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { promisify } from 'node:util';
import WebSocket from 'ws';
import { bootPlan } from '../public/extensions.mjs';
import { coreEnvironment, createSuperA } from '../server.mjs';

test('a paired pane is a local opt-in UI extension', async () => {
  const { entry } = bootPlan(() => null).find(({ entry }) => entry.id === 'paired');
  assert.equal(entry.defaultOn, false);
  assert.ok(!entry.workspace);
  assert.equal((await entry.load()).apiVersion, entry.apiVersion);
});

test('two real PTYs stay isolated and a stale session generation cannot attach', {
  skip: process.env.SUPERA_TEST_NATIVE !== '1', timeout: 25000,
}, async () => {
  const home = await mkdtemp(join(tmpdir(), 'supera-pair-'));
  const env = await coreEnvironment(home);
  const original = process.env.SHELL;
  process.env.SHELL = '/bin/sh';
  let app;
  const sockets = [];
  async function launch(title) {
    const result = await fetch(app.url + '/api/sessions', {
      method: 'POST', headers: { Origin: app.url, 'Content-Type': 'application/json' },
      body: JSON.stringify({ harness: 'shell', title, cwd: home }),
    });
    assert.equal(result.status, 201);
    return (await result.json()).session;
  }
  async function connect({ id, createdAt }, revision = '') {
    const url = new URL('/terminal', app.url);
    url.protocol = 'ws:';
    url.search = new URLSearchParams({ sessionId: id, cols: 90, rows: 26, createdAt, revision });
    const socket = new WebSocket(url, { origin: app.url });
    sockets.push(socket);
    let output = '';
    await new Promise((resolve, reject) => {
      socket.on('error', reject);
      socket.on('message', (data, binary) => {
        if (binary) {
          output += data.toString();
          socket.send(JSON.stringify({ type: 'credit', bytes: data.length }));
          return;
        }
        const event = JSON.parse(data);
        if (event.type === 'error') reject(new Error(event.error));
        else if (event.status === 'attached') resolve();
      });
    });
    return { socket, output: () => output };
  }
  try {
    app = await createSuperA({ home, defaultCwd: home, port: 0 });
    const alpha = await launch('Alpha');
    const beta = await launch('Beta');
    const first = await connect(alpha);
    await assert.rejects(connect({ ...beta, createdAt: beta.createdAt - 1 }), /会话已变化/);
    await assert.rejects(connect(beta, 'stale'), /工具已切换/);
    const second = await connect(beta);
    first.socket.send(Buffer.from('printf "alpha-%s\\n" first\r'));
    second.socket.send(Buffer.from('printf "beta-%s\\n" second\r'));
    for (let n = 0; n < 80 && (!first.output().includes('alpha-first') || !second.output().includes('beta-second')); n++) await delay(50);
    assert.match(first.output(), /alpha-first/);
    assert.match(second.output(), /beta-second/);
    assert.doesNotMatch(first.output(), /beta-second/);
    assert.doesNotMatch(second.output(), /alpha-first/);
  } finally {
    for (const socket of sockets) socket.terminate();
    await app?.close();
    if (original === undefined) delete process.env.SHELL;
    else process.env.SHELL = original;
    await promisify(execFile)(process.env.SUPERA_HC || 'hc', ['server', 'stop'], { env, timeout: 8000 }).catch(() => {});
    await rm(env.XDG_RUNTIME_DIR, { recursive: true, force: true });
    await rm(home, { recursive: true, force: true });
  }
});
