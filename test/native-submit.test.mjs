import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { test } from 'node:test';
import { WebSocket } from 'ws';
import { canSubmitClaude, hasEmptyClaudePrompt, readClaudePrefillPrompt } from '../src/native/native-submit.mjs';
import { deliverNative, prefillNativeClaude, relayTerminal } from '../server.mjs';

const terminal = {
  address: 't2',
  state: 'live',
  labels: { 'supera.harness': 'claude', 'supera.owner': 'native' },
  pid: 64,
  foreground: { name: 'claude.exe', pid: 64 },
  status: { app: 'claude-code', state: 'idle' },
  cols: 113,
  rows: 32,
};
const workingTerminal = { ...terminal, status: { ...terminal.status, state: 'working' } };
const ruler = '─'.repeat(terminal.cols);
const footer = '⏵⏵ bypass permissions on (shift+tab to cycle)';
const agentFooter = '  ⏵⏵ bypass permissions on (shift+tab to cycle) · ← 1 agent';
const clipboardHint = 'Image in clipboard · ctrl+v to paste';

function screen(lines) {
  return { complete: true, how: 'screen', text: lines.join('\n') };
}

test('native submit accepts a Claude process that is idle or working and an ordinary single-line message', () => {
  assert.equal(canSubmitClaude(terminal, '  帮我看一下文档  '), true);
  assert.equal(canSubmitClaude(workingTerminal, '  进展怎么样？  '), true);
  assert.equal(canSubmitClaude({ ...terminal, foreground: { name: 'claude' } }, 'Summarize this URL: https://example.com'), true);
});

test('native submit omits commands, control characters, and processes without a supported Claude state', () => {
  for (const input of ['', '  ', '  /help', ' !pwd', 'line\nline', 'line\rline', 'tab\tinput', '\x1b[201~', '\x85', 'line\u2028line']) {
    assert.equal(canSubmitClaude(terminal, input), false, JSON.stringify(input));
  }
  for (const update of [
    { state: 'finished' },
    { labels: { 'supera.harness': 'shell' } },
    { status: { app: 'claude-code', state: 'blocked' } },
    { status: { app: 'claude-code', state: 'done' } },
    { status: { app: 'another-program', state: 'idle' } },
    { foreground: { name: 'bash' } },
    { foreground: null },
  ]) {
    assert.equal(canSubmitClaude({ ...terminal, ...update }, '请看一下'), false);
  }
});

test('empty Claude prompt matches the consecutive framed input and an exact trusted footer', () => {
  for (const mode of [footer, '⏵ accept edits on (shift+tab to cycle)', '⏵⏵ plan mode on (shift+tab to cycle)',
    '⏵⏵ auto mode on (shift+tab to cycle)', '? for shortcuts', `${footer}      ${clipboardHint}`]) {
    assert.equal(hasEmptyClaudePrompt(terminal, screen(['Earlier output', '', ruler, '  ❯  ', ruler, '  ' + mode, '', '  '])), true, mode);
  }
});

test('idle Claude accepts agent counts only in the agent hint before optional effort', () => {
  const effort = '    ◐ medium · /effort';
  for (const hint of [agentFooter, footer + ' · ← 2 agents', footer + ' · ← 10 agents' + effort,
    footer + ' · ← for agents', footer + ' · ← for agents' + effort, footer + effort]) {
    assert.equal(hasEmptyClaudePrompt(terminal, screen([ruler, '❯\u00a0', ruler, hint])), true, hint);
  }
  for (const hint of ['0 agents', '01 agent', '02 agents', '-1 agent', '1 agents', '2 agent', '12 agent',
    '1.5 agents', '1 agent · unknown', '2 agents  unknown', '1 agent' + effort + ' extra']) {
    assert.equal(hasEmptyClaudePrompt(terminal, screen([ruler, '❯', ruler, footer + ' · ← ' + hint])), false, hint);
  }
  for (const hint of [footer + ' · 1 agent', footer + effort + ' · ← 1 agent', agentFooter + ' · esc to interrupt',
    agentFooter + '    ' + clipboardHint]) {
    assert.equal(hasEmptyClaudePrompt(terminal, screen([ruler, '❯', ruler, hint])), false, hint);
  }
  for (const state of ['working', 'blocked', 'done']) {
    const current = { ...terminal, status: { ...terminal.status, state } };
    assert.equal(hasEmptyClaudePrompt(current, screen([ruler, '❯', ruler, agentFooter])), false, state);
  }
  assert.equal(hasEmptyClaudePrompt(terminal, screen([ruler, '❯ draft', ruler, agentFooter])), false);
});

