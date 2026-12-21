import assert from 'node:assert/strict';
import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { coreEnvironment, createSuperA } from '../server.mjs';
import { HerdrClient } from '../src/native/herdr.mjs';
import { canViewLegacyHistory, installLegacyHistory } from '../public/legacy-history.mjs';

const sessionId = '12345678-abcd-1234-abcd-123456781234';
const other = '12345678-abcd-1234-abcd-123456781235';
const cwd = '/project', pid = 451, createdAt = 1000;
const registration = { pid, cwd, sessionId };
const labels = { 'supera.owner': 'native', 'supera.harness': 'claude', 'supera.manualTitle': 'Same title' };
const terminal = {
  address: 't1', state: 'live', labels, pid, cwd, created_ms: createdAt,
  foreground: { pid, name: 'claude' }, status: { app: 'claude-code', state: 'done' },
};
const line = (type, uuid, content, fields) => JSON.stringify({
  sessionId, type, uuid, cwd, message: { role: type, content, model: 'fixture-model' }, ...fields,
}) + '\n';
const pair = n => line('user', 'q' + n, 'Question ' + n) + line('assistant', 'a' + n, 'Answer ' + n);

// No daemon or native clients. All terminal lookups and Claude files are fixtures.
async function fixture(t) {
  const home = await realpath(await mkdtemp(join(tmpdir(), 'supera-legacy-')));
  const saved = process.env;
  process.env = {
    HOME: home, PATH: home, CLAUDE_CONFIG_DIR: home, SUPERA_HC: process.execPath,
    SUPERA_DSH: 'missing', SUPERA_ROUTE_PROVIDER: 'http', SUPERA_ROUTE_ALTERNATES: '',
  };
  const env = await coreEnvironment(home);
  let app;
  t.after(async () => {
    process.env = saved;
    await app?.close();
    await rm(env.XDG_RUNTIME_DIR, { recursive: true, force: true });
    await rm(home, { recursive: true, force: true });
  });
  const project = join(home, 'projects', '-project');
  await mkdir(project, { recursive: true });
  await mkdir(join(home, 'sessions'));
  const log = join(project, sessionId + '.jsonl'), registry = join(home, 'sessions', pid + '.json');
  const register = data => writeFile(registry, JSON.stringify(data));
  const alternate = join(project, other + '.jsonl');
  await writeFile(alternate, line('user', 'other', 'unrelated', { sessionId: other }));
  const state = { terminal, log, registry, register, alternate, calls: [] };
  t.mock.method(HerdrClient.prototype, 'connect', async () => {});
  t.mock.method(HerdrClient.prototype, 'request', async (method, params) => {
    state.calls.push([method, params.terminal]);
    if (method === 'terminal.list') return { terminals: [structuredClone(state.terminal)] };
    if (method === 'terminal.read') return { complete: true, how: 'screen', text: state.screen ?? '' };
    assert.equal(method, 'terminal.get');
    assert.equal(params.terminal, 't1');
    await state.beforeGet?.();
    return structuredClone(state.terminal);
  });
  app = await createSuperA({ port: 0, home, defaultCwd: home });
  const url = app.url + '/api/sessions';
  state.list = async () => (await (await fetch(url)).json()).sessions[0];
  state.get = (path, headers) => fetch(url + '/t1/' + path, { headers });
  state.post = (body = { createdAt }, headers = {}) => fetch(url + '/t1/legacy-history', {
    method: 'POST', headers: { Origin: app.url, 'X-SuperA-Local': '1', 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(body),
  });
  return state;
}

test('inventory only advertises a local read capability, never chat or transcript readiness', async t => {
  const f = await fixture(t);
  const item = await f.list();
  assert.equal(item.chat, false);
  assert.equal(canViewLegacyHistory(item), true);
  assert.deepEqual(f.calls, [['terminal.list', undefined]]);
  for (const change of [{ chat: true }, { legacyHistory: false }, { stale: true }, { revision: 'v2' },
    { temporary: true }, { state: 'finished' }, { archived: true }, { harness: 'codex' }, { createdAt: null }]) {
    assert.equal(canViewLegacyHistory({ ...item, ...change }), false);
  }
  assert.equal((await f.get('legacy-history')).status, 404);
  for (const headers of [{ Origin: 'https://example.invalid' }, { 'X-SuperA-Local': '0' }]) {
    assert.equal((await f.post(undefined, headers)).status, 403);
  }
  assert.equal((await f.post(undefined, { 'Content-Type': 'text/plain' })).status, 415);
  for (const invalid of [{}, { createdAt: '1000' }, { createdAt, sessionId }, { createdAt, cwd }]) {
    assert.equal((await f.post(invalid)).status, 400);
  }
  assert.equal(f.calls.length, 1);
  assert.equal((await f.post({ createdAt: createdAt + 1 })).status, 409);
  await f.register(registration);
  await writeFile(f.log, pair(1));
  assert.equal((await (await f.get('model')).json()).model, null);
  assert.deepEqual((await (await f.get('chat')).json()).messages, []);
  for (const change of [
    { state: 'finished' }, { foreground: null }, { foreground: { name: 'claude', pid: 2 } },
    { foreground: { name: 'shell', pid } }, { status: { app: 'other' } }, { revision: 'linked' }, { parent: 't2' },
    { link: { info: { stamp: 'linked' }, members: {} } },
    ...[{ 'supera.harness': 'pi' }, { 'supera.temporary': '1' }, { 'supera.archive': 'workspace' },
      { 'supera.parent': 't2' }, ...['', 'disabled', 'invalid', sessionId].map(value => ({ 'supera.claude': value }))]
      .map(extra => ({ labels: { ...labels, ...extra } })),
  ]) {
    f.terminal = { ...terminal, ...change };
    assert.equal((await f.list())?.legacyHistory, undefined);
    assert.equal((await f.post()).status, 409);
  }
  f.terminal = { ...terminal, labels: { ...labels, 'supera.owner': 'other' } };
  assert.equal((await f.post()).status, 404);
  f.terminal = terminal;
  process.env.SUPERA_CLAUDE_HOOKS = '0';
  assert.equal((await f.list()).legacyHistory, undefined);
  assert.equal((await f.post()).status, 409);
});

test('no missing, empty, foreign, symlinked or changed identity can supply history', async t => {
  const f = await fixture(t);
  async function denied() {
    const result = await f.post();
    assert.equal(result.status, 409);
    assert.deepEqual(Object.keys(await result.json()), ['error']);
  }
  await denied();
  await f.register(registration);
  await denied();
  for (const text of ['', 'bad json', line('user', 'q', 'wrong', { sessionId: other }),
    line('user', 'q', 'nested', { isSidechain: true }), line('user', 'q', 'other path', { cwd: '/elsewhere' })]) {
    await writeFile(f.log, text);
    await denied();
  }
  await rm(f.log);
  await writeFile(f.alternate, pair(1));
  await symlink(f.alternate, f.log);
  await denied();
  await rm(f.log);
  await writeFile(f.log, pair(1));
  for (const change of [{ cwd: '/other' }, { pid: 2 }, { sessionId: '' }, { sessionId: '../invalid' }]) {
    await f.register({ ...registration, ...change });
    await denied();
  }
  for (const change of [
    () => f.register({ ...registration, sessionId: other }), () => rm(f.registry),
    () => { f.terminal = { ...terminal, created_ms: createdAt + 1 }; },
    () => { f.terminal = { ...terminal, cwd: '/different' }; },
    () => { f.terminal = { ...terminal, pid: 8, foreground: { pid: 8, name: 'claude' } }; },
    () => { f.terminal = { ...terminal, state: 'finished' }; },
    () => { f.terminal = { ...terminal, labels: { ...labels, 'supera.claude': '' } }; },
  ]) {
    f.terminal = terminal;
    await f.register(registration);
    let gets = 0;
    f.beforeGet = () => { if (++gets === 2) return change(); };
    await denied();
    assert.equal(gets, 2);
  }
});

test('only the selected tail and safe completed receipts survive, without chat state or reusable history', async t => {
  const f = await fixture(t);
  await f.register(registration);
  const tool = (id, file_path) => ({ type: 'tool_use', name: 'Write', id, input: { file_path, content: 'hidden' } });
  const ack = (tool_use_id, is_error) => ({ type: 'tool_result', content: 'hidden', tool_use_id, is_error });
  await writeFile(f.log, Array.from({ length: 26 }, (_, i) => pair(i)).join('') +
    line('user', 'q', 'Last') + line('user', 'u', 'hidden', { isMeta: true }) +
    line('user', 'cmd', '<local-command-stdout>hidden') +
    line('assistant', 'other', 'hidden', { sessionId: other }) +
    line('assistant', 'child', 'hidden', { isSidechain: true }) +
    line('assistant', 'tool', [{ type: 'thinking', thinking: 'hidden' }, tool('a', '/private/output.md'),
      tool('b', '/private/error.md'), tool('c', '/private/.env'), { type: 'tool_use', name: 'Read', input: { file_path: '/private/secret' } }]) +
    line('user', 'result', [ack('a', false), ack('b', true), ack('c', false)]) +
    line('assistant', 'a', [{ type: 'text', text: 'See `docs/output.md`' }, { type: 'image', source: 'hidden' }]));
  const response = await f.post();
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  assert.equal(response.headers.has('etag'), false);
  assert.deepEqual(f.calls, [['terminal.get', 't1'], ['terminal.get', 't1']]);
  const result = await response.json();
  assert.deepEqual(Object.keys(result).sort(), ['createdAt', 'id', 'messages', 'readOnly', 'trace']);
  assert.equal(result.id, 't1');
  assert.equal(result.createdAt, createdAt);
  assert.equal(result.readOnly, true);
  assert.equal(result.messages.length, 48);
  assert.equal(result.messages[0].text, 'Question 3');
  assert.equal(result.messages.at(-1).text, 'See `docs/output.md`');
  assert.equal(result.trace.length, 24);
  assert.deepEqual(result.trace.at(-1), {
    promptId: 'q', answerId: 'a', status: 'completed', files: [{ name: 'output.md', kind: 'write' }],
  });
  assert.doesNotMatch(JSON.stringify(result), /hidden|private|error.md|\.env|fixture-model|unrelated|steps|threadId/);
  f.terminal = { ...terminal, status: { state: 'working' } };
  const busy = await (await f.post()).json();
  assert.deepEqual(busy.trace.at(-1), { promptId: 'q', answerId: 'a', status: 'inProgress' });
  await writeFile(f.log, pair(0) + 'x'.repeat(1024 * 1024) + '\n' + pair(99));
  assert.deepEqual((await (await f.post()).json()).messages.map(m => m.text), ['Question 99', 'Answer 99']);
  await writeFile(f.log, '');
  assert.equal((await f.post()).status, 409);
  assert.equal((await f.list()).chat, false);
});

test('only open and manual refresh read, and late responses cannot repopulate a closed or replaced dialog', async t => {
  const nodes = new Map();
  const node = () => Object.assign(new EventTarget(), {
    dataset: {}, children: [], focus() {}, querySelector: () => ({ focus() {} }),
    showModal() { this.open = true; }, close() { this.open = false; },
    append(child) { this.children.push(child); }, replaceChildren(...rows) { this.children = rows; },
  });
  globalThis.document = {
    createElement: node, getElementById(id) {
      if (!nodes.has(id)) nodes.set(id, node());
      return nodes.get(id);
    },
  };
  t.after(() => { delete globalThis.document; });
  const item = { id: 't1', cwd, createdAt, legacyHistory: true, harness: 'claude', chat: false, state: 'done' };
  let current = item, scope;
  const calls = [];
  const host = installLegacyHistory({
    current: () => current, markdown(body, text) { body.textContent = text; },
    request(path, options) {
      const pending = Promise.withResolvers();
      calls.push({ path, options, ...pending });
      return pending.promise;
    },
  });
  const el = name => nodes.get('legacy-history-' + name);
  const open = () => el('open').onclick();
  const messages = () => el('messages').children.map(row => row.children[0].textContent);
  const reply = text => ({ id: item.id, createdAt, readOnly: true, trace: [],
    messages: [{ id: 'q', role: 'user', text: 'Question' }, { id: 'a', role: 'assistant', text }] });
  host.sync();
  assert.equal(calls.length, 0);
  const first = open();
  assert.equal(el('refresh').disabled, true);
  assert.equal(calls[0].path, '/api/sessions/t1/legacy-history');
  assert.equal(calls[0].options.method, 'POST');
  assert.equal(calls[0].options.headers['X-SuperA-Local'], '1');
  assert.deepEqual(JSON.parse(calls[0].options.body), { createdAt });
  el('dialog').dispatchEvent(new Event('cancel'));
  assert.ok(calls[0].options.signal.aborted);
  const second = open();
  calls[1].resolve(reply('Current'));
  await second;
  calls[0].resolve(reply('Stale'));
  await first;
  host.sync();
  assert.equal(calls.length, 2);
  assert.deepEqual(messages(), ['Question', 'Current']);
  assert.equal(el('artifacts').hidden, true);
  const extension = new AbortController();
  host.onArtifacts(content => { scope = content; }, extension.signal);
  assert.equal(el('artifacts').hidden, false);
  el('artifacts').onclick();
  assert.equal(scope.history, el('messages'));
  extension.abort();
  assert.equal(el('artifacts').hidden, true);
  const refreshed = el('refresh').onclick();
  assert.ok(scope.signal.aborted);
  assert.equal(scope.snapshot, null);
  assert.equal(scope.rendered.size, 0);
  assert.deepEqual(messages(), []);
  calls[2].resolve({ ...reply('Wrong generation'), createdAt: createdAt + 1 });
  await refreshed;
  assert.deepEqual(messages(), []);
  assert.equal(el('refresh').disabled, false);
  el('close').onclick();
  for (const next of [null, { id: 't2' }, { createdAt: createdAt + 1 }, { archived: true }, { state: 'finished' }]) {
    current = item;
    host.sync();
    const read = open();
    current = next && { ...item, ...next };
    host.sync();
    assert.ok(calls.at(-1).options.signal.aborted);
    assert.equal(el('dialog').open, false);
    calls.at(-1).resolve(reply('Late'));
    await read;
    assert.deepEqual(messages(), []);
  }
});

test('Claude prefers a switch receipt, reply and local launch hint in that order over a different default', async t => {
  const f = await fixture(t);
  const local = { 'X-SuperA-Local': '1' };
  const model = 'remote/claude/claude-opus-5-5[1m]', label = 'Claude Opus 5.5 · Remote';
  await writeFile(join(process.env.CLAUDE_CONFIG_DIR, 'settings.json'), JSON.stringify({
    model: 'lab/default', modelPicker: { options: [{ model, label }, { model: 'lab/default', label: 'DeepSeek' }] },
  }));
  f.terminal = { ...terminal, cols: 80, labels: { ...labels, 'supera.claude': sessionId },
    argv: ['claude', '--settings', 'private', '--model', model] };
  const read = async () => (await f.get('model', local)).json();
  assert.deepEqual(await read(), { model: null, launchLabel: label });
  assert.deepEqual(await (await f.get('model')).json(), { model: null });
  await f.register(registration);
  await writeFile(f.log, pair(1));
  assert.deepEqual(await read(), { model: 'fixture-model', source: 'recent' });
  const border = '─'.repeat(80);
  f.screen = ['∷ Model set to lab/other for this session only', '', border, '❯', border, '? for shortcuts'].join('\n');
  assert.deepEqual(await read(), { model: 'lab/other', source: 'current' });
  assert.ok(f.calls.every(([method]) => ['terminal.get', 'terminal.read'].includes(method)));
});

test('a hookless Claude model read can show a local default but cannot claim it or use transcript history', async t => {
  const f = await fixture(t);
  await f.register(registration);
  await writeFile(f.log, pair(1));
  await writeFile(join(process.env.CLAUDE_CONFIG_DIR, 'settings.json'), JSON.stringify({
    model: 'lab/demo', env: { ANTHROPIC_AUTH_TOKEN: 'fixture-private' },
    modelPicker: { options: [{ model: 'lab/demo', label: 'Demo · Studio' }] },
  }));
  const local = { 'X-SuperA-Local': '1' };
  assert.deepEqual(await (await f.get('model')).json(), { model: null });
  assert.deepEqual(await (await f.get('model', local)).json(), { model: null, configuredLabel: 'Demo · Studio' });
  assert.deepEqual((await (await f.get('chat')).json()).messages, []);
  f.terminal = { ...terminal, foreground: { name: 'shell', pid } };
  assert.deepEqual(await (await f.get('model', local)).json(), { model: null });
  f.terminal = { ...terminal, state: 'finished' };
  assert.deepEqual(await (await f.get('model', local)).json(), { model: null });
});
