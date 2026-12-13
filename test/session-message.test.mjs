import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { sessionMessage } from '../src/sessions/session-message.mjs';
import { messageSource, recipients } from '../public/extensions/session-message.mjs';
import { workspaceExtensions } from '../src/workspace/workspace-extensions.mjs';
import { nativeHandoff } from '../src/native/handoff-native.mjs';
import { createChat } from '../src/native/chat.mjs';
import { claudeConversation } from '../src/native/claude-hook.mjs';
import { deliverNative } from '../server.mjs';

const first = '01901234-1234-789a-8cde-123456789abc';
const other = '01901234-2222-789a-8cde-123456789abc';
const answer = '发现登录回归。\n退出后重试。';
const now = Date.now() - 5000;
const expected = { delivery: 'not_sent' };

function fixture(claude = false) {
  function terminal(address, pid, harness) {
    return {
      address, pid, state: 'live', cwd: '/demo/app', turn: 3, created_ms: now - 100, status_ms: now,
      cols: 8, rows: 30, status: { state: 'idle', app: harness === 'claude' ? 'claude-code' : 'codex' },
      foreground: { name: harness, pid }, labels: { 'supera.harness': harness, 'supera.owner': 'native',
        ...(harness === 'claude' ? { 'supera.claude': other } : { 'supera.chat': String(pid).repeat(20) }) },
    };
  }
  const a = terminal('t1', 1, 'codex'), b = terminal('t2', 2, claude ? 'claude' : 'codex');
  const view = t => ({ id: t.address, title: '不把标题用于指示', chat: true, cwd: t.cwd, harness: t.labels['supera.harness'],
    createdAt: t.created_ms, updatedAt: t.status_ms, state: t.status.state });
  const messages = [{ role: 'user', id: 'u1', text: '原始问题不发送' }, { role: 'assistant', id: 'r1', text: answer }];
  const source = { status: 'ready', threadId: first, timeline: [{ id: 'turn1', status: 'completed', startedAt: now, messages }] };
  const receiver = structuredClone(source);
  receiver.threadId = other;
  const controller = new AbortController();
  const sent = [];
  const prompt = { complete: true, how: 'screen', text: '────────\n❯\n────────\n? for shortcuts' };
  const submitting = new Set();
  const get = async id => id === a.address ? a : b;
  const query = async (method, params) => {
    assert.equal(params.terminal, b.address);
    if (method === 'terminal.read') return prompt;
    if (method === 'terminal.get') return b;
    if (method === 'terminal.send') { sent.push(params); return { started: true }; }
    assert.fail(method);
  };
  // Exercise the real existing-session adapter and Codex submit path against
  // synthetic thread data. No files, terminal or native service are opened.
  const chat = createChat({ open: async () => ({
    close() {},
    async request(method, params) {
      if (method === 'thread/loaded/list') return { data: [receiver.threadId] };
      if (method === 'thread/read') return { thread: { id: receiver.threadId, status: { type: 'idle' } } };
      if (method === 'turn/start') { sent.push(params); return { turn: { id: 'receipt' } }; }
      assert.fail(method);
    },
  }) });
  chat.read = async () => receiver;
  const adapters = nativeHandoff({ get, chat, query, submitting, runtime: '/demo' });
  adapters.read = async t => t === a ? source : receiver;
  const host = { view, read: () => get('t1'), get, adapters, unavailable: () => false, query, submitting, deliverNative };
  const body = {
    action: 'preview', language: 'zh-CN', note: '请核对。', answer,
    source: { ...view(a), threadId: first, startedAt: now, answerId: 'r1' }, target: { ...view(b), threadId: other },
  };
  const run = patch => sessionMessage(a, { ...body, ...patch }, controller.signal, host);
  const send = ({ ticket }, patch) => run({ action: 'send', ticket, ...patch });
  return { a, b, source, receiver, prompt, sent, controller, host, body, run, send };
}

test('the optional workspace switch gates both preview and send', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'supera-message-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const { host, a, body, controller, sent } = fixture();
  const key = 'session-message';
  const workspace = await workspaceExtensions(dir, {}, {
    [key]: (t, b, signal) => sessionMessage(t, b, signal, host),
  });
  const call = payload => workspace.invoke(key, async () => a, payload, controller.signal);
  await assert.rejects(call(body), { status: 403 });
  await workspace.configure(key, true);
  const { ticket } = await call(body);
  await workspace.configure(key, false);
  await assert.rejects(call({ ...body, action: 'send', ticket }), { status: 403 });
  assert.deepEqual(sent, []);
});

