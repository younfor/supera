// Browser regression test for the actual pairing page. Loopback, disposable
// browser storage and a fake upstream only. No terminal, real network or camera.
import assert from 'node:assert/strict';
import { serve } from './serve.mjs';
import { createRequire } from 'node:module';
import { startLan } from '../mac/lan.mjs';

const require = createRequire(import.meta.url);
const QRCode = require('qrcode-terminal/vendor/QRCode');
const engines = require('playwright-core');
const engine = process.env.PHONE_ENGINE || 'webkit';
const browser = await engines[engine].launch({ headless: true, executablePath: process.env.PHONE_BROWSER });
const fixture = await serve({ phone: true });
const origin = new URL(fixture.url).origin;
const open = preferredPort => startLan({ origin, address: '127.0.0.1', preferredPort }, ip => peer => peer === ip);
let share;
const images = process.env.PHONE_SHOTS;
const errors = [];
async function screenshot(page, name) {
  if (images) await page.screenshot({ path: images + '/' + name + '.png' });
}
async function photo(page, invitation) {
  const qr = new QRCode(-1, 1);
  qr.addData(invitation);
  qr.make();
  const png = await page.evaluate(rows => {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = (rows.length + 8) * 8;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = '#111';
    rows.forEach((row, y) => row.forEach((bit, x) => {
      if (bit) ctx.fillRect(32 + x * 8, 32 + y * 8, 8, 8);
    }));
    return canvas.toDataURL().split(',')[1];
  }, qr.modules);
  await page.locator('#photo').setInputFiles({ name: 'pair.png', mimeType: 'image/png', buffer: Buffer.from(png, 'base64') });
}
try {
  share = await open(0);
  const url = new URL(share.url).origin + '/';
  const port = Number(new URL(url).port);
  for (const standalone of [false, true]) {
    const page = await browser.newPage({
      viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, locale: 'zh-CN',
      userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_4 like Mac OS X) AppleWebKit/605.1.15 Version/18.4 Mobile/15E148 Safari/604.1',
    });
    page.setDefaultTimeout(7000);
    page.on('pageerror', e => errors.push(e.message));
    const requests = [];
    page.on('request', r => requests.push([r.method(), new URL(r.url()).pathname]));
    await page.addInitScript(value => Object.defineProperty(navigator, 'standalone', { value }), standalone);
    await page.goto(url);
    await page.locator('#camera').waitFor();
    assert.equal(await page.locator('#install').isVisible(), !standalone);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    if (!standalone) {
      await page.locator('#install').click();
      await page.locator('dialog[open]').waitFor();
      await screenshot(page, 'add');
      await page.locator('#done').click();
      await page.goto(share.url);
    } else {
      await screenshot(page, 'home');
      await page.locator('#paste').click();
      await page.locator('#link').fill('https://example.org/#pair=' + 'a'.repeat(43));
      await page.locator('#go').click();
      assert.equal(requests.filter(([method]) => method === 'POST').length, 0);
      assert.equal(await page.locator('#link').inputValue(), '');
      await page.locator('#paste').click();
      await photo(page, share.url);
    }
    await page.locator('#phone-curtain').waitFor({ state: 'attached' });
    await page.locator('#phone-curtain').waitFor({ state: 'hidden' });
    await page.locator('.session-row').first().waitFor({ state: 'attached' });
    await page.locator('#hub-log .hub-answer strong').first().waitFor({ state: 'attached' });
    assert.equal(page.url(), url);
    assert.equal(share.paired(), true);
    assert.deepEqual(requests.filter(([method]) => method === 'POST'), [['POST', '/_pair']]);
    assert.equal(await page.locator('#phone-install').count(), standalone ? 0 : 1);
    await page.locator('#route-draft').waitFor({ state: 'visible' });
    await screenshot(page, 'workspace');
    if (!standalone) {
      await page.locator('#drawer-open').click();
      await page.locator('#phone-install').click();
      await page.locator('#phone-install-guide[open]').waitFor();
      await screenshot(page, 'guide');
      await page.locator('#phone-install-guide button').click();
    }
    await share.close();
    await page.locator('#phone-curtain[open]').waitFor();
    if (standalone) {
      await screenshot(page, 'disconnect');
      share = await open(port);
      page.once('dialog', d => d.accept());
      await page.locator('#phone-pair-again').click();
      await page.locator('#paste').click();
      await page.locator('#link').fill(share.url);
      await page.locator('#go').click();
      await page.locator('#phone-curtain').waitFor({ state: 'attached' });
      await page.locator('#hub-log .hub-answer strong').first().waitFor({ state: 'attached' });
      assert.equal(share.paired(), true);
      assert.equal(page.url(), url);
      await share.close();
    }
    await page.close();
    if (!standalone) share = await open(port);
  }
  assert.deepEqual(errors, []);
  console.log('Phone, Home Screen, QR photo, reconnect and revocation passed on', engine, browser.version());
} finally {
  await share?.close();
  await fixture.close();
  await browser.close();
}
