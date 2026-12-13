// Chrome + the actual page and message handler. Only synthetic sessions,
// in-memory delivery and loopback assets. No terminal or model is started.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { serve } from './serve.mjs';
import { sessionMessage } from '../src/sessions/session-message.mjs';

const { chromium } = createRequire(import.meta.url)('playwright-core');
const html = await readFile(new URL('../public/index.html', import.meta.url), 'utf8');
const server = await serve();
let browser;
try {
  browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--disable-background-networking'] });
  for (const [width, language] of [[1230, 'zh-CN'], [390, 'en']]) {
    const page = await browser.newPage({ viewport: { width, height: 810 }, serviceWorkers: 'block' });
    try { await check(page, width, language); }
    finally { await page.close(); }
  }
  console.log('Session messages passed in Chrome ' + browser.version());
} finally {
  await browser?.close();
  await server.close();
}

async function check(page, width, language) {
  page.setDefaultTimeout(4000);
  await page.addInitScript(lang => {
    localStorage.setItem('supera.language', lang);
    if (lang === 'en') localStorage.setItem('supera.theme', 'herdr-yellow');
  }, language);
  const now = Date.now() - 5000;
  const sessions = ['登录回归', 'Review', 'Review', 'Private', 'Busy', 'Other folder'].map((title, i) => ({
    id: 't' + (i + 1), title, updatedAt: now - i * 1000, createdAt: now - 60000 - i, temporary: i === 3,
    chat: true, harness: 'codex', state: i === 4 ? 'working' : 'done', cwd: i === 5 ? '/demo/two' : '/demo/one',
  }));
  const terminals = sessions.map((s, i) => ({
    address: s.id, pid: 100 + i, state: 'live', status: { state: s.state }, created_ms: s.createdAt,
    labels: { 'supera.owner': 'native', 'supera.chat': String(i).repeat(20) },
  }));
  const snapshots = sessions.map((s, i) => {
    const timeline = [1, 2].map(n => ({
      id: 'turn' + n, startedAt: s.updatedAt - (2 - n) * 60000, status: 'completed',
      messages: [{ role: 'user', id: 'u' + n, text: 'Test ' + n },
        { role: 'assistant', id: 'r' + n, text: n === 1 ? 'Older' : '登录、退出均通过。' }],
    }));
    return { threadId: '01901234-1234-789a-8cde-123456789ab' + i, status: 'ready', timeline,
      messages: timeline.flatMap(t => t.messages), trace: timeline.map(t => ({
        status: t.status, startedAt: t.startedAt, promptId: t.messages[0].id, answerId: t.messages[1].id, steps: [],
      })) };
  });
  const router = { configured: true, provider: 'http', model: 'fixture' };
  const sent = [], errors = [], requests = [];
  const host = {
    view: t => sessions[terminals.indexOf(t)], get: id => terminals.find(t => t.address === id),
    read: () => terminals[0], unavailable: () => false, submitting: new Set(),
    adapters: {
      read: t => snapshots[terminals.indexOf(t)],
      async send(t, text, cursor, verify) {
        await verify(cursor.thread);
        sent.push({ id: t.address, text });
        return { sent: true };
      },
    },
  };
  page.on('pageerror', error => errors.push(error.message));
  await page.routeWebSocket('**/*', socket => { errors.push('unexpected terminal'); socket.close(); });
  await page.route('**/*', async route => {
    const request = route.request();
    if (!request.url().startsWith(server.url)) { errors.push('external request'); return route.abort(); }
    const path = new URL(request.url()).pathname;
    if (path === '/') return route.fulfill({ contentType: 'text/html', body: html });
    if (!path.startsWith('/api/')) return route.continue();
    const key = request.method() + ' ' + path;
    const ok = json => route.fulfill({ json });
    if (key === 'GET /api/sessions') return ok({
      sessions, router, harnesses: [{ id: 'codex', available: true, label: 'Codex' }],
      extensions: { 'session-message': true, approvals: false, permissions: false },
    });
    if (key === 'GET /api/route/local') return ok({ state: 'off' });
    if (key === 'POST /api/route/detect') return ok(router);
    if (key.endsWith('/model')) return ok({ model: 'Codex' });
    if (key === 'POST /api/sessions/t1/extensions/session-message') {
      const body = request.postDataJSON();
      requests.push(body);
      try { return ok(await sessionMessage(terminals[0], body, new AbortController().signal, host)); }
      catch (error) { return route.fulfill({ status: 409, json: { error: error.message, delivery: error.delivery } }); }
    }
    const i = sessions.findIndex(s => key === 'GET /api/sessions/' + s.id + '/chat');
    if (i >= 0) return ok(snapshots[i]);
    errors.push(key);
    await route.abort();
  });
  await page.goto(server.url);
  const open = page.locator('.session-message-open');
  await open.waitFor();
  assert.equal(await open.count(), 1);
  // Exercise the actual session menu and source checks with the Mac reader
  // capability. Native rendering and gestures have their own WebKit test.
  if (width > 900) {
    await page.locator('#open-settings').click();
    await page.locator('#extensions-tab').click();
    const reader = page.locator('#extension-session-window');
    assert.ok(await reader.isHidden());
    await page.evaluate(() => { document.documentElement.dataset.sessionWindow = 'true'; });
    await reader.check();
    const action = page.locator('#session-window-open');
    await action.waitFor({ state: 'attached' });
    await page.locator('#settings-close').click();
    await page.locator('#session-menu summary').click();
    await action.waitFor();
    assert.ok(await action.locator('svg').evaluate(icon =>
      icon.clientHeight === 14 && icon.clientWidth === 14 && getComputedStyle(icon).fill === 'none'));
    await action.click();
    const copy = await action.evaluate(button => JSON.parse(button.readSnapshot(button.dataset.readKey)));
    assert.equal(copy.title, sessions[0].title);
    assert.deepEqual(copy.entries.map(e => e.question).sort(), ['Test 1', 'Test 2']);
    assert.deepEqual(sent, []);
    await page.evaluate(() => { delete document.documentElement.dataset.sessionWindow; });
    await action.waitFor({ state: 'detached' });
  }
  // The main view retains the original session object while inventory
  // changes. A cached native snapshot alone must never keep the button alive.
  sessions[0].state = 'working';
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await open.waitFor({ state: 'detached' });
  sessions[0].state = 'done';
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await open.waitFor();
  const main = page.locator('#route-draft');
  await main.fill('Keep my current draft');
  await open.click();
  const dialog = page.locator('.session-message');
  const draft = dialog.locator('.session-message-draft');
  const targets = dialog.locator('input[type=radio]');
  const preview = dialog.locator('pre');
  const next = dialog.locator('button.primary:visible');
  assert.equal(await targets.count(), 2);
  assert.equal(await dialog.locator('input:checked').count(), 0);
  await targets.first().check();
  await draft.fill('/model');
  assert.equal(await next.isDisabled(), true);
  await draft.fill('Review this result');
  await draft.press('Enter');
  assert.equal(requests.length, 0);
  await dialog.locator('input[type=checkbox]').check();
  await next.click();
  await preview.waitFor();
  assert.equal(sent.length, 0);
  assert.match(await preview.textContent(), /Review this result.*登录、退出均通过/);
  assert.ok(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth));
  await page.keyboard.press('Escape');
  await dialog.waitFor({ state: 'detached' });
  assert.equal(await main.inputValue(), 'Keep my current draft');
  await open.click();
  await targets.first().check();
  await draft.fill('This session will switch');
  await next.click();
  await preview.waitFor();
  snapshots[1].threadId = '01901234-1234-789a-8cde-123456789fff';
  await next.click();
  await draft.waitFor();
  assert.equal(await draft.inputValue(), 'This session will switch');
  assert.equal(sent.length, 0);
  await page.keyboard.press('Escape');
  await dialog.waitFor({ state: 'detached' });
  await open.click();
  await targets.last().check();
  await draft.fill('Independent note');
  await next.click();
  await preview.waitFor();
  const text = await preview.textContent();
  assert.doesNotMatch(text, /登录|Older|Test|Keep my current draft/);
  await next.evaluate(button => button.click());
  assert.equal(sent.length, 0);
  await next.click();
  await next.waitFor({ state: 'hidden' });
  assert.deepEqual(sent, [{ id: 't3', text }]);
  assert.deepEqual(requests.map(r => r.action), ['preview', 'preview', 'send', 'preview', 'send']);
  assert.ok(!JSON.stringify(requests).includes('Keep my current draft'));
  assert.equal(await main.inputValue(), 'Keep my current draft');
  assert.equal(await page.locator('.session-row[aria-current=true]').getAttribute('data-session-id'), 't1');
  assert.deepEqual(errors, []);
  console.log(width, language, 'passed');
}
