// Optional Chrome check using the local fixture and the same driver as shell-smoke.mjs.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { serve } from './serve.mjs';

const { chromium } = createRequire(import.meta.url)('playwright-core');
const server = await serve();
let browser;
try {
  browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--disable-background-networking'] });
  await check('zh-CN', { width: 1360, height: 800 });
  await check('en', { width: 420, height: 900 });
  console.log('Detail draft recovery passed in Chrome ' + browser.version());
} finally {
  await browser?.close();
  await server.close();
}

async function check(language, viewport) {
  const page = await browser.newPage({ viewport, reducedMotion: 'reduce' });
  page.setDefaultTimeout(5000);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  // Skip the timed benchmark. The static server still blocks network connections.
  await page.route(server.url + 'bench/browser.mjs', route =>
    route.fulfill({ contentType: 'text/javascript', body: 'export function run() {}' }));
  await page.goto(server.url);
  await page.evaluate(async lang => {
    const { installFixture } = await import('/bench/browser.mjs?detail');
    const unexpected = installFixture();
    localStorage.setItem('supera.language', lang);
    const fixture = window.fetch;
    const inventory = await (await fixture('/api/sessions')).json();
    const target = inventory.sessions.find(s => s.id === 't3');
    target.createdAt = Date.now();
    const mock = window.mock = { calls: [], unexpected, target };
    window.fetch = async (url, init) => {
      if (url === '/api/sessions') return Response.json(inventory);
      if (url === '/api/route/plan') {
        const body = JSON.parse(init.body);
        mock.calls.push([body.currentSessionId, body.currentOnly, body.text, body.currentCreatedAt, body.currentHarness]);
        return Response.json({ action: 'continue', sessionId: body.currentSessionId, routeId: 'mock' });
      }
      if (url === '/api/route/dispatch') {
        const sent = await new Promise(resolve => { mock.release = resolve; });
        delete mock.release;
        if (sent) return Response.json({ delivery: 'sent', session: target });
        return Response.json({ delivery: 'not_sent', error: 'Test failure' }, { status: 503 });
      }
      return fixture(url, init);
    };
    await import('/app.mjs');
  }, language);

  const editor = page.locator('#hub-draft');
  const saved = page.locator('#hub-compose-status .hub-unsent');
  const select = async id => {
    const drawer = page.locator('#drawer-open');
    if (await drawer.isVisible()) await drawer.click();
    await page.locator('.session-row[data-session-id="' + id + '"]').click();
    await page.locator('#hub-thread [data-key^="' + id + '/"]').first().waitFor();
  };
  const submit = async next => {
    await editor.press('Enter');
    await page.waitForFunction(() => window.mock.release !== undefined);
    if (next) await editor.fill(next);
    await page.evaluate(sent => window.mock.release(sent), !next);
    await page.waitForFunction(() => !window.mock.release && !document.querySelector('.hub-unsent button:disabled'));
  };
  const first = 'A\n草稿 <1>', second = 'B', last = 'C';
  await select('t3');
  await editor.fill(first);
  await submit(second);
  await saved.waitFor();
  assert.equal(await editor.inputValue(), second);
  await submit(last);
  assert.equal(await editor.inputValue(), last);
  await submit();
  await select('t2');
  assert.equal(await saved.count(), 0);
  await select('t3');
  assert.equal(await editor.inputValue(), '');
  await saved.locator('summary').click();
  assert.deepEqual(await saved.locator('pre').allTextContents(), [second, first]);

  // Swap the older failed send into a nonempty draft. Keep its replacement,
  // and discard only the selected message without resubmitting either one.
  await editor.fill('D');
  const swap = saved.locator('.recover-draft button:first-of-type').last();
  assert.equal(await swap.innerText(), language === 'en' ? 'Swap draft' : '换回草稿');
  await swap.click();
  assert.equal(await editor.inputValue(), first);
  await saved.locator('summary').click();
  assert.deepEqual(await saved.locator('pre').allTextContents(), ['D', second]);
  await saved.locator('.recover-draft button:last-of-type').last().click();
  assert.deepEqual(await saved.locator('pre').allTextContents(), ['D']);

  const createdAt = await page.evaluate(() => window.mock.target.createdAt);
  await page.evaluate(() => {
    window.mock.target.createdAt++;
    window.mock.target.title = 'Replacement';
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await page.locator('#hub-process .hub-expand').filter({ hasText: 'Replacement' }).waitFor();
  assert.equal(await editor.inputValue(), '');
  assert.equal(await saved.count(), 0);
  assert.deepEqual(await page.evaluate(() => window.mock.calls), [first, second, last].map(text => ['t3', true, text, createdAt, 'codex']));
  assert.deepEqual(await page.evaluate(() => window.mock.unexpected), []);
  assert.deepEqual(errors, []);
  await page.close();
}
