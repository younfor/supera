import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { setImmediate as nextTick } from 'node:timers/promises';
import { claudeRecap, createSessionTitles, MANUAL_TITLE } from '../src/sessions/session-titles.mjs';

const START = 1_800_000_000_000;
const HALF_HOUR = 30 * 60_000;

function fixtureTerminal(address, harness = 'claude', updates = {}) {
  return {
    address,
    state: 'live',
    cwd: '/workspace/supera',
    labels: { 'supera.owner': 'native', 'supera.harness': harness, 'supera.title': defaultTitle({ labels: { 'supera.harness': harness } }) },
    ...updates,
  };
}

function defaultTitle(terminal) {
  return { claude: 'Claude Code', codex: 'Codex', pi: 'Pi' }[terminal.labels['supera.harness']] + ' · supera';
}

const nativeScreen = {
  complete: true,
  how: 'screen',
  text: ['sensitive output before the recap', '  ※ recap: 检查会话环境与提示词来源。',
    '     发现终端环境不同。 (turn off recaps in /config)', '', '❯ unrelated command'].join('\n'),
};

function fixtures(terminals, {
  screen = nativeScreen, generateTitle = async () => '检查会话环境', generateCategory, canGenerateTitle = true, readTitleClues, readProject, now = () => START,
} = {}) {
  const current = new Map(terminals.map(terminal => [terminal.address, structuredClone(terminal)]));
  const calls = [];
  const generated = [];
  const titleOptions = [];
  const published = [];
  let document = { value: null, version: 0 };
  const dependencies = {
    router: {
      canGenerateTitle,
      generateCategory,
      async generateTitle(context, options) {
        generated.push(context);
        titleOptions.push(options);
        return generateTitle(context, options);
      },
    },
    defaultTitle,
    readTitleClues,
    readProject,
    now,
    listTerminals: () => structuredClone([...current.values()]),
    owned: terminal => terminal?.labels?.['supera.owner'] === 'native',
    async query(method, params) {
      calls.push({ method, params });
      switch (method) {
        case 'doc.get':
          return structuredClone(document);
        case 'doc.set':
          if (document.version !== params.version) throw Object.assign(new Error('lease changed'), { kind: 'conflict' });
          document = { value: params.value, version: document.version + 1 };
          return structuredClone(document);
        case 'terminal.read':
          return typeof screen === 'function' ? screen(params.terminal) : screen;
        case 'terminal.get':
          return structuredClone(current.get(params.terminal));
        case 'terminal.label': {
          const record = current.get(params.terminal);
          Object.assign(record.labels, params.labels);
          published.push(params);
          return structuredClone(record);
        }
        default:
          throw new Error('Unexpected method ' + method);
      }
    },
  };
  return { dependencies, current, calls, generated, titleOptions, published };
}

test('named sessions can share a folder across harnesses even during title cooldown', async () => {
  const claude = fixtureTerminal('t2', 'claude');
  claude.labels['supera.title'] = '确认终端环境';
  claude.labels['supera.category'] = '终端环境';
  const codex = fixtureTerminal('t6', 'codex', { created_ms: START });
  codex.labels['supera.title'] = '检查当前用户身份';
  codex.labels['supera.titleSource'] = 'generated';
  const pi = fixtureTerminal('t4', 'pi', { title: 'π - supera' });
  const requests = [];
  const state = fixtures([pi, claude, codex], {
    generateCategory: async (context, { categories }) => {
      requests.push({ context, categories });
      return '终端环境';
    },
  });
  const jobs = createSessionTitles(state.dependencies);
  jobs.observe([pi, claude, codex]);
  await nextTick();
  assert.deepEqual(requests, [{ context: '检查当前用户身份', categories: ['终端环境'] }]);
  assert.deepEqual(state.generated, []);
  assert.equal(state.current.get('t6').labels['supera.category'], '终端环境');
  assert.equal(state.current.get('t4').labels['supera.category'], undefined);
  createSessionTitles(state.dependencies).observe([pi, claude, codex]);
  await nextTick();
  assert.equal(requests.length, 1, 'a stale list does not recategorize an assigned folder');
  jobs.close();
});

