// Exercise the shield in both layouts without connecting to a user session.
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
    for (const harness of ['codex', 'claude']) {
      const page = await browser.newPage({ viewport: { width, height: 820 }, serviceWorkers: 'block' });
      try { await check(page, width, harness); }
      finally { await page.close(); }
    }
  }
  console.log('Review menu passed in Chrome ' + browser.version());
} finally {
  await browser?.close();
  await server.close();
}

async function check(page, width, harness) {
  const narrow = width < 600;
  page.setDefaultTimeout(5000);
  await page.addInitScript(lang => localStorage.setItem('supera.language', lang), narrow ? 'en' : 'zh-CN');
  const now = Date.now();
  const session = { id: 't1', title: 'Test', harness, createdAt: now, updatedAt: now,
    state: 'working', cwd: '/demo', chat: true };
  const errors = [], writes = [];
  let mode = 'manual', busy = true, polls = 0;
  if (harness === 'claude') {
    session.state = 'done';
    busy = false;
  }
  page.on('pageerror', error => errors.push(error.message));
  await page.routeWebSocket('**/*', socket => {
    socket.onMessage(data => { if (typeof data !== 'string') errors.push('unexpected terminal input'); });
    socket.send(JSON.stringify({ type: 'status', status: 'attached' }));
  });
  await page.route('**/*', route => {
    const req = route.request();
    const path = new URL(req.url()).pathname;
    if (path === '/') return route.fulfill({ contentType: 'text/html', body: html });
    if (!path.startsWith('/api/')) return route.continue();
    const key = req.method() + ' ' + path;
    const ok = json => route.fulfill({ json });
    const router = { provider: 'http', model: 'fixture', configured: true };
    if (key === 'GET /api/sessions') return ok({
      sessions: [session], router, harnesses: [{ id: harness, available: true, label: harness === 'claude' ? 'Claude Code' : 'Codex' }],
      extensions: { permissions: true, 'codex-auto-review': true, approvals: false, subtasks: false, changes: false },
    });
    if (key === 'GET /api/subscription') return ok({ expiresAt: Date.now() + 60000, groups: [] });
    if (key === 'GET /api/route/local') return ok({ state: 'off' });
    if (key === 'POST /api/route/detect') return ok(router);
    if (key === 'GET /api/sessions/t1/model') return ok({ model: 'fixture' });
    if (key === 'GET /api/sessions/t1/chat') return ok({ status: busy ? 'busy' : 'ready', threadId: 'fixture', messages: [], trace: [] });
    if (key === 'POST /api/sessions/t1/extensions/permissions') {
      const body = req.postDataJSON();
      if (body.action !== 'inspect') writes.push(body);
      if (harness === 'claude') {
        if (req.headers()['x-supera-local'] !== '1') errors.push('missing local header');
        if (body.action === 'cycle') mode = 'acceptEdits';
        return ok({ mode, token: 'inspected' });
      }
      if (body.action === 'stop') return ok({ stopping: true });
      if (writes.length && ++polls >= 2) busy = false;
      if (busy) return ok({ busy: true, approval: !narrow, stopToken: 'current' });
      if (body.action === 'set') mode = body.mode;
      return ok({ mode, scope: 'readOnly', restricted: 'readOnly', token: 'idle' });
    }
    errors.push(key);
    return route.abort();
  });
  await page.goto(server.url);
  const trigger = page.locator('[popovertarget="session-permissions"]');
  const menu = page.locator('#session-permissions');
  const draft = page.locator('#route-draft');
  await draft.fill('keep me');
  await trigger.click();
  if (harness === 'claude') {
    await menu.locator('.permission-current[data-mode="manual"]').waitFor();
    assert.equal(await menu.locator('[role=menuitemradio]').count(), 0);
    const cycle = menu.locator('button:has(kbd)');
    await cycle.click();
    await menu.locator('.permission-actions .subtle').click();
    assert.deepEqual(writes, []);
    await cycle.click();
    await menu.locator('.permission-actions button:not(.subtle)').click();
    await menu.locator('.permission-current[data-mode="acceptEdits"]').waitFor();
    assert.deepEqual(writes, [{ action: 'cycle', revision: '', token: 'inspected', confirmCycle: true }]);
    assert.equal(await trigger.getAttribute('data-mode'), 'acceptEdits');
    assert.equal(await draft.inputValue(), 'keep me');
    if (narrow) assert.doesNotMatch(await menu.innerText(), /\p{Script=Han}/u);
    const box = await menu.boundingBox();
    assert.ok(box.x >= 0 && box.x + box.width <= width && box.y >= 0 && box.y + box.height <= 820);
    if (process.env.SUPERA_CAPTURE) await page.screenshot({ path: 'claude-shield-' + width + '.png' });
    await menu.locator('.permission-actions .subtle').click();
    await page.locator('#terminal-tab[aria-selected="true"]').waitFor();
    assert.equal(writes.length, 1);
    assert.deepEqual(errors, []);
    return;
  }
  await menu.locator('.permission-stop').waitFor();
  assert.equal(await menu.locator('[data-mode]').count(), 0);
  assert.deepEqual(writes, []);
  const bounds = await menu.boundingBox();
  assert.ok(bounds.x >= 0 && bounds.x + bounds.width <= width && bounds.y >= 0 && bounds.y + bounds.height <= 820);
  if (process.env.SUPERA_CAPTURE) await menu.screenshot({ path: 'permission-' + width + '.png' });
  await menu.locator('.permission-stop').click();
  await menu.locator('[data-mode="manual"][aria-checked="true"]').waitFor();
  assert.deepEqual(writes, [{ action: 'stop', revision: '', token: 'current' }]);
  await menu.locator('[data-mode="auto"]').click();
  await menu.waitFor({ state: 'hidden' });
  assert.equal(await trigger.getAttribute('data-mode'), 'auto');
  assert.deepEqual(writes[1], { action: 'set', revision: '', token: 'idle', mode: 'auto' });
  assert.equal(writes.length, 2);
  assert.equal(await draft.inputValue(), 'keep me');
  assert.deepEqual(errors, []);
}
