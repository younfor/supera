// Core interactions use the real page, a local fixture and no agent or upload.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { readFile } from 'node:fs/promises';
import { serve } from './serve.mjs';

const { chromium } = createRequire(import.meta.url)('playwright-core');
const essentials = ['code', 'quote', 'directory', 'folders', 'relay', 'turn-links', 'new-reply',
  'delivery-review', 'suggestions', 'compact', 'images', 'route-flight'];
const switches = [...essentials, 'extension-filter'].map(id => '#extension-' + id).join(',');

async function check(browser, url, legacy) {
  const page = await browser.newPage({
    viewport: { width: 1440, height: 900 }, serviceWorkers: 'block', reducedMotion: 'reduce',
  });
  page.setDefaultTimeout(5000);
  const errors = [], loaded = new Set();
  page.on('pageerror', error => errors.push(error.message));
  await page.routeWebSocket('**/*', socket => { errors.push('Unexpected terminal'); socket.close(); });
  await page.route('**/*', route => {
    const request = route.request();
    if (request.method() !== 'GET' || !request.url().startsWith(url)) {
      errors.push(request.method() + ' ' + request.url());
      return route.abort();
    }
    if (request.url() === url + 'bench/browser.mjs') {
      return route.fulfill({ contentType: 'text/javascript', body: 'export function run() {}' });
    }
    const name = new URL(request.url()).pathname.match(/^\/extensions\/([a-z-]+)\.mjs$/)?.[1];
    if (name) loaded.add(name);
    return route.continue();
  });
  await page.goto(url);
  await page.evaluate(async disabled => {
    const { installFixture } = await import('/bench/browser.mjs?fixture');
    window.unexpected = installFixture(chats => {
      chats.get('/api/sessions/t1/chat').timeline.at(-1).messages[1].text =
        '**Review complete**\n\n~~~js\nconst ready = true;\n~~~';
    });
    for (const id of disabled) localStorage.setItem('supera.extension.' + id, 'off');
    if (disabled.length) {
      localStorage.setItem('supera.builtin.code', 'on');
      localStorage.setItem('supera.language', 'en');
    }
    localStorage.setItem('supera.extension.deliverables', 'off');
    const fake = window.fetch;
    window.fetch = async (url, options) => {
      if (url === '/api/route/local') return Response.json({ state: 'off' });
      if (url === '/api/route/detect') return Response.json({ configured: true, provider: 'http', model: 'fixture' });
      return fake(url, options);
    };
    await import('/app.mjs');
  }, legacy ? essentials : []);

  const turn = page.locator('#hub-log [data-key="t1/turn10"]');
  const click = selector => page.locator(selector).click();
  await turn.locator('pre.chat-code').waitFor();
  await click('#open-settings');
  await click('#extensions-tab');
  await page.locator('#extension-query').waitFor();
  assert.equal(await page.locator(switches).count(), 0);
  await click('#general-tab');
  const restore = page.locator('#restore-interactions');
  assert.equal(await restore.isVisible(), legacy);
  if (legacy) {
    // Chat bubbles statically import the gallery. The draft preview controls
    // should still be inactive until the user restores built-in interactions.
    assert.deepEqual(essentials.filter(name => loaded.has(name)), ['images']);
    assert.equal(await page.locator('link[href="/extensions/images.css"]').count(), 0);
    assert.equal(await page.locator('.code-tools, .quote-selection, #session-path').count(), 0);
    assert.ok(await turn.locator('.task-directory').isHidden());
    await restore.click();
    assert.ok(await restore.isHidden());
    assert.deepEqual(await page.evaluate(ids => ids.filter(id =>
      localStorage.getItem('supera.extension.' + id) === 'off'), essentials), []);
    assert.equal(await page.evaluate(() => localStorage.getItem('supera.extension.deliverables')), 'off');
  }
  await click('#settings-close');
  await turn.locator('.code-tools [aria-pressed]').click();
  assert.equal(await turn.locator('pre.wrap-code').count(), 1);
  await turn.locator('.task-directory').click();
  await page.locator('#session-path').waitFor();
  assert.equal(await page.locator('#session-path code').textContent(), '/demo/app');
  await page.keyboard.press('Escape');

  const editor = page.locator('#route-draft');
  await editor.fill('Next step');
  await turn.locator('.hub-answer strong').evaluate(el => document.getSelection().selectAllChildren(el));
  await click('.quote-selection');
  const draft = '> Review complete\n\nNext step';
  assert.equal(await editor.inputValue(), draft);
  const { x, y, width, height } = await editor.boundingBox();
  const client = await page.context().newCDPSession(page);
  const image = fileURLToPath(new URL('../public/icon-180.png', import.meta.url));
  for (const type of ['dragEnter', 'dragOver', 'drop']) {
    await client.send('Input.dispatchDragEvent', { type, x: x + width / 2, y: y + height / 2,
      data: { items: [], files: [image], dragOperationsMask: 1 } });
  }
  await click('#route-images .image-preview');
  await page.locator('dialog.image-viewer[open] img[src^="data:image/png"]').waitFor();
  await page.keyboard.press('Escape');
  await click('#route-images .route-image-remove');
  assert.equal((await editor.inputValue()).trimEnd(), draft);
  const mixed = page.locator('#route-images');
  const png = (await readFile(image)).toString('base64');
  const paste = target => target.evaluate((field, encoded) => {
    const data = new DataTransfer();
    const file = new File([Uint8Array.from(atob(encoded), c => c.charCodeAt(0))], 'shot.png', { type: 'image/png' });
    data.items.add(file);
    field.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: data }));
  }, png);
  await editor.fill('前后');
  await editor.evaluate(input => input.setSelectionRange(1, 1));
  await paste(editor);
  await mixed.locator('img').waitFor();
  assert.ok(await editor.isHidden());
  assert.equal(await mixed.evaluate(el => el === document.activeElement), true);
  assert.equal(await editor.inputValue(), '前［图片 1］后');
  await page.keyboard.insertText('中');
  await paste(mixed);
  await mixed.locator('img').nth(1).waitFor();
  assert.equal(await mixed.locator('.image-preview').count(), 2);
  assert.deepEqual(await mixed.evaluate(el => Array.from(el.childNodes, n =>
    n.nodeType === 3 ? n.data : n.querySelector('img') ? 'thumb' : 'other').filter(Boolean)),
    ['前', 'thumb', '中', 'thumb', '后']);
  assert.doesNotMatch(await mixed.innerText(), /图片|Image/);
  if (process.env.SUPERA_CAPTURE) {
    await page.mouse.move(0, 0);
    await page.locator('.route-entry').screenshot({ path: 'inline-' + legacy + '.png' });
  }
  await page.keyboard.press('Backspace');
  assert.equal(await editor.inputValue(), '前［图片 1］中后');
  await page.keyboard.press('Control+z');
  assert.equal(await editor.inputValue(), '前［图片 1］中［图片 2］后');
  await mixed.locator('.route-image-remove').first().click();
  assert.equal(await editor.inputValue(), '前中［图片 1］后');
  await page.keyboard.press('Shift+Enter');
  await page.keyboard.insertText('继续');
  assert.equal(await editor.inputValue(), '前中［图片 1］\n继续后');
  await page.keyboard.press('ControlOrMeta+a');
  await page.keyboard.press('Backspace');
  assert.equal(await editor.inputValue(), '');
  assert.ok(await editor.isVisible());
  assert.equal(await mixed.locator('img').count(), 0);
  assert.equal(await page.locator(switches).count(), 0);
  assert.deepEqual(await page.evaluate(() => window.unexpected), []);
  assert.deepEqual(errors, []);
  await page.close();
}

const server = await serve();
let browser;
try {
  browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--disable-background-networking'] });
  for (const legacy of [false, true]) await check(browser, server.url, legacy);
  console.log('Built-in interactions and legacy preference recovery passed in Chrome ' + browser.version());
} finally {
  await browser?.close();
  await server.close();
}
