// Optional Chrome check, with a mock workspace and local test documents only.
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { serve } from './serve.mjs';

const { chromium } = createRequire(import.meta.url)('playwright-core');
const root = await mkdtemp(join(tmpdir(), 'supera-text-'));
const sample = join(root, 'notes.txt');
const hidden = join(root, '.hidden.txt');
const image = fileURLToPath(new URL('../public/icon-180.png', import.meta.url));
const server = await serve();
let browser;
try {
  await writeFile(sample, '登录、退出均通过。\r\n请复测窗口恢复。');
  await writeFile(hidden, 'Hidden notes');
  browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--disable-background-networking'] });
  await check('zh-CN');
  await check('en');
  console.log('Local text drop and preview passed in Chrome ' + browser.version());
} finally {
  await browser?.close();
  await server.close();
  await rm(root, { recursive: true, force: true });
}

async function check(language) {
  const page = await browser.newPage({
    viewport: { width: 1350, height: 825 }, serviceWorkers: 'block', reducedMotion: 'reduce',
  });
  page.setDefaultTimeout(5000);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.routeWebSocket('**/*', socket => { errors.push('Unexpected terminal'); return socket.close(); });
  await page.route(server.url + 'bench/browser.mjs', route =>
    route.fulfill({ contentType: 'text/javascript', body: 'export function run() {}' }));
  await page.goto(server.url);
  await page.evaluate(async lang => {
    const { installFixture } = await import('/bench/browser.mjs?import');
    const unexpected = installFixture();
    localStorage.setItem('supera.language', lang);
    localStorage.setItem('supera.extension.text-import', 'on');
    localStorage.setItem('supera.extension.images', 'on');
    if (lang === 'en') localStorage.setItem('supera.theme', 'herdr-yellow');
    const fetchFixture = window.fetch;
    const inventory = await (await fetchFixture('/api/sessions')).json();
    inventory.extensions.temporary = inventory.extensions['shared-context'] = true;
    for (const session of inventory.sessions) session.createdAt = Date.now() - 600000;
    inventory.sessions.at(-1).temporary = true;
    window.fetch = (url, init) => {
      if (url === '/api/sessions') return Promise.resolve(Response.json(inventory));
      if (url === '/api/sessions/t8/model' || url === '/api/sessions/t8/model?controls=1') {
        return Promise.resolve(Response.json({ model: 'fixture' }));
      }
      return fetchFixture(url, init);
    };
    const state = window.fixture = { unexpected, reads: [] };
    const read = File.prototype.arrayBuffer;
    File.prototype.arrayBuffer = async function () {
      state.reads.push(this.name);
      if (state.delay) await new Promise(resolve => { state.release = resolve; });
      return read.call(this);
    };
    await import('/app.mjs');
  }, language);
  const editor = page.locator('#route-draft');
  const preview = page.locator('.text-import-dialog');
  const pin = id => page.locator('#hub-log [data-key="' + id + '/turn10"] .hub-ask').first().click();
  const client = await page.context().newCDPSession(page);
  async function drop(payload, mimeType = 'text/plain') {
    const rect = await page.locator('#route-draft:visible, #route-images:visible').boundingBox();
    const x = rect.x + rect.width / 2, y = rect.y + rect.height / 2;
    const contents = Array.isArray(payload) ? { items: [], files: payload } : { items: [{ mimeType, data: payload }] };
    for (const type of ['dragEnter', 'dragOver', 'drop']) {
      await client.send('Input.dispatchDragEvent', { type, x, y, data: { ...contents, dragOperationsMask: 1 } });
    }
  }
  await page.locator('.text-import-note').waitFor({ state: 'attached' });
  await page.locator('#hub-log [data-key="t1/turn10"] .reference-pick').waitFor();
  await drop([sample]);
  assert.deepEqual(await page.evaluate(() => fixture.reads), []);
  await pin('t1');
  const draft = '请整理变更';
  await editor.fill(draft);
  await page.evaluate(() => document.fonts.ready);
  await page.locator('#hub-log [data-key="t1/turn10"] .chat-message-body.markdown strong').first().scrollIntoViewIfNeeded();
  // Dragging a word starts on a text node. Hold briefly for native selection drag.
  const point = await page.evaluate(() => {
    const word = document.querySelector('#hub-log [data-key="t1/turn10"] .chat-message-body.markdown strong');
    const range = document.createRange();
    range.selectNodeContents(word);
    const selection = document.getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
    const { x, y } = range.getBoundingClientRect();
    return { x: x + 6, y: y + 7 };
  });
  const end = await editor.boundingBox();
  await page.mouse.move(point.x, point.y);
  await page.mouse.down();
  await page.waitForTimeout(250);
  await page.mouse.move(end.x + 10, end.y + 10, { steps: 20 });
  await page.mouse.move(end.x + 12, end.y + 12);
  await page.mouse.up();
  await preview.waitFor();
  assert.equal(await preview.locator('pre').textContent(), '> 检索索引');
  await preview.locator('.button.subtle').click();
  await drop('第一行\n第二行');
  await preview.waitFor();
  assert.equal(await preview.locator('pre').textContent(), '> 第一行\n> 第二行');
  await page.keyboard.press('Escape');
  await preview.waitFor({ state: 'detached' });
  assert.equal(await editor.inputValue(), draft);
  await drop('https://example.invalid', 'text/uri-list');
  await drop('password: example');
  await drop([hidden]);
  await drop([sample, image]);
  assert.equal(await preview.count(), 0);
  assert.equal(await page.locator('#route-images img').count(), 0);
  assert.deepEqual(await page.evaluate(() => fixture.reads), []);
  await drop('不要插入旧草稿');
  await preview.waitFor();
  await page.evaluate(() => document.getElementById('route-draft').dispatchEvent(new Event('draft-context')));
  assert.equal(await preview.count(), 0);
  assert.equal(await editor.inputValue(), draft);
  await drop([sample]);
  await preview.waitFor();
  const excerpt = '> 登录、退出均通过。\n> 请复测窗口恢复。';
  assert.equal(await preview.locator('pre').textContent(), excerpt);
  assert.equal(await editor.inputValue(), draft);
  await preview.locator('.button.primary').click();
  const complete = draft + '\n\n' + excerpt + '\n\n';
  assert.equal(await editor.inputValue(), complete);
  await page.evaluate(() => { fixture.delay = true; });
  await drop([sample]);
  await page.waitForFunction(() => Boolean(fixture.release));
  await pin('t2');
  await page.evaluate(() => { fixture.delay = false; fixture.release(); });
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  assert.equal(await preview.count(), 0);
  assert.equal(await editor.inputValue(), complete);
  await drop([image]);
  await page.locator('#route-images img').waitFor();
  await drop([sample]);
  assert.deepEqual(await page.evaluate(() => fixture.reads), ['notes.txt', 'notes.txt']);
  assert.equal(await preview.count(), 0);
  await page.locator('#session-list .session-row[data-session-id="t8"]').click();
  await page.locator('.workspace[data-temporary]').waitFor();
  await drop([sample]);
  assert.deepEqual(await page.evaluate(() => fixture.reads), ['notes.txt', 'notes.txt']);
  assert.equal(await editor.inputValue(), '');
  assert.equal(await preview.count(), 0);
  assert.deepEqual(await page.evaluate(() => fixture.unexpected), []);
  assert.deepEqual(errors, []);
  await page.close();
}
