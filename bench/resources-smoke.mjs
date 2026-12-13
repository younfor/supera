// Real Chrome renderer and menu, loopback static assets, fixture counters.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { serve } from './serve.mjs';

const { chromium } = createRequire(import.meta.url)('playwright-core');

async function check(page, url, language, bridge) {
  const errors = [], assets = [];
  page.setDefaultTimeout(8000);
  page.on('pageerror', e => errors.push(e.message));
  await page.routeWebSocket('**/*', socket => { errors.push('Unexpected terminal'); socket.close(); });
  await page.route('**/*', route => {
    const req = route.request();
    if (!req.url().startsWith(url) || req.method() !== 'GET') {
      errors.push(req.method() + ' ' + req.url());
      return route.abort();
    }
    if (req.url() === url + 'bench/browser.mjs') {
      return route.fulfill({ contentType: 'text/javascript', body: 'export function run() {}' });
    }
    if (req.url().includes('extensions/resources.')) assets.push(req.url());
    return route.continue();
  });
  await page.goto(url);
  await page.evaluate(async ({ language, bridge }) => {
    const { installFixture } = await import('/bench/browser.mjs?fixture');
    window.unexpected = installFixture();
    localStorage.setItem('supera.language', language);
    if (language === 'en') localStorage.setItem('supera.theme', 'herdr-yellow');
    if (bridge) {
      const script = document.createElement('script');
      script.type = 'application/json';
      if (bridge === 'ssh') script.dataset.superaSsh = 'fixture';
      else script.src = '/_phone.mjs';
      document.head.append(script);
      localStorage.setItem('supera.extension.resources', 'on');
    }
    const fake = window.fetch;
    window.reads = 0;
    window.fetch = (url, options) => {
      if (url !== '/api/resources') return fake(url, options);
      if (new Headers(options.headers).get('x-supera-local') !== '1' ||
          (options.method || 'GET') !== 'GET' || options.body) unexpected.push('Invalid sample request');
      reads++;
      const sample = {
        system: { logicalCores: 12, loadAverage: [0, 1.234, 2.54], totalBytes: 48 * 2 ** 30, freeBytes: 654 * 2 ** 20 },
        service: { rssBytes: 129 * 2 ** 20, heapUsedBytes: 26 * 2 ** 20, uptimeSeconds: 1234 },
      };
      if (window.mode === 'delay') return new Promise(resolve => {
        options.signal.addEventListener('abort', () => { window.cancelled = true; });
        window.finish = () => resolve(Response.json(sample));
      });
      if (window.mode === 'error') return Promise.resolve(Response.json({ error: 'private-error' }, { status: 503 }));
      if (window.mode === 'invalid') sample.system.loadAverage = [2, 'private-data', 0];
      if (window.mode === 'unsupported') sample.system.loadAverage = null;
      return Promise.resolve(Response.json(sample));
    };
    await import('/app.mjs');
  }, { language, bridge });
  const en = language === 'en';
  const toggle = page.locator('#extension-resources');
  const menu = page.locator('#show-resources');
  const dialog = page.locator('.resources-dialog[open]');
  const open = async () => {
    const drawer = page.locator('#drawer-open');
    if (await drawer.isVisible() && await drawer.getAttribute('aria-expanded') === 'false') await drawer.click();
    await page.locator('#rail-view').click();
    await menu.waitFor();
    await page.waitForFunction(() => document.activeElement?.closest('#rail-choices'));
    await menu.press('Enter');
    await dialog.waitFor();
  };
  await page.locator('.session-row').first().waitFor({ state: 'attached' });
  assert.deepEqual(assets, []);
  assert.equal(await menu.count(), 0);
  assert.equal(await page.evaluate(() => reads), 0);
  if (bridge) {
    assert.equal(await toggle.count(), 0);
    assert.deepEqual(errors, []);
    return;
  }
  assert.equal(await toggle.isChecked(), false);
  await page.clock.install();
  await toggle.evaluate(el => el.click());
  await menu.waitFor({ state: 'attached' });
  assert.equal(await page.evaluate(() => reads), 0);
  await open();
  await dialog.locator('.resources-rss').waitFor();
  assert.equal(await dialog.locator('h2').innerText(), en ? 'System resources' : '机器资源概览');
  assert.deepEqual(await dialog.locator('dd').allTextContents(),
    ['12', '48 GiB', '654 MiB', '0.00', '1.23', '2.54', '129 MiB', '26 MiB', en ? '20m 34s' : '20 分 34 秒']);
  assert.match(await dialog.innerText(), en ? /CLI and model processes/ : /终端工具和模型进程/);
  assert.ok(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth + 1 && el.getBoundingClientRect().right <= innerWidth));
  await page.clock.fastForward(60_000);
  assert.equal(await page.evaluate(() => reads), 1);
  const refresh = dialog.locator('.resources-refresh');
  const reload = async mode => {
    await page.evaluate(mode => { window.mode = mode; }, mode);
    await refresh.click();
  };
  await reload('unsupported');
  const missing = dialog.locator('.resources-note').filter({ hasText: en ? 'unavailable' : '未提供' });
  await missing.waitFor();
  assert.equal(await dialog.locator('.resources-load').count(), 0);
  for (const mode of ['invalid', 'error']) {
    await reload(mode);
    await dialog.locator('.resources-status').filter({ hasText: en ? 'retry' : '重试' }).waitFor();
    assert.equal(await dialog.locator('dd').count(), 0);
    assert.doesNotMatch(await dialog.innerText(), /private/);
  }
  await reload('delay');
  await page.waitForFunction(() => !!window.finish);
  assert.ok(await refresh.isDisabled());
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => window.cancelled);
  await page.evaluate(() => { window.mode = 'unsupported'; });
  await open();
  await missing.waitFor();
  await page.evaluate(() => finish());
  assert.equal(await dialog.locator('.resources-load').count(), 0);
  assert.ok(await missing.isVisible());
  await toggle.evaluate(el => el.click());
  await menu.waitFor({ state: 'detached' });
  assert.equal(await page.locator('.resources-dialog, link[href="/extensions/resources.css"]').count(), 0);
  assert.equal(await page.evaluate(() => reads), 6);
  assert.deepEqual(await page.evaluate(() => unexpected), []);
  assert.deepEqual(errors, []);
}

const server = await serve();
let browser;
try {
  browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--disable-background-networking'] });
  for (const [width, lang, bridge] of [[1220, 'zh-CN'], [350, 'en'], [1220, 'en', 'ssh'], [350, 'zh-CN', 'phone']]) {
    const page = await browser.newPage({ viewport: { width, height: 820 }, reducedMotion: 'reduce', serviceWorkers: 'block' });
    try { await check(page, server.url, lang, bridge); }
    finally { await page.close(); }
  }
  console.log('Resources passed in Chrome ' + browser.version());
} finally {
  await browser?.close();
  await server.close();
}
