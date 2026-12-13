// Exercise timing with a gated module import and a separate async activation.
// Only static assets from the loopback fixture are allowed. No workspace or PTY.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { setTimeout as delay } from 'node:timers/promises';
import { serve } from './serve.mjs';

let chromium;
try {
  ({ chromium } = createRequire(import.meta.url)('playwright-core'));
} catch (error) {
  if (error.code !== 'MODULE_NOT_FOUND') throw error;
  console.error('Install playwright-core and Google Chrome as described in bench/README.md.');
  process.exit(1);
}

const html = await readFile(new URL('../public/index.html', import.meta.url), 'utf8');

async function check(browser, url, language) {
  const context = await browser.newContext({
    viewport: { width: 1240, height: 800 }, serviceWorkers: 'block', reducedMotion: 'reduce',
  });
  const page = await context.newPage();
  page.setDefaultTimeout(5000);
  const errors = [], loads = [];
  const importing = Promise.withResolvers();
  page.on('pageerror', error => errors.push(error.message));
  await page.addInitScript(lang => {
    localStorage.setItem('supera.language', lang);
    localStorage.setItem('supera.view', 'inbox');
  }, language);
  await page.routeWebSocket('**/*', socket => { errors.push('Unexpected terminal'); return socket.close(); });
  await page.route('**/*', async route => {
    const req = route.request();
    if (!req.url().startsWith(url)) { errors.push('Unexpected origin'); return route.abort(); }
    const path = new URL(req.url()).pathname;
    if (path === '/') return route.fulfill({ contentType: 'text/html', body: html });
    if (path.startsWith('/extensions/extension-timing.')) loads.push(path);
    if (path === '/extensions/focus-mode.mjs') {
      await importing.promise;
      return route.fulfill({ contentType: 'text/javascript', body: `
        export async function activate() {
          await new Promise(resolve => { window.completeActivation = resolve; });
          delete window.completeActivation;
        }` });
    }
    if (path === '/extensions/resources.mjs') return route.fulfill({
      contentType: 'text/javascript', body: 'export function activate() { throw Error("private-test-error"); }',
    });
    if (!path.startsWith('/api/')) return route.continue();
    const ok = json => route.fulfill({ json });
    if (req.method() === 'POST' && path === '/api/route/detect') return ok({ configured: false });
    if (req.method() === 'GET' && path === '/api/route/local') return ok({ state: 'off' });
    if (req.method() === 'GET' && path === '/api/sessions') return ok({
      sessions: [], harnesses: [{ id: 'codex', label: 'Codex', available: true }],
      router: { configured: false }, extensions: {},
    });
    errors.push(req.method() + ' ' + path);
    return route.fulfill({ status: 404, json: {} });
  });
  const open = page.locator('#extension-timing-open');
  const dialog = page.locator('#extension-timing-dialog');
  const toggle = page.locator('#extension-extension-timing');
  const untimed = language === 'en' ? 'Not timed' : '未采样';
  async function time(id, state) {
    const cell = dialog.locator('tr[data-id="' + id + '"][data-state="' + state + '"] td:last-child');
    await cell.waitFor();
    return cell.innerText();
  }
  async function settings() {
    await page.click('#open-settings');
    await page.click('#extensions-tab');
    await page.waitForSelector('#extension-query');
  }
  await page.goto(url);
  await settings();
  assert.equal(await toggle.isChecked(), false);
  assert.equal(await open.count(), 0);
  await page.click('#extension-shortcuts');
  await page.waitForSelector('#shortcuts-open');
  await page.click('#extension-shortcuts');
  assert.deepEqual(loads, []);
  await toggle.click();
  await open.click();
  assert.equal(await time('shortcuts', 'off'), untimed);
  assert.equal(await time('extension-filter', 'active'), untimed);
  assert.match(await time('extension-timing', 'active'), / ms$/);
  assert.match(await dialog.innerText(), language === 'en' ? /Chat latency/ : /聊天延迟/);
  await page.keyboard.press('Escape');
  await dialog.waitFor({ state: 'detached' });
  assert.equal(await open.evaluate(el => document.activeElement === el), true);

  await page.click('#extension-focus-mode');
  await open.click();
  assert.equal(await time('focus-mode', 'loading'), '…');
  await delay(75);
  importing.resolve();
  await page.waitForFunction(() => Boolean(window.completeActivation));
  await delay(75);
  await page.evaluate(() => window.completeActivation());
  const measured = await time('focus-mode', 'active');
  assert.ok(parseFloat(measured) >= 140, measured);

  // Simulate another window changing preferences while the table is open.
  const other = await context.newPage();
  await other.route('**/*', route => route.fulfill({ contentType: 'text/html', body: '<!doctype html>' }));
  await other.goto(url);
  const set = (id, value) => other.evaluate(([key, value]) => localStorage.setItem(key, value),
    ['supera.extension.' + id, value]);
  await set('resources', 'on');
  assert.equal(await time('resources', 'paused'), untimed);
  assert.doesNotMatch(await dialog.innerText(), /private-test-error/);
  await set('resources', 'off');
  await set('focus-mode', 'off');
  assert.equal(await time('focus-mode', 'off'), measured);
  await set('focus-mode', 'on');
  await page.waitForFunction(() => Boolean(window.completeActivation));
  await set('extension-timing', 'off');
  await open.waitFor({ state: 'detached' });
  assert.equal(await dialog.count(), 0);
  assert.equal(await page.locator('link[href="/extensions/extension-timing.css"]').count(), 0);
  await set('extension-timing', 'on');
  await open.click();
  await page.evaluate(() => window.completeActivation());
  assert.equal(await time('focus-mode', 'active'), untimed);
  await set('focus-mode', 'off');
  await other.close();

  // A saved opt-in covers the early built-ins, not only modules loaded later.
  await page.reload();
  await settings();
  await open.click();
  assert.match(await time('compact', 'active'), / ms$/);
  assert.match(await time('extension-filter', 'active'), / ms$/);
  assert.equal(await dialog.locator('tr[data-id="focus-mode"]').count(), 0);
  await page.setViewportSize({ width: 360, height: 530 });
  assert.ok(await dialog.locator(':scope > div').evaluate(el =>
    el.scrollWidth <= el.clientWidth && el.scrollHeight > el.clientHeight));
  await dialog.locator('header button').click();
  await toggle.click();
  await open.waitFor({ state: 'detached' });
  assert.deepEqual(errors, []);
  await context.close();
}

const server = await serve();
let browser;
try {
  browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--disable-background-networking'] });
  for (const language of ['zh-CN', 'en']) await check(browser, server.url, language);
  console.log('Extension timing smoke passed in Chrome ' + browser.version());
} finally {
  await browser?.close();
  await server.close();
}
