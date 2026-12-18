// Real SuperA UI and mocked session API. No Git, shell, network or user workspace.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { serve } from './serve.mjs';

const { chromium } = createRequire(import.meta.url)('playwright-core');

async function check(page, url, view, language, bridge = '') {
  page.setDefaultTimeout(4500);
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.routeWebSocket('**/*', socket => { errors.push('Unexpected terminal'); socket.close(); });
  await page.route(url + 'bench/browser.mjs', route =>
    route.fulfill({ contentType: 'text/javascript', body: 'export function run() {}' }));
  await page.goto(url);
  await page.evaluate(async ({ view, language, bridge }) => {
    const { installFixture } = await import('/bench/browser.mjs?fixture');
    window.unexpected = installFixture();
    localStorage.setItem('supera.view', view);
    localStorage.setItem('supera.language', language);
    localStorage.setItem('supera.extension.directory', 'on');
    if (bridge) {
      const script = document.createElement('script');
      script.type = 'application/json';
      if (bridge === 'ssh') script.dataset.superaSsh = 'fixture';
      else script.src = '/_phone.mjs';
      document.head.append(script);
    }
    const fake = window.fetch;
    const data = await (await fake('/api/sessions')).json();
    data.extensions.worktrees = true;
    data.sessions = data.sessions.slice(0, 3);
    data.sessions.forEach((s, i) => {
      s.cwd = ['/repo/app', '/qa/src', '/repo-not-here'][i];
      s.createdAt = Date.now() - 60000 - i;
    });
    const items = [
      { path: '/repo', current: true, branch: 'main', choice: 'root' },
      { path: '/qa', branch: 'qa/ui', locked: true, choice: 'test' },
      { path: '/qa-old', branch: 'missing', unavailable: 'missing' },
      { path: '/example/' + 'a'.repeat(88), head: '123456789abcd', choice: 'other' },
    ];
    window.refreshFixture = () => document.dispatchEvent(new Event('visibilitychange'));
    window.disable = () => { data.extensions.worktrees = false; refreshFixture(); };
    window.replace = i => { data.sessions[i].createdAt++; data.sessions[i].title = 'Changed'; refreshFixture(); };
    window.reads = [];
    window.fetch = (path, options) => {
      const json = result => Promise.resolve(Response.json(result));
      if (!options?.method || options.method === 'GET') {
        if (path === '/api/sessions' || path.startsWith('/api/sessions?')) return json(data);
        if (path.endsWith('/model') || path.endsWith('/model?controls=1')) return json({ model: 'fixture' });
        if (path.startsWith('/api/codex/models?cwd=')) return json({ models: [] });
      }
      if (options?.method === 'POST' && path === '/api/sessions/t1/extensions/worktrees') {
        const body = JSON.parse(options.body);
        if (new Headers(options.headers).get('x-supera-local') !== '1' ||
          body.createdAt !== data.sessions[0].createdAt || body.cwd !== '/repo/app' || body.harness !== 'codex' ||
          body.revision !== '' || Object.keys(body).some(k => !['choice', 'cwd', 'harness', 'revision', 'createdAt'].includes(k))) {
          unexpected.push('Unexpected body or identity');
          return json({});
        }
        reads.push(body.choice || 'list');
        if (window.pause) {
          window.pause = false;
          return new Promise(resolve => {
            window.resume = () => resolve(Response.json({ cwd: '/qa' }));
          });
        }
        if (window.stale) {
          window.stale = false;
          return Promise.resolve(Response.json({ error: '工作树已变化，请刷新后重新选择。' }, { status: 409 }));
        }
        return json(!body.choice ? { items } : { cwd: items.find(i => i.choice === body.choice)?.path });
      }
      return fake(path, options);
    };
    await import('/app.mjs');
  }, { view, language, bridge });

  await page.locator('.session-row[data-session-id="t1"]').waitFor({ state: 'attached' });
  const dialog = page.locator('.worktrees[open]');
  const menu = page.locator('.worktrees-open');
  const log = () => page.evaluate(() => reads);
  assert.deepEqual(await log(), []);
  if (bridge) {
    assert.equal(await menu.count(), 0);
    assert.equal(await page.locator('#extension-worktrees').count(), 0);
    return;
  }
  if (view === 'inbox') await page.locator('.session-row[data-session-id="t1"]').click();
  const open = async () => {
    if (view === 'inbox') {
      await page.locator('#hub-process .task-directory').press('Enter');
      await page.locator('#session-path .worktrees-browse').press('Enter');
    } else {
      await page.locator('#session-menu summary').press('Enter');
      await menu.press('Enter');
    }
    await dialog.locator('.worktree').first().waitFor();
  };
  await open();
  assert.deepEqual(await log(), ['list']);
  const en = language === 'en';
  assert.equal(await dialog.locator('h2').textContent(), en ? 'Git worktrees' : 'Git 工作树');
  const trees = dialog.locator('.worktree');
  assert.equal(await trees.count(), 4);
  assert.equal(await trees.nth(0).locator('.worktree-current').textContent(), en ? 'Current' : '当前');
  assert.equal(await trees.nth(1).locator('.worktree-heading small').textContent(), en ? 'Locked' : '已锁定');
  assert.equal(await trees.nth(2).locator('button').count(), 0);
  assert.equal(await dialog.locator('.worktree-task').count(), 2);
  assert.ok(await dialog.evaluate(el => [el, ...el.querySelectorAll('.worktree, header, footer')].every(
    item => item.scrollWidth <= item.clientWidth + 1)));
  await page.keyboard.press('Escape');
  await dialog.waitFor({ state: 'detached' });
  await open();
  const button = trees.nth(1).locator('.worktree-new');
  const task = trees.nth(1).locator('button.worktree-task');
  await page.evaluate(() => { window.stale = true; });
  await button.press('Enter');
  await dialog.locator('.worktrees-status').getByText(/工作树已变化|Worktree changed/).waitFor();
  await dialog.locator('.worktrees-refresh').click();
  await page.locator(".worktrees[open]:not([aria-busy])").waitFor();
  await dialog.locator('.worktrees-status').waitFor({ state: 'hidden' });

  if (view === 'inbox') {
    await task.press('Enter');
    await dialog.waitFor({ state: 'detached' });
    await page.locator('.session-row[data-session-id="t2"][aria-current="true"]').waitFor({ state: 'attached' });
  } else if (!en) {
    await button.press('Enter');
    await dialog.waitFor({ state: 'detached' });
    await page.locator('#choose-directory[title="/qa"]').waitFor();
    assert.equal(await page.locator('#route-draft').inputValue(), '');
  } else {
    await page.evaluate(() => { window.pause = true; });
    await task.press('Enter');
    await page.waitForFunction(() => Boolean(window.resume));
    await page.evaluate(() => replace(1));
    await page.locator('.session-row').filter({ hasText: 'Changed' }).waitFor({ state: 'attached' });
    await page.evaluate(() => resume());
    await dialog.locator('.worktrees-status').getByText('Session changed.', { exact: false }).waitFor();
    await page.evaluate(() => disable());
    await dialog.waitFor({ state: 'detached' });
    await menu.waitFor({ state: 'detached' });
  }
  assert.deepEqual(await log(), ['list', 'list', 'test', 'list', 'test']);
  assert.deepEqual(await page.evaluate(() => unexpected), []);
  assert.deepEqual(errors, []);
}

const server = await serve();
let browser;
try {
  browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--disable-background-networking'] });
  for (const [view, width, lang, bridge] of [['follow', 1240, 'zh-CN'], ['inbox', 1320, 'en'],
    ['follow', 340, 'en'], ['follow', 1140, 'en', 'ssh'], ['follow', 1140, 'en', 'phone']]) {
    const page = await browser.newPage({ viewport: { width, height: 820 }, serviceWorkers: 'block' });
    try { await check(page, server.url, view, lang, bridge); }
    finally { await page.close(); }
  }
  console.log('Git worktrees passed in Chrome ' + browser.version());
} finally {
  await browser?.close();
  await server.close();
}
