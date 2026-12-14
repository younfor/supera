import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { hasNativeModelPrompt, readClaudeModel, readCodexChoices, readPiModel, usesNativeModelShortcut } from '../src/native/native-model.mjs';

const pid = 159;
const cwd = '/work/sample_wiki';
const sessionId = '12345678-abcd-1234-abcd-123456781234';
const anotherSessionId = '12345678-abcd-1234-abcd-123456781235';
const registry = { pid, cwd, sessionId };

async function fixture(t) {
  const claudeHome = await mkdtemp(join(tmpdir(), 'supera-test-model-'));
  t.after(() => rm(claudeHome, { recursive: true, force: true }));
  const project = join(claudeHome, 'projects', '-work-sample-wiki');
  const sessions = join(claudeHome, 'sessions');
  await Promise.all([mkdir(project, { recursive: true }), mkdir(sessions)]);
  return { claudeHome, index: join(sessions, `${pid}.json`), transcript: join(project, sessionId + '.jsonl') };
}

function assistant(model, extra) {
  return { type: 'assistant', sessionId, isSidechain: false, message: { model, content: 'Simulated private content' }, ...extra };
}

function jsonl(entries) {
  return entries.map(entry => JSON.stringify(entry)).join('\n') + '\n';
}

test('Claude model comes from the newest primary assistant record in the verified session', async t => {
  const files = await fixture(t);
  await writeFile(files.index, JSON.stringify(registry));
  await writeFile(files.transcript, jsonl([
    assistant('legacy-model'),
    assistant('minimax-cn/MiniMax-M4'),
    assistant('other-session-model', { sessionId: anotherSessionId }),
    assistant('subagent-model', { isSidechain: true }),
    assistant('<synthetic>'),
    assistant('ignored-user-model', { type: 'user' }),
  ]) + '{"partially-written":');
  assert.equal(await readClaudeModel(pid, cwd, files), 'minimax-cn/MiniMax-M4');
});

test('Claude rejects mismatched identities, invalid registry data, and a symlinked transcript', async t => {
  const files = await fixture(t);
  await writeFile(files.transcript, jsonl([assistant('valid-model')]));
  for (const bad of [{ ...registry, pid: pid + 1 }, { ...registry, cwd: '/work/other' },
    { ...registry, sessionId: '../../outside' }, { ...registry, sessionId: [sessionId] }]) {
    await writeFile(files.index, JSON.stringify(bad));
    assert.equal(await readClaudeModel(pid, cwd, files), null);
  }
  await writeFile(files.index, '{malformed');
  assert.equal(await readClaudeModel(pid, cwd, files), null);
  await writeFile(files.index, JSON.stringify({ ...registry, padding: 'x'.repeat(16 * 1024) }));
  assert.equal(await readClaudeModel(pid, cwd, files), null);
  await writeFile(files.index, JSON.stringify(registry));
  await rm(files.transcript);
  const elsewhere = join(files.claudeHome, 'unrelated.jsonl');
  await writeFile(elsewhere, jsonl([assistant('unrelated-model')]));
  await symlink(elsewhere, files.transcript);
  assert.equal(await readClaudeModel(pid, cwd, files), null);
});

test('Claude scans only a bounded transcript tail and returns null when the selected log is absent', async t => {
  const files = await fixture(t);
  assert.equal(await readClaudeModel(pid, cwd, files), null);
  await writeFile(files.index, JSON.stringify(registry));
  const prelude = jsonl([assistant('too-far-back')]) + 'x'.repeat(1024 * 1024) + '\n';
  await writeFile(files.transcript, prelude);
  assert.equal(await readClaudeModel(pid, cwd, files), null);
  await writeFile(files.transcript, prelude + jsonl([assistant('visible-model')]));
  assert.equal(await readClaudeModel(pid, cwd, files), 'visible-model');
});

