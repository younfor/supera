// Static app, synthetic metadata and stubbed clipboard. No CLI, history,
// browser profile, user clipboard or application server is needed.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFile } from 'node:fs/promises';
import { serve } from './serve.mjs';

const { chromium } = createRequire(import.meta.url)('playwright-core');
const html = await readFile(new URL('../public/index.html', import.meta.url), 'utf8');
const service = await serve();
let browser;
try {
  browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--disable-background-networking'] });
  for (const [width, lang, overlay] of [
    [1120, 'zh-CN'], [360, 'en'],
    [1120, 'en', '<script type="application/json" data-supera-ssh="fixture"></script>'],
    [360, 'zh-CN', '<script type="application/json" src="/_phone.mjs"></script>'],
  ]) {
    const page = await browser.newPage({ viewport: { width, height: 770 }, serviceWorkers: 'block', reducedMotion: 'reduce' });
    try { await check(page, width, lang, overlay); }
    finally { await page.close(); }
  }
  console.log('Native resume passed in Chrome ' + browser.version());
} finally {
  await browser?.close();
  await service.close();
}

async function check(page, width, lang, overlay = '') {
  page.setDefaultTimeout(9000);
  await page.addInitScript(({ lang, overlay }) => {
    localStorage.setItem('supera.language', lang);
    if (lang === 'en') localStorage.setItem('supera.theme', 'herdr-yellow');
    if (overlay) localStorage.setItem('supera.extension.resume-native', 'on');
    window.copied = [];
    Object.defineProperty(navigator, 'clipboard', { value: { writeText: async text => window.copied.push(text) } });
  }, { lang, overlay });
  const now = Date.now() - 5000;
  const threadId = '01901234-1234-789a-8cde-123456789ab1';
  const cwd = '/demo/Documents/测试项目/with spaces/' + 'f'.repeat(40);
  const sessions = ['codex', 'claude', 'codex', 'claude', 'codex'].map((harness, i) => ({
    id: 't' + i, cwd, title: 'Task ' + i, harness, state: i === 0 ? 'done' : 'finished',
    chat: i === 0, createdAt: now - 60000 - i, updatedAt: now - i, archived: false,
    ...(i === 3 && { revision: 'handoff' }), ...(i === 4 && { temporary: true }),
  }));
  const errors = [], assets = [];
  let changed = false, reads = 0;
  page.on('pageerror', e => errors.push(e.message));
  await page.routeWebSocket('**/*', ws => { errors.push('Unexpected socket'); ws.close(); });
  await page.route('**/*', async route => {
    const req = route.request();
    if (!req.url().startsWith(service.url) || req.method() !== 'GET') {
      errors.push(req.method() + ' ' + req.url());
      return route.abort();
    }
    const { pathname, searchParams } = new URL(req.url());
    if (pathname === '/') return route.fulfill({ contentType: 'text/html', body: html.replace('</head>', overlay + '</head>') });
    if (pathname.includes('resume-native.')) assets.push(pathname);
    if (!pathname.startsWith('/api/')) return route.continue();
    const ok = json => route.fulfill({ json });
    if (pathname === '/api/sessions' && searchParams.get('view') === 'desks') {
      assert.equal(req.headers()['x-supera-local'], '1');
      reads++;
      return ok({ sessions: changed ? sessions.map(s => ({ ...s, createdAt: s.createdAt + 1 })) : sessions });
    }
    if (pathname === '/api/sessions') return ok({
      sessions, router: { configured: false },
      harnesses: [{ id: 'codex', label: 'Codex', available: true }, { id: 'claude', label: 'Claude Code', available: true }],
    });
    if (pathname === '/api/sessions/t0/chat') return ok({
      status: 'ready', threadId, messages: [{ role: 'assistant', id: 'q', text: 'Synthetic response' }],
    });
    if (pathname.endsWith('/model')) return ok({ model: 'Fixture' });
    errors.push(pathname);
    return route.abort();
  });
  await page.goto(service.url);
  await page.getByText('Synthetic response', { exact: true }).first().waitFor();
  const toggle = page.locator('#extension-resume-native');
  const open = page.locator('.resume-native-open');
  const dialog = page.locator('dialog.resume-native-dialog');
  const ended = page.locator('.resume-native-ended');
  const copied = () => page.evaluate(() => window.copied);
  const select = async id => {
    if (width < 600) await page.locator('#drawer-open').click();
    const row = page.locator('.session-row[data-session-id="' + id + '"]');
    if (!await row.isVisible()) await page.locator('.finished-sessions > summary').click();
    await row.click();
    await page.locator('#active-title').filter({ hasText: 'Task ' + id.slice(1) }).waitFor();
  };
  assert.deepEqual(assets, []);
  if (overlay) {
    assert.equal(await toggle.count(), 0);
    assert.equal(await open.count(), 0);
    assert.equal(reads, 0);
    assert.deepEqual(errors, []);
    return;
  }
  assert.equal(await toggle.isChecked(), false);
  await toggle.evaluate(el => el.click());
  await open.waitFor({ state: 'attached' });
  assert.equal(reads, 0);
  await page.locator('#session-menu > summary').click();
  await open.press('Enter');
  const command = dialog.locator('.resume-copy-command');
  const folder = dialog.locator('.resume-copy-directory');
  await command.waitFor();
  assert.deepEqual(await dialog.locator('code').allTextContents(), [cwd, 'codex resume ' + threadId]);
  assert.ok(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth + 1 && el.getBoundingClientRect().right <= innerWidth));
  await command.evaluate(el => el.click());
  assert.deepEqual(await copied(), []);
  await command.click();
  await folder.click();
  assert.deepEqual(await copied(), ['codex resume ' + threadId, cwd]);
  await page.keyboard.press('Escape');
  await dialog.locator('code').first().waitFor({ state: 'detached' });
  assert.equal(reads, 1);
  for (const [id, selector] of [['t1', 'claude --resume'], ['t2', 'codex resume']]) {
    await select(id);
    assert.ok(await page.locator('#reconnect').isHidden());
    assert.equal(await page.locator('#connection').innerText(), lang === 'en' ? 'Exited' : '已退出');
    assert.equal(await page.locator('#connection-error').innerText(), lang === 'en' ? 'Process exited.' : '进程已退出。');
    await ended.click();
    await command.waitFor();
    assert.deepEqual(await dialog.locator('code').allTextContents(), [cwd, selector]);
    assert.match(await dialog.innerText(), lang === 'en' ? /session picker/ : /会话选择器/);
    await command.click();
    assert.equal((await copied()).at(-1), selector);
    if (id === 't2') {
      sessions[2].createdAt++;
      await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
      await command.waitFor({ state: 'detached' });
      assert.equal(await dialog.locator('code').count(), 0);
    }
    await dialog.locator('.resume-native-close').click();
    await dialog.waitFor({ state: 'hidden' });
  }
  changed = true;
  await ended.click();
  await dialog.locator('.resume-native-status').filter({ hasText: /无法核对|Couldn’t verify/ }).waitFor();
  assert.equal(await dialog.locator('code').count(), 0);
  await page.keyboard.press('Escape');
  await select('t3');
  assert.ok(await ended.isHidden());
  await page.locator('#session-menu > summary').click();
  assert.ok(await open.isHidden());
  assert.deepEqual(await copied(), ['codex resume ' + threadId, cwd, 'claude --resume', 'codex resume']);
  await toggle.evaluate(el => el.click());
  await dialog.waitFor({ state: 'detached' });
  assert.equal(await ended.count(), 0);
  assert.equal(reads, 4);
  assert.deepEqual(errors, []);
}