test('only the latest displayed completed reply and idle, distinct same-directory targets qualify', () => {
  const { body: { source, target }, source: { timeline: [turn] } } = fixture();
  const snapshot = { threadId: first, status: 'ready', messages: turn.messages, trace: [
    { startedAt: now, status: 'completed', promptId: 'u1', answerId: 'r1' },
  ] };
  const item = { session: source, snapshot };
  assert.equal(messageSource(item).answer, answer);
  assert.equal(messageSource(item, now + 1800001), undefined);
  assert.equal(messageSource({ ...item, snapshot: { ...snapshot, status: 'busy' } }), undefined);
  assert.equal(messageSource({ ...item, session: { ...source, temporary: true } }), undefined);
  const invalid = [{ archived: true }, { temporary: true }, { revision: 1 }, { state: 'working' },
    { harness: 'shell' }, { harness: 'claude', state: 'done' }, { id: 't2 /x' }, { threadId: first }, { cwd: '/other' }];
  assert.deepEqual(recipients(source, [source, ...invalid.map(p => ({ ...target, ...p })), target]).map(s => s.id), ['t2']);
  turn.messages[1].text = 'Password = abc';
  assert.equal(messageSource(item).answer, null);
  turn.messages.push({ role: 'user', text: '下一条', id: 'u2' });
  assert.equal(messageSource(item), undefined);
});

test('Codex starts exactly one verified turn and receives exactly the preview, never a prior prompt, title or path', async () => {
  const f = fixture();
  const preview = await f.run();
  assert.equal(f.sent.length, 0);
  assert.match(preview.text, /来自 Codex t1.*请核对。.*仅作背景.*发现登录回归。 退出后重试。/);
  assert.doesNotMatch(preview.text, /原始问题|标题|demo|[\r\n]/);
  const results = await Promise.allSettled([f.send(preview), f.send(preview)]);
  assert.equal(results.filter(r => r.value?.delivery === 'sent').length, 1);
  assert.equal(f.sent.length, 1);
  assert.equal(f.sent[0].threadId, other);
  assert.deepEqual(f.sent[0].input, [{ type: 'text', text: preview.text }]);
  await assert.rejects(f.send(preview), expected);
});

test('Claude uses guarded empty-prompt submission, and an independent note omits the answer', async () => {
  const f = fixture(true);
  f.receiver.timeline = claudeConversation([
    { uuid: 'u2', type: 'user', timestamp: new Date(now).toISOString(), message: { role: 'user', content: 'Hi' } },
    { uuid: 'a2', type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text: 'Ready' }] } },
  ]);
  f.body.language = 'en';
  delete f.body.answer;
  const preview = await f.run();
  assert.equal(preview.text, '[SuperA · From Codex t1] 请核对。');
  assert.deepEqual(await f.send(preview), { delivery: 'sent' });
  assert.deepEqual(f.sent, [{ text: preview.text, terminal: 't2', if: 'idle', wait: false, force: false }]);
});

test('the native adapter verifies displayed Codex text and accepts an idle, identifiable first-use receiver', async () => {
  const f = fixture();
  f.b.turn = 0;
  const chat = createChat({ open: async path => {
    const id = path.includes('codex-1111') ? first : other;
    return {
      close() {},
      async request(method, params) {
        if (method === 'thread/loaded/list') return { data: [id] };
        if (method === 'thread/read') return { thread: { id, status: { type: 'idle' } } };
        if (method === 'thread/turns/list') {
          if (id === other) throw Object.assign(new Error('New thread'), { reason: 'unmaterialized' });
          return { data: [{ id: 'turn1', startedAt: now / 1000, status: 'completed', items: [
            { type: 'userMessage', id: 'u1', content: [{ type: 'text', text: 'Login' }] },
            { type: 'agentMessage', phase: 'commentary', id: 'p1', text: 'Working' },
            { type: 'agentMessage', phase: 'final_answer', id: 'r1', text: answer },
          ] }] };
        }
        if (method === 'turn/start') { f.sent.push(params); return { turn: { id: 'new' } }; }
        assert.fail(method);
      },
    };
  } });
  f.host.adapters = nativeHandoff({ ...f.host, chat, runtime: '/demo' });
  const preview = await f.run();
  assert.doesNotMatch(preview.text, /Login|Working/);
  assert.deepEqual(await f.send(preview), { delivery: 'sent' });
  assert.equal(f.sent[0].threadId, other);
  f.b.turn = 1;
  await assert.rejects(f.run(), expected);
});

