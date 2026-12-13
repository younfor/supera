// Run the real app and xterm locally. All terminal sockets and inventories
// are fixtures. Requests to the sample addresses fail the test.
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
  page.setDefaultTimeout(9000);
  await page.addInitScript(({ language, bridge }) => {
    localStorage.setItem('supera.view', 'inbox');
    localStorage.setItem('supera.language', language);
    if (bridge) localStorage.setItem('supera.extension.services', 'on');
  }, { language, bridge });
  const errors = [], assets = [], sockets = [];
  let count = 0, changed = false;
  page.on('pageerror', error => errors.push(error.message));
  await context.route('**/*', route => {
    const req = route.request();
    if (!req.url().startsWith(url) || req.method() !== 'GET') {
      errors.push(req.method() + ' ' + req.url());
      return route.abort();
    }
    const path = new URL(req.url()).pathname;
    if (path === '/') return route.fulfill({ contentType: 'text/html', body: html.replace('</head>', bridge + '</head>') });
    if (/(?:services|run-preview|dev-address)\./.test(path)) assets.push(path);
    if (!path.startsWith('/api/')) return route.continue();
    if (path === '/api/sessions' && new URL(req.url()).searchParams.get('view') === 'desks') {
      assert.equal(req.headers()['x-supera-local'], '1');
      count++;
      return route.fulfill({ json: { sessions: changed
        ? sessions.map(s => ({ ...s, createdAt: s.createdAt + 10 })) : sessions } });
    }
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
    sockets.push({ socket, id: session.id });
    socket.send(JSON.stringify({ type: 'status', status: 'attached' }));
  });
  await page.goto(url);
  await page.locator('#hub-log .hub-target').first().waitFor();
  const toggle = page.locator('#extension-services');
  assert.deepEqual(assets, []);
  if (bridge) {
    assert.equal(await toggle.count(), 0);
    await context.close();
    return;
  }
  const click = selector => page.locator(selector).click();
  const row = id => click('.session-row[data-session-id="' + id + '"]');
  const status = () => page.locator('#terminal-surface textarea:enabled').waitFor({ state: 'attached' });
  const write = content => sockets.at(-1).socket.send(Buffer.from(content));
  const enable = () => toggle.evaluate(el => el.click());
  const previewToggle = () => page.locator('#extension-run-preview').evaluate(el => el.click());
  const dialog = page.locator('.services-dialog');
  const items = dialog.locator('.service-open');
  const panel = async () => {
    await click('#rail-view');
    await page.locator('#local-services').waitFor();
    await page.evaluate(() => new Promise(requestAnimationFrame));
    await page.locator('#local-services').press('Enter');
    await dialog.waitFor();
  };
  assert.equal(await toggle.isChecked(), false);
  await row('t0');
  await click('#hub-process .hub-expand');
  await click('#terminal-tab');
  await status();
  write(line + 'Local: ' + preview + '?token=hidden\r\n');
  await enable();
  await page.locator('#local-services').waitFor({ state: 'attached' });
  await panel();
  await items.first().waitFor();
  assert.equal(await items.count(), 1);
  assert.equal(await dialog.locator('code').textContent(), preview);
  assert.equal(await dialog.locator('a').count(), 0);
  assert.ok(!assets.some(path => path.includes('run-preview')));
  assert.ok(!(await page.evaluate(() => JSON.stringify(localStorage))).includes(preview));
  await click('.services-close');
  await previewToggle();
  await page.locator('a.run-preview').waitFor();
  await click('#chat-tab');
  await click('#hub-home');
  await row('t1');
  await click('#hub-terminal-tab');
  await status();
  const second = 'http://127.0.0.1:4100/';
  write('Server running at ' + second + '\r\n');
  await page.locator('#hub-side a.run-preview').waitFor();
  await previewToggle();
  await page.locator('a.run-preview').waitFor({ state: 'detached' });
  await panel();
  assert.equal(await items.count(), 2);
  assert.match(await items.first().textContent(), /Two/);
  assert.match(await items.first().textContent(), language === 'en' ? /Last seen/ : /上次看到/);
  assert.equal(count, 0);
  await items.last().click();
  await dialog.waitFor({ state: 'detached' });
  await status();
  assert.equal(count, 1);
  assert.equal(sockets.at(-1).id, 't0');
  await page.setViewportSize({ width: 350, height: 760 });
  await click('#drawer-open');
  await panel();
  assert.ok(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth + 1 && el.getBoundingClientRect().right <= innerWidth));
  await dialog.locator('.service-remove').first().click();
  assert.equal(await items.count(), 1);
  changed = true;
  const opened = sockets.length;
  await items.first().click();
  await items.first().waitFor({ state: 'detached' });
  assert.equal(count, 2);
  assert.equal(sockets.length, opened);
  changed = false;
  await click('.services-close');
  await page.setViewportSize({ width: 1160, height: 780 });
  write(line);
  await panel();
  await items.first().waitFor();
  await click('.services-clear');
  write('still running\r\n');
  await page.waitForTimeout(220);
  assert.equal(await items.count(), 0);
  await click('.services-close');
  write('Server running at ' + second + '\r\n');
  await panel();
  await items.first().waitFor();
  await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true })));
  await dialog.waitFor({ state: 'detached' });
  await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true })));
  await panel();
  assert.equal(await items.count(), 0);
  await click('.services-close');
  await click('#reconnect');
  assert.equal(await page.locator('#terminal-tab').getAttribute('aria-selected'), 'true', 'Reconnection should stay in the terminal');
  await status();
  await panel();
  assert.equal(await items.count(), 0);
  write(line);
  await items.first().waitFor();
  await enable();
  await dialog.waitFor({ state: 'detached' });
  assert.equal(await page.locator('#local-services').count(), 0);
  assert.equal(await page.locator('link[href="/extensions/services.css"]').count(), 0);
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
  console.log('Services checks passed in Chrome ' + browser.version());
} finally {
  await browser?.close();
  await server.close();
}
