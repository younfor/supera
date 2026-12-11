import assert from 'node:assert/strict';
import { test } from 'node:test';
import { canSubmitClaude, hasEmptyClaudePrompt } from '../native-submit.mjs';
import { deliverNative } from '../server.mjs';

const terminal = {
  address: 't2',
  state: 'live',
  labels: { 'supera.harness': 'claude', 'supera.owner': 'native' },
  foreground: { name: 'claude.exe' },
  status: { app: 'claude-code', state: 'idle' },
  cols: 113,
};
const ruler = '─'.repeat(terminal.cols);
const footer = '⏵⏵ bypass permissions on (shift+tab to cycle)';
const clipboardHint = 'Image in clipboard · ctrl+v to paste';

function screen(lines) {
  return { complete: true, how: 'screen', text: lines.join('\n') };
}

test('native submit accepts an idle Claude process and an ordinary single-line message', () => {
  assert.equal(canSubmitClaude(terminal, '  帮我看一下文档  '), true);
  assert.equal(canSubmitClaude({ ...terminal, foreground: { name: 'claude' } }, 'Summarize this URL: https://example.com'), true);
});

test('native submit omits commands, control characters, and anything other than a verified idle Claude process', () => {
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

test('a busy, completed, or blocked Claude turn keeps the draft without a native request', async () => {
  const query = () => assert.fail('unexpected native request');
  for (const [state, message] of [
    ['working', 'Claude 正在处理上一条消息。原文已保留。'],
    ['done', 'Claude 尚未报告可直发的空闲状态。原文已保留。'],
    ['blocked', '目标终端在等待确认。原文已保留。'],
  ]) {
    const current = { ...terminal, status: { ...terminal.status, state } };
    assert.deepEqual(await deliverNative(current, '咋样了', query, new Set()), { delivery: 'draft', message });
  }
});

test('native delivery identifies an unverified input frame and changes during the readiness check', async () => {
  const frame = screen([ruler, '❯', ruler, footer]);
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
  const frame = screen([ruler, '❯', ruler, footer]);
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
    terminal: terminal.address, text: '  原样保留  ', if: 'idle', force: false, wait: false,
  }];
  assert.deepEqual(await deliverNative(terminal, '  原样保留  ', query, pending), { delivery: 'sent' });
  assert.deepEqual(calls, [guardedSend]);
  assert.equal(pending.size, 0);
  await assert.rejects(deliverNative(terminal, '  原样保留  ', query, pending), {
    status: 502,
    message: /Claude 未确认投递结果/,
  });
  assert.deepEqual(calls, [guardedSend, guardedSend]);
  assert.equal(pending.size, 0);
});
