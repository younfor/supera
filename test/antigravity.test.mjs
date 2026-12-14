import assert from 'node:assert/strict';
import { mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { coreEnvironment, createSuperA, deliverNative } from '../server.mjs';
import { HerdrClient } from '../src/native/herdr.mjs';
import { agyCatalog, parseAgyModels, readAgyModel } from '../src/native/antigravity.mjs';

const terminal = {
  address: 't1', state: 'live', cwd: '/example', created_ms: 1, pid: 42, cols: 115, rows: 35,
  labels: { 'supera.owner': 'native', 'supera.harness': 'antigravity' },
  foreground: { name: 'agy', pid: 42 }, status: { app: 'antigravity', state: 'idle' },
};
const rule = '─'.repeat(terminal.cols);
const footer = '? for shortcuts     Gemini 4 Neon · medium';
const screen = (prompt = '>', hint = footer) => ({
  how: 'screen', complete: true, text: [rule, prompt, rule, hint, ''].join('\n'),
});

test('agy model discovery only accepts catalog rows, and reads the active model from its footer', async () => {
  assert.deepEqual(await agyCatalog(null, '.')(), []);
  const output = ['m1\tGemini 4 Neon (High)', 'm1\tDuplicate', 'Warning: login', '--option\tBad',
    'm2\tone\ttwo', 'm3\ta@example.org', 'm4\t\x1b[32m'].join('\r\n');
  assert.deepEqual(parseAgyModels(output), [{ id: 'm1', label: 'Gemini 4 Neon (High)' }]);
  assert.deepEqual(readAgyModel(screen()), { model: 'Gemini 4 Neon', effort: 'medium' });
  assert.equal(readAgyModel(screen('>', 'Gemini 4 Neon · high')), null);
  assert.equal(readAgyModel({ ...screen(), complete: false }), null);
  const trust = screen('>', 'Do you trust the contents of this project?\n  ↑/↓ Navigate · enter Confirm\n    Gemini 4 Neon · high');
  assert.deepEqual(readAgyModel(trust), { model: 'Gemini 4 Neon', effort: 'high' });
});

test('Antigravity submits only to a verified empty prompt and never retries an ambiguous send', async () => {
  const sent = [];
  const deliver = (view, text = '继续', current = terminal, receipt = { started: true }) =>
    deliverNative(terminal, text, async (method, params) => {
      if (method === 'terminal.read') return view;
      if (method === 'terminal.get') return current;
      assert.equal(method, 'terminal.send');
      sent.push(params);
      return receipt;
    }, new Set());
  const placeholder = '> Auto mode: edits & safe commands auto-approved (shift+tab to cycle)';
  for (const view of [screen('> unsent'), screen('>\n>'), screen('Trust this folder?'), screen(placeholder),
    screen('>', '? for shortcuts   login'), { ...screen(), how: 'tail' }, { ...screen(), complete: false }]) {
    assert.equal((await deliver(view)).delivery, 'draft');
  }
  for (const text of [' /model', '!pwd', 'two\nlines', 'a\x1bb', '  ']) {
    assert.equal((await deliver(screen(), text)).delivery, 'draft');
  }
  for (const change of [{ pid: 99 }, { turn: 2 }, { cwd: '/' }, { foreground: { name: 'bash', pid: 42 } },
    { status: { app: 'antigravity', state: 'working' } }, { status: { app: 'antigravity', state: 'blocked' } },
    { status: { app: 'gemini', state: 'idle' } }]) {
    assert.equal((await deliver(screen(), '继续', { ...terminal, ...change })).delivery, 'draft');
  }
  assert.equal(sent.length, 0);
  assert.equal((await deliver(screen(placeholder, '? for shortcuts    auto · Gemini 4 Carbon · high'))).delivery, 'sent');
  assert.deepEqual(sent, [{ terminal: 't1', text: '继续', if: 'idle', force: false, wait: false }]);
  await assert.rejects(deliver(screen(), '进展如何', terminal, { started: false }), /Antigravity 未确认/);
  assert.equal(sent.length, 2);
});

test('SuperA launches agy separately from Gemini, pins chosen model and keeps the message out of argv', async t => {
  const home = await realpath(await mkdtemp(join(tmpdir(), 'supera-agy-')));
  const exe = join(home, 'local-agy');
  const saved = process.env;
  process.env = { HOME: home, PATH: home, XDG_CONFIG_HOME: home, SUPERA_AGY: exe,
    SUPERA_HC: process.execPath, SUPERA_GEMINI: process.execPath, SUPERA_ROUTE_ALTERNATES: '' };
  const env = await coreEnvironment(home);
  let app, active;
  t.after(async () => {
    process.env = saved;
    await app?.close();
    await rm(env.XDG_RUNTIME_DIR, { recursive: true, force: true });
    await rm(home, { recursive: true, force: true });
  });
  await writeFile(exe, '#!/bin/sh\n[ "$1" = models ] && printf "neon-medium\\tGemini 4 Neon (Medium)\\n"\n', { mode: 0o700 });
  const runs = [], sends = [];
  let reads = 0, gets = 0;
  t.mock.method(HerdrClient.prototype, 'connect', async () => {});
  t.mock.method(HerdrClient.prototype, 'request', async (method, params) => {
    if (method === 'terminal.list') return { terminals: active ? [active] : [] };
    if (method === 'terminal.run') {
      runs.push(params.argv);
      active = { ...terminal, cwd: params.cwd, labels: params.labels };
      return active;
    }
    if (method === 'terminal.get') return ++gets === 1 ? { ...active, foreground: null } : active;
    if (method === 'terminal.read') return ++reads === 1 ? { ...screen(), text: 'Starting…' } : screen();
    if (method === 'terminal.send') {
      sends.push(params.text);
      return { started: true };
    }
    if (method === 'terminal.label') return active;
    throw Error(method);
  });
  app = await createSuperA({ port: 0, home, defaultCwd: home });
  async function api(path, body) {
    const res = await fetch(app.url + '/api/' + path, body && {
      method: 'POST', headers: { Origin: app.url, 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    });
    return { status: res.status, ...await res.json() };
  }
  const { harnesses } = await api('sessions');
  for (const id of ['gemini', 'antigravity']) assert.ok(harnesses.some(h => h.id === id && h.available));
  assert.deepEqual((await api('antigravity/models')).models, [{ id: 'neon-medium', label: 'Gemini 4 Neon (Medium)' }]);
  for (const harness of ['gemini', 'antigravity']) {
    assert.equal((await api('sessions', { harness, antigravityModel: '--bad' })).status, 400);
  }
  assert.equal(runs.length, 0);
  const plan = await api('route/plan', { text: '看一下测试', inbox: true, skipCategory: true, createOnly: true,
    defaultHarness: 'antigravity', cwd: home, antigravityModel: 'neon-medium' });
  assert.equal(plan.status, 200);
  const result = await api('route/dispatch', { routeId: plan.routeId });
  assert.equal(result.delivery, 'sent', JSON.stringify(result));
  assert.equal(result.session.harness, 'antigravity');
  assert.equal(result.session.chat, false);
  assert.deepEqual(runs, [[exe, '--model', 'Gemini 4 Neon (Medium)']]);
  assert.deepEqual(sends, ['看一下测试']);
  assert.ok(reads >= 3); // Startup, ready and the final read immediately before submission.
  assert.equal((await api('sessions/t1/model')).model, 'Gemini 4 Neon');
  active.status = { app: 'antigravity', state: 'blocked' };
  const follow = await api('route/plan', { currentOnly: true, currentSessionId: 't1', currentCreatedAt: 1,
    currentRevision: '', currentHarness: 'antigravity', text: '继续', cwd: home, inbox: true });
  assert.equal((await api('route/dispatch', { routeId: follow.routeId })).delivery, 'draft');
  assert.deepEqual(sends, ['看一下测试']);
  assert.equal((await api('sessions', { harness: 'antigravity' })).status, 201);
  assert.deepEqual(runs[1], [exe]);
});
