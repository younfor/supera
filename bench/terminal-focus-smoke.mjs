// Chrome with a delayed, in-memory terminal. No host clipboard, PTY or agent.
import assert from 'node:assert/strict';
import { mkdir, readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { serve } from './serve.mjs';

const { chromium } = createRequire(import.meta.url)('playwright-core');
const html = await readFile(new URL('../public/index.html', import.meta.url), 'utf8');
const sessions = ['codex', 'claude', 'antigravity', 'pi', 'trae'].map((harness, i) => ({
  id: 't' + i, title: harness, cwd: '/demo', state: 'idle', createdAt: 100 + i, updatedAt: 1000 - i, harness, chat: true,
}));

async function checkImageInput(page, editor, touch) {
  const picker = page.locator('#route-image-pick');
  await editor.waitFor();
  if (touch) {
    const [chooser] = await Promise.all([page.waitForEvent('filechooser'), picker.tap()]);
    assert.equal(await chooser.element().getAttribute('id'), 'route-image-file');
    await chooser.setFiles([]);
    return;
  }

  const viewport = page.viewportSize();
  for (const width of [390, viewport.width]) {
    await page.setViewportSize({ ...viewport, width });
    assert.equal(await picker.evaluate(el => getComputedStyle(el).display), 'none');
  }
  await editor.focus();
  await page.keyboard.press('Tab');
  assert.equal(await picker.evaluate(el => el === document.activeElement), false);

  const image = await readFile(new URL('../public/icon-180.png', import.meta.url));
  for (const type of ['paste', 'drop']) {
    await editor.evaluate((el, { type, png }) => {
      const data = new DataTransfer();
      const bytes = Uint8Array.from(atob(png), c => c.charCodeAt(0));
      data.items.add(new File([bytes], 'sample.png', { type: 'image/png' }));
      const options = { bubbles: true, cancelable: true };
      el.dispatchEvent(type === 'paste'
        ? new ClipboardEvent(type, { ...options, clipboardData: data })
        : new DragEvent(type, { ...options, dataTransfer: data }));
    }, { type, png: image.toString('base64') });
    await page.locator('#route-images img').waitFor();
    await page.locator('#route-images .route-image-remove').click();
    await page.locator('#route-images img').waitFor({ state: 'detached' });
  }
}

// Replay WebKit edits in one task. A deferred read of textarea.value will
// see the next word, or an empty field after Enter, instead of this edit.
async function rapidIme(field) {
  document.documentElement.dataset.superaMac = 'true';
  const key = (type, code = 229) => {
    const event = new KeyboardEvent(type, { key: code === 13 ? 'Enter' : 'Process', bubbles: true, cancelable: true });
    Object.defineProperty(event, 'keyCode', { value: code });
    Object.defineProperty(event, 'charCode', { value: type === 'keypress' ? code : 0 });
    field.dispatchEvent(event);
  };
  const edit = (inputType, data, isComposing = false) => {
    field.dispatchEvent(new InputEvent('input', { inputType, data, isComposing, bubbles: true, composed: true }));
  };
  const composition = (type, data) => field.dispatchEvent(new CompositionEvent('composition' + type, { data, bubbles: true }));
  function insert(text) {
    key('keydown');
    field.value += text;
    edit('insertText', text);
    key('keyup');
  }
  function compose(preedit, text) {
    const before = field.value;
    key('keydown');
    composition('start', '');
    composition('update', preedit);
    field.value += preedit;
    edit('insertCompositionText', preedit, true);
    const preview = field.closest('.xterm').querySelector('.composition-view.active');
    if (preview?.textContent !== preedit) throw new Error('Missing IME preview');
    field.value = before;
    edit('deleteCompositionText', null, true);
    if (text) {
      field.value += text;
      edit('insertFromComposition', text, true);
    }
    composition('end', text);
    key('keypress', 13);
    key('keyup');
  }
  for (let n = 0; n < 12; n++) {
    for (const c of 'supera') insert(c);
    compose('wo', 'wo');
    compose('ni', '你');
    compose('cancel', '');
    insert('a');
    key('keydown');
    field.value = field.value.slice(0, -1);
    edit('deleteContentBackward', null);
    key('keyup');
  }
  if (field.closest('.xterm').querySelector('.composition-view.active')) throw new Error('Stale IME preview');
}

// Simulate WebKit committing text without the legacy printable keypress.
function shiftedEdit(field) {
  // A shifted key can also reach the terminal with no text events at all.
  const s = { key: 'S', code: 'KeyS', keyCode: 83, shiftKey: true, bubbles: true, cancelable: true };
  field.dispatchEvent(new KeyboardEvent('keydown', s));
  field.dispatchEvent(new KeyboardEvent('keyup', s));
  // Late character notifications for a consumed key must not duplicate S.
  field.dispatchEvent(new KeyboardEvent('keydown', s));
  field.dispatchEvent(new KeyboardEvent('keypress', { ...s, charCode: 83 }));
  field.dispatchEvent(new InputEvent('input', { inputType: 'insertText', data: 'S', composed: true, bubbles: true }));
  field.dispatchEvent(new KeyboardEvent('keyup', s));
  for (const key of 'SO') {
    const props = { key, code: 'Key' + key, keyCode: key.charCodeAt(0), shiftKey: true, bubbles: true };
    field.dispatchEvent(new KeyboardEvent('keydown', props));
    field.dispatchEvent(new InputEvent('input', { inputType: 'insertText', data: key, composed: true, bubbles: true }));
    field.dispatchEvent(new KeyboardEvent('keyup', props));
  }
}

async function check(browser, url, touch) {
  const page = await browser.newPage({
    viewport: { width: touch ? 390 : 1100, height: 760 }, hasTouch: touch, isMobile: touch,
    serviceWorkers: 'block', reducedMotion: 'reduce',
  });
  page.setDefaultTimeout(5000);
  await page.addInitScript(lang => localStorage.setItem('supera.language', lang), touch ? 'en' : 'zh-CN');
  const errors = [], sockets = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.route('**/*', route => {
    const req = route.request();
    if (!req.url().startsWith(url) || req.method() !== 'GET') {
      errors.push(req.method() + ' ' + req.url());
      return route.abort();
    }
    const path = new URL(req.url()).pathname;
    if (path === '/') return route.fulfill({ contentType: 'text/html', body: html });
    if (!path.startsWith('/api/')) return route.continue();
    if (path === '/api/sessions') return route.fulfill({ json: {
      sessions, harnesses: sessions.map(({ harness: id }) => ({ id, label: id, available: true })),
      router: { configured: true, provider: 'codex', model: 'fixture' },
    } });
    if (path.endsWith('/chat')) {
      const id = path.split('/').at(-2);
      const messages = [{ id: 'u', role: 'user', text: 'prompt ' + id },
        { id: 'a', role: 'assistant', text: 'answer ' + id }];
      return route.fulfill({ json: { status: 'ready', threadId: id, messages,
        timeline: [{ id: 'u', messages, steps: [], status: 'completed' }] } });
    }
    return route.fulfill({ json: {} });
  });
  let input = '';
  await page.routeWebSocket('**/*', socket => {
    sockets.push(socket);
    socket.onMessage(data => {
      if (typeof data === 'string') return;
      input += data.toString();
      if (input.endsWith('\r')) socket.send(Buffer.from('received'));
    });
  });
  await page.goto(url);
  const editor = page.locator('#route-draft');
  const click = selector => touch ? page.tap(selector) : page.click(selector);
  const terminal = '#terminal-surface .xterm-helper-textarea';
  const activate = id => page.locator(id).evaluate(el => el.click()); // Mac menu action
  for (const [i, session] of sessions.entries()) {
    if (touch) await click('#drawer-open');
    await click('.session-row[data-session-id="' + session.id + '"]');
    await page.locator('#chat-history .chat-message.assistant').getByText('answer ' + session.id).waitFor();
    if (!i) await checkImageInput(page, editor, touch);
    await editor.fill('keep draft');
    await click('#terminal-tab');
    await page.locator(terminal + ':disabled').waitFor({ state: 'attached' });
    if (!touch) {
      await activate('#terminal-tab');
      assert.equal(await page.locator('#terminal-surface:focus').count(), 1);
      if (i === 1) await editor.focus(); // Moved focus before the handshake.
    }
    assert.equal(sockets.length, i + 1);
    sockets[i].send(JSON.stringify({ type: 'status', status: 'attached' }));
    await page.locator(terminal + ':enabled').waitFor({ state: 'attached' });
    if (touch) assert.equal(await page.locator('textarea:focus, input:focus').count(), 0);
    else if (i === 1) assert.equal(await editor.evaluate(el => el === document.activeElement), true);
    else assert.equal(await page.locator(terminal + ':focus').count(), 1);
    if (!i) {
      if (!touch) await page.locator('#route-resize').press('ArrowUp');
      await page.locator('#route-image-file').setInputFiles({
        name: 'image.png', mimeType: 'image/png',
        buffer: await readFile(new URL('../public/icon-180.png', import.meta.url)),
      });
      const thumb = page.locator('#route-images img');
      await thumb.waitFor();
      const original = await thumb.getAttribute('src');
      await editor.evaluate(el => el.setSelectionRange(2, 6));
      const state = () => editor.evaluate(el => ({
        text: el.value, selection: [el.selectionStart, el.selectionEnd], height: el.offsetHeight,
        preference: localStorage.getItem('supera.route-editor-height'),
      }));
      const before = await state();
      if (!touch) assert.ok(before.preference);
      const fold = page.locator('#route-fold');
      const height = () => page.locator('#terminal-surface').evaluate(el => el.offsetHeight);
      const initial = await height();
      const capture = async name => {
        if (!process.env.SUPERA_CAPTURE) return;
        await mkdir('output/playwright', { recursive: true });
        await page.screenshot({ path: 'output/playwright/' + name + (touch ? '-phone' : '') + '.png' });
      };
      await capture('expanded');
      await click('#route-fold');
      assert.equal(await fold.getAttribute('aria-expanded'), 'false');
      assert.ok(await editor.isHidden() && await thumb.isHidden());
      assert.equal(await page.textContent('#route-fold-status'), touch ? 'Draft' : '有草稿');
      assert.ok(await height() > initial + 80);
      await capture('collapsed');
      if (touch) await click('#route-fold');
      else await fold.press('Enter');
      assert.equal(await fold.getAttribute('aria-expanded'), 'true');
      assert.equal(await page.locator('#route-images:focus').count(), 1);
      assert.deepEqual(await state(), before);
      assert.ok(await thumb.isVisible());
      assert.equal(await thumb.getAttribute('src'), original);
      assert.equal(await height(), initial);
      assert.equal(input, '');
      await click('.route-image-remove');
      await editor.fill('keep draft');
    }
    if (touch) continue;
    await editor.focus();
    await activate('#terminal-tab');
    assert.equal(await page.locator(terminal + ':focus').count(), 1);
    const target = page.locator('#route-harness-button');
    assert.equal(await target.textContent(), '终端直发');
    assert.equal(await page.locator('#route-harness').inputValue(), '');
    if (session.harness === 'antigravity') {
      await click('#route-fold');
      await page.locator(terminal).focus();
      assert.ok(await editor.isHidden());
      await target.click();
      await click('#route-harness-menu [data-value=""]');
      assert.equal(await target.textContent(), '自动路由');
      assert.equal(await page.locator('#route-draft:focus').count(), 1);
      assert.equal(await editor.inputValue(), 'keep draft');
      await activate('#terminal-tab');
      assert.equal(await target.textContent(), '终端直发');
    }
    input = '';
    await page.locator(terminal).evaluate(rapidIme);
    await page.keyboard.press('Shift+KeyS');
    await page.keyboard.press('s');
    await page.locator(terminal).evaluate(shiftedEdit);
    if (!i) await page.keyboard.type('sample');
    else await page.evaluate(() => {
      const clipboardData = new DataTransfer();
      clipboardData.setData('text/plain', 'sample');
      document.activeElement.dispatchEvent(new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }));
    });
    await page.keyboard.press('Enter');
    await page.locator('.xterm-rows').getByText('received').waitFor();
    assert.equal(input, 'superawo你a\x7f'.repeat(12) + 'SsSSSOsample\r');
    await activate('#chat-tab');
    await page.locator('#chat-history .chat-message.user').getByText('prompt ' + session.id).waitFor();
    assert.equal(await editor.evaluate(el => el === document.activeElement), true);
    assert.equal(await editor.inputValue(), 'keep draft');
  }
  // A newer background task must not take over on reload. Chat and Terminal
  // are independent per task, including menu actions and tablist navigation.
  const visit = async id => {
    if (touch) await click('#drawer-open');
    await click('.session-row[data-session-id="' + id + '"]');
  };
  const expectTab = async (title, tab) => {
    await page.locator('#active-title').filter({ hasText: title }).waitFor();
    await page.locator('#' + tab + '-tab[aria-selected=true]').waitFor();
    await page.locator('#' + tab + '-panel:not([hidden])').waitFor();
  };
  await editor.fill('');
  input = '';
  if (!touch) await page.locator('#chat-tab').press('End');
  await expectTab('trae', 'terminal');
  await visit('t0');
  if (touch) await click('#chat-tab');
  await expectTab('codex', 'chat');
  await visit('t4');
  await expectTab('trae', 'terminal');
  await page.reload();
  await expectTab('trae', 'terminal');
  await visit('t0');
  await expectTab('codex', 'chat');
  await visit('t4');
  await activate('#chat-tab');
  await page.reload();
  await expectTab('trae', 'chat');
  assert.equal(input, '');
  assert.deepEqual(errors, []);
  await page.close();
}

const server = await serve();
let browser;
try {
  browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--disable-background-networking'] });
  for (const touch of [false, true]) await check(browser, server.url, touch);
  console.log('Terminal focus checks passed in Chrome ' + browser.version());
} finally {
  await browser?.close();
  await server.close();
}
