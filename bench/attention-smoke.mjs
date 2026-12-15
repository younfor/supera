// Exercise the real sidebar, chat card and terminal against synthetic inventory only.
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
  console.log('Attention center passed in Chrome ' + browser.version());
} finally {
  await browser?.close();
  await server.close();
}

async function check(page, width) {
  const narrow = width < 600;
  page.setDefaultTimeout(4000);
  await page.addInitScript(mobile => {
    localStorage.setItem('supera.language', mobile ? 'en' : 'zh-CN');
    if (mobile) localStorage.setItem('supera.theme', 'herdr-yellow');
  }, narrow);
  const now = Date.now();
  const titles = narrow ? ['Home', 'Review change', 'Login flow', 'Build desktop', 'Private name', 'Archived'] :
    ['发布清单', '审查本次变更', '登录流程回归', '构建桌面版', '私密名称', '历史记录'];
  const sessions = ['done', 'blocked', 'waiting', 'failed', 'failed', 'blocked'].map((state, i) => ({
    id: 't' + (i + 1), title: titles[i], state, updatedAt: now - [0, 9, 4, 24, 10, 5][i] * 60000,
    createdAt: now - 7200000 - i, chat: i !== 3, harness: i === 2 ? 'claude' : 'codex',
    cwd: '/demo/project', temporary: i === 4, archived: i === 5,
  }));
  const errors = [], approvals = [], sockets = [], chatReads = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.routeWebSocket('**/*', socket => {
    const url = new URL(socket.url());
    if (url.pathname !== '/terminal') errors.push(url.pathname);
    sockets.push([url.searchParams.get('sessionId'), url.searchParams.get('createdAt')]);
    socket.onMessage(data => { if (typeof data !== 'string') errors.push('terminal input'); });
    socket.send(JSON.stringify({ type: 'status', status: 'attached' }));
  });
  await page.route('**/*', route => {
    const req = route.request();
    if (!req.url().startsWith(server.url)) { errors.push('unexpected origin'); return route.abort(); }
    const path = new URL(req.url()).pathname;
    if (path === '/') return route.fulfill({ contentType: 'text/html', body: html });
    if (!path.startsWith('/api/')) return route.continue();
    const key = req.method() + ' ' + path;
    const ok = json => route.fulfill({ json });
    const router = { provider: 'http', model: 'fixture', configured: true };
    if (key === 'GET /api/sessions') return ok({
      sessions, router, extensions: { approvals: true, permissions: false, subtasks: false, changes: false },
      harnesses: [{ id: 'codex', available: true, label: 'Codex' }, { id: 'claude', available: true, label: 'Claude Code' }],
    });
    if (key === 'GET /api/subscription') return ok({ expiresAt: Date.now() + 60000, groups: [] });
    if (key === 'GET /api/route/local') return ok({ state: 'off' });
    if (key === 'POST /api/route/detect') return ok(router);
    if (req.method() === 'GET' && path.endsWith('/model')) return ok({ model: 'fixture' });
    if (key === 'GET /api/sessions/t1/chat' || key === 'GET /api/sessions/t2/chat') {
      chatReads.push(path);
      return ok({ status: path.includes('t2') ? 'approval' : 'ready', threadId: 'fixture', messages: [], trace: [] });
    }
    if (key === 'POST /api/sessions/t2/extensions/approvals') {
      const action = req.postDataJSON().action;
      approvals.push(action);
      if (action === 'inspect') return ok({ approval: {
        command: 'example-only', reason: 'Synthetic', token: 'fixture', cwd: '/demo', decisions: ['accept', 'decline'],
      } });
    }
    errors.push(key);
    return route.abort();
  });
  const dialog = page.locator('.attention-center');
  const entries = dialog.locator('.attention-item');
  const badge = page.locator('#session-alerts');
  const click = selector => page.locator(selector).click();
  const rail = async () => {
    if (narrow && await page.locator('.workspace').getAttribute('data-drawer-open') !== 'true') await click('#drawer-open');
  };
  const toggle = async enabled => {
    await rail();
    await click('#open-settings');
    await click('#extensions-tab');
    assert.equal(await page.locator('#extension-attention').isChecked(), !enabled);
    await click('#extension-attention');
    await page.locator('.attention-trigger').waitFor({ state: enabled ? 'attached' : 'detached' });
    await click('#settings-close');
    if (narrow) await click('#drawer-close');
  };
  const open = async () => {
    await rail();
    await badge.click();
    await dialog.waitFor();
  };
  const refresh = () => page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  try {
    await page.goto(server.url);
    await badge.waitFor({ state: 'attached' });
    await page.locator('.session-row[data-session-id=t1][aria-current=true]').waitFor({ state: 'attached' });
    assert.equal(await page.locator('.attention-trigger').count(), 0);
    assert.match(await badge.textContent(), /^4/);
    await toggle(true);
    const draft = page.locator('#route-draft');
    await draft.fill('Keep draft');
    const before = chatReads.length;
    await open();
    assert.equal(await entries.count(), 4);
    assert.deepEqual(await entries.locator('bdi').allTextContents(), [titles[1], titles[2], titles[3], narrow ? 'Temporary session' : '临时会话']);
    assert.equal(await dialog.locator('h3').count(), 2);
    assert.equal(await entries.locator('time').count(), 4);
    assert.doesNotMatch(await dialog.textContent(), /Private name|私密名称|example-only|\/demo/);
    assert.ok(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth));
    assert.equal(await entries.first().locator('.attention-target').innerText(), narrow ? 'View chat' : '查看对话');
    assert.equal(await entries.nth(1).locator('.attention-target').innerText(), narrow ? 'Terminal' : '查看终端');
    await entries.first().click();
    await page.locator('.attention-notice').waitFor();
    assert.equal(await draft.inputValue(), 'Keep draft');
    assert.equal(chatReads.length, before);
    assert.deepEqual([approvals.length, sockets.length], [0, 0]);
    await click('.attention-center header button');
    if (narrow) await click('#drawer-close');
    await draft.fill('');
    await open();
    await entries.nth(1).evaluate(el => { window.staleButton = el; });
    sessions[2].createdAt++;
    sessions[2].title += ' V2';
    await refresh();
    await dialog.getByText(sessions[2].title).waitFor();
    await page.evaluate(() => window.staleButton.click());
    assert.equal(sockets.length, 0);
    await entries.first().click();
    await page.locator('.command-card').waitFor();
    assert.deepEqual(approvals, ['inspect']);
    await open();
    await entries.nth(1).click();
    await page.locator('#terminal-panel textarea').waitFor({ state: 'attached' });
    await open();
    await entries.nth(2).click();
    await page.locator('.session-row[data-session-id=t4][aria-current=true]').waitFor({ state: 'attached' });
    await open();
    assert.deepEqual(sockets, sessions.slice(2, 4).map(s => [s.id, String(s.createdAt)]));
    assert.deepEqual(approvals, ['inspect']);
    for (const s of sessions) s.state = 'done';
    await refresh();
    await page.locator('.attention-empty').waitFor();
    await click('.attention-center header button');
    assert.equal(await badge.isVisible(), false);
    await click('#rail-view');
    await click('#show-attention');
    await page.locator('.attention-empty').waitFor();
    await page.keyboard.press('Escape');
    await toggle(false);
    assert.equal(await page.locator('#show-attention').count(), 0);
    assert.equal(await badge.getAttribute('role'), 'status');
    assert.deepEqual(errors, []);
  } catch (error) {
    console.error({ width, errors, approvals, sockets, chatReads, dialog: await dialog.allTextContents() });
    throw error;
  }
}
