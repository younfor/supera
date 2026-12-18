import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, realpath, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createSessionSummaries } from '../src/sessions/session-summary.mjs';
import { createRouter } from '../src/routing/router.mjs';
import { coreEnvironment, createSuperA } from '../server.mjs';
import { HerdrClient } from '../src/native/herdr.mjs';
import { hookFile } from '../src/native/claude-hook.mjs';

const body = { createdAt: 7, cwd: '/project', harness: 'claude', provider: 'http', model: 'demo' };
const title = '恢复导入进度';
const result = { goal: '让文件导入中断后可以继续。', progress: '已修复进度丢失，正在评审。', pending: '复测中断恢复。', source: 1 };
const messages = [
  { role: 'user', id: 'q1', text: '导入到一半重启就得重新开始，修一下。' },
  { role: 'assistant', id: 'a1', text: '已修复进度丢失。' },
  { role: 'user', id: 'q2', text: '你找 deepseek cr 下再找我' },
  { role: 'assistant', id: 'a2', text: '已安排评审，之后还要复测。' },
];

function fixture() {
  const calls = [], signal = new AbortController();
  const f = {
    now: 500, calls, signal, answer: result,
    session: { ...body, chat: true, title },
    snapshot: { threadId: 'thread', status: 'busy', messages: structuredClone(messages),
      trace: [{ summary: 'private thought', steps: [{ command: 'private command' }] }] },
  };
  const router = {
    configured: true, model: 'demo',
    async summarizeSession(context) {
      calls.push(context);
      return typeof f.answer === 'function' ? f.answer() : f.answer;
    },
  };
  const routes = { router, current: () => ({ configured: true, provider: 'http' }), alternatives: new Map() };
  const run = createSessionSummaries({ routes, lookup: async () => f.session, read: async () => f.snapshot, now: () => f.now });
  f.run = (options, id = 't1') => run(id, { ...body, ...options }, signal.signal);
  return f;
}

test('summarizes across requests, links to the goal and keeps task identity and private material local', async () => {
  const f = fixture();
  f.snapshot.messages[1].text += '\n~~~sh\nprivate code\n~~~\nhttps://example.test/key\nAuthorization: private\n/Users/private/file';
  const brief = await f.run();
  assert.equal(brief.goal, result.goal);
  assert.equal(brief.requestId, 'q1');
  assert.equal(brief.answerId, 'a2');
  assert.equal(brief.pending, result.pending);
  assert.deepEqual(f.calls[0].turns.map(t => t.question), [messages[0].text, messages[2].text]);
  assert.doesNotMatch(JSON.stringify(f.calls), /private|thread|project|example.test|Authorization/);
});

test('reuses results across step updates but invalidates on visible edits, identity and expiration', async () => {
  const f = fixture();
  await f.run();
  f.snapshot.trace[0].steps.push({ command: 'new' });
  await f.run();
  assert.equal(f.calls.length, 1);
  f.snapshot.messages[3].text += ' 复测通过。';
  await f.run();
  await f.run({}, 't2');
  f.snapshot.threadId = 'new';
  await f.run();
  f.now += 1800001;
  await f.run();
  assert.equal(f.calls.length, 5);
});

test('long histories include the original task as well as the latest follow-up', async () => {
  const f = fixture();
  for (let i = 0; i < 40; i++) {
    f.snapshot.messages.push({ role: 'user', text: '跟进 ' + i, id: 'more-' + i });
  }
  const summary = await f.run();
  const turns = f.calls[0].turns;
  assert.equal(turns.length, 24);
  assert.equal(turns[0].question, messages[0].text);
  assert.equal(turns.at(-1).question, '跟进 39');
  assert.equal(summary.requestId, 'q1');
});

test('rejects stale or temporary targets, invalid response sources, errors and cancellation', async () => {
  const f = fixture();
  for (const args of [{ model: 'other' }, { createdAt: 8 }, { revision: 'next' }, { cwd: '/other' }]) {
    await assert.rejects(f.run(args), { status: 409 });
  }
  f.session.temporary = true;
  await assert.rejects(f.run(), { status: 409 });
  f.session.temporary = false;
  f.snapshot.status = 'unavailable';
  assert.deepEqual(await f.run(), { status: 'unavailable' });
  assert.equal(f.calls.length, 0);
  f.snapshot.status = 'ready';
  for (const bad of [{ ...result, source: 9 }, { ...result, goal: '' }, { ...result, tool: 'run' },
    () => { throw Error('private'); }]) {
    f.answer = bad;
    await assert.rejects(f.run(), { status: 502, message: '未能生成会话摘要。' });
  }
  f.answer = () => { f.signal.abort(); return result; };
  await assert.rejects(f.run(), { name: 'AbortError' });
});

test('a model change or handoff while summarizing cannot populate a new session', async () => {
  const f = fixture();
  f.answer = () => { f.session.revision = 'new'; return result; };
  await assert.rejects(f.run(), { status: 409 });
  f.answer = result;
  await f.run({ revision: 'new' });
  assert.equal(f.calls.length, 2);
});

