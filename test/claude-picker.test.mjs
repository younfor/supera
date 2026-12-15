import assert from 'node:assert/strict';
import { mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { chooseClaudeModel, claudeModelDisplay, claudePickerReceipt, readClaudeChoices } from '../src/native/claude-picker.mjs';

const cols = 104;
const rule = '─'.repeat(cols);
const option = { id: 'demo/vendor/alpha-2[1m]', label: 'Alpha 2 · Test' };
const screen = (...lines) => ({ complete: true, how: 'screen', text: lines.join('\n') });
const receipt = '∷ Model set to ' + option.id + ' for this session only';
const prompt = [rule, '❯', rule, '  ⏵⏵ auto mode on (shift+tab to cycle) · ← for agents'];
const menu = (query, footer, label = option.label) => screen(rule, '  Select model', '',
  '  ⌕ ' + query, '', '  ❯ 1.  ' + label + '    Description', '', '  ' + footer);
const initial = menu('Search models…', '↓ to navigate · enter to save · esc to cancel', 'First');
const filtered = menu(option.id, '↓ to navigate · esc to clear');
const sessionOnly = 's to use this session only · / to search · enter to save · esc to cancel';
const focused = menu(option.id, sessionOnly, option.label + ' ✔');
const confirmed = screen(receipt, '', '● high · /effort', ...prompt);

test('Claude shows a unique context-window alias without changing the model or provider', () => {
  const id = 'remote/claude/claude-opus-5-5';
  const windowed = { id: id + '[1m]', label: 'Claude Opus 5.5 · Claude Code', magpie: true };
  const plain = { id, label: 'Opus standard' };
  assert.deepEqual(claudeModelDisplay(id, [windowed]), { id: windowed.id, label: windowed.label });
  assert.deepEqual(claudeModelDisplay(id, [windowed, plain]), plain);
  assert.deepEqual(claudeModelDisplay(windowed.id, [plain]), plain);
  assert.equal(claudeModelDisplay(id, [{ ...windowed, id: id + '[1M]' }, windowed]), undefined);
  assert.equal(claudeModelDisplay(id, [{ ...windowed, id: 'other/claude/claude-opus-5-5[1m]' }]), undefined);
  assert.equal(claudeModelDisplay(id, []), undefined);
  assert.equal(claudeModelDisplay('bad key', [plain]), undefined);
});

test('Claude catalog exposes only unambiguous labels and safe model IDs from local settings', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'supera-picker-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  assert.deepEqual(await readClaudeChoices(dir), []);
  const options = [
    { model: option.id, label: option.label, description: 'do not expose' },
    { model: 'a', label: 'dupe' }, { model: 'b', label: 'dupe' },
    { model: 'repeat' }, { model: 'repeat', label: 'repeat2' },
    { model: 'bad\nkey' }, { model: 'sk-private' }, { model: '/command' },
    { model: 'safe', label: 'bad\rlabel' }, { model: 'beta' },
    { model: 'vendor/one', label: 'One · ChatGPT', description: 'via Magpie' },
    { model: 'two', description: 'Not via Magpie' },
  ];
  await writeFile(join(dir, 'settings.json'), JSON.stringify({ env: { secret: 'private' }, modelPicker: { options } }));
  assert.deepEqual(await readClaudeChoices(dir), [option, { id: 'beta', label: 'beta' },
    { id: 'vendor/one', label: 'One · ChatGPT', magpie: true }, { id: 'two', label: 'two' }]);
  const other = await mkdtemp(join(tmpdir(), 'supera-picker-link-'));
  t.after(() => rm(other, { recursive: true, force: true }));
  await symlink(join(dir, 'settings.json'), join(other, 'settings.json'));
  assert.deepEqual(await readClaudeChoices(other), []);
});

async function run(screens, target = option) {
  const sent = [];
  const ok = await chooseClaudeModel({ option: target, cols, timeout: 0,
    read: async () => screens.shift(), keys: async keys => sent.push(keys) });
  return { sent, ok };
}

test('uses session-only key after verifying search and selection, never Enter', async () => {
  assert.deepEqual(await run([initial, filtered, focused, confirmed]),
    { ok: true, sent: [['alt+p'], [...option.id], ['down'], ['s']] });
  assert.equal(claudePickerReceipt(confirmed, cols), option.id);
  assert.equal(claudePickerReceipt(screen(receipt, ...prompt, '     ● high · /effort'), cols), option.id);
  assert.equal(claudePickerReceipt(screen(receipt, ...prompt, 'unknown footer'), cols), null);
  assert.equal(claudePickerReceipt(screen(receipt, 'more output', ...prompt), cols), null);
  assert.equal(claudePickerReceipt(screen(receipt, '❯'), cols), null);
  assert.equal(claudePickerReceipt(screen('∷ Model set to other', ...prompt), cols), null);
});

test('stops on unrecognized, stale, mismatched and default-only menus', async () => {
  assert.deepEqual(await run([], { ...option, id: 'test\r' }), { ok: false, sent: [] });
  for (const [screens, expected] of [
    [[screen('Select model', '⌕ Search models…')], 1],
    [[{ ...initial, complete: false }], 1],
    [[confirmed], 1],
    [[initial, menu('different', '↓ to navigate · esc to clear')], 2],
    [[initial, menu(option.id, '↓ to navigate · esc to clear', option.label + ' extra')], 2],
    [[initial, filtered, menu(option.id, 'enter to save · esc to cancel')], 3],
    [[initial, filtered, menu(option.id, sessionOnly, 'Wrong')], 3],
    [[initial, filtered, focused, screen(receipt.replace(option.id, 'other'), ...prompt)], 4],
  ]) {
    const result = await run(screens);
    assert.equal(result.ok, false);
    assert.equal(result.sent.length, expected);
  }
});