test('the Claude token-saving hint is recognized only in the right-hand status column', () => {
  const hint = 'new task? /clear to save 180.5k tokens';
  for (const [target, left] of [[terminal, footer], [terminal, agentFooter],
    [workingTerminal, footer + ' · esc to interrupt · ← 2 agents']]) {
    const prompt = (status, editor = '❯') => hasEmptyClaudePrompt(target, screen([ruler, editor, ruler, status]));
    for (const amount of ['950', '42k', '180.5k', '1.2M']) {
      assert.ok(prompt(left + '    ' + hint.replace('180.5k', amount)));
    }
    assert.equal(prompt(left + '    ' + hint, '❯ ' + hint), false);
    assert.equal(prompt(left + '    ' + hint + ' · confirm'), false);
    assert.equal(prompt(left + '    ' + hint.replace('/clear', '/login')), false);
    assert.equal(prompt(left + ' · ' + hint), false);
  }
});

test('existing drafts, approval screens, and incomplete or mismatched frames remain unconfirmed', () => {
  for (const lines of [
    [ruler, '❯ draft', ruler, footer],
    [ruler, '❯', 'second draft line', ruler, footer],
    [ruler, '❯', '', ruler, footer],
    [ruler, '❯', ruler, 'Allow this command?'],
    [ruler, '❯', ruler, footer, '1. Yes'],
    [ruler, '❯ draft', ruler, `${footer}      ${clipboardHint}`],
    [ruler, '❯', ruler, `${footer}      ${clipboardHint} other text`],
    [ruler, '❯', ruler, clipboardHint],
    [ruler, '❯', ruler.slice(1), footer],
    [ruler.slice(1), '❯', ruler.slice(1), footer],
    [ruler, '❯', ruler, footer + ' other text'],
    ['❯', footer],
  ]) {
    assert.equal(hasEmptyClaudePrompt(terminal, screen(lines)), false);
  }
  const frame = screen([ruler, '❯', ruler, footer]);
  assert.equal(hasEmptyClaudePrompt(terminal, { ...frame, complete: false }), false);
  assert.equal(hasEmptyClaudePrompt(terminal, { ...frame, how: 'history' }), false);
  assert.equal(hasEmptyClaudePrompt({ ...terminal, cols: String(terminal.cols) }, frame), false);
});

test('an empty working prompt can have busy hints and a complete Claude task panel', () => {
  const busyFooter = footer + ' · esc to interrupt';
  const panelFooter = busyFooter + ' · ↓ to manage';
  const panel = ['', '  ⏺ main', '  ◯ first task', '  ◯ second task'];
  for (const lines of [
    [ruler, '❯', ruler, footer],
    [ruler, '❯', ruler, busyFooter],
    [ruler, '❯', ruler, panelFooter, ...panel],
    [ruler, '❯', ruler, footer + ' · ↓ to manage', ...panel],
    [ruler, '❯', ruler, footer + ' · /tasks to see subagents · esc to interrupt · ↓ to manage', ...panel],
  ]) {
    assert.equal(hasEmptyClaudePrompt(workingTerminal, screen(lines)), true);
  }
  for (const lines of [
    [ruler, '❯ Press up to edit queued messages', ruler, busyFooter],
    [ruler, '❯ a draft', ruler, panelFooter, ...panel],
    [ruler, '❯', ruler, panelFooter, ...panel, 'Allow this command?'],
    [ruler, '❯', ruler, panelFooter, ...panel.slice(0, 1), '  ⏺ other', ...panel.slice(2)],
    [ruler, '❯', ruler, busyFooter, ...panel],
    [ruler, '❯', ruler, panelFooter, ...panel.slice(1)],
    [ruler, '❯', ruler, busyFooter + ' · unknown'],
  ]) {
    assert.equal(hasEmptyClaudePrompt(workingTerminal, screen(lines)), false);
  }
  assert.equal(hasEmptyClaudePrompt(terminal, screen([ruler, '❯', ruler, busyFooter])), false);
});