test('the summary prompt follows the conversation language and pins the Magpie selection', async () => {
  let policy;
  const gateway = { model: 'demo', available: true, complete: (prompt, data, signal, tokens, followDefault) => {
    policy = { prompt, followDefault };
    return result;
  } };
  const router = createRouter({ gateway, environment: { SUPERA_ROUTE_PROVIDER: 'magpie' } });
  await router.summarizeSession({ turns: [{ n: 1, question: 'Fix the sidebar' }] });
  assert.match(policy.prompt, /用户实质性提问的主要语言/);
  assert.equal(policy.followDefault, false);
});

test('summary and title endpoints use the owned Claude conversation and never send input', async t => {
  const home = await realpath(await mkdtemp(join(tmpdir(), 'supera-brief-')));
  const env = await coreEnvironment(home);
  const saved = process.env, send = globalThis.fetch;
  let app;
  t.after(async () => {
    await app?.close();
    process.env = saved;
    await rm(env.XDG_RUNTIME_DIR, { recursive: true, force: true });
    await rm(home, { recursive: true, force: true });
  });
  process.env = { HOME: home, PATH: home, CLAUDE_CONFIG_DIR: home, SUPERA_HC: process.execPath,
    SUPERA_ROUTE_ALTERNATES: '', SUPERA_ROUTE_BASE_URL: 'https://example.invalid/v1', SUPERA_ROUTE_MODEL: 'demo' };
  const id = '12345678-abcd-1234-abcd-123456781234';
  const terminal = { address: 't1', cwd: body.cwd, created_ms: 7, state: 'live', pid: 451,
    foreground: { pid: 451, name: 'claude' }, status: { state: 'working' },
    labels: { 'supera.owner': 'native', 'supera.harness': 'claude', 'supera.claude': id, 'supera.title': title } };
  await mkdir(join(home, 'sessions'));
  await mkdir(join(home, 'projects', '-project'), { recursive: true });
  await writeFile(join(home, 'sessions', '451.json'), JSON.stringify({ pid: 451, cwd: body.cwd, sessionId: id }));
  await writeFile(hookFile(env.XDG_RUNTIME_DIR, terminal.labels), JSON.stringify({ event: 'Stop', id }));
  await writeFile(join(home, 'projects', '-project', id + '.jsonl'), messages.map(m => JSON.stringify({
    sessionId: id, type: m.role, uuid: m.id, message: { role: m.role, content: m.text },
  })).join('\n'));
  const calls = [], methods = [];
  t.mock.method(HerdrClient.prototype, 'connect', async () => {});
  t.mock.method(HerdrClient.prototype, 'request', async method => {
    methods.push(method);
    return method === 'terminal.get' ? terminal : { terminals: [terminal] };
  });
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(url, 'https://example.invalid/v1/chat/completions');
    calls.push(JSON.parse(options.body));
    const output = JSON.parse(calls.at(-1).messages[1].content).kind === 'session' ? { title: '恢复中断的导入' } : result;
    return Response.json({ choices: [{ message: { content: JSON.stringify(output) } }] });
  });
  app = await createSuperA({ port: 0, home, defaultCwd: home });
  const summarize = (origin = app.url) => send(app.url + '/api/sessions/t1/summary', {
    method: 'POST', headers: { 'Content-Type': 'application/json', Origin: origin },
    body: JSON.stringify({ ...body, question: 'forged content' }),
  });
  assert.equal((await summarize('https://example.invalid')).status, 403);
  assert.equal(calls.length, 0);
  const summary = await (await summarize()).json();
  assert.equal(summary.goal, result.goal, JSON.stringify(summary));
  assert.deepEqual(await (await summarize()).json(), summary);
  assert.equal(calls.length, 1);
  assert.doesNotMatch(JSON.stringify(calls), /forged/);
  assert.match(JSON.stringify(calls), /导入到一半/);
  const suggest = () => send(app.url + '/api/title-suggestion', {
    method: 'POST', headers: { 'Content-Type': 'application/json', Origin: app.url },
    body: JSON.stringify({ ...body, title, id: 't1', turns: [{ question: 'forged content' }] }),
  });
  assert.deepEqual(await (await suggest()).json(), { title: '恢复中断的导入' });
  assert.deepEqual(JSON.parse(calls[1].messages[1].content), { kind: 'session', turns: [
    { question: messages[0].text, reply: messages[1].text },
    { question: messages[2].text, reply: messages[3].text },
  ] });
  let lookups = 0;
  t.mock.method(HerdrClient.prototype, 'request', async method => {
    methods.push(method);
    if (method === 'terminal.get') return ++lookups === 1 ? terminal : { ...terminal, created_ms: 8 };
    return { terminals: [terminal] };
  });
  assert.equal((await suggest()).status, 409);
  assert.equal(calls.length, 2);
  assert.ok(!methods.some(name => /input|send|paste|label/.test(name)));
});