test('Pi reads a model only from its complete footer shape near the bottom of the current screen', () => {
  const footer = '↑1.2k ↓352 R20k W1.2M $0.022 (sub) 5.2%/256k (auto)     (omlx) omlx/qwen4-35b-a3b • high';
  const screen = text => ({ complete: true, how: 'screen', text });
  assert.equal(readPiModel(screen('Prior output\n~\n' + footer + '\nExtension status\n\n')), 'omlx/qwen4-35b-a3b');
  assert.equal(readPiModel(screen('?/0   gpt-5.2 • thinking off')), 'gpt-5.2');
  assert.equal(readPiModel(screen('0.0%/128k   no-model')), null);
  assert.equal(readPiModel(screen('0.0%/128k   clipped-model...')), null);
  assert.equal(readPiModel(screen('0.0%/128k  silently-clipped-mode')), null);
  assert.equal(readPiModel(screen('Printed model: ' + footer)), null);
  assert.equal(readPiModel(screen(footer + '\n' + 'other output\n'.repeat(8))), null);
  assert.equal(readPiModel(screen(footer + '\n0.0%/128k   another-model')), null);
  assert.equal(readPiModel({ ...screen(footer), complete: false }), null);
  assert.equal(readPiModel({ ...screen(footer), how: 'history' }), null);
});

test('model shortcuts require the native framed prompt, even when a draft is present', () => {
  const cols = 72;
  const rule = '─'.repeat(cols);
  const screen = (...lines) => ({ complete: true, how: 'screen', text: lines.join('\n') });
  const piFooter = '0.0%/8.0k (auto)                 fixture-small';
  const claudeFooter = '⏸ plan mode on (shift+tab to cycle) · ← for agents';
  assert.equal(hasNativeModelPrompt('pi', cols, screen(rule, 'a draft', rule, '/test', piFooter)), true);
  assert.equal(hasNativeModelPrompt('pi', cols, screen('Model Name: Test', '/test', piFooter)), false);
  assert.equal(hasNativeModelPrompt('pi', cols + 1, screen(rule, '', rule, '/test', piFooter)), false);
  assert.equal(hasNativeModelPrompt('claude', cols, screen(rule, '❯ a draft', '  second line', rule, claudeFooter)), true);
  assert.equal(hasNativeModelPrompt('claude', cols, screen(rule, '❯ draft', rule, '⏸ manual mode on · ? for shortcuts · ← for agents')), true);
  assert.equal(hasNativeModelPrompt('claude', cols, screen(rule, 'Do you want to proceed?', rule, claudeFooter)), false);
  assert.equal(hasNativeModelPrompt('claude', cols, screen('Select model', 's to use this session only')), false);
});

test('a customized key does not run an unrelated native action', async t => {
  const { claudeHome: configDir } = await fixture(t);
  const keymap = join(configDir, 'keybindings.json');
  assert.equal(await usesNativeModelShortcut('claude', { configDir }), true);
  const claude = bindings => ({ bindings: [{ context: 'Chat', bindings }] });
  await writeFile(keymap, JSON.stringify(claude({ 'meta+p': 'chat:modelPicker' })));
  assert.equal(await usesNativeModelShortcut('claude', { configDir }), true);
  await writeFile(keymap, JSON.stringify(claude({ 'alt+p': 'chat:cyclePermissionMode' })));
  assert.equal(await usesNativeModelShortcut('claude', { configDir }), false);
  await writeFile(keymap, JSON.stringify(claude({ 'meta+p x': 'chat:modelPicker' })));
  assert.equal(await usesNativeModelShortcut('claude', { configDir }), false);
  await writeFile(keymap, JSON.stringify({ 'app.model.select': ['ctrl+l', 'ctrl+m'] }));
  assert.equal(await usesNativeModelShortcut('pi', { configDir }), true);
  await writeFile(keymap, JSON.stringify({ 'app.model.select': 'ctrl+m', 'app.session.new': 'ctrl+l' }));
  assert.equal(await usesNativeModelShortcut('pi', { configDir }), false);
});

test('cached Codex choices expose only unique visible IDs and omit cache metadata', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'supera-models-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const path = join(dir, 'models_cache.json');
  const visible = { slug: 'gpt-demo', visibility: 'list', description: 'private' };
  await writeFile(path, JSON.stringify({ models: [
    visible, visible, { slug: 'hidden', visibility: 'hide' }, { slug: '--arg', visibility: 'list' },
    { slug: 'https://example.invalid', visibility: 'list' }, { slug: 'vendor/sk-test', visibility: 'list' },
  ] }));
  assert.deepEqual(await readCodexChoices(dir), [{ id: 'gpt-demo', label: 'gpt-demo' }]);
  await writeFile(path, '{');
  assert.deepEqual(await readCodexChoices(dir), []);
  assert.deepEqual(await readCodexChoices('relative'), []);
});
