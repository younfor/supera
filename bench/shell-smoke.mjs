// Optional end-to-end check of the production UI. No agents, PTYs or real workspaces.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { serve } from './serve.mjs';

let chromium;
try {
  ({ chromium } = createRequire(import.meta.url)('playwright-core'));
} catch (error) {
  if (error.code !== 'MODULE_NOT_FOUND') throw error;
  console.error('Shell smoke needs playwright-core >= 1.48 and Google Chrome. See bench/README.md for a temporary install with NODE_PATH.');
  process.exit(1);
}

const html = await readFile(new URL('../public/index.html', import.meta.url), 'utf8');
const home = '/demo';
const folder = '/demo/Projects';
const draft = '保留这份聊天草稿';

// Dispatch failures can describe a known non-delivery or an unknown outcome.
// Check both against the real composer and advance past the next inventory poll.
async function checkDelivery(page, url, click, editor) {
  const calls = [];
  let failure;
  await page.route(url + 'api/route/plan', route => {
    calls.push(['plan', route.request().postDataJSON().text]);
    return route.fulfill({ json: { mode: 'model', action: 'create', routeId: 'mock-' + failure.status, title: 'Test', harness: 'codex' } });
  });
  await page.route(url + 'api/route/dispatch', route => {
    calls.push(['dispatch', route.request().postDataJSON().routeId]);
    return route.fulfill(failure);
  });
  const reason = '消息未发送。暂时无法为 Codex 启动终端，请稍后再试。';
  for (failure of [
    { status: 503, json: { delivery: 'not_sent', error: reason } },
    { status: 502, json: { error: 'herdr-core terminal.run failed (unavailable)' } },
  ]) {
    calls.length = 0;
    const text = draft + ' ' + failure.status;
    await editor.fill(text);
    await click('#route-send');
    const feedback = page.locator('#route-feedback');
    await feedback.waitFor();
    const message = await feedback.innerText();
    if (failure.json.delivery === 'not_sent') {
      assert.ok(message.includes(reason), message);
      assert.doesNotMatch(message, /投递未确认/);
    } else {
      assert.match(message, /投递未确认/);
      assert.doesNotMatch(message, /消息未发送/);
    }
    assert.doesNotMatch(await page.textContent('#route-panel'), /herdr-core|terminal\.run|unavailable/i);
    assert.equal(await editor.inputValue(), text);
    await Promise.all([
      page.waitForResponse(response => new URL(response.url()).pathname === '/api/sessions'),
      page.clock.fastForward(15000),
    ]);
    assert.equal(await editor.inputValue(), text);
    assert.deepEqual(calls, [['plan', text], ['dispatch', 'mock-' + failure.status]], 'Unexpected resend');
    if (failure.status === 502) {
      const review = page.locator('dialog.delivery-review[open]');
      await editor.press('Enter');
      await review.waitFor();
      assert.equal(await review.locator('blockquote span').textContent(), text);
      await page.keyboard.press('Escape');
      await editor.press('Enter');
      await review.locator('button.primary').click();
      assert.equal(calls.length, 2, 'Reviewing a draft must not resubmit it');
      assert.equal(await editor.inputValue(), text);
      await click('#route-send');
      await feedback.waitFor();
      assert.equal(calls.length, 4);
    }
  }
}

