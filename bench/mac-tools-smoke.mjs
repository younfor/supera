// Test the page end of the Mac bridge with synthetic sessions. The WKWebView
// side (including trusted input) lives in mac/workspace-tools-test.sh.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { serve } from './serve.mjs';
const { chromium } = createRequire(import.meta.url)('playwright-core');
const server = await serve();
let browser;
try {
  browser = await chromium.launch({ channel: 'chrome', headless: true });
  const page = await browser.newPage({ viewport: { width: 1100, height: 786 } });
  page.setDefaultTimeout(5000);
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.routeWebSocket('**/*', socket => { errors.push('Unexpected terminal'); socket.close(); });
  await page.route(server.url + 'bench/browser.mjs', route =>
    route.fulfill({ contentType: 'text/javascript', body: 'export function run() {}' }));
  await page.goto(server.url);
  await page.evaluate(async () => {
    const { installFixture } = await import('/bench/browser.mjs?fixture');
    window.unexpected = installFixture();
    const fake = window.fetch;
    window.fetch = async (url, options) => {
      if (url === '/api/route/local') return Response.json({ state: 'off' });
      if (url === '/api/route/detect') return Response.json({ provider: 'http', model: 'fixture', configured: true });
      return fake(url, options);
    };
    localStorage.setItem('supera.extension.quick-draft', 'on');
    localStorage.setItem('supera.extension.task-status', 'on');
    await import('/app.mjs');
  });
  await page.locator('.session-row').first().waitFor({ state: 'attached' });
  await page.locator('#open-settings').click();
  await page.locator('#extensions-tab').click();
  const quick = page.locator('#extension-quick-draft');
  const clip = page.locator('#extension-selection-service');
  const bar = page.locator('#extension-task-status');
  assert.ok(await quick.isHidden() && await bar.isHidden());
  const flags = state => page.evaluate(state => { document.documentElement.dataset.macTools = state; }, state);
  await flags('00');
  await quick.waitFor();
  assert.ok(!await quick.isChecked() && !await bar.isChecked());
  assert.ok(await clip.isHidden());
  await flags('110');
  await clip.waitFor();
  assert.ok(!await clip.isChecked());
  await page.waitForFunction(() => window.superaInsertQuickDraft && document.documentElement.dataset.taskCounts === '0,0,0,0');
  assert.ok(await quick.isChecked() && await bar.isChecked());
  const transfer = text => page.evaluate(text => window.superaInsertQuickDraft(text), text);
  assert.equal(await transfer('modal'), false);
  await page.locator('#extension-attention').click();
  await page.waitForFunction(() => document.documentElement.dataset.taskCounts === '0,0,0,1');
  await page.locator('#settings-close').click();
  const input = page.locator('#route-draft');
  await input.fill('原草稿');
  assert.equal(await transfer('overwrite'), false);
  assert.equal(await input.inputValue(), '原草稿');
  await input.fill('');
  await input.dispatchEvent('compositionstart');
  assert.equal(await transfer('IME'), false);
  await input.dispatchEvent('compositionend');
  assert.equal(await transfer('x'.repeat(60001)), false);
  const value = "笔记 🌅\nonly a draft ' \" <button>";
  assert.equal(await transfer(value), true);
  assert.equal(await input.inputValue(), value);
  assert.equal(await transfer(value), false);
  await flags('00');
  await page.waitForFunction(() => !window.superaInsertQuickDraft && !document.documentElement.dataset.taskCounts);
  assert.equal(await input.inputValue(), value);
  await flags('001');
  await page.waitForFunction(() => window.superaInsertSelectionDraft);
  const paste = text => page.evaluate(text => window.superaInsertSelectionDraft(text), text);
  assert.equal(await paste('overwrite'), false);
  await input.fill('');
  assert.equal(await paste('\u0000'), false);
  assert.equal(await paste(value), true);
  assert.equal(await input.inputValue(), value);
  await flags('000');
  await page.waitForFunction(() => !window.superaInsertSelectionDraft);
  assert.deepEqual(await page.evaluate(() => unexpected), []);
  assert.deepEqual(errors, []);
  console.log('Mac host controls passed in Chrome ' + browser.version());
} finally {
  await browser?.close();
  await server.close();
}
