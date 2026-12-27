// Run with the same Chrome / playwright-core setup as the other bench smoke tests.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { serve } from './serve.mjs';
import { codexRichTurns } from '../src/native/rich-thread.mjs';

const { chromium } = createRequire(import.meta.url)('playwright-core');
const server = await serve();
let browser;
try {
  browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--disable-background-networking'] });
  const page = await browser.newPage({ serviceWorkers: 'block' });
  await page.route(server.url, route => route.fulfill({ contentType: 'text/html',
    body: '<link rel="stylesheet" href="/codex-thread.css"><main id="chat-history"></main>' }));
  await page.goto(server.url);
  const [turn] = codexRichTurns([{ id: 't', status: 'inProgress', items: [
    { type: 'userMessage', id: 'u1', content: [{ type: 'text', text: 'start' }] },
    { type: 'commandExecution', id: 'cmd', command: 'pwd', aggregatedOutput: 'demo', status: 'completed' },
    { type: 'agentMessage', id: 'note', text: 'Checked', phase: 'commentary' },
    { type: 'userMessage', id: 'u2', content: [{ type: 'text', text: 'also' }] },
    { type: 'mcpToolCall', id: 'tool', tool: 'inspect', status: 'inProgress' },
  ] }]);
  const result = await page.evaluate(async turn => {
    const { createCodexThreadRenderer } = await import('/codex-thread.mjs');
    const { applyCodexEvent } = await import('/codex-flow.mjs');
    const { markdown } = await import('/markdown.mjs');
    const container = document.querySelector('main');
    const renderer = createCodexThreadRenderer({ markdown, chatMessageBody(text) {
      const body = document.createElement('div');
      body.textContent = text;
      return body;
    } });
    const live = {};
    const paint = () => renderer.render({ container, turns: [turn], live, session: { id: 'demo' } });
    const append = delta => {
      applyCodexEvent(live, { turnId: turn.id, id: 'answer', delta });
      paint();
    };
    const nav = paint();
    const section = container.firstElementChild;
    const order = [...section.children].map(el => el.dataset.msgId || el.className);
    const groups = [...section.querySelectorAll('.cx-worked')];
    const collapsed = groups.every(group => !group.open && group.children.length === 1);
    const open = async details => {
      const toggled = new Promise(resolve => details.addEventListener('toggle', resolve, { once: true }));
      details.querySelector('summary').click();
      await toggled;
    };
    await open(groups[0]);
    const command = groups[0].querySelector('details');
    await open(command);
    const output = command.querySelector('pre.cx-cmd-out');
    append('First paragraph.\n\nPartial');
    const first = section.querySelector('.cx-assistant-body p');
    const last = first.nextElementSibling;
    for (const delta of [' text', ' with **bold**', '.']) append(delta);
    const stable = first.isConnected && last.isConnected && last.textContent === 'Partial text with bold.';
    append('\n\n~~~js\nconst n = ');
    append('1;\n~~~');
    turn.status = 'completed';
    turn.finalMessage = { id: 'answer', text: live.entries.get('answer').text };
    paint();
    return { order, collapsed, stable, nav: nav.get('u2').node === section.children[3],
      retained: output.isConnected && output.textContent === 'demo' && command.open && groups[0].open,
      code: section.querySelector('.cx-code-card code')?.textContent,
      answers: section.querySelectorAll('.cx-assistant-row').length,
      indicators: section.querySelectorAll('.cx-live-indicator').length };
  }, turn);
  assert.deepEqual(result, { order: ['u1', 'cx-worked', 'note', 'u2', 'cx-worked'], collapsed: true,
    stable: true, nav: true, retained: true, code: 'const n = 1;', answers: 1, indicators: 0 });
  console.log('Chrome', browser.version(), result);
} finally {
  await browser?.close();
  await server.close();
}