test('Claude shell and agent counts identify a compact working footer only with an intact editor', () => {
  const compact = '  ⏵⏵ bypass permissions on · 1 shell · ← 1 agent · ↓ to manage';
  const busy = compact.replace(' · ←', ' · esc to interrupt · ←');
  const frame = (hint, row = '❯\u00a0') => screen([ruler, row, ruler, hint]);
  for (const hint of [compact, busy, busy.replace('1 shell', '12 shells').replace('1 agent', '2 agents')]) {
    assert.equal(hasEmptyClaudePrompt(workingTerminal, frame(hint)), true);
    for (const status of hint === compact ? ['blocked'] : ['idle', 'done', 'blocked']) {
      assert.equal(hasEmptyClaudePrompt({ ...terminal, status: { ...terminal.status, state: status } }, frame(hint)), false);
    }
    for (const row of ['❯ draft', '❯ [Image #1]', '❯ Press up to edit queued messages', '❯\n  second line']) {
      assert.equal(hasEmptyClaudePrompt(workingTerminal, frame(hint, row)), false);
    }
  }
  for (const count of ['0 shells', '01 shell', '1 shells', '2 shell', '1 shell · 2 shells']) {
    assert.equal(hasEmptyClaudePrompt(workingTerminal, frame(compact.replace('1 shell', count))), false);
  }
  for (const invalid of [frame(busy + ' · Allow?'), frame(compact.replace(' · ↓ to manage', '')),
    frame(busy.replace(' · 1 shell', '')), frame(busy.replace('← 1 agent', '← 0 agents')),
    frame(compact + '\nApprove?'), { ...frame(busy), complete: false }, { ...frame(compact), how: 'history' }]) {
    assert.equal(hasEmptyClaudePrompt(workingTerminal, invalid), false);
  }
});

test('Claude keeps the shell footer after a turn and may show an auto-compact percentage', () => {
  const done = { ...terminal, status: { ...terminal.status, state: 'done' } };
  const shell = '⏵⏵ bypass permissions on · 1 shell · ← 1 agent · ↓ to manage';
  const frame = (hint, input = '') => screen([ruler, '❯\u00a0' + input, ruler, hint]);
  for (const right of ['', '    5% until auto-compact', '    10% until auto-compact']) {
    assert.equal(hasEmptyClaudePrompt(terminal, frame(shell + right)), true);
    assert.equal(readClaudePrefillPrompt(done, frame(shell + right)), '');
    assert.equal(readClaudePrefillPrompt(done, frame(shell + right, 'draft')), 'draft');
  }
  for (const invalid of ['  101% until auto-compact', '  05% until auto-compact', '  5% until auto-compact  Proceed?',
    '  5% until auto-compact ' + clipboardHint, '  unknown', ' · esc to interrupt']) {
    assert.equal(readClaudePrefillPrompt(done, frame(shell + invalid)), null);
    assert.equal(hasEmptyClaudePrompt(terminal, frame(shell + invalid)), false);
  }
});

test('busy Claude accepts a collapsed subagent panel only under a verified composer', () => {
  const tasks = ['', '  ⏺ main', ...Array.from({ length: 5 }, (_, i) => '  ◯ task ' + i)];
  const active = footer + ' · /tasks to see subagents · esc to interrupt · ← 1 agent · ↓ to manage';
  const frame = (tail, hint = active, line = '❯') => screen([ruler, line, ruler, hint, ...tail]);
  const panel = [...tasks, '  ↓ 9 more'];
  for (const ending of ['  ↓ 1 more', '  ↓ 9 more', '  ↓ 10 more  ']) {
    for (const hint of [active, agentFooter + ' · ↓ to manage']) {
      assert.equal(hasEmptyClaudePrompt(workingTerminal, frame([...tasks, ending], hint)), true);
    }
  }
  for (const invalid of [
    frame(panel, active, '❯ untouched draft'), frame(panel, active, '❯ Press up to edit queued messages'),
    frame(panel, footer), frame(panel, agentFooter), frame(['', '  ⏺ main', '  ↓ 9 more']),
    frame([...tasks, '  ↓ 0 more']), frame([...tasks, '  ↓ 9 more · confirm?']),
    frame([...panel, 'Approve?']), frame(['', '  ⏺ other', ...panel.slice(2)]),
    frame(['  ↓ 9 more']), frame([...tasks, '  ↓ 10 more', '  ↓ 2 more']),
    { ...frame(panel), complete: false },
  ]) assert.equal(hasEmptyClaudePrompt(workingTerminal, invalid), false);
  assert.equal(hasEmptyClaudePrompt(terminal, frame(panel)), false);
});

