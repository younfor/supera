// No real terminals, conversations, clipboard, or agent network calls.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { serve } from './serve.mjs';

const { chromium } = createRequire(import.meta.url)('playwright-core');
const html = await readFile(new URL('../public/index.html', import.meta.url), 'utf8');
const server = await serve();
let browser;
try {
  browser = await chromium.launch({ channel: 'chrome', args: ['--disable-background-networking'] });
  for (const narrow of [false, true]) await check(narrow);
  console.log('On-demand history checks passed in Chrome ' + browser.version());
} finally {
  await browser?.close();
  await server.close();
}

async function check(narrow) {
  const page = await browser.newPage({ viewport: { width: narrow ? 390 : 1280, height: 800 },
    reducedMotion: 'reduce', serviceWorkers: 'block' });
  page.setDefaultTimeout(6000);
  await page.addInitScript(narrow => {
    localStorage.setItem('supera.language', narrow ? 'en' : 'zh-CN');
    localStorage.setItem('supera.extension.deliverables', narrow ? 'off' : 'on');
  }, narrow);
  const now = Date.now();
  const sessions = ['First', 'Second'].map((title, i) => ({
    id: 't' + (i + 1), title, cwd: '/demo', harness: 'claude', chat: false, legacyHistory: true,
    state: 'idle', createdAt: now - 60000 - i, updatedAt: now - i,
  }));
  const errors = [], reads = [];
  let release;
  const delayed = new Promise(resolve => { release = resolve; });
  page.on('pageerror', e => errors.push(e.message));
  await page.routeWebSocket('**/*', socket => {
    socket.onMessage(data => { if (typeof data !== 'string') errors.push('Unexpected terminal input'); });
    socket.send(JSON.stringify({ type: 'status', status: 'attached' }));
  });
  await page.route('**/*', async route => {
    const req = route.request();
    if (!req.url().startsWith(server.url)) { errors.push('External request'); return route.abort(); }
    const path = new URL(req.url()).pathname;
    if (path === '/') return route.fulfill({ contentType: 'text/html', body: html });
    if (!path.startsWith('/api/')) return route.continue();
    const ok = json => route.fulfill({ json });
    const key = req.method() + ' ' + path;
    const router = { configured: true, provider: 'http', model: 'fixture' };
    if (key === 'GET /api/sessions') return ok({ sessions, router, defaultCwd: '/demo',
      harnesses: [{ id: 'claude', label: 'Claude Code', available: true }], extensions: {} });
    if (key === 'POST /api/route/detect') return ok(router);
    if (key === 'GET /api/subscription' || key === 'GET /api/route/local') return ok({});
    if (/^GET \/api\/sessions\/t[12]\/model$/.test(key)) return ok({ model: null });
    if (key !== 'POST /api/sessions/t1/legacy-history') { errors.push(key); return route.abort(); }
    reads.push({ body: req.postDataJSON(), local: req.headers()['x-supera-local'] });
    const n = reads.length;
    if (n === 3) await delayed;
    const messages = [{ id: 'q', role: 'user', text: 'Fixture prompt' },
      { id: 'a', role: 'assistant', text: `Snapshot ${n} · \`notes/summary.md\`` }];
    return ok({ id: 't1', createdAt: sessions[0].createdAt, readOnly: true, messages,
      trace: [{ promptId: 'q', answerId: 'a', status: 'completed', steps: [], files: [{ kind: 'write', name: 'report.md' }] }] });
  });
  const select = async id => {
    if (narrow) await page.locator('#drawer-open').click();
    await page.locator(`.session-row[data-session-id="${id}"]`).click();
  };
  const menu = page.locator('#session-menu summary');
  const open = page.locator('#legacy-history-open');
  const dialog = page.locator('#legacy-history-dialog');
  const refresh = page.locator('#legacy-history-refresh');
  const refreshList = async () => {
    await Promise.all([page.waitForResponse(r => new URL(r.url()).pathname === '/api/sessions'),
      page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))]);
  };
  await page.goto(server.url);
  await select('t2');
  await select('t1');
  await page.locator('#route-draft').fill('Keep my draft');
  await refreshList();
  await menu.click();
  await open.waitFor();
  assert.equal(reads.length, 0, 'selecting and opening the menu must not read history');
  await open.click();
  await dialog.getByText('Snapshot 1', { exact: false }).first().waitFor();
  assert.equal(reads.length, 1);
  assert.equal(reads[0].body.createdAt, sessions[0].createdAt);
  assert.equal(reads[0].local, '1');
  assert.ok(await page.locator('#chat-tab').isHidden());
  assert.equal(await page.locator('#chat-history').textContent(), '');
  const artifacts = page.locator('#legacy-history-artifacts');
  if (narrow) assert.ok(await artifacts.isHidden());
  else {
    await artifacts.click();
    const outputs = page.locator('.reply-outputs');
    await outputs.getByText('report.md', { exact: true }).waitFor();
    await outputs.getByText('summary.md', { exact: true }).waitFor();
    await outputs.locator('.output-locate').first().click();
    await outputs.waitFor({ state: 'hidden' });
    assert.ok(await dialog.isVisible());
  }
  await refreshList();
  assert.equal(reads.length, 1);
  await refresh.click();
  await dialog.getByText('Snapshot 2', { exact: false }).first().waitFor();
  assert.equal(reads.length, 2);
  await page.keyboard.press('Escape');
  await dialog.waitFor({ state: 'hidden' });
  assert.equal(await page.locator('#route-draft').inputValue(), 'Keep my draft');
  await menu.click();
  await Promise.all([page.waitForRequest(r => r.url().endsWith('/legacy-history')), open.click()]);
  await page.locator('#legacy-history-close').click();
  await select('t2');
  release();
  await refreshList();
  assert.equal(reads.length, 3);
  assert.ok(await dialog.isHidden());
  assert.doesNotMatch(await page.locator('body').textContent(), /Snapshot [123]/);
  await select('t1');
  await menu.click();
  await open.click();
  await dialog.getByText('Snapshot 4', { exact: false }).first().waitFor();
  if (!narrow) {
    await artifacts.click();
    await page.locator('.reply-outputs').waitFor();
  }
  sessions[0].createdAt++;
  await refreshList();
  await dialog.waitFor({ state: 'hidden' });
  await page.locator('.reply-outputs').waitFor({ state: 'detached' });
  assert.equal(reads.length, 4);
  assert.equal(await page.locator('#legacy-history-messages').textContent(), '');
  assert.deepEqual(errors, []);
  await page.close();
}
