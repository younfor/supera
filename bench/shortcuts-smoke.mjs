// The real Settings dialog, extension loader and keyboard events, without a workspace or PTY.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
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
    viewport: { width: 1240, height: 810 }, serviceWorkers: 'block', reducedMotion: 'reduce',
  });
  const page = await context.newPage();
  page.setDefaultTimeout(5000);
  const english = language === 'en';
  const errors = [], loads = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.addInitScript(lang => {
    localStorage.setItem('supera.language', lang);
    localStorage.setItem('supera.view', 'inbox');
    if (lang === 'en') localStorage.setItem('supera.extension.folders', 'off');
  }, language);
  await page.routeWebSocket('**/*', socket => { errors.push('Unexpected terminal'); return socket.close(); });
  await page.route('**/*', route => {
    const req = route.request();
    if (!req.url().startsWith(url)) { errors.push('Unexpected origin'); return route.abort(); }
    const path = new URL(req.url()).pathname;
    if (path === '/') return route.fulfill({ contentType: 'text/html', body: html });
    if (path.startsWith('/extensions/shortcuts.')) loads.push(path);
    if (!path.startsWith('/api/')) return route.continue();
    if (req.method() === 'POST' && path === '/api/route/detect') return route.fulfill({ json: { configured: false } });
    if (req.method() === 'GET' && path === '/api/route/local') return route.fulfill({ json: { state: 'off' } });
    if (req.method() === 'GET' && path === '/api/sessions') return route.fulfill({ json: {
      sessions: [], harnesses: [{ id: 'codex', label: 'Codex', available: true }],
      router: { configured: false }, extensions: { changes: english, 'project-files': english },
    } });
    errors.push(req.method() + ' ' + path);
    return route.fulfill({ status: 404, json: {} });
  });
  await page.goto(url);
  const editor = page.locator('#route-draft');
  const open = page.locator('#shortcuts-open');
  const dialog = page.locator('#shortcuts-dialog');
  const toggle = page.locator('#extension-shortcuts');
  const filter = page.locator('#extension-query');
  await editor.fill('Draft');
  await editor.press('Shift+Enter');
  await editor.press('?');
  const draft = 'Draft\n?';
  assert.equal(await editor.inputValue(), draft);
  await page.click('#open-settings');
  await page.click('#extensions-tab');
  const query = english ? 'Shortcuts' : '快捷键';
  await filter.fill(query);
  assert.equal(await toggle.isChecked(), false);
  assert.equal(await open.count(), 0);
  assert.deepEqual(loads, []);
  await toggle.click();
  await open.waitFor();
  await open.press('Enter');
  await dialog.waitFor();
  assert.equal(await dialog.locator('h2').innerText(), english ? 'Keyboard shortcuts' : '快捷键一览');
  const headings = await dialog.locator('h3').allInnerTexts();
  assert.ok(headings.includes(english ? 'Terminal search' : '终端查找框'));
  assert.equal(headings.includes('Workspace changes'), english);
  assert.equal(headings.includes('Project files'), english);
  assert.equal((await dialog.locator('kbd').allInnerTexts()).includes('Tab'), !english);
  assert.doesNotMatch(await dialog.innerText(), /⌘|Mac/);
  assert.equal(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth), true);
  await page.keyboard.press('Escape');
  await dialog.waitFor({ state: 'detached' });
  assert.equal(await page.locator('#settings-dialog[open]').count(), 1);
  assert.equal(await open.evaluate(el => el === document.activeElement), true);
  assert.equal(await filter.inputValue(), query);
  await page.click('#settings-close');
  await editor.press('End');
  await editor.press('/');
  assert.equal(await editor.inputValue(), draft + '/');
  assert.equal(await dialog.count(), 0);
  await page.click('#open-settings');
  await page.click('#extensions-tab');
  await filter.fill(query);

  // Emulate native host flags, without registering any global shortcut.
  await page.evaluate(() => { document.documentElement.dataset.superaMac = 'true'; });
  await open.click();
  assert.match(await dialog.innerText(), /⌘/);
  assert.doesNotMatch(await dialog.innerText(), /⌥/);
  await dialog.locator('header button').click();
  await page.evaluate(() => { document.documentElement.dataset.macTools = '10'; });
  await page.waitForFunction(() => typeof window.superaInsertQuickDraft === 'function');
  await page.setViewportSize({ width: 540, height: 420 });
  await open.click();
  assert.match(await dialog.innerText(), /⌥/);
  assert.equal(await dialog.locator(':scope > div').evaluate(el =>
    el.scrollWidth <= el.clientWidth && el.scrollHeight > el.clientHeight), true);
  // A second window can turn the extension off with the reference still open.
  const other = await context.newPage();
  await other.route('**/*', route => route.fulfill({ contentType: 'text/html', body: '<!doctype html>' }));
  await other.goto(url);
  await other.evaluate(() => localStorage.setItem('supera.extension.shortcuts', 'off'));
  await other.close();
  await open.waitFor({ state: 'detached' });
  assert.equal(await dialog.count(), 0);
  assert.equal(await toggle.isChecked(), false);
  assert.equal(await page.evaluate(() => document.activeElement.id), 'settings-close');
  assert.equal(await page.locator('link[href="/extensions/shortcuts.css"]').count(), 0);
  await toggle.click();
  await open.waitFor();
  await toggle.click();
  await open.waitFor({ state: 'detached' });
  await page.click('#settings-close');
  assert.equal(await editor.inputValue(), draft + '/');
  assert.deepEqual(errors, []);
  await context.close();
}

const server = await serve();
let browser;
try {
  browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--disable-background-networking'] });
  for (const language of ['zh-CN', 'en']) await check(browser, server.url, language);
  console.log('Keyboard shortcuts smoke passed in Chrome ' + browser.version());
} finally {
  await browser?.close();
  await server.close();
}