test('a completed Claude turn offers prefill while a blocked turn keeps the draft', async () => {
  const query = () => assert.fail('unexpected native request');
  const done = { ...terminal, status: { ...terminal.status, state: 'done' } };
  assert.deepEqual(await deliverNative(done, '咋样了', query, new Set()), {
    delivery: 'draft', autoFill: true, message: 'Claude 已完成上一轮，可以填入原文后按回车发送。',
  });
  assert.equal((await deliverNative(done, '/model', query, new Set())).autoFill, undefined);
  const blocked = { ...terminal, status: { ...terminal.status, state: 'blocked' } };
  assert.deepEqual(await deliverNative(blocked, '咋样了', query, new Set()), {
    delivery: 'draft', message: '目标终端在等待确认。原文已保留。',
  });
});

test('a running Claude can take another message when the native queue owns the editor hint', async () => {
  const busy = footer + ' · esc to interrupt · ← 1 agent';
  const marker = '  ⎿  Queued · ctrl+enter to send now';
  const placeholder = '❯\u00a0Press up to edit queued messages';
  const frame = (line = placeholder, before = marker, hint = busy) =>
    screen([before, '', '✻ Working… (12s)', '', ruler, line, ruler, hint]);
  const writes = [];
  const query = (method, params) => {
    if (method === 'terminal.read') return frame();
    if (method === 'terminal.get') return workingTerminal;
    writes.push([method, params]);
    return { status: 'working' };
  };
  assert.equal((await deliverNative(workingTerminal, '再核对一次', query, new Set())).queued, true);
  assert.deepEqual(writes, [['terminal.send', { terminal: 't2', text: '再核对一次', if: 'working', force: false, wait: false }]]);
  for (const invalid of [
    frame(placeholder + ' edit'), frame(placeholder, 'earlier text'), frame('❯ draft'), frame('❯ [Image #1]'),
    frame(placeholder, marker, footer), frame(placeholder, marker, busy + ' · Allow?'),
    frame(placeholder, marker + '\n' + ruler + '\n❯ draft\n' + ruler), { ...frame(), how: 'history' },
  ]) assert.equal(hasEmptyClaudePrompt(workingTerminal, invalid), false);
  assert.equal(hasEmptyClaudePrompt(terminal, frame()), false);
});

test('busy Claude recognizes native right-hand hints without hiding drafts or dialogs', () => {
  const busy = footer + ' · esc to interrupt';
  for (const hint of [' · ← for agents', ' · ← 1 agent    ◐ medium · /effort',
    '  Advisor Tool (experimental) is on and may use more tokens · /advisor']) {
    const prompt = input => screen([ruler, '❯ ' + input, ruler, busy + hint]);
    assert.equal(hasEmptyClaudePrompt(workingTerminal, prompt('')), true);
    assert.equal(hasEmptyClaudePrompt(workingTerminal, prompt('draft')), false);
    assert.equal(hasEmptyClaudePrompt(workingTerminal, { ...prompt(''), text: prompt('').text + ' Allow?' }), false);
  }
});

test('verified Claude prefill writes one bracketed paste and waits for its literal echo', async () => {
  const done = { ...terminal, status: { ...terminal.status, state: 'done' } };
  const text = '  进展怎么样？';
  let written;
  const locked = new Set();
  const check = async method => {
    if (method === 'terminal.get') return done;
    assert.equal(method, 'terminal.read');
    return screen([ruler, written ? '❯ ' + text : '❯', ruler, agentFooter]);
  };
  const result = await prefillNativeClaude(done.address, text, check, () => true, bytes => {
    assert.equal(written, undefined);
    assert.equal(locked.has(done.address), true);
    written = bytes.toString('utf8');
    return true;
  }, locked);
  assert.deepEqual(result, { status: 'filled' });
  assert.equal(written, '\x1b[200~' + text + '\x1b[201~');
  assert.equal(locked.size, 0);
});

