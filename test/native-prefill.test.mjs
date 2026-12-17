import assert from 'node:assert/strict';
import { test } from 'node:test';
import { canPrefillClaude, readClaudePrefillPrompt } from '../src/native/native-submit.mjs';

const terminal = {
  state: 'live',
  labels: { 'supera.harness': 'claude' },
  pid: 200,
  foreground: { name: 'claude.exe', pid: 200 },
  status: { app: 'claude-code', state: 'done' },
  cols: 136,
};
const ruler = '─'.repeat(terminal.cols);
const manual = '⏸ manual mode on · ? for shortcuts · ← for agents';
const plan = '⏸ plan mode on (shift+tab to cycle) · ← for agents';
const bypass = '⏵⏵ bypass permissions on (shift+tab to cycle)';
const clipboard = 'Image in clipboard · ctrl+v to paste';

function screen(lines) {
  return { how: 'screen', complete: true, text: lines.join('\n') };
}

test('prefill only applies to a completed Claude process in the terminal foreground', () => {
  assert.equal(canPrefillClaude(terminal, '  进展怎么样？'), true);
  assert.equal(canPrefillClaude({ ...terminal, foreground: { name: 'claude', pid: 200 } }, 'Any news?'), true);
  for (const update of [
    { state: 'finished' },
    { labels: { 'supera.harness': 'shell' } },
    { status: { app: 'claude-code', state: 'working' } },
    { status: { app: 'claude-code', state: 'blocked' } },
    { status: { app: 'claude-code', state: 'idle' } },
    { status: { app: 'another-program', state: 'done' } },
    { pid: 201 },
    { pid: '200' },
    { foreground: { ...terminal.foreground, name: 'sh' } },
    { foreground: null },
  ]) {
    const current = { ...terminal, ...update };
    assert.equal(canPrefillClaude(current, '继续'), false);
    assert.equal(readClaudePrefillPrompt(current, screen([ruler, '❯', ruler, manual])), null);
  }
});

test('prefill rejects commands, hidden characters and sentences without a verifiable single-line echo', () => {
  for (const input of ['', '  ', ' /model', ' !pwd', 'first\nsecond', 'look\rnow', 'a\tb', '\x1b[201~',
    'next\u2028line', 'more\u0085text', 'trailing ', 'bi\u202edirectional', '\ud800', '••••',
    '[Pasted text #1 +4 lines]', '[Image #1]', 'Press up to edit queued messages',
    'x'.repeat(terminal.cols - 3), '长'.repeat(terminal.cols / 2)]) {
    assert.equal(canPrefillClaude(terminal, input), false, JSON.stringify(input));
  }
  assert.equal(canPrefillClaude(terminal, 'x'.repeat(terminal.cols - 4)), true);
  assert.equal(canPrefillClaude(terminal, '长'.repeat((terminal.cols - 4) / 2)), true);
});

test('prefill recognizes a complete empty Claude prompt in manual, plan and bypass mode', () => {
  for (const footer of [manual, plan, bypass, '? for shortcuts',
    '⏵ accept edits on (shift+tab to cycle)', '⏵⏵ auto mode on (shift+tab to cycle)',
    bypass + '                    ' + clipboard, manual + '                    ' + clipboard,
    bypass + '                    git status and session metadata']) {
    const fullScreen = screen(['Earlier output', '', ruler, '❯', ruler, '  ' + footer, '', '  ']);
    assert.equal(readClaudePrefillPrompt(terminal, fullScreen), '', footer);
  }
});

test('done prefill recognizes counted agents without masking a draft or an unknown hint', () => {
  const prompt = (footer, line = '❯') => readClaudePrefillPrompt(terminal, screen([ruler, line, ruler, footer]));
  const single = '  ⏵⏵ bypass permissions on (shift+tab to cycle) · ← 1 agent';
  assert.equal(prompt(single), '');
  assert.equal(prompt(single, '❯ draft'), 'draft');
  assert.equal(prompt(single + '    ' + clipboard), '');
  assert.equal(prompt(single + '    new task? /clear to save 180.5k tokens'), '');
  assert.equal(prompt('⏸ manual mode on · ? for shortcuts · ← 2 agents'), '');
  assert.equal(prompt('? for shortcuts · ← 12 agents    ◐ medium · /effort'), '');
  for (const hint of ['0 agents', '02 agents', '1 agents', '2 agent', '10 agent', '1 agent · unknown',
    '2 agents  unknown', '1 agent · ← for agents']) {
    assert.equal(prompt(bypass + ' · ← ' + hint), null, hint);
  }
});

test('prefill reads the exact visible single-line draft, preserving leading spaces', () => {
  for (const input of ['你画得咋样了？', 'ASCII: https://example.com/计划 <3', '  keep my first spaces', 'wide draft' + 'X'.repeat(120)]) {
    assert.equal(readClaudePrefillPrompt(terminal, screen([ruler, '❯ ' + input, ruler, plan])), input);
    assert.equal(readClaudePrefillPrompt(terminal, screen([ruler, '❯\u00a0' + input, ruler, manual])), input);
  }
});

test('prefill ignores unverified frames, approval dialogs, wrapped drafts and display placeholders', () => {
  for (const lines of [
    [ruler.slice(1), '❯', ruler.slice(1), manual],
    [ruler, '❯', ruler.slice(1), manual],
    [ruler, '❯', ruler, manual + ' · esc to interrupt'],
    [ruler, '❯', ruler, manual + ' Unknown status'],
    [ruler, '❯', ruler, manual + '    \x1b[2m' + clipboard],
    [ruler, '❯', ruler, manual, 'Allow this command? 1. Yes'],
    [ruler, '❯', '', ruler, manual],
    [ruler, '❯', '  other line', ruler, manual],
    [ruler, '❯ ' + 'X'.repeat(terminal.cols - 2), '  wrapped', ruler, manual],
    [ruler, '❯ [Pasted text #1 +4 lines]', ruler, manual],
    [ruler, '❯ ••••', ruler, manual],
    ['❯', manual],
  ]) {
    assert.equal(readClaudePrefillPrompt(terminal, screen(lines)), null, JSON.stringify(lines.slice(1, 3)));
  }
  const frame = screen([ruler, '❯', ruler, manual]);
  assert.equal(readClaudePrefillPrompt(terminal, { ...frame, complete: false }), null);
  assert.equal(readClaudePrefillPrompt(terminal, { ...frame, how: 'history' }), null);
  assert.equal(readClaudePrefillPrompt({ ...terminal, cols: String(terminal.cols) }, frame), null);
});
