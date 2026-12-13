// Chrome + real xterm rendering, synthetic session inventory and WebSocket
// only. Even the user-initiated preview is served by Playwright interception.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { serve } from './serve.mjs';

const { chromium } = createRequire(import.meta.url)('playwright-core');
const html = await readFile(new URL('../public/index.html', import.meta.url), 'utf8');
const preview = 'http://localhost:5173/docs/';
const line = '\x1b[32m➜  Local:\x1b[0m   ' + preview + '\r\n';
const sessions = ['One', 'Two', 'Unverified'].map((title, i) => ({
  id: 't' + i, title, harness: 'codex', cwd: '/demo', state: 'idle', chat: true,
  createdAt: i < 2 ? Date.now() - 60000 - i : undefined, updatedAt: Date.now() - 1000 - i,
}));

async function check(browser, url, language, bridge = '') {
  const context = await browser.newContext({
    viewport: { width: 1160, height: 780 }, serviceWorkers: 'block', reducedMotion: 'reduce',
  });
  const page = await context.newPage();
  page.setDefaultTimeout(4500);
  await page.addInitScript(({ language, bridge }) => {
    localStorage.setItem('supera.view', 'inbox');
    localStorage.setItem('supera.language', language);
    if (bridge) localStorage.setItem('supera.extension.run-preview', 'on');
  }, { language, bridge });
  const errors = [], opened = [], assets = [], sockets = [];
  page.on('pageerror', error => errors.push(error.message));
  await context.route('**/*', route => {
    const req = route.request();
    if (req.url() === preview) {
      opened.push([req.resourceType(), req.headers().referer]);
      return route.fulfill({ contentType: 'text/html', body: '<p>Local example</p>' });
    }
    if (!req.url().startsWith(url) || req.method() !== 'GET') {
      errors.push(req.method() + ' ' + req.url());
      return route.abort();
    }
    const path = new URL(req.url()).pathname;
    if (path === '/') return route.fulfill({ contentType: 'text/html', body: html.replace('</head>', bridge + '</head>') });
    if (path.includes('run-preview')) assets.push(path);
    if (!path.startsWith('/api/')) return route.continue();
    if (path === '/api/sessions') return route.fulfill({ json: {
      sessions, harnesses: [{ id: 'codex', label: 'Codex', available: true }], router: { configured: false },
    } });
    return route.fulfill({ json: path.endsWith('/chat') ? {
      status: 'ready', timeline: [{ id: 'answer', startedAt: sessions[0].updatedAt, status: 'completed',
        messages: [{ role: 'user', text: 'Question', id: 'q' }, { role: 'assistant', text: 'Answer', id: 'a' }] }],
    } : {} });
  });
  await context.routeWebSocket('**/*', socket => {
    const endpoint = new URL(socket.url());
    assert.equal(endpoint.pathname, '/terminal');
    const session = sessions.find(s => s.id === endpoint.searchParams.get('sessionId'));
    assert.equal(endpoint.searchParams.get('createdAt'), session.createdAt ? String(session.createdAt) : null);
    socket.onMessage(data => { if (typeof data !== 'string') errors.push('Unexpected terminal input'); });
    sockets.push(socket);
    socket.send(JSON.stringify({ type: 'status', status: 'attached' }));
  });
  await page.goto(url);
  const toggle = page.locator('#extension-run-preview');
  const anchor = page.locator('a[data-supera-preview]');
  async function checkToolbar() {
    assert.ok(await anchor.evaluate(node => {
      const bar = node.closest('.title-row, #hub-side > header');
      return bar && bar.scrollWidth <= bar.clientWidth + 1 && node.getBoundingClientRect().right <= innerWidth;
    }), 'Preview should fit alongside the existing controls');
  }
  const status = () => page.locator('#terminal-surface textarea:enabled').waitFor({ state: 'attached' });
  const click = selector => page.locator(selector).click();
  const row = id => click('.session-row[data-session-id="' + id + '"]');
  const write = content => sockets.at(-1).send(Buffer.from(content));
  await page.locator('#hub-log .hub-target').first().waitFor();

  if (bridge) {
    assert.equal(await toggle.count(), 0);
    assert.deepEqual(assets, []);
  } else {
    assert.equal(await toggle.isChecked(), false);
    await row('t0');
    await click('#hub-process .hub-expand');
    await click('#terminal-tab');
    await status();
    write(line);
    await page.locator('.xterm-rows').getByText('Local:', { exact: false }).first().waitFor();
    assert.deepEqual(assets, []);
    const enable = () => toggle.evaluate(el => el.click());
    await enable();
    await anchor.waitFor();
    await checkToolbar();
    assert.equal(await anchor.getAttribute('href'), preview);
    assert.equal(await anchor.getAttribute('title'), preview);
    // Scripting a click must never launch a workspace preview.
    await anchor.evaluate(el => el.click());
    assert.equal(await anchor.getAttribute('target'), '_blank');
    assert.equal(await anchor.getAttribute('rel'), 'noopener noreferrer');
    assert.equal(await anchor.getAttribute('aria-label'), (language === 'en' ? 'Open local preview ' : '打开本机预览 ') + preview);
    assert.deepEqual(opened, []);
    const popup = context.waitForEvent('page', { timeout: 3500 });
    await anchor.press('Enter');
    const result = await popup;
    await result.getByText('Local example').waitFor();
    assert.equal(await result.evaluate(() => window.opener), null);
    assert.deepEqual(opened, [['document', undefined]]);
    await result.close();
    await page.bringToFront();
    await anchor.waitFor();

    // Neither a shell command nor a credentialed announcement is a link.
    write('\x1b[2J\x1b[Hcurl ' + preview + '\r\nLocal: ' + preview + '?secret=x\r\n');
    await anchor.waitFor({ state: 'detached' });
    write(line);
    await anchor.waitFor();
    const old = await anchor.elementHandle();
    await click('#chat-tab');
    assert.equal(await anchor.count(), 0);
    assert.equal(await old.getAttribute('href'), null);
    await click('#hub-home');
    await row('t1');
    await click('#hub-terminal-tab');
    await status();
    assert.equal(await anchor.count(), 0);
    write('Server running at http://127.0.0.1:4040/\r\n');
    await page.locator('#hub-side a[data-supera-preview]').waitFor();
    assert.equal(await anchor.getAttribute('href'), 'http://127.0.0.1:4040/');
    await checkToolbar();
    await page.setViewportSize({ width: 360, height: 780 });
    await page.waitForSelector('.workspace[data-inline="true"]');
    await anchor.waitFor();
    await checkToolbar();
    await page.setViewportSize({ width: 1160, height: 780 });
    await page.waitForSelector('.workspace:not([data-inline="true"])');
    await anchor.waitFor();
    await page.evaluate(() => document.addEventListener('supera:preview-off', () => { window.previewClosed = true; }));
    await enable();
    await anchor.waitFor({ state: 'detached' });
    assert.equal(await page.evaluate(() => window.previewClosed), true);
    assert.equal(await page.locator('link[href="/extensions/run-preview.css"]').count(), 0);
    await enable();
    await anchor.waitFor();
    sockets.at(-1).send(JSON.stringify({ type: 'status', status: 'closed' }));
    await anchor.waitFor({ state: 'detached' });
    await click('#hub-detail-tab');
    await row('t2');
    await click('#hub-terminal-tab');
    await status();
    write(line);
    await page.waitForTimeout(300);
    assert.equal(await anchor.count(), 0);
    assert.equal(opened.length, 1);
  }
  assert.deepEqual(errors, []);
  await context.close();
}

const server = await serve();
let browser;
try {
  browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--disable-background-networking'] });
  for (const locale of ['zh-CN', 'en']) await check(browser, server.url, locale);
  await check(browser, server.url, 'en', '<script type="application/json" src="/_phone.mjs"></script>');
  await check(browser, server.url, 'en', '<script type="application/json" data-supera-ssh="fixture"></script>');
  console.log('Run preview checks passed in Chrome ' + browser.version());
} finally {
  await browser?.close();
  await server.close();
}
