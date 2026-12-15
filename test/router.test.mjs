import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createRouter } from '../src/routing/router.mjs';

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
    assert.equal(result.action, 'create');
    assert.equal(result.mode, 'model');
    assert.equal(result.title, '晚饭吃什么？');
    assert.equal(result.harness, 'codex');
    assert.equal(result.sessionId, undefined);
    assert.deepEqual(result.candidates, []);
  }
});

test('a candidate recap provides topic evidence only for the local model', async () => {
  const evidence = 'Claude 规划时怎么参考代码';
  const recap = evidence + '🧪'.repeat(370);
  const next = {
    ...context,
    text: 'Claude 做规划不也需要读代码吗？',
    currentSessionId: 't1',
    sessions: [sessions[0], { ...sessions[1], title: '文档讨论', recap }],
  };
  for (const environment of [localEnvironment, { SUPERA_ROUTE_BASE_URL: 'https://router.example.test/v1' }]) {
    const local = environment === localEnvironment;
    let supplied;
    const router = createRouter({ environment, fetchImpl: async (_, options) => {
      supplied = JSON.parse(JSON.parse(options.body).messages[1].content).sessions;
      return completion({ action: 'continue', sessionId: 't2', match: 'topic', evidence });
    } });
    const result = await router.decide(next);
    assert.equal(result.action, local ? 'continue' : 'create');
    assert.equal(result.sessionId, local ? 't2' : undefined);
    assert.equal(supplied[1].recap, local ? Array.from(recap).slice(0, 360).join('') : undefined);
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

test('an unrelated standalone question can open a session without an explicit request to create one', async () => {
  const router = createRouter({
    environment: localEnvironment,
    fetchImpl: async (_, options) => {
      const { messages } = JSON.parse(options.body);
      assert.match(messages[0].content, /独立且能直接回答的新问题/);
      assert.equal(JSON.parse(messages[1].content).text, '为什么月亮会有盈亏？');
      return completion({ action: 'create', title: '月亮盈亏的成因', category: '科普' });
    },
  });
  assert.equal((await router.decide({ ...context, text: '为什么月亮会有盈亏？' })).action, 'create');
});

test('route-created sessions reuse a valid folder spelling and omit reserved folder labels', async () => {
  let category = 'ｓｕｐｅｒａ 开发';
  const router = createRouter({ environment: localEnvironment, fetchImpl: async () =>
    completion({ action: 'create', title: '调整会话列表', category }),
  });
  const request = { ...context, sessions: [{ ...sessions[0], category: 'SuperA 开发' }] };
  assert.equal((await router.decide(request)).category, 'SuperA 开发');
  category = 'Codex';
  assert.deepEqual(await router.decide(request), { mode: 'model', action: 'create', harness: 'codex', title: '调整会话列表', candidates: [] });
});

test('only local routing receives bounded project clues for categorizing a new session', async () => {
  const project = { name: 'SuperA', purpose: '原生\n终端工作区', repository: 'sample_wiki', cwd: '/private/project', files: ['private.txt'] };
  for (const environment of [localEnvironment, { SUPERA_ROUTE_BASE_URL: 'https://router.example.test/v1' }]) {
    const isLocal = environment === localEnvironment;
    const router = createRouter({ environment, fetchImpl: async (_, options) => {
      const { messages } = JSON.parse(options.body);
      assert.match(messages[0].content, /project 只用于新会话的 category/);
      const data = JSON.parse(messages[1].content);
      assert.equal(Object.hasOwn(data, 'project'), isLocal);
      if (isLocal) assert.deepEqual(data.project, { name: 'SuperA', purpose: '原生 终端工作区', repository: 'sample_wiki' });
      assert.doesNotMatch(messages[1].content, /private/);
      return completion({ action: 'create', category: 'SuperA 开发', title: '修复终端选择器' });
    } });
    assert.equal((await router.decide({ ...context, text: '新任务，修复终端选择器', project })).category, 'SuperA 开发');
  }
});

test('continues the current chat when the model explicitly includes it among plausible chats', async () => {
  const text = '看不到代码咋规划啊';
  const router = createRouter({
    environment: localEnvironment,
    fetchImpl: async (_, options) => {
      const { messages } = JSON.parse(options.body);
      assert.match(messages[0].content, /有具体事项的追问也要比较所有候选/);
      assert.equal(JSON.parse(messages[1].content).text, text);
      return completion({ action: 'clarify', candidateIds: ['t1', 't2'] });
    },
  });
  assert.deepEqual(await router.decide({ ...context, text, sessions: [sessions[0], { ...sessions[1], title: '飞书文档阅读与总结' }] }), {
    mode: 'model', action: 'continue', sessionId: 't2',
    reason: '模型认为当前会话可能相关，继续在这里处理。', candidates: [],
  });
});

test('creates an isolated draft instead of guessing a destination from ungrounded candidates', async () => {
  const text = '\u200b \n 海报\0好了没   ' + '😀'.repeat(32);
  for (const candidateIds of [['t1'], [], undefined]) {
    const router = createRouter({
      environment: localEnvironment,
      fetchImpl: async () => completion({ action: 'clarify', candidateIds }),
    });
    const result = await router.decide({ ...context, text });
    assert.equal(result.mode, 'model');
    assert.equal(result.action, 'create');
    assert.equal(result.harness, 'codex');
    assert.equal(result.sessionId, undefined);
    assert.equal(result.title, '海报 好了没 ' + '😀'.repeat(21));
    assert.deepEqual(result.candidates, []);
  }
});

test('rejects unknown IDs, duplicate candidates, unavailable harnesses and unknown fields', async () => {
  for (const decision of [
    { action: 'continue', sessionId: 't9' },
    { action: 'clarify', candidateIds: ['t1', 't1'] },
    { action: 'clarify', candidateIds: ['t1', 't9'] },
    { action: 'create', harness: 'pi', title: '周末徒步' },
    { action: 'continue', sessionId: 't2', command: 'unexpected' },
    { action: 'continue', sessionId: 't2', match: 'unknown' },
  ]) {
    const router = createRouter({ environment: localEnvironment, fetchImpl: async () => completion(decision) });
    const result = await router.decide(context);
    assert.equal(result.mode, 'manual');
    assert.equal(result.action, 'clarify');
    assert.equal(result.ambiguous, undefined);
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

test('compares the new topic against the current title and preserves ongoing tasks', async () => {
  const currentTitle = '修复登录跳转';
  const hints = [
    'Recap: 登录回归已通过，用户问失败时会显示什么。思考摘要: 复核登录错误提示。',
    '用户请继续检查同一登录流程。',
    'Recap: 用户结束登录排查，转而排查 CSV 导出乱码。',
  ];
  const responses = [{ title: null }, { title: ` ${currentTitle} ` }, { title: '排查 CSV 导出乱码' }];
  let calls = 0;
  const router = createRouter({
    environment: localEnvironment,
    fetchImpl: async (_, options) => {
      const { messages } = JSON.parse(options.body);
      assert.match(messages[0].content, /优先依据会话 recap 和用户实际提出的事项/);
      assert.match(messages[0].content, /原生思考摘要只补充任务线索/);
      assert.match(messages[0].content, /只在会话明确转到另一个主题时改名/);
      assert.deepEqual(JSON.parse(messages[1].content), { context: hints[calls], currentTitle });
      return completion(responses[calls++]);
    },
  });
  assert.equal(await router.generateTitle(hints[0], { currentTitle }), null);
  assert.equal(await router.generateTitle(hints[1], { currentTitle }), null);
  assert.equal(await router.generateTitle(hints[2], { currentTitle }), '排查 CSV 导出乱码');
  assert.equal(calls, 3);
});

test('bounds the existing label and recognizes unchanged titles longer than new labels', async () => {
  const longTitle = '字'.repeat(64);
  let calls = 0;
  const router = createRouter({
    environment: localEnvironment,
    fetchImpl: async () => {
      calls++;
      return completion({ title: longTitle });
    },
  });
  assert.equal(await router.generateTitle('登录回归，继续原事项', { currentTitle: '字'.repeat(81) }), undefined);
  assert.equal(await router.generateTitle('登录回归，继续原事项', { currentTitle: '含\n控制字符' }), undefined);
  assert.equal(calls, 0);
  assert.equal(await router.generateTitle('登录回归，继续原事项', { currentTitle: longTitle }), null);
  assert.equal(calls, 1);
});

test('never sends title hints to an unconfigured or non-loopback endpoint', async () => {
  for (const baseUrl of [undefined, 'https://router.example.test/v1', 'https://localhost.example.test/v1']) {
    let calls = 0;
    const router = createRouter({
      environment: { SUPERA_ROUTE_BASE_URL: baseUrl },
      fetchImpl: async () => { calls++; return completion({ title: '提示词排查' }); },
    });
    assert.equal(router.canGenerateTitle, false);
    assert.equal(await router.generateTitle('排查提示词来源'), undefined);
    assert.equal(calls, 0);
  }
});

test('distinguishes intentional no title from invalid input, cancellations and failures', async () => {
  let response = completion({ title: null });
  let calls = 0;
  const router = createRouter({ environment: localEnvironment, fetchImpl: async () => { calls++; return response; } });
  assert.equal(await router.generateTitle('   '), undefined);
  assert.equal(await router.generateTitle('字'.repeat(361)), undefined);
  assert.equal(await router.generateTitle('排查提示词来源', { signal: AbortSignal.abort() }), undefined);
  assert.equal(calls, 0);

  assert.equal(await router.generateTitle('收到'), null);
  for (const invalid of [
    {}, { unrelated: null }, { title: '新会话' }, { title: 'https://example.test' }, { title: '两\n行' },
    { title: '字'.repeat(29) }, { title: '标题', extra: 'unexpected' }, { title: null, extra: 'unexpected' },
  ]) {
    response = completion(invalid);
    assert.equal(await router.generateTitle('排查提示词来源'), undefined);
  }
  response = Response.json({ choices: [{ message: { content: '{' } }] });
  assert.equal(await router.generateTitle('排查提示词来源'), undefined);
  response = new Response('provider error', { status: 429 });
  assert.equal(await router.generateTitle('排查提示词来源'), undefined);
});

test('classifies with bounded task context and reuses existing folders across case and width variants', async () => {
  const hint = '修复 SuperA 的滑出式终端目录选择器';
  const categories = ['  SuperA 开发 ', 'ＳＵＰＥＲＡ　开发', '终端与环境', '/private/config', '未归类'];
  let calls = 0;
  const router = createRouter({
    environment: localEnvironment,
    fetchImpl: async (url, options) => {
      calls++;
      assert.equal(url, 'http://127.0.0.1:8000/v1/chat/completions');
      const { model, messages, reasoning_effort: effort } = JSON.parse(options.body);
      assert.equal(model, 'qwen4-35b-a3b');
      assert.equal(effort, 'off');
      assert.match(messages[0].content, /原样复用 categories/);
      assert.deepEqual(JSON.parse(messages[1].content), { context: hint, categories: ['SuperA 开发', '终端与环境'] });
      return completion({ category: 'SUPERA 开发' });
    },
  });
  assert.equal(await router.generateCategory(hint, { categories }), 'SuperA 开发');
  assert.equal(calls, 1);
});

test('folder reviews use the identified project and keep the current folder when evidence is uncertain', async () => {
  const project = {
    name: '@teams/supera',
    purpose: '连接原生终端并组织任务。' + '🧩'.repeat(300),
    repository: '仓库\u202e名称',
    contents: 'unrelated private text',
  };
  const router = createRouter({ environment: localEnvironment, fetchImpl: async (_, options) => {
    const { messages } = JSON.parse(options.body);
    assert.match(messages[0].content, /使用 project\.name/);
    assert.match(messages[0].content, /仅共享工作目录不能说明在推进该项目/);
    assert.deepEqual(JSON.parse(messages[1].content), {
      context: '检查当前用户身份',
      categories: ['终端与环境', 'SuperA 开发'],
      currentCategory: '终端与环境',
      project: {
        name: '@teams/supera',
        purpose: Array.from(project.purpose).slice(0, 240).join(''),
        repository: '仓库 名称',
      },
    });
    return completion({ category: null });
  } });
  assert.equal(await router.generateCategory('检查当前用户身份', {
    project,
    currentCategory: '终端与环境',
    categories: ['SuperA 开发'],
  }), null);
});

test('project fields omit absolute locations and unrelated properties', async () => {
  const router = createRouter({ environment: localEnvironment, fetchImpl: async (_, options) => {
    const data = JSON.parse(JSON.parse(options.body).messages[1].content);
    assert.deepEqual(data.project, { name: 'SuperA' });
    return completion({ category: 'SuperA 开发' });
  } });
  assert.equal(await router.generateCategory('调整侧栏', {
    project: { name: 'SuperA', purpose: 'Go to /Users/demo/work', repository: 'C:\\work', root: '/private/work' },
  }), 'SuperA 开发');
});

test('category generation distinguishes unknown tasks from invalid folders and model failures', async () => {
  let generate = () => completion({ category: null });
  let calls = 0;
  const router = createRouter({ environment: localEnvironment, fetchImpl: async () => { calls++; return generate(); } });
  assert.equal(await router.generateCategory('  '), undefined);
  assert.equal(await router.generateCategory('字'.repeat(361)), undefined);
  assert.equal(await router.generateCategory('环境排查', { signal: AbortSignal.abort() }), undefined);
  assert.equal(calls, 0);
  assert.equal(await router.generateCategory('您好'), null);
  generate = () => completion({ category: '终端与环境' });
  assert.equal(await router.generateCategory('检查登录 shell 环境变量'), '终端与环境');

  for (const invalid of ['../notes', '终端／环境', 'https://example.test', 'example.test', '两\n行', '隐\u202e藏', '字'.repeat(25),
    '未归类', '已退出', 'Ｃｏｄｅｘ', 'Claude Code', 'Ｐｉ', 'Untitled']) {
    generate = () => completion({ category: invalid });
    assert.equal(await router.generateCategory('整理会话', { categories: [] }), undefined, invalid);
  }
  generate = () => completion({ category: '终端与环境', unexpected: true });
  assert.equal(await router.generateCategory('检查终端环境'), undefined);
  generate = () => new Response('error', { status: 500 });
  assert.equal(await router.generateCategory('检查终端环境'), undefined);
});

test('background categorization stays loopback only and sends at most 24 folder names', async () => {
  const remote = createRouter({ environment: { SUPERA_ROUTE_BASE_URL: 'https://router.example.test/v1' },
    fetchImpl: async () => assert.fail('task clues must stay local'),
  });
  assert.equal(await remote.generateCategory('检查终端环境'), undefined);

  const router = createRouter({ environment: localEnvironment, fetchImpl: async (_, options) => {
    const data = JSON.parse(JSON.parse(options.body).messages[1].content);
    assert.deepEqual(data.categories, Array.from({ length: 24 }, (_, index) => '项目 ' + index));
    return completion({ category: '终端与环境' });
  } });
  const categories = Array.from({ length: 100 }, (_, index) => '项目 ' + index);
  assert.equal(await router.generateCategory('检查终端环境', { categories }), '终端与环境');
});

test('Codex routing is explicit, validates choices and keeps local-only clues out of GPT', async () => {
  let request;
  const router = createRouter({
    environment: { ...localEnvironment, SUPERA_ROUTE_PROVIDER: 'codex', SUPERA_CODEX: '/bin/fixture' },
    classify: async options => {
      request = options;
      return { action: 'continue', match: 'topic', sessionId: 't1', evidence: '登录回归' };
    },
    fetchImpl: () => assert.fail('should not fall back to HTTP'),
  });
  assert.equal(router.configured, true);
  assert.equal(router.canGenerateTitle, false);
  const plan = await router.decide({
    ...context, text: '登录测试进展？', project: { name: 'private' },
    sessions: sessions.map(item => ({ ...item, recap: 'local recap' })),
  });
  assert.equal(plan.sessionId, 't1');
  assert.equal(request.executable, '/bin/fixture');
  assert.equal(request.model, 'gpt-6.2-astra');
  assert.equal(request.data.text, '登录测试进展？');
  assert.doesNotMatch(JSON.stringify(request.data), /private|local recap/);
  assert.equal(await router.generateTitle('local only'), undefined);
});

test('invalid, aborted or unavailable GPT routes never deliver or leak CLI output', async () => {
  const environment = { SUPERA_ROUTE_PROVIDER: 'codex', SUPERA_ROUTE_MODEL: 'test' };
  for (const classify of [
    async () => ({ action: 'continue', sessionId: 'unknown', match: 'followup' }),
    async () => { throw new Error('sensitive stderr'); },
  ]) {
    const decision = await createRouter({ environment, classify }).decide(context);
    assert.equal(decision.mode, 'manual');
    assert.doesNotMatch(decision.reason, /sensitive/);
  }
  let called = false;
  const router = createRouter({ environment, classify() { called = true; } });
  assert.equal((await router.decide({ ...context, signal: AbortSignal.abort() })).action, 'clarify');
  assert.equal(called, false);
});

test('the DeepSeek API profile pins its endpoint and excludes local recaps, project context and keys', async () => {
  const environment = {
    SUPERA_ROUTE_PROVIDER: 'deepseek', SUPERA_ROUTE_BASE_URL: 'https://untrusted.example',
    SUPERA_ROUTE_API_KEY: 'wrong-key', DEEPSEEK_API_KEY: 'test-secret',
  };
  let call;
  const router = createRouter({ environment, fetchImpl: async (url, options) => {
    call = { url, options };
    return completion({ action: 'continue', match: 'topic', evidence: '登录回归', sessionId: 't1', category: '开发' });
  } });
  const result = await router.decide({ ...context, inbox: true, text: '登录回归跑完了吗？',
    project: { name: 'private-project' }, sessions: sessions.map(s => ({ ...s, recap: 'local-recap' })) });
  assert.equal(result.sessionId, 't1');
  assert.equal(result.category, '开发');
  assert.equal(call.url, 'https://api.deepseek.com/chat/completions');
  assert.equal(call.options.headers.Authorization, 'Bearer test-secret');
  assert.equal(call.options.redirect, 'error');
  assert.doesNotMatch(call.options.body, /private-project|local-recap|test-secret|wrong-key/);
  assert.deepEqual(JSON.parse(call.options.body).thinking, { type: 'disabled' });
  assert.equal(createRouter({ environment: { ...environment, DEEPSEEK_API_KEY: '' } }).configured, false);
});

test('inbox decisions cannot silently dispatch an ambiguous match or overwrite an established category', async () => {
  let decision;
  const router = createRouter({ environment: { SUPERA_ROUTE_PROVIDER: 'dsh' }, classify: async data => {
    assert.ok(data.dsh);
    return decision;
  } });
  for (decision of [
    { action: 'continue', sessionId: 't1', match: 'topic', evidence: '虚构' },
    { action: 'clarify', candidateIds: ['t2', 't1'] },
  ]) assert.equal((await router.decide({ ...context, inbox: true })).mode, 'manual');
  decision = { action: 'continue', sessionId: 't2', match: 'followup', category: '开发' };
  const result = await router.decide({ ...context, inbox: true, sessions: sessions.map(s => ({ ...s, category: '美食' })) });
  assert.equal(result.action, 'continue');
  assert.ok(!Object.hasOwn(result, 'category'));
});

test('a compatible model such as Luna uses only the server configuration', async () => {
  let actual;
  const router = createRouter({ environment: { ...localEnvironment, SUPERA_ROUTE_MODEL: 'luna' },
    fetchImpl: async (url, options) => {
      actual = [url, JSON.parse(options.body).model];
      return completion({ action: 'create', title: '日落拍摄', category: '旅行' });
    } });
  const result = await router.decide({ ...context, inbox: true, text: '想拍日落' });
  assert.deepEqual(actual, ['http://127.0.0.1:8000/v1/chat/completions', 'luna']);
  assert.equal(result.category, '旅行');
});

test('inbox sends only applicable project and classification instructions', async () => {
  let sent;
  const router = createRouter({ environment: localEnvironment, fetchImpl: async (_, options) => {
    const { messages } = JSON.parse(options.body);
    sent = { prompt: messages[0].content, data: JSON.parse(messages[1].content) };
    return completion({ action: 'create', title: '更新终端' });
  } });
  const inbox = { ...context, inbox: true };
  const project = { name: 'Project' };
  await router.decide(inbox);
  assert.doesNotMatch(sent.prompt, /使用同项目的已有文件夹|分类不明确时省略/);
  assert.match(sent.prompt, /新任务一定填写 category/);
  await router.decide({ ...inbox, project });
  assert.match(sent.prompt, /使用同项目的已有文件夹/);
  assert.deepEqual(sent.data.project, project);
  await router.decide({ ...inbox, project, separateCategory: true });
  assert.equal(sent.data.project, undefined);
  assert.match(sent.prompt, /请省略 category/);
  assert.doesNotMatch(sent.prompt, /"category"|新任务一定填写 category|使用同项目的已有文件夹/);
  assert.match(sent.prompt, /跨任务续接必须有具体证据/);
  assert.doesNotMatch(sent.prompt, /刚收到图片/);
  const ordinary = sent.data;
  await router.decide({ ...inbox, project, separateCategory: true, recentImage: true });
  assert.match(sent.prompt, /当前会话刚收到图片/);
  assert.deepEqual(sent.data, ordinary);
  await router.decide({ ...inbox, currentSessionId: 'gone', recentImage: true });
  assert.doesNotMatch(sent.prompt, /刚收到图片/);
});

test('message-only categorization keeps background project data local and validates the result', async () => {
  let seen;
  let result = { category: '开发' };
  const model = createRouter({ environment: { SUPERA_ROUTE_PROVIDER: 'codex' }, classify: async ({ data }) => {
    seen = data;
    return result;
  } });
  assert.equal(await model.generateCategory('private'), undefined);
  assert.equal(seen, undefined);
  assert.equal(await model.classifyMessage('优化工具', ['开发', '开发']), '开发');
  assert.deepEqual(seen, { context: '优化工具', categories: ['开发'] });
  result = { category: '/invalid/path' };
  assert.equal(await model.classifyMessage('测试', []), undefined);
});

test('inbox clarification names only validated candidates and never sends based on a tool name alone', async () => {
  let decision;
  const router = createRouter({ environment: localEnvironment, fetchImpl: async () => completion(decision) });
  const request = { ...context, inbox: true, sessions: [
    { ...sessions[0], title: 'Codex 代码 · 登录回归' }, sessions[1],
    { ...sessions[0], id: 't3', title: '登录速度' },
  ] };
  decision = { action: 'clarify', candidateIds: ['t3', 't1'] };
  const result = await router.decide(request);
  assert.equal(result.mode, 'manual');
  assert.equal(result.ambiguous, true);
  assert.deepEqual(result.candidates.map(c => c.id), ['t3', 't1']);
  assert.doesNotMatch(JSON.stringify(result), /private|前两项|晚饭/);
  for (const evidence of ['Codex', '代码', '·', '登录']) {
    decision = { action: 'continue', sessionId: 't1', match: 'topic', evidence };
    assert.equal((await router.decide(request)).mode, 'manual');
  }
  decision.evidence = '登录回归';
  assert.equal((await router.decide(request)).sessionId, 't1');
  for (const title of ['Codex · work', 'Codex · 代码', 'Gemini CLI', 'DeepSeek']) {
    request.sessions[0].title = decision.evidence = title;
    assert.equal((await router.decide(request)).mode, 'manual');
  }
});
