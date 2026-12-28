import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { composerPrimaryAction } from '../public/workspace.mjs';

test('composer primary action uses a single Claude-style slot across stop and send states', () => {
  assert.equal(composerPrimaryAction({ interruptible: true, mode: 'chat', text: '' }), 'stop');
  assert.equal(composerPrimaryAction({ interruptible: true, mode: 'chat', text: '   \n\t ' }), 'stop');
  assert.equal(composerPrimaryAction({ interruptible: true, mode: 'chat', text: 'follow up' }), 'send');
  assert.equal(composerPrimaryAction({ interruptible: true, mode: 'chat', imageCount: 1 }), 'send');
  assert.equal(composerPrimaryAction({ interruptible: true, mode: 'chat', composing: true }), 'send');
  assert.equal(composerPrimaryAction({ interruptible: false, mode: 'chat', text: '' }), 'send');
  assert.equal(composerPrimaryAction({ interruptible: true, mode: 'terminal', text: '' }), 'send');
  assert.equal(composerPrimaryAction({ interruptible: true, mode: 'chat', composingNew: true }), 'send');
  assert.equal(composerPrimaryAction({ interruptible: true, mode: 'chat', hasDraftSession: true }), 'send');
  assert.equal(composerPrimaryAction({ interruptible: true, mode: 'chat', handoffPending: true }), 'send');
  assert.equal(composerPrimaryAction({ interruptible: true, mode: 'chat', shell: true }), 'none');
  assert.equal(composerPrimaryAction({ interruptible: true, mode: 'chat', creating: true }), 'none');
});

test('context ring stays immediately to the left of the primary stop/send slot in DOM and styles', async () => {
  const html = await readFile(new URL('../public/index.html', import.meta.url), 'utf8');
  const css = await readFile(new URL('../public/codex-thread.css', import.meta.url), 'utf8');
  const usageIndex = html.indexOf('id="chat-usage"');
  const stopIndex = html.indexOf('id="codex-stop"');
  const sendIndex = html.indexOf('id="route-send"');
  assert.ok(usageIndex > 0 && stopIndex > usageIndex && sendIndex > stopIndex,
    'expected DOM order #chat-usage -> #codex-stop -> #route-send');
  assert.doesNotMatch(css, /\[data-chat-style="codex"\]\s+#chat-usage\s*\{\s*order:\s*-1/,
    'codex style should not push #chat-usage away from the send/stop button');
  assert.doesNotMatch(css, /#codex-stop:not\(\[hidden\]\)\s*~\s*#route-send:disabled/,
    'primary stop/send exclusivity is handled uniformly in JS');
  const styles = await readFile(new URL('../public/styles.css', import.meta.url), 'utf8');
  assert.match(styles, /--card-width:\s*clamp\(736px,\s*88cqw,\s*1280px\)/,
    'main area card width scales smoothly with container width');
  assert.match(css, /--cx-max-w:\s*var\(--card-width\)/,
    'codex/claude rich chat width follows responsive --card-width');
});