test('an undecided folder is reconsidered only when evidence changes', async () => {
  const terminal = fixtureTerminal('t2', 'claude');
  terminal.labels['supera.titleSource'] = 'manual';
  terminal.labels['supera.title'] = '项目进度';
  const requests = [];
  const state = fixtures([terminal], {
    generateCategory: async context => {
      requests.push(context);
      return context.includes('目录选择器') ? 'SuperA 开发' : null;
    },
  });
  const jobs = createSessionTitles(state.dependencies);
  const current = state.current.get('t2');
  jobs.observe([structuredClone(current)]);
  await nextTick();
  assert.equal(current.labels['supera.category'], undefined);
  jobs.observe([structuredClone(current)]);
  await nextTick();
  assert.deepEqual(requests, ['项目进度']);
  current.labels['supera.lastDelivered'] = '修复目录选择器';
  jobs.observe([structuredClone(current)]);
  await nextTick();
  assert.deepEqual(requests, ['项目进度', '项目进度\n修复目录选择器']);
  assert.equal(current.labels['supera.title'], '项目进度');
  assert.equal(current.labels['supera.category'], 'SuperA 开发');
  jobs.close();
});

test('project evidence can refine older automatic folders while retaining imported and uncertain categories', async () => {
  const project = { name: 'SuperA', purpose: '统一多个原生终端的工作区', repository: 'sample_wiki' };
  const projectTask = fixtureTerminal('t2', 'claude');
  Object.assign(projectTask.labels, {
    'supera.title': '修复目录选择器', 'supera.category': '界面开发', 'supera.categoryEvidence': fingerprint('修复目录选择器'),
  });
  const environment = fixtureTerminal('t6', 'codex');
  Object.assign(environment.labels, {
    'supera.title': '检查当前用户身份', 'supera.category': '终端与环境', 'supera.categoryEvidence': fingerprint('检查当前用户身份'),
  });
  const imported = fixtureTerminal('t4', 'pi');
  Object.assign(imported.labels, { 'supera.title': '终端重连', 'supera.category': '自定义分类' });
  const requests = [];
  const state = fixtures([projectTask, environment, imported], {
    readProject: async cwd => cwd === '/workspace/supera' ? project : undefined,
    generateCategory: async (context, { currentCategory, project }) => {
      requests.push({ context, project, currentCategory });
      return context === '修复目录选择器' ? 'SuperA 开发' : null;
    },
  });
  const jobs = createSessionTitles(state.dependencies);
  const observe = async () => {
    jobs.observe(structuredClone([...state.current.values()]));
    await nextTick();
  };
  await observe();
  await observe();
  await observe();
  assert.deepEqual(requests, [
    { context: '修复目录选择器', project, currentCategory: '界面开发' },
    { context: '检查当前用户身份', project, currentCategory: '终端与环境' },
  ]);
  assert.equal(state.current.get('t2').labels['supera.category'], 'SuperA 开发');
  assert.equal(state.current.get('t6').labels['supera.category'], '终端与环境');
  assert.equal(state.current.get('t4').labels['supera.category'], '自定义分类');
  assert.match(state.current.get('t6').labels['supera.categoryEvidence'], /^project:/);
  jobs.close();
});

function fingerprint(context) {
  return createHash('sha256').update(context).digest('hex');
}

test('Claude recap extraction uses only the bounded native recap block', () => {
  assert.equal(claudeRecap(nativeScreen), '检查会话环境与提示词来源。 发现终端环境不同。');
  assert.equal(claudeRecap({ ...nativeScreen, complete: false }), '');
  assert.equal(claudeRecap({ ...nativeScreen, how: 'history' }), '');
  assert.equal(claudeRecap({ ...nativeScreen, text: 'normal message mentions ※ recap: unrelated (turn off recaps)' }), '');
  assert.equal(claudeRecap({ ...nativeScreen, text: '※ recap: truncated\n\nunrelated (turn off recaps)' }), '');
  const long = claudeRecap({ ...nativeScreen, text: '※ recap: ' + '字'.repeat(400) + ' (turn off recaps in /config)' });
  assert.equal(Array.from(long).length, 360);
});

test('background naming prefers the selected default session and publishes a title without changing the source terminal', async () => {
  const existing = fixtureTerminal('t6', 'codex', { title: '修复选择器 | supera' });
  const selected = fixtureTerminal('t2', 'claude', { status: { app: 'claude-code', state: 'done' } });
  const state = fixtures([existing, selected]);
  const jobs = createSessionTitles(state.dependencies);
  assert.equal(jobs.observe([existing, selected], 't2'), undefined);
  assert.deepEqual(state.calls, []);
  await nextTick();
  assert.deepEqual(state.generated, ['检查会话环境与提示词来源。 发现终端环境不同。']);
  assert.deepEqual(state.published, [{ terminal: 't2', labels: {
    'supera.title': '检查会话环境',
    'supera.titleSource': 'generated',
    'supera.titleEvidence': fingerprint(state.generated[0]),
    'supera.titleCheckedAt': String(START),
  } }]);
  assert.deepEqual(state.calls.find(call => call.method === 'terminal.read').params, { terminal: 't2', lines: 0 });
  assert.equal(selected.labels['supera.title'], 'Claude Code · supera');
  const secondApp = createSessionTitles(state.dependencies);
  secondApp.observe([selected], 't2');
  await nextTick();
  assert.equal(state.generated.length, 1);
  jobs.close();
  secondApp.close();
});