test('Claude prefill leaves approval, an occupied prompt, or changed live input intact', async () => {
  const done = { ...terminal, status: { ...terminal.status, state: 'done' } };
  const blocked = { ...done, status: { ...done.status, state: 'blocked' } };
  const guard = async (current, prompt, ready = () => true, freshPrompt = prompt) => {
    let reads = 0;
    return prefillNativeClaude(done.address, '继续', async method => {
      if (method === 'terminal.get') return current;
      assert.equal(method, 'terminal.read');
      return screen([ruler, ++reads === 1 ? prompt : freshPrompt, ruler, footer]);
    }, ready, () => assert.fail('unexpected write'), new Set());
  };
  assert.equal((await guard(blocked, '❯')).status, 'draft');
  assert.equal((await guard(done, '❯ 已有草稿')).status, 'draft');
  assert.equal((await guard(done, '❯', () => true, '❯ 另一个终端输入')).status, 'draft');
  let readyChecks = 0;
  assert.equal((await guard(done, '❯', () => ++readyChecks === 1)).status, 'draft');
});

test('an uncertain Claude write retains the browser draft', async () => {
  const done = { ...terminal, status: { ...terminal.status, state: 'done' } };
  const locked = new Set();
  const result = await prefillNativeClaude(done.address, '继续', async method => {
    if (method === 'terminal.get') return done;
    assert.equal(method, 'terminal.read');
    return screen([ruler, '❯', ruler, footer]);
  }, () => true, () => { throw new Error('transport lost'); }, locked);
  assert.equal(result.status, 'unknown');
  assert.equal(locked.size, 0);
});

test('the attached stream distinguishes a resize from newer keyboard input during prefill', async () => {
  const routeId = 'd984e046-7f0b-4373-81ed-b3f515bbfd16';
  for (const typed of [false, true]) {
    const ws = new EventEmitter();
    const attached = Promise.withResolvers();
    const result = Promise.withResolvers();
    const checked = Promise.withResolvers();
    const sent = [];
    const sizes = [];
    const stream = {
      send(bytes) { sent.push(bytes.toString()); },
      resize(cols, rows) { sizes.push([cols, rows]); },
      close() {},
    };
    ws.readyState = WebSocket.OPEN;
    ws.send = data => {
      const message = JSON.parse(data);
      if (message.status === 'attached') attached.resolve();
      if (message.type === 'route-prefill') result.resolve(message);
    };
    relayTerminal(ws, {
      async connect() {},
      async request() { return terminal; },
      async attach() { return stream; },
      close() {},
    }, terminal.address, { cols: 113, rows: 32 }, async (_, ready, write) => {
      await checked.promise;
      assert.equal(ready(), !typed);
      const wrote = write(Buffer.from('prefilled'));
      return { status: wrote ? 'filled' : 'draft' };
    });
    await attached.promise;
    ws.emit('message', JSON.stringify({ type: 'route-prefill', routeId }), false);
    ws.emit('message', JSON.stringify({ type: 'resize', cols: 113, rows: 30 }), false);
    if (typed) ws.emit('message', Buffer.from('typed'), true);
    checked.resolve();
    assert.deepEqual(await result.promise, { type: 'route-prefill', routeId, status: typed ? 'draft' : 'filled' });
    assert.deepEqual(sizes, [[113, 30]]);
    assert.deepEqual(sent, typed ? ['typed'] : ['prefilled']);
    ws.emit('close');
  }
});

