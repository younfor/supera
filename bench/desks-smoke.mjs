// Real browser storage + renderer, but no native sessions or real chat endpoints.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { serve } from './serve.mjs';

const { chromium } = createRequire(import.meta.url)('playwright-core');
const html = await readFile(new URL('../public/index.html', import.meta.url), 'utf8');
const server = await serve();
let browser;
try {
  browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--disable-background-networking'] });
  for (const width of [1280, 390]) {
    const page = await browser.newPage({ viewport: { width, height: 820 }, serviceWorkers: 'block' });
    try { await check(page, width); }
    finally { await page.close(); }
  }
  console.log('Local workspace snapshots passed in Chrome ' + browser.version());
} finally {
  await browser?.close();
  await server.close();
}

async function check(page, width) {
  const narrow = width < 600;
  page.setDefaultTimeout(4000);
  await page.addInitScript(mobile => {
    localStorage.setItem('supera.language', mobile ? 'en' : 'zh-CN');
    localStorage.setItem('supera.extension.paired', 'on');
    localStorage.setItem('supera.extension.desks', 'on');
    if (mobile) localStorage.setItem('supera.theme', 'herdr-yellow');
  }, narrow);
  const now = Date.now();
  const sessions = ['Alpha', 'Beta', 'Gamma'].map((title, i) => ({
    id: 't' + (i + 1), harness: 'codex', state: 'done', chat: true, updatedAt: now - i * 1000,
    createdAt: now - 120000 - i, title, cwd: '/private/demo/' + title,
  }));
  const errors = [], sockets = [];
  let reads = 0, stale = false, delay;
  page.on('pageerror', error => errors.push(error.message));
  await page.routeWebSocket('**/*', socket => {
    const url = new URL(socket.url());
    if (url.pathname !== '/terminal') errors.push(url.pathname);
    sockets.push([url.searchParams.get('sessionId'), url.searchParams.get('createdAt')]);
    socket.onMessage(data => { if (typeof data !== 'string') errors.push('unexpected terminal input'); });
    socket.send(JSON.stringify({ type: 'status', status: 'attached' }));
  });
  await page.route('**/*', async route => {
    const req = route.request();
    if (!req.url().startsWith(server.url)) { errors.push('unexpected origin'); return route.abort(); }
    const url = new URL(req.url()), path = url.pathname;
    if (path === '/') return route.fulfill({ contentType: 'text/html', body: html });
    if (!path.startsWith('/api/')) return route.continue();
    const key = req.method() + ' ' + path;
    const ok = json => route.fulfill({ json });
    const router = { configured: true, provider: 'http', model: 'fixture' };
    if (key === 'GET /api/sessions') {
      if (url.searchParams.get('view') === 'desks') {
        reads++;
        if (delay) await delay.promise;
        return ok({ sessions: sessions.map(({ title, ...s }) => stale && s.id === 't2' ? { ...s, createdAt: now } : s) });
      }
      return ok({ sessions, router, harnesses: [{ id: 'codex', available: true, label: 'Codex' }], extensions: {} });
    }
    if (key === 'GET /api/subscription') return ok({ expiresAt: Date.now() + 60000, groups: [] });
    if (key === 'GET /api/route/local') return ok({ state: 'off' });
    if (key === 'POST /api/route/detect') return ok(router);
    if (req.method() === 'GET' && path.endsWith('/model')) return ok({ model: 'Codex' });
    const s = sessions.find(row => path === '/api/sessions/' + row.id + '/chat');
    if (s && req.method() === 'GET') {
      const messages = [{ id: 'q', role: 'user', text: 'Hidden prompt' }, { id: 'a', role: 'assistant', text: s.title }];
      return ok({ status: 'ready', threadId: s.id, messages, timeline: [
        { id: 'turn', startedAt: s.updatedAt, status: 'completed', steps: [], messages },
      ] });
    }
    errors.push(key);
    return route.abort();
  });

  const click = selector => page.locator(selector).click();
  const current = id => page.locator('.session-row[data-session-id=' + id + '][aria-current=true]').waitFor({ state: 'attached' });
  const rail = async () => { if (await page.locator('#drawer-open').isVisible()) await click('#drawer-open'); };
  const open = async () => { await rail(); await click('.desk-open'); await page.locator('.desk-name').waitFor(); };
  const close = async () => {
    await click('.desk-close');
    if (narrow) await click('#drawer-close');
  };
  const row = page.locator('.session-row[data-session-id=t2]');
  const dialog = page.locator('.desk-manager');
  const status = page.locator('.desk-status');
  const save = async name => {
    await page.locator('.desk-name').fill(name);
    await click('.desk-save');
    await dialog.getByText(name, { exact: true }).waitFor();
  };
  const divider = page.locator(narrow ? '.pane-split.bottom' : '.pane-split.left');
  const dimension = () => divider.evaluate(el => el.parentElement.style.getPropertyValue(
    el.classList.contains('bottom') ? '--activity-height' : '--task-width'));
  try {
    await page.goto(server.url);
    await current('t1');
    await rail();
    await row.hover();
    await row.locator('..').locator('.session-pair').click();
    await page.locator('#hub-side[data-paired=t2]').waitFor();
    if (!narrow) {
      await click('#hub-terminal-tab');
      await page.locator('#hub-terminal textarea').waitFor({ state: 'attached' });
      await click('#terminal-tab');
      await page.locator('#terminal-panel textarea').waitFor({ state: 'attached' });
    }
    if (narrow) await page.waitForFunction(() =>
      document.querySelector('.pane-split.bottom').parentElement.style.getPropertyValue('--activity-height'));
    await divider.press(narrow ? 'ArrowUp' : 'ArrowRight');
    const expected = await dimension();
    assert.ok(expected);
    if (!narrow) await click('#drawer-close');
    await click('#session-menu summary');
    await click('.desk-menu');
    await save('Review');
    assert.equal(await dialog.locator('.desk-label small').innerText(), narrow ? 'Top chat · Bottom chat' : '左侧终端 · 右侧终端');
    assert.ok(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth));
    assert.equal(await dialog.locator('.desk-entry').count(), 1);
    assert.equal(reads, 0);
    const saved = await page.evaluate(async () => {
      const db = await new Promise(resolve => {
        const read = indexedDB.open('supera.desks.v1');
        read.onsuccess = () => resolve(read.result);
      });
      const request = db.transaction('desks').objectStore('desks').getAll();
      return new Promise(resolve => { request.onsuccess = () => { db.close(); resolve(request.result); }; });
    });
    assert.equal(saved.length, 1);
    assert.doesNotMatch(JSON.stringify(saved), /Alpha|Beta|Gamma|private|Hidden|codex/);
    assert.equal(saved[0].pair.mode, narrow ? 'chat' : 'terminal');
    assert.equal(saved[0].collapsed, !narrow);
    await click('.desk-close');
    if (!narrow) await rail();
    await divider.press('Enter');
    assert.notEqual(await dimension(), expected);
    await page.reload();
    await current('t1');
    if (!narrow) {
      await page.locator('#terminal-tab[aria-selected=true]').waitFor();
      // Change the preference before restoring the explicit Terminal snapshot.
      await click('#chat-tab');
    }
    await rail();
    await click('.session-row[data-session-id=t3]');
    await current('t3');
    await open();
    await save('QA');
    assert.equal(await dialog.locator('.desk-label small').first().innerText(), narrow ? 'Single pane · chat' : '单栏 · 对话');
    assert.equal(await dialog.locator('.desk-entry').count(), 2);
    const review = dialog.locator('.desk-entry').filter({ hasText: 'Review' });
    const restore = () => review.locator('.desk-restore').click();
    stale = true;
    const socketsBefore = sockets.length;
    await restore();
    await status.getByText(/身份|identity/).waitFor();
    await current('t3');
    assert.equal(sockets.length, socketsBefore);
    stale = false;
    await close();
    const draft = page.locator('#route-draft');
    await draft.fill('Stay here');
    await open();
    await restore();
    await status.getByText(/待发送|pending/).waitFor();
    assert.equal(await draft.inputValue(), 'Stay here');
    await close();
    await draft.fill('');
    await open();
    delay = Promise.withResolvers();
    const lookup = page.waitForRequest(req => req.url().includes('view=desks'));
    await restore();
    await lookup;
    await close();
    delay.resolve();
    delay = null;
    await open();
    await current('t3');
    await restore();
    await dialog.waitFor({ state: 'detached' });
    await current('t1');
    await page.locator('#hub-side[data-paired=t2]').waitFor();
    if (!narrow) {
      await page.locator('#hub-terminal textarea').waitFor({ state: 'attached' });
      await page.locator('#terminal-panel textarea').waitFor({ state: 'attached' });
      assert.deepEqual(sockets.slice(socketsBefore).sort(), sessions.slice(0, 2).map(s => [s.id, String(s.createdAt)]));
      assert.ok(await page.locator('#drawer-open').isVisible());
    }
    assert.equal(await dimension(), expected);
    assert.equal(await page.evaluate(() => Object.keys(localStorage).filter(k => /^supera\.(height|width|desks)/.test(k)).length), 0);
    await open();
    await review.locator('.desk-remove').click();
    await review.locator('.desk-remove').click();
    await review.waitFor({ state: 'detached' });
    await close();
    await open();
    assert.equal(await dialog.locator('.desk-entry').count(), 1);
    await close();
    await rail();
    await click('#open-settings');
    await click('#extensions-tab');
    await click('#extension-desks');
    await page.locator('.desk-open').waitFor({ state: 'detached' });
    assert.equal(await page.locator('.desk-menu').count(), 0);
    assert.deepEqual(errors, []);
  } catch (error) {
    console.error({ width, reads, errors, sockets, status: await status.allTextContents() });
    throw error;
  } finally { delay?.resolve(); }
}
