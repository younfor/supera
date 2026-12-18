// Real Chrome frames, isolated API fixtures. No terminal input or model calls.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { setTimeout as delay } from 'node:timers/promises';
import { serve } from './serve.mjs';

const { chromium } = createRequire(import.meta.url)('playwright-core');
const html = await readFile(new URL('../public/index.html', import.meta.url), 'utf8');
const baseline = process.argv.includes('--baseline');

async function check(browser, url) {
  const page = await browser.newPage({ viewport: { width: 1350, height: 820 }, serviceWorkers: 'block' });
  page.setDefaultTimeout(5500);
  await page.addInitScript(() => {
    localStorage.setItem('supera.view', 'follow');
    localStorage.setItem('supera.language', 'zh-CN');
  });
  const now = Date.now();
  const old = { id: 't1', title: 'Budget', category: 'Work', state: 'done', harness: 'claude', chat: true,
    cwd: '/sample/project', updatedAt: now - 1000, createdAt: now - 60000 };
  const sessions = [old], errors = [], plans = [];
  let writes = 0, slowReads = 0;
  page.on('pageerror', err => errors.push(err.message));
  await page.routeWebSocket('**/*', socket => { errors.push('Unexpected terminal'); return socket.close(); });
  await page.route('**/*', async route => {
    const req = route.request();
    if (!req.url().startsWith(url)) { errors.push('Unexpected origin'); return route.abort(); }
    const path = new URL(req.url()).pathname;
    if (path === '/') return route.fulfill({ contentType: 'text/html', body: html });
    if (!path.startsWith('/api/')) return route.continue();
    const ok = json => route.fulfill({ json });
    if (path === '/api/subscription') return ok({ expiresAt: now + 60000, groups: [] });
    if (path === '/api/sessions') return ok({
      sessions, defaultCwd: old.cwd, harnesses: [{ id: 'claude', label: 'Claude Code', available: true }],
      router: { configured: true, provider: 'http', model: 'fixture' },
    });
    if (path === '/api/route/plan') {
      const body = req.postDataJSON();
      plans.push(body);
      await delay(200);
      if (body.text.startsWith('fail')) return route.fulfill({ status: 400, json: { error: 'Failed' } });
      return ok({ mode: 'model', routeId: String(plans.length), action: 'create', harness: old.harness });
    }
    if (path === '/api/route/dispatch') {
      const title = plans.at(-1).text;
      writes++;
      await delay(600);
      const session = { ...old, id: 't' + (writes + 1), title, createdAt: now, updatedAt: now };
      sessions.unshift(session);
      return ok({ delivery: 'sent', session });
    }
    if (path.endsWith('/models')) return ok({ models: [] });
    if (path.endsWith('/model')) return ok({ model: 'fixture' });
    const target = sessions.find(s => path === '/api/sessions/' + s.id + '/chat');
    if (target) {
      if (target.title === 'Slow startup' && ++slowReads <= 3) {
        return ok({ threadId: target.id, status: slowReads === 1 ? 'starting' : 'ready', messages: [] });
      }
      if (target !== old) await delay(450);
      const messages = [{ id: 'q', role: 'user', text: target.title }, { id: 'a', role: 'assistant', text: 'Reply' }];
      return ok({ threadId: target.id, status: 'ready', messages,
        timeline: [{ id: 'turn', startedAt: now, status: 'completed', messages }] });
    }
    errors.push(path);
    return route.fulfill({ status: 404, json: {} });
  });
  const input = page.locator('#route-draft');
  const start = async text => {
    await page.locator('#new-session:enabled').click();
    await input.fill(text);
    await input.press('Enter');
  };
  await page.goto(url);
  await page.locator('#chat-history .chat-message.user').waitFor();
  await page.evaluate(() => {
    document.addEventListener('keydown', function onKey(event) {
      if (event.key !== 'Enter') return;
      document.removeEventListener('keydown', onKey);
      const t = performance.now();
      const shown = el => el.getClientRects().length > 0;
      const panel = document.querySelector('#chat-panel');
      const record = window.record = { frames: 0, glitches: [] };
      let first;
      function observe() {
        if (record.finished) return;
        record.frames++;
        const rows = [...panel.querySelectorAll('.chat-message.user')].filter(shown);
        const row = rows.find(r => r.textContent.includes('First prompt'));
        if (!first && row) {
          first = row;
          record.firstMs = Math.round(performance.now() - t);
          record.firstFrame = record.frames;
          record.top = row.getBoundingClientRect().top;
        }
        if (first && (rows.length !== 1 || row !== first || Math.abs(row.getBoundingClientRect().top - record.top) > 1 ||
          getComputedStyle(panel).opacity !== '1' || (!shown(document.querySelector('#chat-live')) &&
          !panel.querySelector('.chat-message.assistant')))) record.glitches.push(record.frames);
        if (shown(document.querySelector('#terminal-panel')) || (first && ['#new-intro', '#chat-state', '#chat-empty']
          .some(id => shown(document.querySelector(id))))) record.glitches.push(record.frames);
        requestAnimationFrame(observe);
      }
      requestAnimationFrame(observe);
    }, true);
  });
  await start('First prompt');
  await page.locator('#chat-history .chat-message.user').filter({ hasText: 'First prompt' }).waitFor();
  await delay(350);
  const record = await page.evaluate(() => { window.record.finished = true; return window.record; });
  console.log(JSON.stringify(record));
  if (!baseline) {
    assert.equal(record.firstFrame, 1);
    assert.deepEqual(record.glitches, []);
    assert.equal(plans.length, 1);
    assert.equal(plans[0].createOnly, true);
    assert.equal(writes, 1);
    const preview = page.locator('#chat-panel .pending-prompt');
    await start('Slow startup');
    await preview.waitFor();
    const bubble = await preview.elementHandle();
    await input.fill('Next draft');
    await page.locator('#active-title').filter({ hasText: 'Slow startup' }).waitFor();
    await page.locator('#chat-history .chat-message.user').filter({ hasText: 'Slow startup' }).waitFor();
    assert.ok(await bubble.evaluate(el => el.isConnected && el.parentNode.id === 'chat-history'));
    assert.equal(await input.inputValue(), 'Next draft');
    assert.equal(writes, 2);
    await input.fill('');

    // Leaving during dispatch must cancel the visual preview only. A late
    // receipt must neither reopen the new session nor remove the other chat.
    await start('Background');
    await preview.waitFor();
    await page.locator('.session-row[data-session-id=t1]').click();
    await page.locator('.session-row[data-session-id=t4]').waitFor();
    assert.equal(await preview.count(), 0);
    assert.equal(await page.locator('#active-title').textContent(), 'Budget');
    assert.equal(writes, 3);

    await start('fail draft');
    await preview.waitFor();
    await page.locator('#new-intro').waitFor();
    assert.equal(await input.inputValue(), 'fail draft');
    await input.fill('fail again');
    await input.press('Enter');
    await preview.waitFor();
    await input.fill('Newer draft');
    await page.locator('#new-intro').waitFor();
    assert.equal(await input.inputValue(), 'Newer draft');
    assert.equal(writes, 3);
  }
  assert.deepEqual(errors, []);
}

const server = await serve();
let browser;
try {
  browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--disable-background-networking'] });
  await check(browser, server.url);
} finally {
  await browser?.close();
  await server.close();
}