test('relayTerminal coalesces initial replay chunks on the server and enforces credit for live frames', async () => {
  const ws = new EventEmitter();
  const frames = [];
  const credits = [];
  let onDataCb;
  const hydrated = Promise.withResolvers();
  const liveFrame = Promise.withResolvers();

  const stream = {
    send() {},
    resize() {},
    credit(bytes) {
      credits.push(bytes);
      // Simulate herdr-core pushing the second replay chunk only after the first is credited.
      if (credits.length === 1) onDataCb(Buffer.from('chunk-2-'));
      if (credits.length === 2) onDataCb(Buffer.from('chunk-3'));
    },
    close() {},
  };

  ws.readyState = WebSocket.OPEN;
  ws.send = (data, opts) => {
    if (opts?.binary) {
      frames.push({ binary: true, text: Buffer.from(data).toString('utf8') });
      if (frames.filter(f => f.binary).length === 2) liveFrame.resolve();
      return;
    }
    const message = JSON.parse(data);
    frames.push({ binary: false, message });
    if (message.type === 'status' && message.status === 'hydrated') hydrated.resolve();
  };

  relayTerminal(ws, {
    async connect() {},
    async request() { return terminal; },
    async attach(_address, opts) {
      onDataCb = opts.onData;
      // First replay chunk may fire synchronously before attach() resolves.
      onDataCb(Buffer.from('chunk-1-'));
      return stream;
    },
    close() {},
  }, terminal.address, { cols: 113, rows: 32 }, null);

  await hydrated.promise;

  // All three replay chunks were pre-credited locally and delivered in a single binary frame before 'hydrated'.
  assert.deepEqual(credits, [8, 8, 7]);
  assert.deepEqual(frames, [
    { binary: false, message: { type: 'status', status: 'attached', replayCoalesced: true } },
    { binary: true, text: 'chunk-1-chunk-2-chunk-3' },
    { binary: false, message: { type: 'status', status: 'hydrated' } },
  ]);

  // Live frames after hydration stream immediately and wait for client credit.
  onDataCb(Buffer.from('live!'));
  await liveFrame.promise;
  assert.equal(frames[frames.length - 1].text, 'live!');
  assert.deepEqual(credits, [8, 8, 7]);
  ws.emit('message', JSON.stringify({ type: 'credit', bytes: 5 }), false);
  assert.deepEqual(credits, [8, 8, 7, 5]);
  ws.emit('close');
});

test('Claude prefill verifies the latest prompt after the terminal is resized', async () => {
  const done = { ...terminal, status: { ...terminal.status, state: 'done' } };
  const resized = { ...done, cols: 120, rows: 30 };
  const resizedRule = '─'.repeat(resized.cols);
  let gets = 0;
  let writes = 0;
  const text = '还在吗？';
  const result = await prefillNativeClaude(done.address, text, async method => {
    if (method === 'terminal.get') return ++gets === 1 ? done : resized;
    assert.equal(method, 'terminal.read');
    const currentRule = gets === 1 ? ruler : resizedRule;
    return screen([currentRule, writes ? '❯ ' + text : '❯', currentRule, footer]);
  }, () => true, () => { ++writes; return true; }, new Set());
  assert.deepEqual(result, { status: 'filled' });
  assert.equal(gets, 3);
  assert.equal(writes, 1);
});

test('native delivery distinguishes a successful working-terminal write from a new turn', async () => {
  const frame = screen([ruler, '❯', ruler, footer + ' · esc to interrupt']);
  const text = '  进展怎么样？  ';
  const sent = [];
  for (const started of [false, true]) {
    const query = (method, params) => {
      if (method === 'terminal.read') return frame;
      if (method === 'terminal.get') return workingTerminal;
      sent.push([method, params]);
      return { status: 'working', started };
    };
    const pending = new Set();
    assert.deepEqual(await deliverNative(workingTerminal, text, query, pending), {
      delivery: 'sent', queued: true, message: '等待 Claude 处理。',
    });
    assert.equal(pending.size, 0);
  }
  const guardedSend = ['terminal.send', {
    terminal: terminal.address, text, if: 'working', force: false, wait: false,
  }];
  assert.deepEqual(sent, [guardedSend, guardedSend]);
});

test('native delivery does not retry or report a working submission if its receipt is unclear', async () => {
  const frame = screen([ruler, '❯', ruler, footer + ' · esc to interrupt']);
  let submissions = 0;
  const query = method => {
    if (method === 'terminal.read') return frame;
    if (method === 'terminal.get') return workingTerminal;
    submissions++;
    return { started: true };
  };
  const pending = new Set();
  await assert.rejects(deliverNative(workingTerminal, '继续', query, pending), {
    status: 502,
    message: /Claude 未确认投递结果/,
  });
  assert.equal(submissions, 1);
  assert.equal(pending.size, 0);
});

