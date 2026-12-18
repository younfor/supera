// The real rename dialog, with isolated sessions and no external model calls.
import assert from 'node:assert/strict';
import { mkdir, readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { serve } from './serve.mjs';

const { chromium } = createRequire(import.meta.url)('playwright-core');
const html = await readFile(new URL('../public/index.html', import.meta.url), 'utf8');
const server = await serve();
const browser = await chromium.launch({ channel: 'chrome', headless: true });

async function check(lang) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce', serviceWorkers: 'block' });
  page.setDefaultTimeout(5000);
  const errors = [], writes = [], previews = [];
  const harness = lang === 'en' ? 'codex' : 'antigravity';
  const item = { id: 't1', title: '修改侧边栏 /tmp/supera-501-16f7a', category: '产品设计', state: 'done', chat: true,
    harness, cwd: '/demo', createdAt: 7, updatedAt: Date.now() };
  const category = { provider: 'codex:luna', model: 'luna' };
  let delay, fail = false;
  await page.addInitScript(locale => {
    localStorage.setItem('supera.language', locale);
    localStorage.setItem('supera.category-provider', 'codex:luna');
  }, lang);
  page.on('pageerror', e => errors.push(e.message));
  await page.routeWebSocket('**/*', socket => socket.close());
  await page.route('**/*', async route => {
    const req = route.request(), path = new URL(req.url()).pathname;
    if (!req.url().startsWith(server.url)) return route.abort();
    if (path === '/') return route.fulfill({ contentType: 'text/html', body: html });
    if (!path.startsWith('/api/')) return route.continue();
    const ok = json => route.fulfill({ json });
    if (path === '/api/sessions') return ok({
      sessions: [item], harnesses: [{ id: harness, label: harness === 'codex' ? 'Codex' : 'Antigravity CLI', available: true }],
      router: { configured: true, provider: 'magpie', model: 'demo', alternatives: [category] },
      extensions: { subtasks: false, approvals: false, permissions: false, changes: false },
    });
    if (path.endsWith('/chat')) return ok({ threadId: 'fixture', messages: [], timeline: [], status: 'ready' });
    if (path === '/api/title-suggestion') {
      const body = req.postDataJSON();
      previews.push(body);
      if (delay) await delay.promise;
      if (fail) return route.fulfill({ status: 502, json: { error: '生成失败，请重试或手动命名。' } });
      return ok({ title: body.category ? '界面设计' : '优化侧栏搜索' });
    }
    if (req.method() === 'PATCH') {
      const body = req.postDataJSON();
      writes.push([path, body]);
      if (path === '/api/categories') {
        item.category = body.name;
        return ok({ category: item.category, ids: [item.id] });
      }
      item.title = body.title;
      return ok({ session: item });
    }
    return ok({});
  });
  const click = selector => page.locator(selector).click();
  const input = page.locator('#rename-title');
  const capture = async name => {
    if (!process.env.SUPERA_CAPTURE) return;
    await mkdir('output/playwright', { recursive: true });
    await page.locator('#rename-dialog').screenshot({ path: 'output/playwright/rename-' + name + '-' + lang + '.png' });
  };
  try {
    await page.goto(server.url);
    await click('.session-row[data-session-id="t1"]');
    await page.locator('#route-draft').fill('unrelated draft');
    const shortcut = page.locator('#active-generate');
    const label = lang === 'en' ? 'Suggest title' : '智能生成标题';
    assert.equal(await shortcut.getAttribute('aria-label'), label);
    assert.equal(await shortcut.getAttribute('title'), lang === 'en' ? 'Suggest a title from the last 4 turns' : '智能生成标题 · 使用最近 4 轮问答');
    await click('#terminal-tab');
    assert.equal(previews.length, 0);
    if (process.env.SUPERA_CAPTURE) {
      await mkdir('output/playwright', { recursive: true });
      await page.locator('#session-bar').screenshot({ path: 'output/playwright/title-bar-' + lang + '.png' });
    }
    await shortcut.click();
    await page.locator('#rename-undo').waitFor();
    assert.deepEqual(previews, [{ ...category, id: item.id, createdAt: item.createdAt, title: item.title }]);
    assert.equal(await input.inputValue(), '优化侧栏搜索');
    await input.press('Escape');
    await page.locator('#active-generate:focus').waitFor();
    assert.equal(await page.locator('#terminal-tab').getAttribute('aria-selected'), 'true');
    assert.equal(await page.locator('#active-title').textContent(), item.title);
    assert.equal(await page.locator('#route-draft').inputValue(), 'unrelated draft');
    assert.deepEqual(writes, []);
    previews.length = 0;
    await click('#chat-tab');
    await click('#session-menu summary');
    await click('#active-rename');
    assert.equal(previews.length, 0);
    assert.equal(await page.locator('#rename-generate').innerText(), lang === 'en' ? 'Suggest title' : '智能生成标题');
    await capture('session');
    await input.fill('user edit');
    await click('#rename-generate');
    await page.locator('#rename-undo').waitFor();
    assert.deepEqual(previews, [{ ...category, id: item.id, createdAt: item.createdAt, title: item.title }]);
    assert.equal(await input.inputValue(), '优化侧栏搜索');
    assert.deepEqual(writes, []);
    await click('#rename-undo');
    assert.equal(await input.inputValue(), 'user edit');
    delay = Promise.withResolvers();
    await click('#rename-generate');
    await page.locator('#rename-generate:disabled').waitFor();
    assert.equal(await page.locator('#rename-save').isDisabled(), true);
    await input.fill('keep typing');
    delay.resolve();
    delay = null;
    await page.locator('#rename-generate:enabled').waitFor();
    assert.equal(await page.locator('#rename-save').isEnabled(), true);
    assert.equal(await input.inputValue(), 'keep typing');
    await click('#rename-cancel');
    await page.locator('.session-entry').first().hover();
    await click('[data-rename-session-id="t1"]');
    assert.equal(await input.inputValue(), item.title);
    fail = true;
    await click('#rename-generate');
    await page.locator('#rename-error').waitFor();
    assert.equal(await input.inputValue(), item.title);
    fail = false;
    await click('#rename-generate');
    await page.locator('#rename-undo').waitFor();
    await capture('preview');
    await input.fill('优化侧栏搜索及分类');
    assert.deepEqual(writes, []);
    await input.press('Enter');
    await page.locator('#rename-dialog').waitFor({ state: 'hidden' });
    assert.deepEqual(writes, [['/api/sessions/t1', { title: '优化侧栏搜索及分类' }]]);
    assert.equal(await page.locator('#route-draft').inputValue(), 'unrelated draft');
    await page.locator('.folder-toggle').first().hover();
    await click('.category-rename');
    assert.equal(await page.locator('#rename-generate').innerText(), lang === 'en' ? 'Suggest name' : '智能生成分类名');
    await click('#rename-generate');
    await page.locator('#rename-undo').waitFor();
    assert.equal(await input.inputValue(), '界面设计');
    assert.deepEqual(previews.at(-1), { ...category, category: '产品设计' });
    assert.equal(writes.length, 1);
    await page.setViewportSize({ width: 375, height: 720 });
    await capture('category');
    assert.ok(await page.locator('#rename-dialog').evaluate(d => d.scrollWidth <= d.clientWidth && d.getBoundingClientRect().right <= innerWidth));
    await click('#rename-save');
    await page.locator('#rename-dialog').waitFor({ state: 'hidden' });
    assert.deepEqual(writes[1], ['/api/categories', { previous: '产品设计', name: '界面设计' }]);
    const count = previews.length;
    if (process.env.SUPERA_CAPTURE) {
      await page.locator('#session-bar').screenshot({ path: 'output/playwright/title-narrow-' + lang + '.png' });
    }
    assert.ok(await shortcut.evaluate(el => {
      const rect = el.getBoundingClientRect();
      return rect.left >= document.querySelector('#active-title').getBoundingClientRect().right && rect.right <= innerWidth;
    }));
    await shortcut.click();
    await page.locator('#rename-undo').waitFor();
    assert.equal(previews.length, count + 1);
    await input.fill('调整侧栏搜索');
    await click('#rename-save');
    await page.locator('#rename-dialog').waitFor({ state: 'hidden' });
    assert.equal(await page.locator('#chat-tab').getAttribute('aria-selected'), 'true');
    assert.equal(await page.locator('#active-title').textContent(), '调整侧栏搜索');
    assert.equal(await page.locator('.session-row[data-session-id="t1"] .row-title').textContent(), '调整侧栏搜索');
    assert.deepEqual(writes.slice(2), [['/api/sessions/t1', { title: '调整侧栏搜索' }]]);
    assert.equal(await page.locator('#route-draft').inputValue(), 'unrelated draft');
    assert.deepEqual(errors, []);
  } finally { await page.close(); }
}

try {
  for (const lang of ['zh-CN', 'en']) await check(lang);
  console.log('Session and category suggestions, undo, edits, cancel, retry, mobile and explicit saves passed');
} finally {
  await browser.close();
  await server.close();
}
