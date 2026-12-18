// Chrome with local assets and synthetic API responses. No live servers or agents.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { serve } from './serve.mjs';

const { chromium } = createRequire(import.meta.url)('playwright-core');
const html = await readFile(new URL('../public/index.html', import.meta.url), 'utf8');
const image = await readFile(new URL('../public/icon-180.png', import.meta.url));

async function check(browser, url, mode, language) {
  const page = await browser.newPage({ viewport: { width: 1350, height: 820 }, serviceWorkers: 'block', reducedMotion: 'reduce' });
  page.setDefaultTimeout(5000);
  await page.addInitScript(({ mode, language }) => {
    localStorage.setItem('supera.view', mode);
    localStorage.setItem('supera.language', language);
  }, { mode, language });
  const now = Date.now();
  const normal = { id: 't1', title: 'Budget', category: 'Work', state: 'done', harness: 'codex', chat: true,
    cwd: '/sample/project', updatedAt: now - 1000, createdAt: now - 60000 };
  const other = { ...normal, id: 't2', title: 'Scratch', category: undefined, temporary: true,
    updatedAt: now, cwd: '/sample/other', harness: 'claude', state: 'blocked' };
  const sessions = [other, normal];
  const plans = [], errors = [], reads = [];
  let enabled = true;
  let delay;
  page.on('pageerror', error => errors.push(error.message));
  await page.routeWebSocket('**/*', socket => { errors.push('Unexpected terminal'); return socket.close(); });
  await page.route('**/*', async route => {
    const req = route.request();
    if (!req.url().startsWith(url)) { errors.push('Unexpected origin'); return route.abort(); }
    const path = new URL(req.url()).pathname;
    if (path === '/') return route.fulfill({ contentType: 'text/html', body: html });
    if (!path.startsWith('/api/')) return route.continue();
    const ok = json => route.fulfill({ json });
    const key = req.method() + ' ' + path;
    if (key === 'GET /api/codex/models') {
      assert.equal(req.headers()['x-supera-local'], '1');
      assert.ok(new URL(req.url()).searchParams.get('cwd'));
      return ok({ models: [] });
    }
    if (key === 'GET /api/subscription') return ok({ expiresAt: Date.now() + 60000, groups: [] });
    if (key === 'GET /api/sessions') return ok({
      sessions, defaultCwd: normal.cwd, harnesses: [{ id: 'codex', label: 'Codex', available: true },
        { id: 'claude', label: 'Claude Code', available: true }],
      router: { configured: true, provider: 'http', model: 'fixture' }, extensions: { temporary: enabled },
    });
    if (key === 'POST /api/route/plan') {
      const body = req.postDataJSON();
      plans.push(body);
      return ok({ mode: 'model', routeId: String(plans.length), action: body.createOnly ? 'create' : 'continue',
        harness: 'codex', ...(body.createOnly ? {} : { sessionId: body.currentSessionId }) });
    }
    if (key === 'POST /api/route/dispatch') {
      const body = plans.at(-1);
      if (delay) await delay.promise;
      if (body.createOnly) sessions.unshift({ ...normal, temporary: true, category: undefined, id: 't3',
        title: 'Notes', cwd: body.cwd, createdAt: now });
      const session = sessions.find(s => s.id === (body.currentSessionId || 't3'));
      return ok({ delivery: session === other ? 'draft' : 'sent', session });
    }
    for (const { id, title, updatedAt } of sessions) {
      if (key === 'GET /api/sessions/' + id + '/model') return ok({ model: 'fixture' });
      if (key !== 'GET /api/sessions/' + id + '/chat') continue;
      reads.push(id);
      const messages = [{ id: 'q', role: 'user', text: title }, { id: 'a', role: 'assistant', text: 'Reply' }];
      return ok({ threadId: id, status: 'ready', messages, timeline: [{ id: 'turn', startedAt: updatedAt, status: 'completed', messages }] });
    }
    errors.push(key);
    return route.fulfill({ status: 404, json: {} });
  });
  const click = selector => page.locator(selector).click();
  const input = page.locator('#route-draft');
  const home = async () => {
    if (mode === 'follow') await page.locator('#active-title').filter({ hasText: 'Budget' }).waitFor();
    else {
      await page.locator('#hub-log [data-key="t1/turn"]').waitFor();
      assert.equal(await page.locator('#hub-log [data-key]').count(), 1);
    }
  };
  const send = async text => {
    await input.fill(text);
    await click('#route-send');
    await page.locator('#new-session:enabled').waitFor();
  };
  await page.goto(url);
  await home();
  assert.ok(!reads.includes('t2'));
  await input.fill('regular draft');
  await click('#new-session');
  const toggle = page.locator('#temporary-toggle');
  await toggle.waitFor();
  assert.equal(await toggle.getAttribute('aria-pressed'), 'false');
  // Hold one attachment read in flight. It must finish in its own editor.
  await page.evaluate(() => {
    const read = FileReader.prototype.readAsDataURL;
    FileReader.prototype.readAsDataURL = function (file) {
      FileReader.prototype.readAsDataURL = read;
      window.finishRead = () => read.call(this, file);
    };
  });
  await page.locator('#route-image-file').setInputFiles({ name: 'sample.png', mimeType: 'image/png', buffer: image });
  await page.locator('.route-image-loading').waitFor();
  await toggle.click();
  assert.equal(await toggle.getAttribute('aria-pressed'), 'false');
  await page.evaluate(() => window.finishRead());
  await page.locator('#route-images img').waitFor();
  const attached = await input.inputValue();
  await toggle.click();
  assert.ok(await page.locator('#temporary-hint').isVisible());
  assert.equal(await input.inputValue(), '');
  assert.equal(await page.locator('#route-images img').count(), 0);
  delay = Promise.withResolvers();
  await input.fill('temporary note');
  const dispatch = page.waitForRequest('**/api/route/dispatch');
  await click('#route-send');
  await dispatch;
  await click('#hub-return');
  assert.equal(await toggle.getAttribute('aria-pressed'), 'true');
  delay.resolve();
  await page.locator('#new-session:enabled').waitFor();
  delay = null;
  assert.deepEqual(plans[0], { inbox: true, createOnly: true, temporary: true,
    defaultHarness: 'codex', cwd: normal.cwd, text: 'temporary note' });
  await page.locator('[data-folder="temporary"] [data-session-id="t3"]').waitFor();
  assert.equal(await page.locator('#temporary-label').innerText(), language === 'en' ? 'Temporary' : '临时');
  assert.ok(await page.locator('#route-harness-button').isDisabled());
  assert.equal(await page.locator('#route-harness').inputValue(), 'current');
  await input.fill('draft for t3');
  await click('[data-session-id="t2"].session-row');
  assert.equal(await input.inputValue(), '');
  await input.fill('draft for t2');
  await click('[data-session-id="t3"].session-row');
  assert.equal(await input.inputValue(), 'draft for t3');
  await send('another temporary note');
  assert.deepEqual(plans[1], { inbox: true, text: 'another temporary note', currentOnly: true, cwd: normal.cwd,
    currentSessionId: 't3', currentRevision: '', currentHarness: 'codex', currentCreatedAt: now });
  await click('#hub-return');
  await home();
  assert.equal(await input.inputValue(), attached);
  assert.ok(attached.includes('regular draft'));
  await page.locator('#route-images img').waitFor();
  await click('[data-session-id="t2"].session-row');
  assert.equal(await input.inputValue(), 'draft for t2');
  assert.equal(await page.locator('#route-images img').count(), 0);

  enabled = false;
  await page.reload();
  await home();
  await click('[data-folder="temporary"] [data-session-id="t2"]');
  await page.locator('#temporary-label').waitFor();
  assert.equal(await page.locator('#active-title').innerText(), 'Scratch');
  assert.equal(await page.locator('#active-generate').isVisible(), false);
  assert.ok(await page.locator('#route-harness-button').isDisabled());
  assert.equal(await input.inputValue(), '');
  await send('blocked temporary note');
  await click('#hub-return');
  assert.ok(await page.locator('#route-handoff').isVisible());
  assert.equal(await input.inputValue(), 'blocked temporary note');
  await click('#route-dismiss');
  await click('#hub-return');
  await home();
  assert.equal(await input.inputValue(), '');
  await click('#new-session');
  assert.ok(!await toggle.isVisible());
  assert.equal(plans.length, 3);
  assert.equal(plans[2].currentSessionId, 't2');
  assert.equal(plans[2].currentOnly, true);
  assert.deepEqual(errors, []);
  await page.close();
  console.log('temporary chat:', mode, language, 'passed');
}

const server = await serve();
let browser;
try {
  browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--disable-background-networking'] });
  await check(browser, server.url, 'inbox', 'zh-CN');
  await check(browser, server.url, 'follow', 'en');
} finally {
  await browser?.close();
  await server.close();
}
