// Native UI and xterm with isolated fixture history and fake WebSockets.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { serve } from './serve.mjs';

const { chromium } = createRequire(import.meta.url)('playwright-core');
const html = await readFile(new URL('../public/index.html', import.meta.url), 'utf8');

async function check(page, url, en) {
  const errors = [], sockets = [], assets = [];
  const now = Date.now();
  const sessions = ['Alpha', 'Beta', 'Waiting'].map((title, i) => ({
    id: 't' + (i + 1), title, updatedAt: now - i * 1000, createdAt: now - 60000 - i,
    chat: true, harness: 'codex', state: i === 2 ? 'blocked' : 'done', cwd: '/demo/' + title, category: 'SuperA',
  }));
  page.setDefaultTimeout(6500);
  await page.addInitScript(en => {
    if (en) {
      localStorage.setItem('supera.language', 'en');
      localStorage.setItem('supera.theme', 'herdr-yellow');
    }
    localStorage.setItem('supera.extension.paired', 'on');
  }, en);
  page.on('pageerror', error => errors.push(error.message));
  await page.routeWebSocket('**/*', socket => {
    const target = new URL(socket.url());
    if (target.pathname !== '/terminal') { errors.push(target.pathname); return socket.close(); }
    const state = { id: target.searchParams.get('sessionId'), closed: false, text: '' };
    sockets.push(state);
    socket.onMessage(data => { if (typeof data !== 'string') state.text += data.toString(); });
    socket.onClose(() => { state.closed = true; });
    socket.send(JSON.stringify({ type: 'status', status: 'attached' }));
  });
  await page.route('**/*', route => {
    const req = route.request();
    if (!req.url().startsWith(url)) { errors.push('Unexpected origin'); return route.abort(); }
    const path = new URL(req.url()).pathname;
    if (path === '/') return route.fulfill({ contentType: 'text/html', body: html });
    if (path.startsWith('/extensions/focus-mode.')) assets.push(path);
    if (!path.startsWith('/api/')) return route.continue();
    const key = req.method() + ' ' + path;
    const ok = json => route.fulfill({ json });
    const router = { configured: true, provider: 'http', model: 'fixture' };
    if (key === 'GET /api/sessions') return ok({
      sessions, router, harnesses: [{ id: 'codex', available: true, label: 'Codex' }], extensions: { approvals: true },
    });
    if (key === 'GET /api/route/local') return ok({ state: 'off' });
    if (key === 'POST /api/route/detect') return ok(router);
    if (key.endsWith('/model')) return ok({ model: 'fixture' });
    if (key === 'POST /api/sessions/t3/extensions/approvals' && req.postDataJSON().action === 'inspect') {
      return ok({ approval: { token: 'fixture', command: 'example only', cwd: sessions[2].cwd, decisions: ['accept'] } });
    }
    const session = sessions.find(s => path === '/api/sessions/' + s.id + '/chat');
    if (session && req.method() === 'GET') {
      const timeline = Array.from({ length: 12 }, (_, i) => ({
        id: 'turn' + i, startedAt: now - (12 - i) * 10000, status: 'completed',
        messages: [
          { id: 'q' + i, role: 'user', text: 'Question ' + i },
          { id: 'a' + i, role: 'assistant', text: ('**' + session.title + '** – Local preview of an answer spanning several lines. ').repeat(6) },
        ],
      }));
      return ok({ threadId: session.id, status: session.id === 't3' ? 'approval' : 'ready',
        messages: timeline.flatMap(t => t.messages), timeline });
    }
    errors.push(key);
    return route.abort();
  });

  const click = selector => page.locator(selector).click();
  const enter = page.locator('#focus-mode-enter');
  const exit = page.locator('#focus-mode-exit');
  const rail = page.locator('#session-rail');
  const side = page.locator('#hub-side');
  const menu = '#session-menu summary';
  const enable = async () => {
    await click(menu);
    await enter.press('Enter');
    await exit.waitFor();
    assert.ok(await exit.evaluate(el => el === document.activeElement));
    assert.ok(await rail.isHidden() && await side.isHidden());
    assert.equal(await page.getByRole('complementary').count(), 0);
    assert.equal(await exit.textContent(), en ? 'Exit focus' : '退出专注');
  };
  await page.goto(url);
  await page.locator('.session-row[data-session-id=t1][aria-current=true]').waitFor();
  assert.deepEqual(assets, []);
  await click('#open-settings');
  await click('#extensions-tab');
  assert.ok(!await page.locator('#extension-focus-mode').isChecked());
  await click('#extension-focus-mode');
  await enter.waitFor({ state: 'attached' });
  await click('#settings-close');
  const beta = page.locator('.session-row[data-session-id=t2]');
  await beta.hover();
  await beta.locator('..').locator('button.session-pair').click();
  const second = page.locator('#hub-draft');
  const main = page.locator('#route-draft');
  await second.fill('Keep Beta');
  await main.fill('Keep Alpha');
  const row = page.locator('#chat-history .chat-message.user').nth(5);
  await row.evaluate(el => el.scrollIntoView({ block: 'start' }));
  const top = async () => (await row.boundingBox()).y;
  const size = async target => target.evaluate(el => [el.clientWidth, el.clientHeight]);
  const history = page.locator('#chat-history');
  const original = { top: await top(), side: await size(side), rail: await size(rail), width: (await size(history))[0] };
  await enable();
  assert.ok(Math.abs(await top() - original.top) <= 2);
  assert.ok((await size(history))[0] > original.width);
  assert.deepEqual(await size(side), original.side);
  assert.deepEqual(await size(rail), original.rail);
  assert.equal(await second.inputValue(), 'Keep Beta');
  assert.equal(await main.inputValue(), 'Keep Alpha');
  assert.ok(await page.locator('#route-send').isEnabled());
  assert.ok(!await rail.evaluate(el => el.contains(document.activeElement)));
  await page.locator('#drawer-close').evaluate(el => el.focus());
  assert.ok(await exit.evaluate(el => el === document.activeElement));
  await exit.evaluate(el => el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, isComposing: true })));
  await main.press('Escape');
  assert.ok(await exit.isVisible());
  await click('.session-identity .task-directory');
  await page.locator('#session-path').waitFor();
  await page.keyboard.press('Escape');
  await page.locator('#session-path').waitFor({ state: 'hidden' });
  await click(menu);
  await page.keyboard.press('Escape');
  assert.ok(await exit.isVisible());
  await click(menu);
  await click('#active-rename');
  // Move focus before the queued close handler. It must not steal the next Esc.
  assert.equal(await exit.evaluate(async button => {
    const dialog = document.getElementById('rename-dialog');
    const closed = new Promise(resolve => dialog.addEventListener('close', resolve, { once: true }));
    dialog.close();
    button.focus();
    await closed;
    return document.activeElement === button;
  }), true);
  await click(menu);
  await click('#active-rename');
  await page.keyboard.press('Escape');
  await page.locator('#rename-dialog').waitFor({ state: 'hidden' });
  assert.ok(await exit.isVisible());
  await exit.press('Escape');
  assert.ok(await side.isVisible() && await rail.isVisible());
  assert.ok(Math.abs(await top() - original.top) <= 2);
  assert.equal(await second.inputValue(), 'Keep Beta');
  await enable();
  await click(menu);
  await click('#pair-session');
  await page.locator('.pair-picker').waitFor();
  assert.ok(!await exit.isVisible());
  await page.keyboard.press('Escape');
  await page.locator('.pair-picker').waitFor({ state: 'detached' });
  assert.equal(await second.inputValue(), 'Keep Beta');
  await enable();
  await side.evaluate(el => el.dispatchEvent(new Event('supera:approval-card', { bubbles: true })));
  assert.ok(!await exit.isVisible() && await side.isVisible());
  await click('#drawer-close');
  await click('#terminal-tab');
  await page.locator('#terminal-panel textarea:enabled').waitFor({ state: 'attached' });
  await click('#hub-terminal-tab');
  const right = page.locator('#hub-terminal textarea');
  await right.waitFor({ state: 'attached' });
  await right.focus();
  await page.keyboard.type('side');
  await enable();
  await page.locator('#terminal-panel textarea').focus();
  await page.keyboard.type('main');
  await page.keyboard.press('Escape');
  assert.ok(await exit.isVisible());
  await exit.click();
  assert.ok(await rail.isHidden() && await side.isVisible());
  await right.focus();
  await page.keyboard.type('again');
  await page.waitForTimeout(80);
  assert.deepEqual(sockets, [
    { id: 't1', closed: false, text: 'main\x1b' },
    { id: 't2', closed: false, text: 'sideagain' },
  ]);
  await click('#hub-detail-tab');
  await second.waitFor();
  assert.equal(await second.inputValue(), 'Keep Beta');
  await click('#drawer-open');
  await click('.session-row[data-session-id=t3]');
  await click('#chat-tab');
  const approve = page.locator('#chat-scroll .command-card button.primary');
  await approve.waitFor();
  await enable();
  assert.ok(await approve.isVisible() && await approve.isEnabled());
  await page.setViewportSize({ width: 390, height: 820 });
  await exit.waitFor({ state: 'hidden' });
  await click(menu);
  assert.ok(await enter.isHidden());
  await page.keyboard.press('Escape');
  await page.setViewportSize({ width: 1220, height: 820 });
  await enable();
  await page.evaluate(() => dispatchEvent(new StorageEvent('storage', {
    key: 'supera.extension.focus-mode', newValue: 'off',
  })));
  await enter.waitFor({ state: 'detached' });
  assert.equal(await page.locator('.focus-mode, #focus-mode-exit, link[href="/extensions/focus-mode.css"]').count(), 0);
  assert.ok(await rail.isVisible());
  assert.deepEqual(errors, []);
}

const server = await serve();
let browser;
try {
  browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--disable-background-networking'] });
  for (const en of [false, true]) {
    const page = await browser.newPage({ viewport: { width: 1220, height: 820 }, serviceWorkers: 'block', reducedMotion: 'reduce' });
    try { await check(page, server.url, en); }
    finally { await page.close(); }
  }
  console.log('Focus mode passed in Chrome ' + browser.version());
} finally {
  await browser?.close();
  await server.close();
}