test('plain program titles, project names, inactive sessions and manual titles do not reach the model', async () => {
  const pi = fixtureTerminal('t4', 'pi', { title: 'π - supera' });
  const claude = fixtureTerminal('t2', 'claude', { title: 'Claude Code', status: { app: 'claude-code', state: 'idle' } });
  claude.labels['supera.lastDelivered'] = '好的';
  const named = fixtureTerminal('t5', 'codex', { title: '查看应用问题 | supera' });
  named.labels['supera.titleSource'] = 'manual';
  const provided = fixtureTerminal('t7', 'codex', { title: '修复布局 | supera' });
  provided.labels['supera.titleSource'] = 'provided';
  const legacyNamed = fixtureTerminal('t6', 'codex', { title: '修复工作区 | supera' });
  legacyNamed.labels['supera.title'] = '我的标题';
  const ended = fixtureTerminal('t1', 'codex', { title: '旧会话', state: 'finished' });
  const sessions = [pi, claude, named, provided, legacyNamed, ended];
  const state = fixtures(sessions);
  const jobs = createSessionTitles(state.dependencies);
  jobs.observe(sessions);
  await nextTick();
  assert.deepEqual(state.calls, []);
  assert.deepEqual(state.generated, []);
  jobs.close();
});

test('a generated title waits thirty minutes before reading new evidence and keeps the same title on a null decision', async () => {
  const terminal = fixtureTerminal('t2', 'claude', { turn: 1, status: { app: 'claude-code', state: 'done' } });
  let clock = START;
  let recap = nativeScreen;
  const state = fixtures([terminal], {
    now: () => clock,
    screen: () => recap,
    generateTitle: async context => {
      if (context.includes('回调')) return null;
      return context.includes('登录') ? '修复登录跳转' : '检查会话环境';
    },
  });
  const jobs = createSessionTitles(state.dependencies);
  const fresh = () => structuredClone(state.current.get('t2'));
  jobs.observe([fresh()]);
  await nextTick();
  const current = state.current.get('t2');
  assert.equal(current.labels['supera.title'], '检查会话环境');
  assert.equal(current.labels['supera.titleCheckedAt'], String(START));

  current.turn++;
  current.labels['supera.lastDelivered'] = '好的。';
  clock += HALF_HOUR - 1;
  const reads = state.calls.length;
  jobs.observe([fresh()]);
  await nextTick();
  assert.equal(state.generated.length, 1);
  assert.equal(state.calls.length, reads);

  clock++;
  jobs.observe([fresh()]);
  await nextTick();
  assert.equal(state.generated.length, 1, 'unchanged evidence does not start a new inference');
  assert.equal(current.labels['supera.titleCheckedAt'], String(START));

  current.turn++;
  recap = { ...nativeScreen, text: '※ recap: 修复登录跳转。 (turn off recaps in /config)' };
  jobs.observe([fresh()]);
  await nextTick();
  assert.equal(state.titleOptions[1].currentTitle, '检查会话环境');
  assert.equal(current.labels['supera.title'], '修复登录跳转');
  assert.equal(current.labels['supera.titleCheckedAt'], String(clock));

  current.turn++;
  recap = { ...nativeScreen, text: '※ recap: 检查登录回调边界。 (turn off recaps in /config)' };
  const secondApp = createSessionTitles(state.dependencies);
  const beforeRestart = state.calls.length;
  secondApp.observe([fresh()]);
  await nextTick();
  assert.equal(state.calls.length, beforeRestart, 'a second app reads no context during the durable window');

  clock += HALF_HOUR;
  jobs.observe([fresh()]);
  await nextTick();
  assert.equal(state.titleOptions[2].currentTitle, '修复登录跳转');
  assert.equal(current.labels['supera.titleCheckedAt'], String(clock));
  assert.deepEqual(state.published.at(-1).labels, {
    'supera.titleEvidence': fingerprint('检查登录回调边界。'),
  });
  secondApp.observe([fresh()]);
  await nextTick();
  assert.equal(current.labels['supera.title'], '修复登录跳转');
  assert.equal(state.generated.length, 3);
  jobs.close();
  secondApp.close();
});

