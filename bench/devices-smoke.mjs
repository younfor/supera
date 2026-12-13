// Actual UI, static loopback assets and synthetic registry only. No SSH, PTY,
// user files, external requests or writes to the system clipboard.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { serve } from './serve.mjs';

const { chromium } = createRequire(import.meta.url)('playwright-core');

async function check(page, url, language, bridge) {
  page.setDefaultTimeout(5500);
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.routeWebSocket('**/*', socket => { errors.push('Unexpected terminal'); socket.close(); });
  await page.route(url + 'bench/browser.mjs', route =>
    route.fulfill({ contentType: 'text/javascript', body: 'export function run() {}' }));
  await page.goto(url);
  await page.evaluate(async ({ language, bridge }) => {
    const { installFixture } = await import('/bench/browser.mjs?fixture');
    window.unexpected = installFixture();
    localStorage.setItem('supera.language', language);
    if (bridge) {
      const script = document.createElement('script');
      script.type = 'application/json';
      if (bridge === 'ssh') script.dataset.superaSsh = 'fixture';
      else script.src = '/_phone.mjs';
      document.head.append(script);
      localStorage.setItem('supera.extension.devices', 'on');
    }
    window.reads = 0;
    window.copied = [];
    Object.defineProperty(navigator, 'clipboard', { value: {
      async writeText(text) {
        if (window.denied) throw new Error('blocked');
        copied.push(text);
      },
    } });
    const fake = window.fetch;
    window.fetch = (url, options) => {
      // Opening Settings also starts the independent routing checks.
      if (url === '/api/route/detect' || url === '/api/route/local') return Promise.resolve(Response.json({}));
      if (url !== '/api/devices') return fake(url, options);
      if (new Headers(options.headers).get('x-supera-local') !== '1' ||
          (options.method || 'GET') !== 'GET' || options.body) unexpected.push('Invalid device request');
      reads++;
      const ok = () => Response.json({ devices: [{ alias: 'Studio', port: 5050, command: 'ignored' },
        { alias: 'a'.repeat(63), port: 4317 }] });
      switch (window.mode) {
        case 'list': return Promise.resolve(ok());
        case 'invalid': return Promise.resolve(Response.json({ devices: [{ alias: 'bad;command', port: 4317 }] }));
        case 'error': return Promise.resolve(Response.json({ error: 'private-data' }, { status: 409 }));
        case 'delay': return new Promise(resolve => {
          window.finish = () => resolve(ok());
          options.signal?.addEventListener('abort', () => { window.cancelled = true; });
        });
        default: return Promise.resolve(Response.json({ devices: [] }));
      }
    };
    await import('/app.mjs');
  }, { language, bridge });
  const en = language === 'en';
  const toggle = page.locator('#extension-devices');
  const menu = page.locator('#show-devices');
  const panel = page.locator('.devices-dialog[open]');
  const rows = panel.locator('.devices-entry');
  const open = async () => {
    if (!await page.locator('#settings-dialog').isVisible()) {
      const drawer = page.locator('#drawer-open');
      if (await drawer.isVisible() && await drawer.getAttribute('aria-expanded') === 'false') await drawer.click();
      await page.locator('#open-settings').click();
      await page.locator('#extensions-tab').click();
    }
    assert.equal(await page.locator('#rail-choices #show-devices').count(), 0);
    assert.equal(await page.locator('#extensions-devices #show-devices').count(), 1);
    await menu.waitFor();
    await menu.press('Enter');
    await panel.waitFor();
  };
  await page.locator('.session-row[data-session-id="t1"]').waitFor({ state: 'attached' });
  assert.equal(await menu.count(), 0);
  if (bridge) {
    assert.equal(await toggle.count(), 0);
    assert.equal(await page.evaluate(() => reads), 0);
    assert.deepEqual(errors, []);
    return;
  }
  assert.equal(await toggle.isChecked(), false);
  await toggle.evaluate(el => el.click());
  await menu.waitFor({ state: 'attached' });
  assert.equal(await page.evaluate(() => reads), 0);
  await open();
  const help = panel.locator('.devices-help[open]');
  await help.waitFor();
  assert.equal(await panel.locator('h2').innerText(), en ? 'SSH devices' : 'SSH 设备');
  assert.match(await help.innerText(), /supera ssh add studio --port 4317/);
  assert.equal(await page.evaluate(() => reads), 1);
  const reload = async mode => {
    await page.evaluate(mode => { window.mode = mode; }, mode);
    await panel.locator('.devices-refresh').click();
  };
  await reload('list');
  await rows.nth(1).waitFor();
  assert.deepEqual(await rows.locator('bdi').allTextContents(), ['Studio', 'a'.repeat(63)]);
  assert.equal(await rows.first().locator('small').innerText(), en ? 'SuperA port 5050' : 'SuperA 端口 5050');
  assert.ok(await panel.locator('.devices-body').evaluate(el => el.scrollWidth <= el.clientWidth));
  const command = 'supera ssh connect Studio';
  const copy = rows.first().locator('.device-copy');
  await copy.evaluate(el => el.click()); // Untrusted click must not write anything.
  assert.deepEqual(await page.evaluate(() => copied), []);
  await copy.click();
  assert.deepEqual(await page.evaluate(() => copied), [command]);
  await page.evaluate(() => { window.denied = true; });
  await copy.press('Enter');
  assert.equal(await page.evaluate(() => document.getSelection().toString()), command);
  for (const mode of ['invalid', 'error']) {
    await reload(mode);
    await panel.locator('.devices-status').filter({ hasText: 'supera ssh list' }).waitFor();
    assert.equal(await rows.count(), 0);
    assert.doesNotMatch(await panel.innerText(), /private-data|bad;command/);
  }
  await reload('delay');
  await page.waitForFunction(() => !!window.finish);
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => window.cancelled);
  await page.evaluate(() => { window.mode = ''; });
  await open();
  await help.waitFor();
  await page.evaluate(() => finish());
  assert.equal(await rows.count(), 0);
  await toggle.evaluate(el => el.click());
  await menu.waitFor({ state: 'detached' });
  assert.equal(await page.locator('.devices-dialog, link[href="/extensions/devices.css"]').count(), 0);
  assert.equal(await page.evaluate(() => reads), 6);
  assert.deepEqual(await page.evaluate(() => unexpected), []);
  assert.deepEqual(errors, []);
}

const server = await serve();
let browser;
try {
  browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--disable-background-networking'] });
  for (const [width, lang, bridge] of [[1220, 'zh-CN'], [350, 'en'], [1220, 'en', 'ssh'], [1220, 'zh-CN', 'phone']]) {
    const page = await browser.newPage({ viewport: { width, height: 820 }, reducedMotion: 'reduce', serviceWorkers: 'block' });
    try { await check(page, server.url, lang, bridge); }
    finally { await page.close(); }
  }
  console.log('Local SSH devices passed in Chrome ' + browser.version());
} finally {
  await browser?.close();
  await server.close();
}
