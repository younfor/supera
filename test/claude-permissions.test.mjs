import assert from 'node:assert/strict';
import { mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { claudePermissions } from '../src/native/claude-permissions.mjs';
import { HerdrClient } from '../src/native/herdr.mjs';
import { coreEnvironment, createSuperA } from '../server.mjs';

const rule = '─'.repeat(128);
const frame = (footer, draft = '') => ({
  how: 'screen', complete: true,
  text: ['⏸ plan mode on (shift+tab to cycle)', rule, '❯ ' + draft, rule, '  ' + footer].join('\n'),
});
const auto = '⏵⏵ auto mode on (shift+tab to cycle)';
const manual = '⏸ manual mode on';

async function setup(t) {
  const configDir = await mkdtemp(join(tmpdir(), 'shield-'));
  t.after(() => rm(configDir, { recursive: true, force: true }));
  const f = {
    terminal: {
      state: 'live', address: 't3', pid: 30, created_ms: 11, status_ms: 12, turn: 1,
      foreground: { pid: 30, name: 'claude' }, status: { app: 'claude-code', state: 'done' },
      labels: { 'supera.harness': 'claude' }, cols: 128, rows: 40, link: { info: { stamp: 'A' } },
    },
    screen: frame(auto), after: frame(manual), writes: [], submitting: new Set(), controller: new AbortController(),
    read: async () => f.terminal,
  };
  const run = body => claudePermissions(f.terminal, { revision: 'A', ...body }, {
    read: f.read, submitting: f.submitting, signal: f.controller.signal, configDir,
    async request(method, params) {
      if (method === 'terminal.read') return f.screen;
      assert.equal(method, 'terminal.keys');
      f.writes.push(params);
      f.screen = f.after;
    },
  });
  f.inspect = () => run({ action: 'inspect' });
  f.cycle = (token, extra) => run({ action: 'cycle', token, confirmCycle: true, ...extra });
  f.remap = () => writeFile(join(configDir, 'keybindings.json'), JSON.stringify({
    bindings: [{ context: 'Chat', bindings: { 'Shift+Tab': 'chat:submit' } }],
  }));
  return f;
}

test('Claude inspection only reads the native prompt, never echoes the screen or assumes a default', async t => {
  const f = await setup(t);
  for (const [footer, mode] of [
    [manual, 'manual'], [auto, 'auto'], ['? for shortcuts', 'unknown'],
    ['⏵ accept edits on (shift+tab to cycle)', 'acceptEdits'],
    ['⏸ plan mode on (shift+tab to cycle) · ← for agents', 'plan'],
    ['⏵⏵ bypass permissions on (shift+tab to cycle) · ← 1 agent    new task? /clear to save 180.5k tokens', 'bypassPermissions'],
  ]) {
    f.screen = frame(footer);
    const view = await f.inspect();
    assert.equal(view.mode, mode);
    assert.ok(view.token);
    assert.deepEqual(Object.keys(view).sort(), ['mode', 'token']);
  }
  assert.deepEqual(f.writes, []);
});

test('one explicit confirmation sends exactly one native Shift+Tab and checks its receipt', async t => {
  const f = await setup(t);
  const { token } = await f.inspect();
  await assert.rejects(f.cycle(token, { confirmCycle: false }), { status: 400 });
  await assert.rejects(f.cycle(token, { action: 'set', mode: 'full', confirmFull: true }), { status: 400 });
  assert.deepEqual(f.writes, []);
  const first = f.cycle(token);
  await assert.rejects(f.cycle(token), { status: 409 });
  assert.deepEqual(await first, { mode: 'manual' });
  f.screen = frame(auto);
  await assert.rejects(f.cycle(token), { status: 409 });
  assert.deepEqual(f.writes, [{ terminal: 't3', keys: ['shift+tab'] }]);
  assert.equal(f.submitting.size, 0);
});

test('drafts, incomplete screens, busy tasks, remaps and stale or foreign sessions block permission keys', async t => {
  const f = await setup(t);
  for (const screen of [frame(auto, 'unsent'), { ...frame(auto), complete: false }, frame('Proceed?'), frame(manual)]) {
    f.screen = frame(auto);
    const initial = await f.inspect();
    f.screen = screen;
    await assert.rejects(f.cycle(initial.token), { status: 409 });
  }
  f.screen = frame(auto);
  const original = f.terminal;
  for (const extra of [
    { status: { app: 'claude-code', state: 'working' } }, { state: 'finished' }, { address: 't4' },
    { foreground: { pid: 98, name: 'claude' } }, { foreground: { pid: 30, name: 'zsh' } },
    { status_ms: 13 }, { turn: 2 }, { labels: { 'supera.harness': 'codex' } },
  ]) {
    const before = await f.inspect();
    f.terminal = { ...original, ...extra };
    await assert.rejects(f.cycle(before.token), { status: 409 });
    f.terminal = original;
  }
  const before = await f.inspect();
  await assert.rejects(f.cycle(before.token, { revision: 'B' }), { status: 409 });
  await f.remap();
  await assert.rejects(f.cycle(before.token), { status: 409 });
  assert.equal((await f.inspect()).token, undefined);
  assert.deepEqual(f.writes, []);
});

test('an uncertain Claude receipt never triggers a second key', async t => {
  const f = await setup(t);
  f.after = frame(auto);
  const { token } = await f.inspect();
  const second = await f.inspect();
  assert.equal((await f.cycle(token)).unconfirmed, true);
  await assert.rejects(f.cycle(second.token), { status: 409 });
  assert.equal(f.writes.length, 1);
  assert.equal(f.submitting.size, 0);
});

test('the shield backs off if the editor or task changes during confirmation', async t => {
  const f = await setup(t);
  const { token } = await f.inspect();
  f.read = async () => {
    f.screen = frame(auto, 'typing');
    return f.terminal;
  };
  await assert.rejects(f.cycle(token), { status: 409 });
  assert.equal(f.writes.length, 0);
  assert.equal(f.submitting.size, 0);
  f.terminal.status.state = 'working';
  assert.deepEqual(await f.inspect(), { busy: true });
  f.terminal.status.state = 'idle';
  f.controller.abort();
  await assert.rejects(f.inspect(), { name: 'AbortError' });
});

test('the local permissions endpoint targets the owned Claude terminal, respecting workspace settings', async t => {
  const f = await setup(t);
  const home = await realpath(await mkdtemp(join(tmpdir(), 'supera-shield-')));
  const env = await coreEnvironment(home);
  const saved = process.env;
  let app;
  t.after(async () => {
    process.env = saved;
    await app?.close();
    await rm(env.XDG_RUNTIME_DIR, { recursive: true, force: true });
    await rm(home, { recursive: true, force: true });
  });
  process.env = { HOME: home, PATH: home, CLAUDE_CONFIG_DIR: home, SUPERA_HC: process.execPath, SUPERA_ROUTE_ALTERNATES: '' };
  const terminal = { ...f.terminal, link: undefined, cwd: home,
    labels: { 'supera.owner': 'native', 'supera.harness': 'claude' } };
  t.mock.method(HerdrClient.prototype, 'connect', async () => {});
  t.mock.method(HerdrClient.prototype, 'request', async (method, params) => {
    if (method === 'terminal.list') return { terminals: [] };
    assert.equal(params.terminal, 't3');
    if (method === 'terminal.get') return terminal;
    if (method === 'terminal.read') return f.screen;
    assert.equal(method, 'terminal.keys');
    f.writes.push(params.keys);
    f.screen = f.after;
  });
  app = await createSuperA({ port: 0, home, defaultCwd: home });
  const post = (body, local = true) => fetch(app.url + '/api/sessions/t3/extensions/permissions', {
    method: 'POST', body: JSON.stringify(body), headers: {
      Origin: app.url, 'Content-Type': 'application/json', ...(local && { 'X-SuperA-Local': '1' }),
    },
  });
  const inspect = { action: 'inspect', revision: '' };
  assert.equal((await post(inspect, false)).status, 403);
  const view = await (await post(inspect)).json();
  assert.equal(view.mode, 'auto');
  const cycle = { action: 'cycle', revision: '', token: view.token, confirmCycle: true };
  assert.equal((await post(cycle, false)).status, 403);
  assert.deepEqual(f.writes, []);
  assert.equal((await (await post(cycle)).json()).mode, 'manual');
  await fetch(app.url + '/api/settings/extensions/permissions', {
    method: 'PATCH', body: JSON.stringify({ enabled: false }),
    headers: { Origin: app.url, 'Content-Type': 'application/json' },
  });
  assert.equal((await post(inspect)).status, 403);
  assert.deepEqual(f.writes, [['shift+tab']]);
});
