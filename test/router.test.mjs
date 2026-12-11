import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createRouter } from '../router.mjs';

const localEnvironment = { SUPERA_ROUTE_BASE_URL: 'http://127.0.0.1:8000/v1/' };
const sessions = [
  { id: 't1', title: '登录回归', harness: 'codex', state: 'live', summary: '前两项已通过', cwd: '/private/project' },
  { id: 't2', title: '晚饭', harness: 'claude', state: 'live' },
];
const harnesses = [{ id: 'codex', available: true }, { id: 'claude', available: true }, { id: 'pi', available: false }];
const context = { text: '好吧', currentSessionId: 't2', defaultHarness: 'codex', harnesses, sessions };

function completion(decision) {
  return Response.json({ choices: [{ message: { content: JSON.stringify(decision) } }] });
}

test('sends the exact message and only routing metadata to Qwen4', async () => {
  const text = '  好吧，\n继续？  ';
  let call;
  const router = createRouter({
    environment: { ...localEnvironment, SUPERA_ROUTE_API_KEY: 'fixture-key' },
    fetchImpl: async (url, options) => {
      call = { url, options };
      return completion({ action: 'continue', sessionId: 't2', match: 'followup', reason: '承接当前会话' });
    },
  });

  assert.equal(router.configured, true);
  assert.equal(router.model, 'qwen4-35b-a3b');
  assert.deepEqual(await router.decide({ ...context, text }), {
    mode: 'model', action: 'continue', sessionId: 't2', reason: '承接当前会话', candidates: [],
  });
  assert.equal(call.url, 'http://127.0.0.1:8000/v1/chat/completions');
  assert.equal(call.options.method, 'POST');
  assert.equal(call.options.redirect, 'error');
  assert.equal(call.options.headers.Authorization, 'Bearer fixture-key');
  assert.equal(call.options.signal.aborted, false);

  const body = JSON.parse(call.options.body);
  assert.equal(body.model, router.model);
  assert.equal(body.reasoning_effort, 'off');
  assert.deepEqual(body.response_format, { type: 'json_object' });
  assert.equal(body.messages[0].role, 'system');
  assert.match(body.messages[0].content, /“好吧”/);
  assert.deepEqual(JSON.parse(body.messages[1].content), {
    text, currentSessionId: 't2', defaultHarness: 'codex', harnesses: ['codex', 'claude'],
    sessions: [
      { id: 't1', title: '登录回归', harness: 'codex', state: 'live', summary: '前两项已通过' },
      { id: 't2', title: '晚饭', harness: 'claude', state: 'live' },
    ],
  });
  assert.doesNotMatch(call.options.body, /fixture-key|\/private\/project/);
});

test('requires task evidence to change sessions and rejects invented topic matches', async () => {
  let decision = { action: 'continue', sessionId: 't2', match: 'topic', evidence: '晚饭' };
  const router = createRouter({ environment: localEnvironment, fetchImpl: async () => completion(decision) });
  const next = { ...context, currentSessionId: 't1', text: '晚饭吃什么？' };
  assert.equal((await router.decide(next)).sessionId, 't2');

  for (const unsupported of [
    { action: 'continue', sessionId: 't2', match: 'followup' },
    { action: 'continue', sessionId: 't1', match: 'topic', evidence: '晚饭' },
    { action: 'continue', sessionId: 't1', match: 'topic' },
  ]) {
    decision = unsupported;
    const result = await router.decide(next);
    assert.equal(result.action, 'clarify');
    assert.equal(result.mode, 'model');
    assert.deepEqual(result.candidates.map(item => item.id), ['t1', 't2']);
  }
});

test('creates an independent task with a model title, category and eligible harness', async () => {
  const router = createRouter({
    environment: { SUPERA_ROUTE_BASE_URL: 'https://router.example.test/v1', SUPERA_ROUTE_MODEL: 'example-model' },
    fetchImpl: async (url, options) => {
      assert.equal(url, 'https://router.example.test/v1/chat/completions');
      assert.equal(options.headers.Authorization, undefined);
      assert.equal(JSON.parse(options.body).reasoning_effort, undefined);
      return completion({ action: 'create', title: '周末徒步', category: '生活' });
    },
  });

  assert.deepEqual(await router.decide({ ...context, text: '另开一条周末徒步计划', defaultHarness: 'claude' }), {
    mode: 'model', action: 'create', harness: 'claude', title: '周末徒步', category: '生活', candidates: [],
  });
});

test('maps clarification candidates from the allowlist in model order', async () => {
  const router = createRouter({
    environment: localEnvironment,
    fetchImpl: async () => completion({ action: 'clarify', candidateIds: ['t1', 't2'] }),
  });
  assert.deepEqual(await router.decide({ ...context, text: '那个弄好了吗？' }), {
    mode: 'model', action: 'clarify', candidates: [
      { id: 't1', title: '登录回归', harness: 'codex' }, { id: 't2', title: '晚饭', harness: 'claude' },
    ],
  });
});

