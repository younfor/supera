// Real SuperA renderer, simulated local service and terminal. No agent calls.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFile } from 'node:fs/promises';
import { serve } from './serve.mjs';

const { chromium } = createRequire(import.meta.url)('playwright-core');
const html = await readFile(new URL('../public/index.html', import.meta.url), 'utf8');
const server = await serve();
const fast = 'internal/opaque-fast';
const regular = 'internal/opaque-full';
const models = [{ id: fast, label: 'Neon Fast', gateway: 'Example Gateway' },
  { id: regular, label: 'Neon', gateway: 'Example Gateway' }, { id: 'personal', label: 'Personal' }];
let browser;
try {
  browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--disable-background-networking'] });
  const page = await browser.newPage({ serviceWorkers: 'block', reducedMotion: 'reduce' });
  page.setDefaultTimeout(6000);
  const errors = [], writes = [];
  let selected = fast;
  const session = { id: 't1', title: 'Route fixture', harness: 'antigravity', state: 'idle', chat: true,
    cwd: '/demo', updatedAt: Date.now(), createdAt: Date.now() - 60000 };
  await page.addInitScript(() => {
    localStorage.setItem('supera.view', 'follow');
    localStorage.setItem('supera.language', 'zh-CN');
  });
  page.on('pageerror', error => errors.push(error.message));
  await page.routeWebSocket('**/*', socket => {
    socket.onMessage(data => { if (typeof data !== 'string') errors.push('terminal input'); });
    socket.send(JSON.stringify({ type: 'status', status: 'attached' }));
  });
  await page.route('**/*', async route => {
    const req = route.request();
    if (!req.url().startsWith(server.url)) return route.abort();
    const path = new URL(req.url()).pathname;
    if (path === '/') return route.fulfill({ contentType: 'text/html', body: html });
    if (!path.startsWith('/api/')) return route.continue();
    const ok = json => route.fulfill({ json });
    if (path === '/api/sessions') return ok({ sessions: [session], defaultCwd: session.cwd,
      harnesses: [{ id: 'antigravity', label: 'Antigravity CLI', available: true }],
      router: { configured: true, provider: 'http', model: 'fixture' } });
    if (path.endsWith('/chat')) return ok({ threadId: 'fixture', status: 'ready', trace: [], messages: [] });
    if (path.endsWith('/model')) return ok({ source: 'current', model: selected,
      display: { ...models.find(m => m.id === selected), channel: 'Example Gateway' },
      ...(selected === fast && { quota: { reset: '1h20m17s' } }) });
    if (path.endsWith('/antigravity-models')) {
      if (req.method() === 'GET') return ok({ models, revision: 'test' });
      const payload = req.postDataJSON();
      writes.push(payload);
      if (payload.prepareReload) return ok({ needsReload: true, cwd: '/demo' });
      selected = payload.model;
      return ok({ model: selected, source: 'current' });
    }
    if (req.method() !== 'GET') errors.push(path);
    return ok({});
  });
  await page.goto(server.url);
  await page.locator('#terminal-tab').click();
  const route = page.locator('#agy-route');
  await route.getByText('Neon Fast').waitFor();
  assert.ok((await route.textContent()).includes('额度提示'));
  await route.click();
  const rows = page.locator('#quick-options .quick-row');
  await rows.filter({ hasText: 'Neon Fast' }).click();
  await page.locator('#agy-reload').waitFor();
  assert.equal(writes.length, 1);
  assert.equal(writes[0].prepareReload, true);
  await page.keyboard.press('Escape');
  await route.click();
  await page.locator('#quick-search').fill('example');
  await rows.filter({ hasText: 'Neon' }).first().waitFor();
  assert.equal(await rows.count(), 2);
  assert.doesNotMatch(await rows.first().getAttribute('title'), /opaque/);
  assert.doesNotMatch(await route.getAttribute('title'), /opaque/);
  await rows.filter({ hasNotText: 'Fast' }).click();
  await page.locator('#model-picker').waitFor({ state: 'hidden' });
  assert.deepEqual(writes[1], { model: regular, revision: 'test' });
  assert.equal(await page.locator('#agy-route-name').textContent(), 'Neon');
  assert.equal(await page.locator('#agy-route-channel').textContent(), 'Example Gateway');
  assert.deepEqual(errors, []);
  console.log('Terminal header, quota, explicit reload, cancel, search and switch passed.');
} finally {
  await browser?.close();
  await server.close();
}
