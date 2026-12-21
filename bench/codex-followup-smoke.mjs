// Real composer with delayed Codex history. No terminal or model connection.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFile } from 'node:fs/promises';
import { serve } from './serve.mjs';

const { chromium } = createRequire(import.meta.url)('playwright-core');
const html = await readFile(new URL('../public/index.html', import.meta.url), 'utf8');
const server = await serve();
let browser;
const stream = Promise.withResolvers();
const lastReceipt = Promise.withResolvers();
try {
  browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--disable-background-networking'] });
  const page = await browser.newPage({ serviceWorkers: 'block', reducedMotion: 'reduce' });
  const target = { id: 't1', title: 'Follow-up', harness: 'codex', state: 'working', chat: true,
    cwd: '/demo', updatedAt: Date.now(), createdAt: Date.now() - 60000 };
  const messages = [{ id: 'q1', role: 'user', text: 'First' }];
  const trace = [{ promptId: 'q1', status: 'inProgress', steps: [], startedAt: Date.now() }];
  const errors = [], writes = [], plans = [];
  let streams = 0;
  page.setDefaultTimeout(7000);
  page.on('pageerror', error => errors.push(error.message));
  await page.addInitScript(() => localStorage.setItem('supera.view', 'follow'));
  await page.routeWebSocket('**/*', socket => {
    socket.onMessage(data => { if (typeof data !== 'string') errors.push('terminal input'); });
    socket.send(JSON.stringify({ type: 'status', status: 'attached' }));
  });
  await page.route('**/*', async route => {
    const req = route.request();
    if (!req.url().startsWith(server.url)) return route.abort();
    const path = new URL(req.url()).pathname;
    if (path === '/') return route.fulfill({ contentType: 'text/html', body: html });
    if (!path.startsWith('/api/')) return route.continue();
    const ok = json => route.fulfill({ json });
    if (path === '/api/sessions') return ok({ sessions: [target], defaultCwd: target.cwd,
      harnesses: [{ id: 'codex', label: 'Codex', available: true }],
      router: { configured: true, provider: 'http', model: 'fixture' } });
    if (path === '/api/subscription') return ok({ expiresAt: Date.now() + 60000, groups: [] });
    if (path === '/api/sessions/t1/chat' && req.method() === 'POST') {
      streams++;
      await stream.promise;
      return route.fulfill({ body: '' });
    }
    if (path === '/api/sessions/t1/chat') return ok({ threadId: 'fixture', status: 'busy', trace, messages });
    if (path === '/api/route/plan') {
      plans.push(req.postDataJSON().text);
      return ok({ mode: 'model', action: 'continue', sessionId: target.id, routeId: 'plan-' + plans.length });
    }
    if (path === '/api/route/dispatch') {
      writes.push(req.postDataJSON().routeId);
      if (writes.length === 2) await lastReceipt.promise;
      return ok({ delivery: 'sent', steered: true, turnId: 'running', session: target });
    }
    if (req.method() !== 'GET') errors.push(path);
    return route.fulfill({ status: 404, json: {} });
  });
  await page.goto(server.url);
  await page.locator('#chat-history .user').waitFor();
  const editor = page.locator('#route-draft');
  for (const text of ['Second', 'Third']) {
    const dispatch = page.waitForRequest(r => r.url().endsWith('/api/route/dispatch'));
    await editor.fill(text);
    await editor.press('Enter');
    await dispatch;
    if (text === 'Third') {
      await editor.fill('Next draft');
      lastReceipt.resolve();
    }
    await page.waitForFunction(() => !document.querySelector('#new-session').disabled);
    assert.ok(await page.locator('#route-handoff').isHidden());
    assert.equal(await editor.inputValue(), text === 'Third' ? 'Next draft' : '');
  }
  // History can lag beyond the usual 2.4s local echo timeout.
  await page.waitForTimeout(2700);
  const rows = page.locator('#chat-scroll .chat-message.user .chat-message-body');
  assert.deepEqual(await rows.allTextContents(), ['First', 'Second', 'Third']);
  assert.equal(streams, 1);
  for (const text of plans) messages.push({ id: 'q' + (messages.length + 1), role: 'user', text });
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await page.locator('#chat-history .user').nth(2).waitFor();
  assert.deepEqual(await rows.allTextContents(), ['First', 'Second', 'Third']);
  assert.equal(await page.locator('.pending-prompt').count(), 0);
  assert.equal(await editor.inputValue(), 'Next draft');
  assert.deepEqual(writes, ['plan-1', 'plan-2']);
  assert.deepEqual(errors, []);
  console.log('same-turn Codex follow-ups, delayed history, uninterrupted stream and newer draft OK');
} finally {
  stream.resolve();
  lastReceipt.resolve();
  await browser?.close();
  await server.close();
}