test('rejects unknown IDs, duplicate candidates, unavailable harnesses and unknown fields', async () => {
  for (const decision of [
    { action: 'continue', sessionId: 't9' },
    { action: 'clarify', candidateIds: ['t1', 't1'] },
    { action: 'clarify', candidateIds: ['t1', 't9'] },
    { action: 'create', harness: 'pi', title: '周末徒步' },
    { action: 'continue', sessionId: 't2', command: 'unexpected' },
  ]) {
    const router = createRouter({ environment: localEnvironment, fetchImpl: async () => completion(decision) });
    const result = await router.decide(context);
    assert.equal(result.mode, 'manual');
    assert.equal(result.action, 'clarify');
    assert.deepEqual(result.candidates.map(item => item.id), ['t2', 't1']);
    assert.equal(result.sessionId, undefined);
  }
});

test('requires explicit safe endpoint configuration', async () => {
  for (const baseUrl of [undefined, 'http://router.example.test/v1', 'http://user:password@127.0.0.1/v1', 'https://router.example.test/v1?token=secret']) {
    const router = createRouter({
      environment: { SUPERA_ROUTE_BASE_URL: baseUrl },
      fetchImpl: async () => assert.fail('an unsafe URL must not reach fetch'),
    });
    assert.equal(router.configured, false);
    assert.equal((await router.decide(context)).mode, 'manual');
  }
});

test('falls back cleanly on failed authentication and oversized responses without retries', async () => {
  for (const response of [new Response('sensitive upstream details', { status: 401 }), new Response('x'.repeat(140 * 1024))]) {
    let calls = 0;
    const router = createRouter({ environment: localEnvironment, fetchImpl: async () => { calls++; return response; } });
    const result = await router.decide(context);
    assert.equal(result.mode, 'manual');
    assert.equal(calls, 1);
    assert.doesNotMatch(JSON.stringify(result), /sensitive upstream details/);
  }
});

test('cancels an in-flight request and makes no follow-up calls', async () => {
  const controller = new AbortController();
  let calls = 0;
  const router = createRouter({
    environment: localEnvironment,
    fetchImpl: async (_url, { signal }) => {
      calls++;
      return new Promise((_, reject) => {
        signal.addEventListener('abort', () => reject(signal.reason), { once: true });
        controller.abort();
      });
    },
  });
  const result = await router.decide({ ...context, signal: controller.signal });
  assert.equal(result.mode, 'manual');
  assert.equal(result.action, 'clarify');
  assert.equal(calls, 1);
});

test('asks the configured local Qwen4 for a concise title using only the supplied hint', async () => {
  const hint = '核对终端启动时注入的提示词';
  const router = createRouter({
    environment: { ...localEnvironment, SUPERA_ROUTE_MODEL: 'qwen4-local' },
    fetchImpl: async (url, options) => {
      assert.equal(url, 'http://127.0.0.1:8000/v1/chat/completions');
      assert.equal(options.redirect, 'error');
      const body = JSON.parse(options.body);
      assert.equal(body.model, 'qwen4-local');
      assert.equal(body.reasoning_effort, 'off');
      assert.match(body.messages[0].content, /会话生成标题/);
      assert.deepEqual(JSON.parse(body.messages[1].content), { context: hint });
      return completion({ title: ' 提示词注入排查 ' });
    },
  });
  assert.equal(router.canGenerateTitle, true);
  assert.equal(await router.generateTitle(hint), '提示词注入排查');
});

test('never sends title hints to an unconfigured or non-loopback endpoint', async () => {
  for (const baseUrl of [undefined, 'https://router.example.test/v1', 'https://localhost.example.test/v1']) {
    let calls = 0;
    const router = createRouter({
      environment: { SUPERA_ROUTE_BASE_URL: baseUrl },
      fetchImpl: async () => { calls++; return completion({ title: '提示词排查' }); },
    });
    assert.equal(router.canGenerateTitle, false);
    assert.equal(await router.generateTitle('排查提示词来源'), null);
    assert.equal(calls, 0);
  }
});

test('skips blank, oversized, or cancelled hints and rejects invalid model titles', async () => {
  let response = completion({ title: null });
  let calls = 0;
  const router = createRouter({ environment: localEnvironment, fetchImpl: async () => { calls++; return response; } });
  assert.equal(await router.generateTitle('   '), null);
  assert.equal(await router.generateTitle('字'.repeat(361)), null);
  assert.equal(await router.generateTitle('排查提示词来源', { signal: AbortSignal.abort() }), null);
  assert.equal(calls, 0);

  for (const invalid of [
    { title: null }, { title: '新会话' }, { title: 'https://example.test' }, { title: '两\n行' },
    { title: '字'.repeat(29) }, { title: '标题', extra: 'unexpected' },
  ]) {
    response = completion(invalid);
    assert.equal(await router.generateTitle('排查提示词来源'), null);
  }
  response = new Response('provider error', { status: 429 });
  assert.equal(await router.generateTitle('排查提示词来源'), null);
});
