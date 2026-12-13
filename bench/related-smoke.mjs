// Use the live UI and workspace extension host against isolated native metadata.
// The static server exposes no PTYs or user profile. All API calls are intercepted.
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { reviewRelated } from '../src/sessions/related.mjs';
import { workspaceExtensions } from '../src/workspace/workspace-extensions.mjs';
import { serve } from './serve.mjs';

const { chromium } = createRequire(import.meta.url)('playwright-core');
const html = await readFile(new URL('../public/index.html', import.meta.url), 'utf8');
const server = await serve();
let browser;
try {
  browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--disable-background-networking'] });
  for (const language of ['zh-CN', 'en']) {
    for (const width of [1280, 390]) {
      const page = await browser.newPage({ viewport: { width, height: 820 }, serviceWorkers: 'block' });
      const home = await mkdtemp(join(tmpdir(), 'supera-related-'));
      try {
        await check(page, home, language, width);
        console.log(language, width, 'passed');
      } finally {
        await page.close();
        await rm(home, { recursive: true, force: true });
      }
    }
  }
  console.log('Related sessions passed in Chrome ' + browser.version());
} finally {
  await browser?.close();
  await server.close();
}

async function check(page, home, language, width) {
  page.setDefaultTimeout(5000);
  await page.addInitScript(lang => localStorage.setItem('supera.language', lang), language);
  const now = Date.now();
  const sessions = ['SuperA 登录回归', 'SuperA 终端操作', '咖啡配比', 'SuperA 待定', 'SuperA 动效调整'].map((title, i) => ({
    id: 't' + (i + 1), title, updatedAt: now - i * 1000, createdAt: now - 60000,
    chat: true, harness: 'codex', state: 'done', cwd: i === 3 ? '/other/app' : '/demo/app',
    category: ['SuperA', '编程', '生活', '开发', '项目'][i],
  }));
  const terminals = sessions.map(s => ({
    address: s.id, created_ms: s.createdAt, cwd: s.cwd, state: 'live', turn: 7,
    labels: {
      'supera.owner': 'native', 'supera.title': s.title, 'supera.category': s.category, 'supera.harness': s.harness,
    },
  }));
  const errors = [], calls = [], writes = [];
  const options = {
    list: () => terminals, read: id => terminals.find(t => t.address === id),
    unavailable: () => false, categoryRevision: 0,
    write(id, labels) {
      assert.deepEqual(labels, { 'supera.category': 'SuperA', 'supera.categorySource': 'selected' });
      writes.push(id);
      Object.assign(options.read(id).labels, labels);
      sessions.find(s => s.id === id).category = labels['supera.category'];
    },
  };
  const host = await workspaceExtensions(home, {}, {
    related: (terminal, body, signal) => reviewRelated(terminal, body, signal, options),
  });
  const router = { configured: true, provider: 'http', model: 'fixture' };
  let loaded = false;
  page.on('pageerror', error => errors.push(error.message));
  await page.routeWebSocket('**/*', socket => { errors.push('Unexpected terminal'); return socket.close(); });
  await page.route('**/*', async route => {
    const req = route.request();
    if (!req.url().startsWith(server.url)) { errors.push('Unexpected origin'); return route.abort(); }
    const path = new URL(req.url()).pathname;
    if (path === '/') return route.fulfill({ contentType: 'text/html', body: html });
    if (path === '/extensions/related.mjs') loaded = true;
    if (!path.startsWith('/api/')) return route.continue();
    const ok = json => route.fulfill({ json });
    const key = req.method() + ' ' + path;
    if (key === 'GET /api/sessions') return ok({
      sessions, router, harnesses: [{ id: 'codex', available: true, label: 'Codex' }], extensions: host.preferences(),
    });
    if (key === 'GET /api/route/local') return ok({ state: 'off' });
    if (key === 'POST /api/route/detect') return ok(router);
    if (key === 'PATCH /api/settings/extensions/related') {
      await host.configure('related', req.postDataJSON().enabled);
      return ok(host.preferences());
    }
    if (key === 'POST /api/sessions/t1/extensions/related') {
      const body = req.postDataJSON();
      calls.push(body.action);
      try {
        return ok(await host.invoke('related', () => terminals[0], body, new AbortController().signal));
      } catch (error) {
        return route.fulfill({ status: error.status || 500, json: { error: error.message } });
      }
    }
    if (key === 'GET /api/sessions/t1/model') return ok({ model: 'Codex' });
    if (key === 'GET /api/sessions/t1/chat') return ok({ threadId: 't1', status: 'ready', timeline: [] });
    errors.push(key);
    return route.fulfill({ status: 404, json: {} });
  });

  const click = selector => page.locator(selector).click();
  const drawer = async () => { if (width < 600) await click('#drawer-open'); };
  async function toggle(enabled) {
    await drawer();
    await click('#open-settings');
    await click('#extensions-tab');
    const checkbox = page.locator('#workspace-extensions #extension-related');
    assert.equal(await checkbox.isChecked(), !enabled);
    await checkbox.click();
    await page.locator('#find-related').waitFor({ state: enabled ? 'attached' : 'detached' });
    assert.equal(host.preferences().related, enabled);
    await click('#settings-close');
    if (width < 600) await click('#drawer-close');
  }
  await page.goto(server.url);
  await drawer();
  await click('.session-row[data-session-id=t1]');
  await click('#session-menu summary');
  assert.equal(await page.locator('#find-related').count(), 0);
  assert.equal(loaded, false);
  await click('#session-menu summary');
  await toggle(true);
  await click('#session-menu summary');
  assert.deepEqual(calls, []);
  assert.ok(await page.locator('#find-related svg').evaluate(icon =>
    icon.clientHeight === 14 && icon.clientWidth === 14 && getComputedStyle(icon).fill === 'none'));
  await click('#find-related');
  const dialog = page.locator('dialog.related-review');
  const visible = dialog.locator('.review-list label:visible');
  const move = dialog.locator('.review-confirm');
  await visible.first().waitFor();
  assert.equal((await dialog.locator('h2').textContent()).trim(), language === 'en' ? 'Find related sessions' : '找相关会话');
  assert.equal(await visible.count(), 2);
  assert.equal(await dialog.locator(':checked').count(), 0);
  assert.equal(await dialog.locator('.review-list label').count(), 3);
  assert.equal(await move.isDisabled(), true);
  await visible.filter({ hasText: 'SuperA 终端操作' }).click();
  assert.ok(await move.isEnabled());
  if (width === 390) {
    const search = dialog.locator('input[type=search]');
    await search.fill('咖啡');
    assert.equal(await visible.count(), 2);
    assert.equal(await dialog.locator('.review-list label:visible :checked').count(), 1);
    await search.fill('');
  } else {
    await visible.filter({ hasText: '动效调整' }).click();
    terminals[4].turn++; // a new turn arrives while the preview is open
  }
  assert.deepEqual(writes, []);
  await move.click();
  await move.waitFor({ state: 'hidden' });
  assert.deepEqual(writes, ['t2']);
  if (width !== 390) {
    assert.equal(await dialog.locator('.failed').count(), 1);
    await dialog.locator('.dialog-actions button').first().click();
    await move.waitFor();
    assert.equal(await dialog.locator('input:checked').count(), 0);
  }
  await page.keyboard.press('Escape');
  await dialog.waitFor({ state: 'detached' });
  await toggle(false);
  assert.deepEqual(calls, width === 390 ? ['preview', 'apply'] : ['preview', 'apply', 'apply', 'preview']);
  assert.deepEqual(errors, []);
}
