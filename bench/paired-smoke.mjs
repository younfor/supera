// Chrome + real UI, with loopback static assets and synthetic native sessions.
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
  for (const [width, summary] of [[1280, false], [390, false], [1280, true]]) {
    const page = await browser.newPage({ viewport: { width, height: 820 }, serviceWorkers: 'block' });
    try {
      await check(page, width, summary);
      console.log(width, summary ? 'summary' : 'follow', 'passed');
    } finally { await page.close(); }
  }
  console.log('Paired sessions passed in Chrome ' + browser.version());
} finally {
  await browser?.close();
  await server.close();
}

async function check(page, width, summary) {
  page.setDefaultTimeout(3300);
  await page.addInitScript(merged => {
    if (merged) localStorage.setItem('supera.view', 'inbox');
    else localStorage.setItem('supera.language', 'en');
  }, summary);
  const now = Date.now();
  const sessions = ['Alpha', 'Beta', 'Gamma', 'Idle'].map((title, i) => ({
    id: 't' + (i + 1), title, updatedAt: now - i * 1000, createdAt: now - 60000 - i,
    chat: true, harness: 'codex', state: 'done', cwd: '/demo/' + title, category: 'SuperA',
  }));
  const router = { configured: true, provider: 'http', model: 'fixture' };
  const errors = [], reads = [], plans = [], sent = [], sockets = [];
  let loaded = false;
  page.on('pageerror', error => errors.push(error.message));
  await page.routeWebSocket('**/*', socket => {
    const url = new URL(socket.url());
    if (url.pathname !== '/terminal') { errors.push(url.pathname); return socket.close(); }
    const state = { id: url.searchParams.get('sessionId'), createdAt: url.searchParams.get('createdAt'), input: '' };
    sockets.push(state);
    socket.onMessage(message => { if (typeof message !== 'string') state.input += message.toString(); });
    socket.onClose(() => { state.closed = true; });
    socket.send(JSON.stringify({ type: 'status', status: 'attached' }));
  });
  await page.route('**/*', async route => {
    const req = route.request();
    if (!req.url().startsWith(server.url)) { errors.push('Unexpected origin'); return route.abort(); }
    const url = new URL(req.url());
    const path = url.pathname;
    if (path === '/') return route.fulfill({ contentType: 'text/html', body: html });
    if (path === '/extensions/paired.mjs') loaded = true;
    if (!path.startsWith('/api/')) return route.continue();
    const ok = json => route.fulfill({ json });
    const key = req.method() + ' ' + path;
    if (key === 'GET /api/sessions') return ok({
      sessions, router, harnesses: [{ id: 'codex', available: true, label: 'Codex' }], extensions: {},
    });
    if (key === 'GET /api/subscription') return ok({ expiresAt: Date.now() + 60000, groups: [] });
    if (key === 'GET /api/route/local') return ok({ state: 'off' });
    if (key === 'POST /api/route/detect') return ok(router);
    if (key === 'POST /api/route/plan') {
      const plan = req.postDataJSON();
      plans.push(plan);
      return ok({ mode: 'model', action: 'continue', routeId: 'r' + plans.length,
        sessionId: plan.currentOnly ? plan.currentSessionId : 't3', harness: 'codex' });
    }
    if (key === 'POST /api/route/dispatch') {
      const plan = plans[Number(req.postDataJSON().routeId.slice(1)) - 1];
      const session = sessions.find(s => s.id === (plan.currentOnly ? plan.currentSessionId : 't3'));
      sent.push(session.id);
      return ok({ session, delivery: 'sent', turnId: 'receipt' });
    }
    if (key.endsWith('/model')) return ok({ model: 'Codex' });
    const session = sessions.find(s => path === '/api/sessions/' + s.id + '/chat');
    if (session && req.method() === 'POST') return route.fulfill({ body: '' });
    if (session) {
      reads.push([session.id, url.searchParams.get('view')]);
      const messages = [{ id: 'q', role: 'user', text: session.title }, { id: 'a', role: 'assistant', text: 'Hello ' + session.title }];
      return ok({ threadId: session.id, status: 'ready', messages, timeline: [{
        id: sent.includes(session.id) ? 'receipt' : 'turn', startedAt: session.updatedAt, status: 'completed', messages,
      }] });
    }
    errors.push(key);
    return route.fulfill({ status: 404, json: {} });
  });

  const click = selector => page.locator(selector).click();
  const drawer = async () => { if (width < 600) await click('#drawer-open'); };
  async function toggle(enabled) {
    await drawer();
    await click('#open-settings');
    await click('#extensions-tab');
    const checkbox = page.locator('#extension-paired');
    assert.equal(await checkbox.isChecked(), !enabled);
    await checkbox.click();
    await page.locator('#pair-session').waitFor({ state: enabled ? 'attached' : 'detached' });
    await click('#settings-close');
    if (width < 600) await click('#drawer-close');
  }
  async function row(id, pair = false) {
    await drawer();
    const item = page.locator('.session-row[data-session-id=' + id + ']');
    if (!pair) return item.click();
    await item.hover();
    await item.locator('..').locator('button.session-pair').click();
  }
  const draft = page.locator('#hub-draft'), main = page.locator('#route-draft');
  const side = page.locator('#hub-side');
  try {
    await page.goto(server.url);
    await page.locator('.session-row[data-session-id=t1]').waitFor({ state: 'attached' });
    assert.equal(loaded, false);
    await toggle(true);
    await main.fill('keep main');
    await row('t2', true);
    await side.locator('#hub-thread').getByText('Hello Beta').first().waitFor();
    assert.equal(await side.getAttribute('data-paired'), 't2');
    assert.equal(sockets.length, 0);
    if (width === 390) {
      // Each composer stays just below its own thread.
      const upper = await main.boundingBox();
      const lower = await side.boundingBox();
      assert.ok(upper.y + upper.height < lower.y);
      const divider = page.locator('.pane-split.bottom');
      await divider.press('ArrowUp');
      assert.ok((await side.boundingBox()).height > lower.height);
    } else if (!summary) {
      await page.waitForTimeout(1150); // One busy-check interval while idle.
      assert.deepEqual(reads.filter(([id]) => id === 't2'), [['t2', 'detail']]);
    }
    if (!summary) assert.ok(reads.every(([id]) => ['t1', 't2'].includes(id)));
    await draft.fill('keep Beta');
    if (!summary) {
      await click('#session-menu summary');
      await click('#pair-session');
      await page.locator('.pair-picker input').fill('Gamma');
      await page.keyboard.press('ArrowDown');
      await page.keyboard.press('Enter');
      await side.locator('#hub-thread').getByText('Hello Gamma').first().waitFor();
      assert.equal(await draft.inputValue(), '');
      await draft.fill('keep Gamma');
      await row('t2', true);
      assert.equal(await draft.inputValue(), 'keep Beta');
    }
    const delivered = page.waitForResponse(res => res.url().endsWith('/api/route/dispatch'));
    await click('#hub-send');
    await delivered;
    await page.locator('#hub-compose-status').waitFor({ state: 'hidden' });
    assert.deepEqual(sent, ['t2']);
    assert.equal(plans[0].currentOnly, true);
    assert.equal(plans[0].currentCreatedAt, sessions[1].createdAt);
    assert.equal(plans[0].cwd, sessions[1].cwd);
    assert.equal(await main.inputValue(), 'keep main');
    await draft.fill('remain in Beta');
    const dispatched = page.waitForResponse(res => res.url().endsWith('/api/route/dispatch'));
    await click('#route-send');
    await dispatched;
    await page.waitForFunction(() => !document.querySelector('#route-draft').value);
    assert.deepEqual(sent, ['t2', 't3']);
    assert.equal(plans[1].currentSessionId, 't1');
    assert.equal(await side.getAttribute('data-paired'), 't2');
    assert.equal(await draft.inputValue(), 'remain in Beta');
    if (!summary && width > 600) {
      await click('#terminal-tab');
      await page.locator('#terminal-panel textarea').waitFor({ state: 'attached' });
      await click('#hub-terminal-tab');
      await page.locator('#hub-terminal textarea').waitFor({ state: 'attached' });
      await page.locator('#hub-terminal textarea').focus();
      await page.keyboard.type('side');
      await page.locator('#terminal-panel textarea').focus();
      await page.keyboard.type('main');
      await page.waitForTimeout(100);
      assert.deepEqual(sockets.map(s => [s.id, s.input]), [['t3', 'main'], ['t2', 'side']]);
      assert.equal(sockets[1].createdAt, String(sessions[1].createdAt));
      await click('#hub-detail-tab');
      await click('#chat-tab');
      assert.equal(await draft.inputValue(), 'remain in Beta');
      assert.ok(sockets[1].closed);
    }
    await click('#hub-side-close');
    await side.waitFor({ state: 'hidden' });
    await row('t2', true);
    assert.equal(await draft.inputValue(), 'remain in Beta');
    if (!summary) {
      // A restarted terminal service can reuse an address and title.
      sessions[1].createdAt++;
      await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
      await side.waitFor({ state: 'hidden' });
      await row('t2', true);
      await side.locator('#hub-thread').getByText('Hello Beta').first().waitFor();
      assert.equal(await draft.inputValue(), '');
      await click('#hub-process .hub-expand');
      await side.waitFor({ state: 'hidden' });
      assert.equal(await page.locator('.session-row[aria-current=true]').getAttribute('data-session-id'), 't2');
      await row('t3', true);
      assert.equal(await draft.inputValue(), 'keep Gamma');
      await draft.press('Escape');
      await side.waitFor({ state: 'hidden' });
      await row('t3', true);
    }
    await toggle(false);
    await side.waitFor({ state: 'hidden' });
    assert.deepEqual(errors, []);
    assert.ok(summary || reads.every(([id, scope]) => id !== 't4' && scope !== 'inbox'));
  } catch (error) {
    console.log({ errors, reads, plans, sent, sockets });
    throw error;
  }
}