test('generated titles created by routing use their creation time until the first title review', async () => {
  const terminal = fixtureTerminal('t6', 'codex', { created_ms: START, title: '修复选择器 | supera' });
  terminal.labels['supera.titleSource'] = 'generated';
  terminal.labels['supera.title'] = '查看任务状态';
  let clock = START + 120_000;
  let reads = 0;
  const state = fixtures([terminal], {
    now: () => clock,
    readTitleClues: async () => { reads++; return { task: '修复选择器' }; },
  });
  const jobs = createSessionTitles(state.dependencies);
  jobs.observe([terminal]);
  await nextTick();
  assert.equal(reads, 0);
  assert.deepEqual(state.calls, []);

  clock = START + HALF_HOUR;
  jobs.observe([terminal]);
  await nextTick();
  assert.equal(state.generated.length, 1);
  assert.equal(state.current.get('t6').labels['supera.titleCheckedAt'], String(clock));
  jobs.close();
});

test('a failed review persists the attempt before calling the model and a stale snapshot cannot retry it', async () => {
  const terminal = fixtureTerminal('t6', 'codex', { title: '修复选择器 | supera' });
  terminal.labels['supera.titleSource'] = 'generated';
  terminal.labels['supera.title'] = '查看任务状态';
  terminal.labels['supera.titleCheckedAt'] = String(START - HALF_HOUR);
  let recordedAtInference;
  const state = fixtures([terminal], {
    generateTitle: async () => {
      recordedAtInference = state.current.get('t6').labels['supera.titleCheckedAt'];
      return undefined;
    },
  });
  const jobs = createSessionTitles(state.dependencies);
  jobs.observe([terminal]);
  await nextTick();
  assert.equal(recordedAtInference, String(START));
  assert.deepEqual(state.published, [{ terminal: 't6', labels: { 'supera.titleCheckedAt': String(START) } }]);
  assert.equal(state.current.get('t6').labels['supera.title'], '查看任务状态');

  const secondApp = createSessionTitles(state.dependencies);
  secondApp.observe([terminal]);
  await nextTick();
  assert.equal(state.generated.length, 1);
  assert.equal(state.published.length, 1, 'the fresh lookup under the shared lease rejects the outdated list');
  jobs.close();
  secondApp.close();
});

test('structured reasoning backs up the recap within a shared context limit', async () => {
  const claude = fixtureTerminal('t2', 'claude', { status: { app: 'claude-code', state: 'done' } });
  const codex = fixtureTerminal('t6', 'codex');
  const reasoning = '检查登录回调。' + '字'.repeat(180);
  const state = fixtures([claude, codex], {
    screen: { ...nativeScreen, text: '※ recap: 排查会话环境' + '字'.repeat(350) + ' (turn off recaps in /config)' },
    readTitleClues: async () => ({ reasoning }),
  });
  const jobs = createSessionTitles(state.dependencies);
  jobs.observe([claude, codex], 't2');
  await nextTick();
  assert.match(state.generated[0], /^排查会话环境.*\n思考摘要：检查登录回调。/s);
  assert.equal(Array.from(state.generated[0]).length, 360);
  jobs.observe([structuredClone(state.current.get('t2')), codex], 't6');
  await nextTick();
  assert.equal(state.generated[1], Array.from(reasoning).slice(0, 160).join(''));
  jobs.close();
});

test('a recent Codex task replaces the default title even without a reasoning summary', async () => {
  const terminal = fixtureTerminal('t6', 'codex', { title: '打个招呼 | supera' });
  terminal.labels['supera.titleEvidence'] = fingerprint('打个招呼');
  const state = fixtures([terminal], {
    readTitleClues: async () => ({ task: '图画得咋样？', previousTask: '修复登录回调后页面空白', reasoning: '' }),
    generateTitle: async () => '修复登录回调',
  });
  const jobs = createSessionTitles(state.dependencies);
  jobs.observe([terminal]);
  await nextTick();
  assert.deepEqual(state.generated, ['最近请求：图画得咋样？\n上一条请求：修复登录回调后页面空白']);
  assert.equal(state.current.get('t6').labels['supera.title'], '修复登录回调');
  jobs.close();
});

