import assert from 'node:assert/strict';
import { once } from 'node:events';
import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { mkdir, mkdtemp, readFile, realpath, rename, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { WebSocketServer } from 'ws';
import { coreEnvironment, createSuperA } from '../server.mjs';
import { HerdrClient } from '../src/native/herdr.mjs';
import { directRoute } from '../public/inbox.mjs';

// No real daemon, workspace, credentials or network model. Exercise HTTP and
// the actual Codex RPC framing against a private, initially missing socket.
async function fixture(t, { available = true } = {}) {
  const home = await realpath(await mkdtemp(join(tmpdir(), 'supera-startup-')));
  const saved = process.env;
  process.env = {
    HOME: home, PATH: home, XDG_CONFIG_HOME: home, SUPERA_HC: process.execPath,
    SUPERA_DSH: 'missing', SUPERA_ROUTE_PROVIDER: 'http', SUPERA_ROUTE_ALTERNATES: '',
  };
  const env = await coreEnvironment(home);
  const terminals = [], calls = [], turns = [];
  const thread = { id: '01901234-1234-789a-8cde-123456789abc', cwd: home, status: { type: 'idle' } };
  const state = { data: [], probes: 0, readyAfter: 0, legacyReads: 0 };
  const server = createServer();
  const ws = new WebSocketServer({ server });
  let app;
  t.after(async () => {
    process.env = saved;
    for (const client of ws.clients) client.terminate();
    ws.close();
    server.close();
    await app?.close();
    await rm(env.XDG_RUNTIME_DIR, { recursive: true, force: true });
    await rm(home, { recursive: true, force: true });
  });
  ws.on('connection', client => client.on('message', payload => {
    const { id, method, params } = JSON.parse(payload);
    if (method === 'initialized') return;
    let result;
    if (method === 'initialize') result = {};
    else if (method === 'thread/loaded/list') {
      if (state.stalled) return;
      result = { data: ++state.probes > state.readyAfter ? [thread.id] : [] };
    } else if (method === 'thread/read' && params.includeTurns) {
      state.legacyReads++;
      if (state.legacyError) return client.send(JSON.stringify({ id, error: state.legacyError }));
      result = { thread: { ...thread, ...state.legacy } };
    } else if (method === 'thread/read') result = { thread };
    else if (method === 'thread/turns/list') {
      if (state.listError) return client.send(JSON.stringify({ id, error: { code: state.listError, message: 'unsupported' } }));
      result = { data: state.data };
    } else if (method === 'turn/steer') {
      turns.push(params);
      if (state.loseReceipt) return client.terminate();
      result = { turnId: 'turn-1' };
    } else if (method === 'turn/start') {
      turns.push(params);
      if (state.loseReceipt) return client.terminate();
      result = { turn: { id: 'turn-1' } };
    } else assert.fail(method);
    client.send(JSON.stringify({ id, result }));
  }));
  const connect = async (target = terminals[0]) => {
    server.listen(target.argv[3]);
    await once(server, 'listening');
  };
  if (available) {
    await writeFile(join(home, 'codex'), '#!/bin/sh\necho unix://PATH\n', { mode: 0o700 });
    await writeFile(join(home, 'pi'), '#!/bin/sh\nexit 0\n', { mode: 0o700 });
  }
  t.mock.method(HerdrClient.prototype, 'connect', async () => {});
  t.mock.method(HerdrClient.prototype, 'request', async (method, params) => {
    calls.push(method);
    if (method === 'terminal.list') return { terminals: structuredClone(terminals) };
    if (method === 'terminal.run') {
      const index = terminals.length + 1;
      const terminal = { ...params, cols: params.size?.cols ?? 100, rows: params.size?.rows ?? 30,
        state: 'live', pid: index + 10, address: 't' + index, created_ms: index, turn: 0 };
      terminals.push(terminal);
      if (state.onRun) await state.onRun(terminal);
      return structuredClone(terminal);
    }
    const terminal = terminals.find(x => x.address === params.terminal);
    if (method === 'terminal.read') return state.screen ? state.screen(terminal) : { complete: true, how: 'screen', text: '' };
    if (method === 'terminal.label') {
      if (state.onLabel) state.onLabel();
      Object.assign(terminal.labels, params.labels);
    } else assert.equal(method, 'terminal.get');
    return structuredClone(terminal);
  });
  app = await createSuperA({ port: 0, home, defaultCwd: home });
  async function request(path, body, headers = {}) {
    const response = await fetch(app.url + '/api/' + path, {
      method: body === undefined ? 'GET' : 'POST',
      headers: { Origin: app.url, 'Content-Type': 'application/json', 'X-SuperA-Local': '1', ...headers },
      body: JSON.stringify(body),
    });
    return { status: response.status, ...await response.json() };
  }
  const warm = () => request('startup/codex', {});
  const plan = (extra = {}) => request('route/plan', { text: '你好', inbox: true, ...extra });
  const send = ({ routeId }) => request('route/dispatch', { routeId });
  return { home, request, warm, plan, send, terminals, calls, connect, thread, turns, state };
}

test('the app refuses automatic routing even when a stale page asks for it', async t => {
  const { plan, request, terminals, home, turns } = await fixture(t);
  terminals.push({ address: 't1', cwd: home, created_ms: 123, state: 'live',
    labels: { 'supera.owner': 'native', 'supera.harness': 'codex', 'supera.title': '旧会话' } });
  for (const extra of [{}, { currentSessionId: 't1' }, { localOnly: true }, { imageCount: 1 }]) {
    const result = await plan(extra);
    assert.equal(result.status, 409, result.error);
    assert.match(result.error, /请选择新会话或已有会话/);
  }
  assert.equal((await request('route/probe', { mode: 'auto' })).status, 404);
  assert.equal(turns.length, 0);
  assert.equal(terminals.length, 1);
});

test('preparation requires a local same-origin empty request, a compatible CLI and an empty workspace', async t => {
  const { request, terminals, warm, home } = await fixture(t);
  for (const headers of [{ Origin: 'https://elsewhere.invalid' }, { 'X-SuperA-Local': '0' }]) {
    assert.equal((await request('startup/codex', {}, headers)).status, 403);
  }
  assert.equal((await request('startup/codex', { text: 'not a command' })).status, 400);
  assert.equal((await request('sessions')).canPrepareCodex, true);
  assert.equal(terminals.length, 0);
  terminals.push({ address: 't3', cwd: home, labels: { 'supera.owner': 'native' }, state: 'live' });
  assert.equal((await warm()).session, null);
  assert.equal((await request('sessions')).canPrepareCodex, undefined);
  terminals.length = 0;
  assert.equal((await warm()).session, null);
  assert.equal(terminals.length, 0);
});

test('missing Codex cannot warm, even if the endpoint is called explicitly', async t => {
  const { request, warm, terminals } = await fixture(t, { available: false });
  assert.equal((await request('sessions')).canPrepareCodex, undefined);
  assert.equal((await warm()).session, null);
  assert.equal(terminals.length, 0);
});

test('a system restart retains the category and opens one verified Codex thread without sending', async t => {
  const { request, home, thread, terminals, turns, connect, state } = await fixture(t);
  process.env.CODEX_HOME = join(home, '.codex');
  const createdAt = parseInt(thread.id.replaceAll('-', '').slice(0, 12), 16);
  const date = new Date(createdAt);
  const two = n => String(n).padStart(2, '0');
  const directory = join(home, '.codex', 'sessions', String(date.getFullYear()), two(date.getMonth() + 1), two(date.getDate()));
  await mkdir(directory, { recursive: true });
  const rollout = join(directory, 'rollout-test-' + thread.id + '.jsonl');
  await writeFile(rollout, JSON.stringify({
    type: 'session_meta', payload: { id: thread.id, cwd: home, source: 'cli', originator: 'supera', timestamp: date.toISOString() },
  }));
  const source = { address: 't1', created_ms: createdAt, state: 'finished', reason: 'stopped_by_restart',
    cwd: home, labels: { 'supera.owner': 'native', 'supera.harness': 'codex', 'supera.nativeId': thread.id,
      'supera.manualTitle': '原来的标题', 'supera.category': '开发', 'supera.chat': 'a'.repeat(20) } };
  terminals.push(source);
  const before = (await request('sessions')).sessions;
  assert.equal(before[0].resumable, true);
  assert.equal(before[0].category, '开发');
  assert.equal(terminals.length, 1);
  const endpoint = 'sessions/t1/resume';
  assert.equal((await request(endpoint, { createdAt }, { Origin: 'https://other.invalid' })).status, 403);
  assert.equal((await request(endpoint, { createdAt }, { 'X-SuperA-Local': '0' })).status, 403);
  assert.equal((await request(endpoint, { createdAt, nativeId: thread.id })).status, 400);
  assert.equal((await request(endpoint, { createdAt: createdAt + 1 })).status, 409);
  assert.equal(terminals.length, 1);
  const archived = join(home, '.codex', 'archived_sessions');
  await mkdir(archived);
  const elsewhere = join(archived, 'rollout-test-' + thread.id + '.jsonl');
  await rename(rollout, elsewhere);
  const missing = await request(endpoint, { createdAt });
  assert.equal(missing.status, 409);
  assert.match(missing.error, /是否已归档/);
  assert.equal(terminals.length, 1);
  await rename(elsewhere, rollout);
  state.onRun = connect;
  const results = await Promise.all([request(endpoint, { createdAt }), request(endpoint, { createdAt })]);
  for (const r of results) {
    assert.equal(r.status, 200, r.error);
    assert.equal(r.session.id, 't2');
    assert.equal(r.session.title, '原来的标题');
    assert.equal(r.session.category, '开发');
    assert.equal(r.session.chat, true);
  }
  assert.deepEqual(terminals[1].argv.slice(-2), ['--resume', thread.id]);
  assert.notEqual(terminals[1].labels['supera.chat'], source.labels['supera.chat']);
  assert.deepEqual((await request('sessions')).sessions.map(t => t.id), ['t2']);
  assert.equal((await request(endpoint, { createdAt })).session.id, 't2');
  assert.equal(terminals.length, 2);
  assert.deepEqual(turns, []);
});

test('a system restart resumes a verified Pi session reusing its reserved transcript file', async t => {
  const { request, home, terminals, state } = await fixture(t);
  const transcript = 'e26ac9b3-71e7-4736-beb3-2297e180233b';
  const folder = '--' + home.replace(/^[/\\]/, '').replace(/[/\\:]/g, '-') + '--';
  const sessionDir = join(home, '.pi', 'agent', 'sessions', folder);
  const sessionFile = join(sessionDir, 'supera-' + transcript + '.jsonl');
  await mkdir(sessionDir, { recursive: true });
  await writeFile(sessionFile, JSON.stringify({ type: 'session', version: 3, id: '01a2abdd-3acd-76dd-ae89-420f8f7661d4', cwd: home }) + '\n' +
    JSON.stringify({ type: 'message', id: 'm1', timestamp: new Date().toISOString(),
      message: { role: 'user', content: [{ type: 'text', text: '智能路由有用吗' }] } }) + '\n');
  const createdAt = Date.now() - 60_000;
  terminals.push({
    address: 't1', created_ms: createdAt, state: 'finished', reason: 'stopped_by_restart', cwd: home,
    labels: { 'supera.owner': 'native', 'supera.harness': 'pi', 'supera.transcript': transcript,
      'supera.title': '智能路由有用吗', 'supera.category': '架构' },
  });
  const before = (await request('sessions')).sessions;
  assert.equal(before[0].resumable, true);
  let reads = 0;
  const rule = '─'.repeat(100);
  state.onRun = target => {
    target.foreground = { pid: target.pid, name: 'node', argv: ['pi'], cwd: home };
  };
  state.screen = () => ({
    complete: true, how: 'screen',
    text: ++reads === 1 ? 'booting...' : [rule, '', rule, '~/work', '↑1k ↓1k 1%/256k   demo-model'].join('\n'),
  });
  const resumed = await request('sessions/t1/resume', { createdAt });
  assert.equal(resumed.status, 200, resumed.error);
  assert.equal(resumed.session.id, 't2');
  assert.equal(resumed.session.category, '架构');
  assert.equal(reads, 2);
  assert.deepEqual(terminals[1].argv.slice(-2), ['--session', sessionFile]);
  assert.equal(terminals[1].labels['supera.transcript'], transcript);
  assert.equal(terminals[1].labels['supera.nativeId'], transcript);
  assert.deepEqual((await request('sessions')).sessions.map(item => item.id), ['t2']);
});

test('two tabs and a first dispatch share one launch, even before terminal.run returns', async t => {
  const { state, warm, plan, send, terminals, calls, request } = await fixture(t);
  const run = Promise.withResolvers(), release = Promise.withResolvers();
  t.after(() => release.resolve());
  state.onRun = () => { run.resolve(); return release.promise; };
  const tabs = Promise.all([warm(), warm()]);
  await run.promise;
  const first = await plan();
  assert.equal(first.source, 'first');
  assert.equal(first.action, 'create');
  const dispatches = Promise.all([send(first), send(first)]);
  release.resolve();
  const prepared = await tabs;
  const [result, duplicate] = await dispatches;
  assert.equal(prepared[0].session.id, 't1');
  assert.deepEqual(prepared[1].session, prepared[0].session);
  assert.equal(result.session.id, 't1');
  assert.equal(result.session.title, '你好');
  assert.equal(result.delivery, 'draft');
  assert.equal(result.starting, true);
  assert.deepEqual(result, duplicate);
  assert.equal(calls.filter(method => method === 'terminal.run').length, 1);
  assert.equal(calls.includes('terminal.send'), false);
  assert.equal(terminals[0].labels['supera.titleSource'], 'generated');
  assert.equal((await request('sessions')).startupCodex, null);
  assert.equal((await warm()).session, null);
});

test('an idle empty native session accepts only one turn and retains its current ID and workspace', async t => {
  const { home, request, warm, plan, send, terminals, connect, thread, turns } = await fixture(t);
  const { session } = await warm();
  const listed = await request('sessions');
  assert.deepEqual(listed.sessions, [session]);
  assert.deepEqual(listed.startupCodex, { id: session.id, createdAt: session.createdAt });
  assert.equal(session.cwd, home);
  assert.equal(terminals[0].argv.length, 5);
  assert.equal(terminals[0].argv[2], join(home, 'codex'));
  assert.equal(terminals[0].argv[4], '--auto-review');
  assert.equal((await warm()).session.id, session.id);
  await connect();
  const first = await plan({ text: '检查启动速度' });
  const [result, duplicate] = await Promise.all([send(first), send(first)]);
  assert.deepEqual(duplicate, result);
  assert.equal(result.delivery, 'sent');
  assert.equal(result.turnId, 'turn-1');
  assert.equal(terminals.length, 1);
  assert.equal(terminals[0].labels['supera.lastDelivered'], '检查启动速度');
  assert.deepEqual(turns, [{ threadId: thread.id, input: [{ type: 'text', text: '检查启动速度' }], summary: 'auto' }]);
  assert.equal((await request('sessions')).startupCodex, null);
});

test('an unconfigured router still uses the warm CLI for a first message mentioning Codex', async t => {
  const { warm, request, connect, plan, send, turns, terminals } = await fixture(t);
  const { session } = await warm();
  await connect();
  assert.equal((await request('sessions')).router.configured, false);
  const first = await plan({ text: '你好 Codex', defaultHarness: 'codex', skipCategory: true });
  assert.equal(first.source, 'first');
  const result = await send(first);
  assert.equal(result.delivery, 'sent');
  assert.equal(result.session.id, session.id);
  assert.equal(terminals.length, 1);
  assert.deepEqual(turns.map(turn => turn.input[0].text), ['你好 Codex']);
});

for (const code of [-32601, -32602]) {
  test('legacy Codex rechecks empty history before submitting after ' + code, async t => {
    const { warm, state, connect, plan, send, turns } = await fixture(t);
    state.listError = code;
    if (code === -32601) state.legacy = { turns: [] };
    else state.legacyError = { code: -32600, message: 'thread is not yet materialized' };
    await warm();
    await connect();
    const result = await send(await plan());
    assert.equal(result.delivery, 'sent');
    assert.equal(result.session.id, 't1');
    assert.equal(state.legacyReads, 2);
    assert.equal(turns.length, 1);
  });
}

for (const [name, history] of [
  ['missing', {}], ['nonempty', { turns: [{ id: 'external', items: [] }] }],
  ['wrong thread', { turns: [], id: '01901234-1234-789a-8cde-987654321abc' }],
]) {
  test('legacy Codex refuses ' + name + ' history at the final check', async t => {
    const { warm, state, connect, plan, send, turns } = await fixture(t);
    state.listError = -32601;
    state.legacy = { turns: [] };
    state.onLabel = () => { state.legacy = history; };
    await warm();
    await connect();
    const result = await send(await plan());
    assert.equal(result.delivery, 'draft');
    assert.equal(result.session.id, 't1');
    assert.equal(state.legacyReads, 2);
    assert.equal(turns.length, 0);
  });
}

for (const prepared of [false, true]) {
  test((prepared ? 'reserved' : 'cold') + ' startup polls the read-only thread list until ready, then sends once', async t => {
    const { warm, state, connect, plan, send, turns, terminals } = await fixture(t);
    state.readyAfter = 3;
    state.onRun = connect;
    if (prepared) await warm();
    const result = await send(await plan());
    assert.equal(result.delivery, 'sent');
    assert.equal(result.session.id, 't1');
    assert.equal(terminals.length, 1);
    assert.equal(turns.length, 1);
  });
}

test('a stalled readiness check returns a draft and never replays a cached dispatch', async t => {
  const { warm, state, connect, plan, send, turns } = await fixture(t);
  await warm();
  await connect();
  state.stalled = true;
  const first = await plan();
  const result = await send(first);
  assert.equal(result.delivery, 'draft');
  assert.equal(result.starting, true);
  state.stalled = false;
  assert.deepEqual(await send(first), result);
  assert.equal(turns.length, 0);
});

test('Codex skips update prompts only in the remote TUI on new sessions and resume', async t => {
  const home = await mkdtemp(join(tmpdir(), 'sa-'));
  t.after(() => rm(home, { recursive: true, force: true }));
  const executable = join(home, 'codex');
  await writeFile(executable, [
    '#!' + process.execPath,
    'const args = process.argv.slice(2);',
    'require("node:fs").writeFileSync(args[0], JSON.stringify(args));',
    'if (args[0] === "app-server") require("node:net").createServer().listen(args[2].slice(7));',
  ].join('\n'), { mode: 0o700 });
  const wrapper = fileURLToPath(new URL('../src/native/codex-native.mjs', import.meta.url));
  const settings = ['-c', 'model_reasoning_effort="xhigh"', '-c', 'service_tier="priority"'];
  const args = async name => JSON.parse(await readFile(join(home, name), 'utf8'));
  const id = '01901234-1234-789a-8cde-123456789abc';
  for (const [name, options, server, tui] of [
    ['default', [], [], []],
    ['model', ['--auto-review', ...settings, '--model', 'demo'], [...settings, '-c', 'approvals_reviewer="auto_review"'], ['--model', 'demo']],
    ['resume', ['--auto-review', '--resume', id], ['-c', 'approvals_reviewer="auto_review"'], ['resume', id]],
  ]) {
    const socket = join(home, name);
    const endpoint = 'unix://' + socket;
    await promisify(execFile)(process.execPath, [wrapper, executable, socket, ...options],
      { cwd: home, env: { HOME: home }, timeout: 10000 });
    assert.deepEqual(await args('app-server'), ['app-server', '--listen', endpoint, ...server]);
    assert.deepEqual(await args('--remote'), ['--remote', endpoint, '-c', 'check_for_update_on_startup=false', ...tui]);
  }
});

test('an explicit cold launch finishes the original route exactly once with its text and images', async t => {
  const { plan, request, connect, turns, thread, terminals, calls, home } = await fixture(t);
  process.env.CODEX_HOME = home;
  await writeFile(join(home, 'models_cache.json'), JSON.stringify({ models: [{
    slug: 'demo', visibility: 'list', supported_reasoning_levels: [{ effort: 'xhigh' }], service_tiers: [{ id: 'priority' }],
  }] }));
  const { routeId } = await plan({ createOnly: true, defaultHarness: 'codex', initialModel: 'demo', initialEffort: 'xhigh', initialFast: true, imageCount: 1 });
  const image = { type: 'image/png', data: 'iVBORw0KGgo=' };
  const send = body => request('route/dispatch', { routeId, images: [image], ...body });
  const resume = { startupThreadId: thread.id };
  assert.equal((await send(resume)).status, 409);
  assert.equal(terminals.length, 0);
  const pending = await send();
  assert.equal(pending.waitingFor, 'codex-startup');
  assert.deepEqual(terminals[0].argv.slice(-6), ['-c', 'model_reasoning_effort="xhigh"', '-c', 'service_tier="priority"', '--model', 'demo']);
  await connect();
  assert.equal((await send({ ...resume, images: [{ ...image, data: 'iVBORw0KGgoA' }] })).status, 409);
  assert.equal((await send()).delivery, 'draft');
  assert.equal(turns.length, 0);
  const [result, duplicate] = await Promise.all([send(resume), send(resume)]);
  assert.equal(result.delivery, 'sent');
  assert.equal(result.session.id, pending.session.id);
  assert.deepEqual(duplicate, result);
  assert.deepEqual(await send(), result);
  assert.equal((await send({ startupThreadId: 'different' })).status, 409);
  assert.deepEqual(turns, [{ threadId: thread.id, input: [
    { type: 'text', text: '你好' }, { type: 'image', url: 'data:image/png;base64,' + image.data },
  ], summary: 'auto' }]);
  assert.equal(terminals.length, 1);
  assert.equal(calls.includes('terminal.send'), false);
});

for (const scenario of ['ready', 'blocked', 'history', 'thread', 'pid', 'workspace', 'lost receipt']) {
  test('after Codex setup, resume checks the original empty thread once · ' + scenario, async t => {
    const { plan, send, request, warm, connect, terminals, state, thread, turns } = await fixture(t);
    await warm();
    const terminal = terminals[0];
    terminal.status = { state: 'blocked' };
    const first = await plan();
    const result = await send(first);
    assert.equal(result.waitingFor, 'codex-startup');
    assert.equal(result.delivery, 'draft');
    assert.equal(result.session.id, terminal.address);
    await connect();
    const body = { routeId: first.routeId, startupThreadId: thread.id };
    if (scenario !== 'blocked') terminal.status.state = 'idle';
    if (scenario === 'history') state.data = [{ id: 'outside', items: [] }];
    if (scenario === 'thread') thread.id = '01901234-1234-789a-8cde-987654321abc';
    if (scenario === 'pid') terminal.pid++;
    if (scenario === 'workspace') thread.cwd = '/elsewhere';
    if (scenario === 'lost receipt') state.loseReceipt = true;
    const resume = () => request('route/dispatch', body);
    const resumed = await resume();
    assert.deepEqual(await resume(), resumed);
    assert.equal(turns.length, ['ready', 'lost receipt'].includes(scenario) ? 1 : 0);
    if (scenario === 'ready') assert.equal(resumed.delivery, 'sent');
    else if (scenario === 'lost receipt') assert.equal(resumed.delivery, 'unknown');
    else assert.notEqual(resumed.delivery, 'sent');
    assert.equal(terminals.length, 1);
  });
}

test('a lost turn receipt is uncertain and is never retried', async t => {
  const { warm, state, connect, plan, send, turns } = await fixture(t);
  await warm();
  await connect();
  state.loseReceipt = true;
  const first = await plan();
  const result = await send(first);
  assert.equal(result.status, 502);
  assert.equal(result.delivery, 'unknown');
  assert.equal(result.starting, undefined);
  assert.deepEqual(await send(first), result);
  assert.equal(turns.length, 1);
});

test('a login or trust prompt cannot receive a turn or raw input', async t => {
  const { warm, plan, send, terminals, turns, calls } = await fixture(t);
  await warm();
  terminals[0].status = { state: 'blocked' };
  const result = await send(await plan());
  assert.equal(result.session.id, 't1');
  assert.equal(result.delivery, 'draft');
  assert.equal(result.starting, undefined);
  assert.equal(turns.length, 0);
  assert.equal(calls.includes('terminal.send'), false);
});

test('explicit new chats do not adopt a reserved CLI, direct routing consumes it', async t => {
  const { warm, plan, send, request, connect, turns } = await fixture(t);
  const { session } = await warm();
  await connect();
  const different = await send(await plan({ createOnly: true, defaultHarness: 'codex' }));
  assert.equal(different.session.id, 't2');
  assert.equal(different.starting, true);
  assert.equal(turns.length, 0);
  const direct = await send(await plan(directRoute(session)));
  assert.equal(direct.session.id, 't1');
  assert.equal(direct.delivery, 'sent');
  assert.equal(turns.length, 1);
  assert.equal((await request('sessions')).startupCodex, null);
});

for (const loseReceipt of [false, true]) {
  test('busy Codex dispatch never replays a follow-up · ' + (loseReceipt ? 'lost receipt' : 'accepted'), async t => {
    const { request, warm, connect, plan, send, terminals, state, thread, turns, calls } = await fixture(t);
    const { session } = await warm();
    await connect();
    await send(await plan(directRoute(session)));
    assert.equal(turns.length, 1);
    terminals[0].status = { state: 'working' };
    thread.status = { type: 'active', activeFlags: [] };
    state.data = [{ id: 'turn-1', status: 'inProgress', items: [] }];
    state.loseReceipt = loseReceipt;
    const follow = await plan({ ...directRoute(session), text: 'follow up' });
    const [result, duplicate] = await Promise.all([send(follow), send(follow)]);
    assert.deepEqual(duplicate, result);
    thread.status.type = 'idle';
    assert.deepEqual(await send(follow), result);
    assert.equal(result.delivery, loseReceipt ? 'unknown' : 'sent');
    if (!loseReceipt) {
      assert.equal(result.turnId, 'turn-1');
      assert.equal(result.steered, true);
    }
    assert.deepEqual(turns.slice(1), [{ threadId: thread.id, expectedTurnId: 'turn-1', input: [{ type: 'text', text: 'follow up' }] }]);
    assert.equal(calls.includes('terminal.send'), false);
    assert.equal((await request('sessions')).sessions.length, 1);
  });
}

test('external native use releases the reservation on inventory or chat observation', async t => {
  const { request, warm, connect, state } = await fixture(t);
  await warm();
  await connect();
  state.data = [{ id: 'outside', status: 'completed', items: [] }];
  await request('sessions/t1/chat');
  assert.equal((await request('sessions')).startupCodex, null);
  assert.equal((await warm()).session, null);
});

for (const scenario of ['history', 'workspace', 'replaced', 'archive', 'turn', 'busy']) {
  test('a reserved CLI with ' + scenario + ' is never silently reused', async t => {
    const { warm, connect, plan, send, state, thread, terminals, turns, request } = await fixture(t);
    const { session } = await warm();
    await connect();
    const first = await plan();
    state.onRun = terminal => { terminal.status = { state: 'blocked' }; };
    if (scenario === 'history') state.data = [{ id: 'tool', items: [] }];
    if (scenario === 'workspace') thread.cwd = '/elsewhere';
    if (scenario === 'replaced') terminals[0].created_ms++;
    if (scenario === 'archive') terminals[0].labels['supera.archive'] = 'workspace';
    if (scenario === 'turn') terminals[0].turn++;
    if (scenario === 'busy') thread.status.type = 'active';
    const result = await send(first);
    assert.equal(result.session.id, 't2');
    assert.equal(result.delivery, 'draft');
    assert.equal(terminals[0].labels['supera.title'], session.title);
    assert.equal(terminals[0].state, 'live');
    assert.equal(turns.length, 0);
    assert.equal((await request('sessions')).startupCodex, null);
  });
}

test('an external turn between reservation and submission prevents the write', async t => {
  const { warm, connect, plan, send, state, turns } = await fixture(t);
  await warm();
  await connect();
  state.onLabel = () => { state.data = [{ id: 'external', items: [] }]; };
  const result = await send(await plan());
  assert.equal(result.delivery, 'draft');
  assert.equal(result.starting, undefined);
  assert.equal(turns.length, 0);
});