test('native delivery keeps a working Claude draft when the current prompt or state is unsafe', async () => {
  const busyFooter = footer + ' · esc to interrupt';
  const text = '继续';
  for (const [frame, current, message] of [
    [screen([ruler, '❯ 已有草稿', ruler, busyFooter]), workingTerminal, '未确认 Claude 输入框为空。原文已保留。'],
    [screen([ruler, '❯', ruler, busyFooter]), terminal, '目标终端状态已变化。原文已保留。'],
    [screen([ruler, '❯', ruler, busyFooter]), { ...workingTerminal, rows: 26 }, '目标终端状态已变化。原文已保留。'],
    [screen([ruler, '❯', ruler, busyFooter]), { ...workingTerminal, labels: { ...workingTerminal.labels, 'supera.archive': 'workspace' } }, '目标终端状态已变化。原文已保留。'],
    [screen([ruler, '❯', ruler, busyFooter]), { ...terminal, status: { ...terminal.status, state: 'blocked' } }, '目标终端在等待确认。原文已保留。'],
  ]) {
    const query = method => {
      if (method === 'terminal.read') return frame;
      if (method === 'terminal.get') return current;
      assert.fail('unexpected native submission');
    };
    assert.deepEqual(await deliverNative(workingTerminal, text, query, new Set()), { delivery: 'draft', message });
  }
});

test('native delivery identifies an unverified input frame and changes during the readiness check', async () => {
  const frame = screen([ruler, '❯', ruler, agentFooter]);
  const calls = [];
  const query = method => {
    calls.push(method);
    if (method === 'terminal.read') return frame;
    return { ...terminal, turn: 7 };
  };
  const pending = new Set();
  const unverified = await deliverNative(terminal, '你好', () => screen([ruler, '❯ 已有草稿', ruler, footer]), pending);
  assert.deepEqual(unverified, { delivery: 'draft', message: '未确认 Claude 输入框为空。原文已保留。' });
  const changed = await deliverNative(terminal, '你好', query, pending);
  assert.deepEqual(changed, { delivery: 'draft', message: '目标终端状态已变化。原文已保留。' });
  assert.deepEqual(calls, ['terminal.read', 'terminal.get']);
  assert.equal(pending.size, 0);
});

test('verified native submission keeps the idle guard and distinguishes an unknown receipt', async () => {
  const frame = screen([ruler, '❯', ruler, agentFooter]);
  const text = '  看图 @/fixture/screenshot.png  ';
  const calls = [];
  const query = (method, params) => {
    if (method === 'terminal.read') return frame;
    if (method === 'terminal.get') return terminal;
    calls.push([method, params]);
    if (calls.length === 1) return { started: true };
    throw new Error('connection closed before receipt');
  };
  const pending = new Set();
  const guardedSend = ['terminal.send', {
    terminal: terminal.address, text, if: 'idle', force: false, wait: false,
  }];
  assert.deepEqual(await deliverNative(terminal, text, query, pending), { delivery: 'sent' });
  assert.deepEqual(calls, [guardedSend]);
  assert.equal(pending.size, 0);
  await assert.rejects(deliverNative(terminal, text, query, pending), {
    status: 502,
    message: /Claude 未确认投递结果/,
  });
  assert.deepEqual(calls, [guardedSend, guardedSend]);
  assert.equal(pending.size, 0);
});

test('a working prompt recognizes the agent count after the interrupt hint without accepting an edited line', () => {
  const busy = footer + ' · esc to interrupt';
  const active = busy + ' · ← 1 agent';
  const frame = (status, line = '❯') => screen([ruler, line, ruler, status]);
  for (const hint of [active, busy + ' · ← 2 agents', busy + ' · ← 14 agents    ' + clipboardHint]) {
    assert.equal(hasEmptyClaudePrompt(workingTerminal, frame(hint)), true, hint);
    assert.equal(hasEmptyClaudePrompt(terminal, frame(hint)), false, hint);
    assert.equal(hasEmptyClaudePrompt(workingTerminal, frame(hint, '❯ 已有草稿')), false);
    assert.equal(hasEmptyClaudePrompt(workingTerminal, frame(hint, '❯ Press up to edit queued messages')), false);
  }
  for (const hint of [agentFooter, agentFooter + ' · esc to interrupt', active + ' · unknown',
    active + '    Accept?', busy + ' · ← 0 agents', busy + ' · ← 02 agents',
    busy + ' · ← 1 agents', busy + ' · ← 2 agent', busy + ' · ← 1 agent · ← 2 agents']) {
    assert.equal(hasEmptyClaudePrompt(workingTerminal, frame(hint)), false, hint);
  }
  assert.equal(hasEmptyClaudePrompt(workingTerminal, { ...frame(active), complete: false }), false);
  assert.equal(hasEmptyClaudePrompt(workingTerminal, screen([ruler, '❯', ruler, active, 'Allow this tool?'])), false);
});
