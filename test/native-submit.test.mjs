import assert from 'node:assert/strict';
import { test } from 'node:test';
import { canSubmitClaude, hasEmptyClaudePrompt } from '../native-submit.mjs';

const terminal = {
  state: 'live',
  labels: { 'supera.harness': 'claude' },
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
