import assert from 'node:assert/strict';
import { appendFile, mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { coreEnvironment, createSuperA } from '../server.mjs';
import { HerdrClient } from '../src/native/herdr.mjs';

test('A Pi launch exposes the same conversation via Chat and Inbox and invalidates stale ETags', async t => {
  const home = await realpath(await mkdtemp(join(tmpdir(), 'supera-chat-api-')));
  const saved = process.env;
  const env = await coreEnvironment(home);
  let app;
  t.after(async () => {
    process.env = saved;
    await app?.close();
    await rm(env.XDG_RUNTIME_DIR, { recursive: true, force: true });
    await rm(home, { recursive: true, force: true });
  });
  process.env = { HOME: home, PATH: home, PI_CODING_AGENT_DIR: home,
    SUPERA_HC: process.execPath, SUPERA_ROUTE_ALTERNATES: '' };
  const sessions = new Map();
  t.mock.method(HerdrClient.prototype, 'connect', async () => {});
  t.mock.method(HerdrClient.prototype, 'request', async (method, params) => {
    if (method === 'terminal.list') return { terminals: [...sessions.values()] };
    if (method === 'terminal.read') return null;
    if (method === 'terminal.get') return sessions.get(params.terminal);
    assert.equal(method, 'terminal.run');
    const address = 't' + (sessions.size + 1);
    const terminal = { address, state: 'live', pid: 42, created_ms: Date.now(), ...params };
    sessions.set(address, terminal);
    return terminal;
  });
  for (const name of ['pi', 'gemini']) await writeFile(join(home, name), '#!/bin/sh\nexit 1\n', { mode: 0o700 });
  app = await createSuperA({ port: 0, home, defaultCwd: home });
  const api = app.url + '/api/sessions';
  const headers = { Origin: app.url, 'Content-Type': 'application/json' };
  const line = row => JSON.stringify(row) + '\n';
  // A binary on PATH or an old preference must not re-enable this harness.
  const { harnesses } = await (await fetch(api)).json();
  assert.ok(!harnesses.some(item => item.id === 'gemini'));
  const retired = await fetch(api, { method: 'POST', headers, body: JSON.stringify({ harness: 'gemini' }) });
  assert.equal(retired.status, 400);
  assert.equal(sessions.size, 0);
  const harness = 'pi';
  const response = await fetch(api, { method: 'POST', headers, body: JSON.stringify({ harness }) });
  assert.equal(response.status, 201);
  const { session } = await response.json();
  assert.equal(session.chat, true);
  const url = api + '/' + session.id + '/chat';
  const { argv } = sessions.get(session.id);
  const file = argv[2];
  await mkdir(dirname(file), { recursive: true });
  await writeFile(file, line({ type: 'session', cwd: home }));
  const first = await fetch(url);
  assert.deepEqual((await first.json()).messages, []);
  const cached = { headers: { 'If-None-Match': first.headers.get('etag') } };
  assert.equal((await fetch(url, cached)).status, 304);
  await appendFile(file, line({ id: 'q', type: 'message', message: { role: 'user', content: harness } }));
  const chat = await fetch(url, cached);
  assert.equal(chat.status, 200);
  const snapshot = await chat.json();
  assert.equal(snapshot.messages[0].text, harness);
  const inbox = await (await fetch(url + '?view=inbox')).json();
  assert.deepEqual(inbox.timeline[0].messages, snapshot.messages);
  assert.equal((await fetch(url, { method: 'POST', headers, body: '{}' })).status, 405);

  const data = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4z8DwHwAFAAH/iZk9HQAAAABJRU5ErkJggg==';
  await appendFile(file, line({ id: 'picture', type: 'message', message: { role: 'user',
    content: [{ type: 'image', mimeType: 'image/png', data }] } }));
  const photo = await fetch(url);
  const history = await photo.json();
  assert.ok(!JSON.stringify(history).includes(data));
  const key = history.messages.at(-1).images[0];
  const source = url + '/images/' + key;
  const image = await fetch(source);
  assert.equal(image.status, 200);
  assert.equal(image.headers.get('content-type'), 'image/png');
  assert.equal(image.headers.get('cache-control'), 'no-store');
  assert.equal(image.headers.get('cross-origin-resource-policy'), 'same-origin');
  assert.deepEqual(Buffer.from(await image.arrayBuffer()), Buffer.from(data, 'base64'));
  assert.equal((await fetch(url, { headers: { 'If-None-Match': photo.headers.get('etag') } })).status, 304);
  assert.equal((await fetch(source, { headers: { 'Sec-Fetch-Site': 'cross-site' } })).status, 403);
  assert.equal((await fetch(url + '/images/' + '0'.repeat(64))).status, 404);
  await writeFile(file, line({ type: 'session', cwd: home }));
  assert.equal((await fetch(source)).status, 404);
});