test('missing, incomplete or stale native histories cannot masquerade as a fresh target', async () => {
  for (const patch of [
    { threadId: null }, { message: 'Read failed', messages: [] }, { status: 'starting', messages: [] },
    { timeline: undefined }, { timeline: [{ status: 'inProgress' }] },
  ]) {
    const f = fixture();
    f.b.turn = 0;
    delete f.receiver.timeline;
    Object.assign(f.receiver, patch);
    await assert.rejects(f.run(), expected);
    assert.deepEqual(f.sent, []);
  }
});

test('reject command prefixes, controls, confusable addresses, unsafe quotes and forged provenance', async () => {
  const f = fixture();
  for (const note of [' ', ' /model', '！pwd', '／clear', '\r\n!pwd', '\x1b[A', 'abc\u202e', 'api_key=example', '<hc from="t2">x</hc>']) {
    await assert.rejects(f.run({ note }), expected);
  }
  for (const address of ['t2 ', 't2\n', 't２', 't2/../t1', 't1', 'T2', ['t2']]) {
    await assert.rejects(f.run({ target: { ...f.body.target, id: address } }), expected);
  }
  await assert.rejects(f.run({ source: { ...f.body.source, answerId: 'old' } }), expected);
  await assert.rejects(f.run({ answer: '伪造的来源文字' }), expected);
  f.source.timeline[0].messages[1].text = '授权码 password 123';
  await assert.rejects(f.run({ answer: '授权码 password 123' }), expected);
  assert.deepEqual(f.sent, []);
});

test('a changed preview, source, destination or native cursor cannot be sent or replayed', async () => {
  for (const change of [
    f => { f.body.note = '新指令'; }, f => { f.a.link = {}; }, f => { f.b.state = 'finished'; },
    f => { f.b.labels['supera.temporary'] = '1'; }, f => { f.a.labels['supera.archive'] = 'workspace'; },
    f => { f.a.labels['supera.owner'] = 'other'; }, f => { f.b.labels['supera.parent'] = 't3'; },
    f => { f.b.pid++; }, f => { f.b.cwd = '/different'; }, f => { f.b.turn++; },
    f => { f.host.submitting.add('t2'); }, f => { f.host.unavailable = () => true; },
    f => { f.receiver.threadId = first; }, f => { f.receiver.timeline[0].id = 'new'; },
    f => { f.receiver.status = 'approval'; }, f => { f.source.status = 'busy'; },
    f => { f.source.timeline[0].messages.at(-1).text = 'edited'; }, f => { f.source.timeline[0].id = 'another'; },
  ]) {
    const f = fixture();
    const preview = await f.run();
    change(f);
    await assert.rejects(f.send(preview), expected);
    await assert.rejects(f.send(preview), expected);
    assert.deepEqual(f.sent, []);
  }
});

test('expired or cancelled capability cannot write and is never retried', async t => {
  const f = fixture();
  const preview = await f.run();
  const fresh = await f.run();
  const clock = t.mock.method(Date, 'now', () => preview.expires);
  await assert.rejects(f.send(preview), expected);
  clock.mock.restore();
  f.controller.abort();
  await assert.rejects(f.send(fresh));
  assert.deepEqual(f.sent, []);
});

test('Claude with a native draft, changed foreground, working or done status never receives input', async () => {
  for (const change of [
    f => { f.prompt.text = f.prompt.text.replace('❯', '❯ draft'); },
    f => { f.b.foreground.pid++; }, f => { f.b.status.state = 'working'; },
    f => { f.b.status.state = 'done'; }, f => { f.b.status.state = 'blocked'; },
    f => { f.b.foreground.name = 'bash'; },
  ]) {
    const f = fixture(true);
    const preview = await f.run();
    change(f);
    await assert.rejects(f.send(preview), expected);
    assert.deepEqual(f.sent, []);
  }
});

test('an unconfirmed native write stays uncertain, with no automatic or replayed send', async () => {
  const f = fixture(true);
  const preview = await f.run();
  const query = f.host.query;
  f.host.query = async (...args) => {
    const result = await query(...args);
    if (args[0] === 'terminal.send') throw new Error('RPC disconnected');
    return result;
  };
  await assert.rejects(f.send(preview), { status: 502 });
  await assert.rejects(f.send(preview), expected);
  assert.equal(f.sent.length, 1);
});
