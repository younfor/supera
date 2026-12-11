import assert from 'node:assert/strict';
import { test } from 'node:test';
import { setImmediate as nextTick } from 'node:timers/promises';
import { claudeRecap, createSessionTitles } from '../session-titles.mjs';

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

function fixtures(terminals, { screen = nativeScreen, generateTitle = async () => '检查会话环境', canGenerateTitle = true } = {}) {
  const current = new Map(terminals.map(terminal => [terminal.address, structuredClone(terminal)]));
  const calls = [];
  const generated = [];
  const published = [];
  let document = { value: null, version: 0 };
  const dependencies = {
    router: {
      canGenerateTitle,
      async generateTitle(context, options) {
        generated.push(context);
        return generateTitle(context, options);
      },
    },
    defaultTitle,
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
          return screen;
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
  return { dependencies, current, calls, generated, published };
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
  assert.deepEqual(state.published, [{ terminal: 't2', labels: { 'supera.title': '检查会话环境', 'supera.titleSource': 'generated' } }]);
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
  const legacyNamed = fixtureTerminal('t6', 'codex', { title: '修复工作区 | supera' });
  legacyNamed.labels['supera.title'] = '我的标题';
  const ended = fixtureTerminal('t1', 'codex', { title: '旧会话', state: 'finished' });
  const state = fixtures([pi, claude, named, legacyNamed, ended]);
  const jobs = createSessionTitles(state.dependencies);
  jobs.observe([pi, claude, named, legacyNamed, ended]);
  await nextTick();
  assert.deepEqual(state.calls, []);
  assert.deepEqual(state.generated, []);
  jobs.close();
});

test('the shared lease prevents competing jobs and the write rechecks for manual changes', async () => {
  const terminal = fixtureTerminal('t6', 'codex', { title: '修复选择器 | supera' });
  const result = Promise.withResolvers();
  const state = fixtures([terminal], { generateTitle: () => result.promise });
  const first = createSessionTitles(state.dependencies);
  const second = createSessionTitles(state.dependencies);
  first.observe([terminal]);
  second.observe([terminal]);
  await nextTick();
  assert.deepEqual(state.generated, ['修复选择器']);
  state.current.get('t6').labels['supera.title'] = '我手填的标题';
  state.current.get('t6').labels['supera.titleSource'] = 'manual';
  result.resolve('自动标题');
  await nextTick();
  assert.deepEqual(state.published, []);
  assert.equal(state.current.get('t6').labels['supera.title'], '我手填的标题');
  const writes = state.calls.filter(call => call.method === 'doc.set');
  assert.equal(writes[0].params.name, 'supera-title-worker');
  assert.deepEqual(Object.keys(writes[0].params.value), ['until']);
  assert.equal(writes.at(-1).params.value, null);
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
