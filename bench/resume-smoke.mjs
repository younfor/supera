// Exercise the actual sidebar and detail view with a delayed local resume receipt.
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
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' });
  page.setDefaultTimeout(5000);
  await page.addInitScript(() => {
    localStorage.setItem('supera.view', 'inbox');
    localStorage.setItem('supera.language', 'zh-CN');
  });
  const sessions = ['原会话', '无记录', '主动退出'].map((title, i) => ({
    id: 't' + (i + 1), title, updatedAt: Date.now(), createdAt: Date.now() - 60000,
    category: '开发', cwd: '/demo/app', harness: 'codex', chat: false, state: 'finished', resumable: i < 2,
  }));
  const errors = [], posts = [];
  const gate = Promise.withResolvers();
  page.on('pageerror', error => errors.push(error.message));
  await page.routeWebSocket('**/*', socket => { errors.push('Unexpected terminal'); socket.close(); });
  await page.route('**/*', async route => {
    const request = route.request();
    if (!request.url().startsWith(server.url)) return route.abort();
    const path = new URL(request.url()).pathname;
    if (path === '/') return route.fulfill({ contentType: 'text/html', body: html });
    if (!path.startsWith('/api/')) return route.continue();
    const ok = json => route.fulfill({ json });
    if (request.method() === 'POST') {
      posts.push(path);
      if (path === '/api/sessions/t1/resume') {
        assert.deepEqual(request.postDataJSON(), { createdAt: sessions[0].createdAt });
        await gate.promise;
        const session = { ...sessions[0], id: 't4', chat: true, resumable: false, createdAt: Date.now(), state: 'done' };
        sessions[0] = session;
        return ok({ session });
      }
      return route.fulfill({ status: 409, json: { error: '未找到唯一匹配的原生历史，原会话已保留。' } });
    }
    if (path === '/api/sessions') return ok({ sessions, harnesses: [{ id: 'codex', label: 'Codex', available: true }],
      router: { configured: true, provider: 'http', model: 'fixture' },
      extensions: { subtasks: false, approvals: false, permissions: false, changes: false, 'category-review': false } });
    if (path === '/api/subscription') return ok({ expiresAt: Date.now() + 60000, groups: [] });
    if (path.endsWith('/models')) return ok({ models: [] });
    if (path.endsWith('/model')) return ok({ model: 'fixture' });
    if (path === '/api/sessions/t4/chat') {
      const messages = [{ id: 'q', role: 'user', text: '历史中的提问' }];
      return ok({ threadId: 'thread', status: 'ready', messages,
        timeline: [{ id: 'turn', startedAt: Date.now(), status: 'completed', messages }] });
    }
    return route.fulfill({ status: 404, json: {} });
  });
  await page.goto(server.url);
  const row = id => page.locator('.session-row[data-session-id="' + id + '"]');
  await row('t1').waitFor();
  assert.equal(await row('t1').locator('.row-age').textContent(), '待恢复');
  assert.match(await row('t1').evaluate(el => el.closest('details').textContent), /开发/);
  assert.match(await row('t3').evaluate(el => el.closest('details').textContent), /已退出/);
  assert.deepEqual(posts, []);
  const draft = page.locator('#route-draft');
  await draft.fill('保留我的草稿');
  await row('t1').click();
  await row('t1').click();
  await row('t1').getByText('正在恢复…').waitFor();
  gate.resolve();
  await row('t4').waitFor();
  await page.getByText('历史中的提问', { exact: true }).first().waitFor();
  assert.equal(await row('t1').count(), 0);
  assert.equal(await draft.inputValue(), '保留我的草稿');
  await row('t2').click();
  await page.locator('.resume-error').waitFor();
  assert.equal(await row('t4').getAttribute('aria-current'), 'true');
  assert.deepEqual(posts, ['/api/sessions/t1/resume', '/api/sessions/t2/resume']);
  assert.deepEqual(errors, []);
  console.log('On-demand resume, duplicate click, retained draft and failure passed in Chrome ' + browser.version());
} finally {
  await browser?.close();
  await server.close();
}
