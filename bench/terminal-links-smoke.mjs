// Real mouse events and xterm, no agent or external requests. Intercept even new tabs.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { serve } from './serve.mjs';

const { chromium } = createRequire(import.meta.url)('playwright-core');
const html = await readFile(new URL('../public/index.html', import.meta.url), 'utf8');
const bare = 'https://example.invalid/guide?a=1&b=2';
const target = 'https://example.invalid/pull/4';
const osc = (url, label) => `\x1b]8;;${url}\x1b\\${label}\x1b]8;;\x1b\\`;
const session = { id: 't1', title: 'Shell', harness: 'shell', cwd: '/demo', state: 'idle', updatedAt: Date.now() };
const server = await serve();
let browser;
try {
  browser = await chromium.launch({ channel: 'chrome', args: ['--disable-background-networking'] });
  const context = await browser.newContext({ serviceWorkers: 'block', reducedMotion: 'reduce' });
  const page = await context.newPage();
  context.setDefaultTimeout(5000);
  const opened = [], errors = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('dialog', dialog => { errors.push('unexpected dialog'); void dialog.dismiss(); });
  await context.route('**/*', route => {
    const request = route.request();
    if (!request.url().startsWith(server.url)) {
      opened.push([request.url(), request.headers().referer]);
      return route.fulfill({ contentType: 'text/html', body: '<p>Link destination</p>' });
    }
    const path = new URL(request.url()).pathname;
    if (path === '/') return route.fulfill({ contentType: 'text/html', body: html });
    if (!path.startsWith('/api/')) return route.continue();
    return route.fulfill({ json: path === '/api/sessions' ? {
      sessions: [session], harnesses: [{ id: 'shell', label: 'Shell', available: true }], router: { configured: false },
    } : {} });
  });
  await page.routeWebSocket('**/*', socket => {
    assert.equal(new URL(socket.url()).pathname, '/terminal');
    socket.send(JSON.stringify({ type: 'status', status: 'attached' }));
    socket.send(Buffer.from([
      `文档：${bare}。`, osc(target, 'PR #4'), 'https://name:pass@example.invalid/', osc('file:///tmp', 'local'),
    ].join('\r\n')));
  });
  await page.goto(server.url);
  await page.locator('.session-row[data-session-id="t1"]').click();
  const rows = page.locator('#terminal-surface .xterm-rows > div');
  await rows.nth(3).getByText('local').first().waitFor();
  const point = async (row, x) => {
    const box = await rows.nth(row).boundingBox();
    await page.mouse.move(box.x + x, box.y + box.height / 2);
  };
  // Credentialed and non-web targets, and drag selection, must not navigate.
  for (const row of [2, 3]) {
    await point(row, 15);
    await page.mouse.down();
    await page.mouse.up();
  }
  await point(0, 72);
  await page.mouse.down();
  await point(0, 157);
  await page.mouse.up();
  assert.deepEqual(opened, []);
  for (const [row, x, url] of [[1, 15, target], [0, 72, bare]]) {
    await point(row, x);
    assert.equal(await page.locator('#terminal-surface .xterm').getAttribute('title'), url);
    const popup = context.waitForEvent('page');
    await page.mouse.down();
    await page.mouse.up();
    const tab = await popup;
    await tab.getByText('Link destination').waitFor();
    assert.equal(tab.url(), url);
    assert.equal(await tab.evaluate(() => window.opener), null);
    await tab.close();
    await page.bringToFront();
  }
  assert.equal(page.url(), server.url);
  assert.deepEqual(opened, [[target, undefined], [bare, undefined]]);
  assert.deepEqual(errors, []);
  console.log('Terminal links passed in Chrome', browser.version());
} finally {
  await browser?.close();
  await server.close();
}