test('a routed acknowledgement does not enqueue a fresh naming request', async () => {
  const terminal = fixtureTerminal('t4', 'pi', { turn: 1 });
  terminal.labels['supera.lastDelivered'] = '修复登录选择器';
  const state = fixtures([terminal], { generateTitle: async () => '修复登录选择器' });
  const jobs = createSessionTitles(state.dependencies);
  jobs.observe([terminal]);
  await nextTick();
  const updated = state.current.get('t4');
  updated.turn++;
  updated.labels['supera.lastDelivered'] += ' · 好吧。';
  jobs.observe([structuredClone(updated)]);
  await nextTick();
  assert.deepEqual(state.generated, ['修复登录选择器']);
  assert.equal(updated.labels['supera.title'], '修复登录选择器');
  jobs.close();
});

test('a transport failure records no evidence and an outdated recap cannot change the title', async () => {
  const terminal = fixtureTerminal('t2', 'claude', { status: { app: 'claude-code', state: 'done' } });
  const failed = fixtures([terminal], { generateTitle: async () => undefined });
  const first = createSessionTitles(failed.dependencies);
  first.observe([terminal]);
  await nextTick();
  assert.equal(failed.generated.length, 1);
  assert.deepEqual(failed.published, []);
  first.close();

  let recap = nativeScreen;
  const result = Promise.withResolvers();
  const changed = fixtures([terminal], { screen: () => recap, generateTitle: () => result.promise });
  const second = createSessionTitles(changed.dependencies);
  second.observe([terminal]);
  await nextTick();
  recap = { ...nativeScreen, text: '※ recap: 已切换到新的任务。 (turn off recaps in /config)' };
  result.resolve('过期标题');
  await nextTick();
  assert.deepEqual(changed.published, []);
  second.close();
});

test('the shared lease prevents competing jobs and the write rechecks for manual changes', async () => {
  const terminal = fixtureTerminal('t6', 'codex', { title: '修复选择器 | supera' });
  const result = Promise.withResolvers();
  const categories = [];
  const state = fixtures([terminal], {
    generateTitle: () => result.promise,
    generateCategory: async context => {
      categories.push(context);
      return '项目维护';
    },
  });
  const first = createSessionTitles(state.dependencies);
  const second = createSessionTitles(state.dependencies);
  first.observe([terminal]);
  second.observe([terminal]);
  await nextTick();
  assert.deepEqual(state.generated, ['修复选择器']);
  state.current.get('t6').labels[MANUAL_TITLE] = '我手填的标题';
  result.resolve('自动标题');
  await nextTick();
  assert.deepEqual(state.published, []);
  assert.equal(state.current.get('t6').labels[MANUAL_TITLE], '我手填的标题');
  const writes = state.calls.filter(call => call.method === 'doc.set');
  assert.equal(writes[0].params.name, 'supera-title-worker');
  assert.deepEqual(Object.keys(writes[0].params.value), ['until']);
  assert.equal(writes.at(-1).params.value, null);
  first.observe([...state.current.values()]);
  await nextTick();
  assert.deepEqual(state.generated, ['修复选择器']);
  assert.deepEqual(categories, ['我手填的标题']);
  first.close();
  second.close();
});

test('a disabled title model does not read the terminal and closing cancels work before writeback', async () => {
  const terminal = fixtureTerminal('t2', 'claude', { status: { app: 'claude-code', state: 'done' } });
  const disabled = fixtures([terminal], { canGenerateTitle: false });
  createSessionTitles(disabled.dependencies).observe([terminal]);
  await nextTick();
  assert.deepEqual(disabled.calls, []);

  const running = fixtures([terminal], { generateTitle: (_context, { signal }) => new Promise(resolve => {
    signal.addEventListener('abort', () => resolve('取消以后的标题'), { once: true });
  }) });
  const jobs = createSessionTitles(running.dependencies);
  jobs.observe([terminal]);
  await nextTick();
  jobs.close();
  await nextTick();
  assert.equal(running.generated.length, 1);
  assert.deepEqual(running.published, []);
});

test('a renamed category is kept even when fresh project evidence becomes available', async () => {
  const terminal = fixtureTerminal('t1');
  Object.assign(terminal.labels, {
    'supera.title': '选择目录', 'supera.category': '自动分类', 'supera.categoryEvidence': fingerprint('选择目录'),
    'supera.manualCategory': '我的工作区',
  });
  const state = fixtures([terminal], {
    readProject: async () => ({ name: 'Another project' }), generateCategory: assert.fail,
  });
  const jobs = createSessionTitles(state.dependencies);
  jobs.observe([terminal]);
  await nextTick();
  assert.equal(state.current.get('t1').labels['supera.manualCategory'], '我的工作区');
  jobs.close();
});