async function check(browser, url, mobile, assistant) {
  const page = await browser.newPage({
    viewport: mobile ? { width: 390, height: 844 } : { width: 1100, height: 704 },
    isMobile: mobile, hasTouch: mobile, serviceWorkers: 'block',
  });
  page.setDefaultTimeout(5000);
  const errors = [], sessions = [], created = [];
  const harnesses = [{ id: 'codex', label: 'Codex', available: assistant }, { id: 'shell', label: 'Shell', available: true }];
  const router = assistant ? { configured: true, provider: 'codex', model: 'fixture' } : { configured: false };
  page.on('pageerror', error => errors.push(error.message));
  await page.route('**/*', route => {
    const req = route.request();
    if (!req.url().startsWith(url)) { errors.push('Unexpected origin'); return route.abort(); }
    const path = new URL(req.url()).pathname;
    if (path === '/') return route.fulfill({ contentType: 'text/html', body: html });
    if (!path.startsWith('/api/')) return route.continue();
    const ok = json => route.fulfill({ json });
    const request = req.method() + ' ' + path;
    switch (request) {
      case 'GET /api/subscription': return ok({});
      case 'GET /api/codex/models': return ok({ models: [] });
      case 'GET /api/sessions': return ok({ sessions, harnesses, router, defaultCwd: home });
      case 'POST /api/directories': {
        const { path } = req.postDataJSON();
        const entries = path === home ? [{ path: folder, name: 'Projects' }] : [];
        return ok({ path, entries, parent: home });
      }
      case 'POST /api/sessions': {
        const body = req.postDataJSON();
        created.push(body);
        const session = { ...body, id: 't1', title: 'Shell', state: 'idle', updatedAt: Date.now() };
        sessions.push(session);
        return ok({ session });
      }
      case 'POST /api/route/detect': return ok(router);
      case 'GET /api/route/local': return ok({ enabled: false, state: 'off' });
      default: errors.push(request); return route.fulfill({ status: 404, json: {} });
    }
  });
  let input;
  await page.routeWebSocket('**/*', socket => {
    const endpoint = new URL(socket.url());
    if (endpoint.pathname !== '/terminal' || endpoint.searchParams.get('sessionId') !== 't1') {
      errors.push('Wrong terminal ' + endpoint.pathname);
      return socket.close();
    }
    input = '';
    socket.onMessage(message => {
      if (typeof message === 'string') return; // Resize, focus and flow control.
      input += message.toString();
      if (input === 'pwd\r') socket.send(Buffer.from('\r\n' + folder + '\r\n$ '));
    });
    socket.send(JSON.stringify({ type: 'status', status: 'attached' }));
    socket.send(Buffer.from('$ '));
  });

  const click = selector => mobile ? page.tap(selector) : page.click(selector);
  const sidebar = async selector => {
    if (mobile) await click('#drawer-open');
    await click(selector);
  };
  const editor = page.locator('#route-draft');
  if (assistant) await page.clock.install();
  await page.goto(url);
  await page.locator('#new-session:enabled').waitFor({ state: 'attached' });
  if (assistant) {
    assert.equal(await page.locator('#start-shell').count(), 0);
    const manual = page.locator('.hub-manual summary');
    await manual.press('Enter');
    assert.equal(await page.locator('#session-presets').isVisible(), true);
    await manual.press('Space');
    assert.equal(await page.locator('#session-presets').isVisible(), false);
    assert.equal(created.length, 0, 'Browsing available tools started a process');
    await editor.fill(draft);
    await sidebar('#new-session');
    await click('#active-tool');
    await click('#picker-tool-list [data-harness="shell"]');
  } else {
    await page.locator('#start-shell').waitFor();
    assert.equal(await editor.isVisible(), false);
    assert.equal(await page.locator('.hub-manual').isVisible(), false);
    await click('#start-shell');
  }
  await page.locator('#launch').waitFor();
  assert.equal(await editor.isVisible(), false);
  if (mobile) assert.equal(await page.locator('textarea:focus, input:focus').count(), 0);
  assert.equal(await page.locator('#active-tool').getAttribute('data-harness'), 'shell');
  await click('#choose-directory');
  await click('.directory-row[data-path="' + folder + '"]');
  await click('#directory-confirm');
  await page.locator('#directory-dialog').waitFor({ state: 'hidden' });
  assert.equal(created.length, 0, 'Opening the workspace picker started a process');

  async function checkTerminal(open) {
    if (mobile) await page.evaluate(() => {
      window.autoFocus = [];
      document.addEventListener('focusin', event => {
        if (event.target.matches('textarea, input, [contenteditable=true]')) window.autoFocus.push(event.target.id || event.target.tagName);
      });
    });
    await open();
    await page.locator('#terminal-surface .xterm-helper-textarea:enabled').waitFor({ state: 'attached' });
    assert.equal(await editor.isVisible(), false);
    if (mobile) {
      assert.deepEqual(await page.evaluate(() => window.autoFocus), [], 'Opening a mobile Shell focused an input');
      await click('#route-direct');
    }
    assert.equal(await page.locator('#terminal-surface .xterm-helper-textarea:focus').count(), 1);
    await page.keyboard.type('pwd');
    await page.keyboard.press('Enter');
    await page.locator('#terminal-surface .xterm-rows').getByText(folder).waitFor();
    assert.equal(input, 'pwd\r');
  }

  await checkTerminal(() => click('#launch'));
  assert.deepEqual(created, [{ harness: 'shell', cwd: folder }]);
  await sidebar('#hub-home');
  if (!assistant) {
    await page.locator('#start-shell').waitFor();
    await sidebar('#open-settings');
    await click('#extensions-tab');
    await click('#extension-first-use');
    await click('#settings-close');
    await page.locator('#start-shell').waitFor({ state: 'detached' });
    await editor.waitFor();
    await page.reload();
    await page.locator('#new-session:enabled').waitFor({ state: 'attached' });
    assert.equal(await page.isChecked('#extension-first-use'), false);
    await checkTerminal(() => sidebar('.session-row[data-session-id="t1"]'));
    await sidebar('#hub-home');
  }
  await editor.waitFor();
  assert.equal(created.length, 1);
  assert.equal(await editor.inputValue(), assistant ? draft : '');
  assert.equal(await editor.isEditable(), true);
  if (assistant) await checkDelivery(page, url, click, editor);
  assert.deepEqual(errors, []);
  await page.close();
}

const server = await serve();
let browser;
try {
  browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--disable-background-networking'] });
  for (const mobile of [false, true]) {
    for (const assistant of [false, true]) {
      console.log(mobile ? '390x844' : '1100x704', assistant ? 'chat draft → Shell → chat, dispatch errors 503/502' : 'Shell only');
      await check(browser, server.url, mobile, assistant);
    }
  }
  console.log('Shell smoke passed in Chrome ' + browser.version());
} finally {
  await browser?.close();
  await server.close();
}
