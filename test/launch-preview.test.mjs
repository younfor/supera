import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { runInNewContext } from 'node:vm';

test('first send renders the launch preview before a native session exists', async () => {
  const app = await readFile(new URL('../public/app.mjs', import.meta.url), 'utf8');
  const renderer = app.match(/^function renderChatStatus\(view\) \{[\s\S]*?^\}/m)?.[0];
  assert.ok(renderer);
  const nodes = new Map();
  function byId(id) {
    if (id === 'chat-approval') return null;
    if (!nodes.has(id)) nodes.set(id, { dataset: {}, toggleAttribute() {} });
    return nodes.get(id);
  }
  const stop = { hidden: false };
  const render = runInNewContext(renderer + '\nrenderChatStatus', {
    byId, codexStopButton: stop, mode: 'chat', selected: null, clearInterval,
    chatLabels: {}, showApproval() {}, processLabel: () => 'pending',
    original: node => node.textContent,
    ui: (node, text) => { node.textContent = text; },
  });

  const preview = { readError: '', pendingPrompt: { launch: true } };
  render(preview);
  assert.equal(byId('chat-live').hidden, false);
  assert.equal(byId('chat-live-label').textContent, 'pending');
  assert.equal(byId('chat-state').hidden, true);
  assert.equal(stop.hidden, true);

  preview.pendingPrompt.creating = true;
  render(preview);
  assert.equal(byId('chat-live-label').textContent, '正在新建任务…');
  assert.equal(byId('chat-error').hidden, true);
});
