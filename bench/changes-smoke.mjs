// Optional real Chrome check: rendered app, synthetic workspace. No user data or native tools.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { serve } from './serve.mjs';

const { chromium } = createRequire(import.meta.url)('playwright-core');
const server = await serve();
let browser;
try {
  browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--disable-background-networking'] });
  for (const [view, width, lang] of [['follow', 1240, 'zh-CN'], ['inbox', 1320, 'en'], ['follow', 320, 'en']]) {
    const page = await browser.newPage({ viewport: { width, height: 820 }, serviceWorkers: 'block' });
    try { await check(page, view, width, lang); }
    finally { await page.close(); }
  }
  console.log('Workspace changes passed in Chrome ' + browser.version());
} finally {
  await browser?.close();
  await server.close();
}

async function check(page, view, width, lang) {
  page.setDefaultTimeout(4000);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.routeWebSocket('**/*', socket => { errors.push('Unexpected terminal'); return socket.close(); });
  await page.route(server.url + 'bench/browser.mjs', route =>
    route.fulfill({ contentType: 'text/javascript', body: 'export function run() {}' }));
  await page.goto(server.url);
  await page.evaluate(async ({ view, lang }) => {
    const { installFixture } = await import('/bench/browser.mjs?fixture');
    window.unexpected = installFixture();
    localStorage.setItem('supera.language', lang);
    localStorage.setItem('supera.view', view === 'inbox' ? 'inbox' : 'follow');
    const fake = window.fetch;
    const data = await (await fake('/api/sessions')).json();
    data.extensions.changes = true;
    window.requests = [];
    let delay = false;
    window.delayPreview = () => { delay = true; };
    const files = [
      { id: 'work', name: 'src/api.ts', group: 'working', state: 'M' },
      { id: 'index', name: 'src/api.ts', group: 'staged', state: 'A' },
      { id: 'other', name: 'test/api.ts', group: 'working', state: 'M' },
      { id: 'note', name: 'notes', group: 'untracked', state: '?' },
    ];
    const patch = Array.from({ length: 5 }, (_, i) => [
      '@@ -' + (40 * i + 1) + ',34 +' + (40 * i + 1) + ',34 @@ change ' + i,
      '-original', '+updated', ' ' + 'line '.repeat(40), ...Array(32).fill(' context'),
    ].join('\n')).join('\n');
    for (const s of data.sessions) s.createdAt = Date.now() - 60000;
    window.replaceSession = () => {
      data.sessions[0].createdAt++;
      data.sessions[0].title = 'Replacement';
      document.dispatchEvent(new Event('visibilitychange'));
    };
    window.fetch = (url, options) => {
      if (!options?.method || options.method === 'GET') {
        if (url.startsWith('/api/sessions?') || url === '/api/sessions') return Promise.resolve(Response.json(data));
        if (url.endsWith('/model')) return Promise.resolve(Response.json({ model: 'fixture' }));
      }
      if (options?.method === 'POST' && url.endsWith('/extensions/changes')) {
        const body = JSON.parse(options.body);
        if (body.createdAt !== data.sessions[0].createdAt || body.cwd !== '/demo/app' ||
            body.harness !== 'codex' || body.revision !== '') throw new Error('Wrong target');
        requests.push(body);
        if (delay && body.file) {
          delay = false;
          return new Promise(resolve => {
            window.finishLate = () => resolve(Response.json({ patch: '@@ -1 +1 @@\n+obsolete' }));
          });
        }
        if (body.file === 'index') return Promise.resolve(Response.json({ patch: '@@ -1 +1 @@\n+index only' }));
        return Promise.resolve(Response.json(body.file ? { patch } : { files, directory: 'app',
          branch: 'main', ...(body.resume && { preview: { patch } }) }));
      }
      return fake(url, options);
    };
    await import('/app.mjs');
  }, { view, lang });
  const dialog = page.locator('.changes-dialog');
  const filter = dialog.locator('.changes-filter');
  const rows = dialog.locator('.changes-file');
  const code = dialog.locator('.patch-lines');
  const refresh = dialog.locator('.changes-refresh');
  const file = dialog.locator('.files-nav button');
  const hunk = dialog.locator('.hunks-nav button');
  const log = () => page.evaluate(() => requests.map(r => r.file || r.resume || 'list'));
  const fits = () => dialog.evaluate(el => [el, ...el.querySelectorAll('footer,header,.changes-tools,.patch-header')]
    .every(item => item.scrollWidth <= item.clientWidth + 1));
  if (view === 'inbox') await page.locator('.session-row[data-session-id="t1"]').click();
  await page.locator(view === 'inbox' ? '#hub-side .workspace-changes' : '.workspace-changes:visible').click();
  await rows.first().waitFor();
  assert.deepEqual(await log(), ['list']);
  await filter.fill('SRC/');
  assert.equal(await rows.count(), 2);
  await filter.press('Enter');
  await code.waitFor();
  assert.ok(await fits(), 'controls overflow');
  await hunk.last().click();
  assert.match(await dialog.locator('.patch-row[aria-current]').textContent(), /change 1/);
  await page.keyboard.press('.');
  assert.match(await dialog.locator('.patch-row[aria-current]').textContent(), /change 2/);
  const position = await code.evaluate(el => {
    el.scrollTop += 73;
    el.scrollLeft = 20;
    return [el.scrollTop, el.scrollLeft];
  });
  assert.ok(position[0] > 300 && position[1] === 20);
  await refresh.click();
  await page.waitForFunction(() => !document.querySelector('.changes-refresh').disabled);
  await code.waitFor();
  assert.equal(await filter.inputValue(), 'SRC/');
  assert.deepEqual(await code.evaluate(el => [el.scrollTop, el.scrollLeft]), position);
  assert.deepEqual(await log(), ['list', 'work', 'work']);
  await file.last().click();
  await code.filter({ hasText: 'index only' }).waitFor();
  assert.ok(await hunk.first().isHidden());
  assert.ok(await file.last().isDisabled());

  await page.evaluate(() => window.delayPreview());
  await file.first().click();
  await page.waitForFunction(() => Boolean(window.finishLate));
  // A disabled navigation button may lose focus after the click frame.
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  assert.ok(await dialog.evaluate(el => el.contains(document.activeElement)), 'file navigation lost keyboard focus');
  await page.keyboard.press(']');
  await code.filter({ hasText: 'index only' }).waitFor();
  await page.evaluate(() => { window.finishLate(); return new Promise(requestAnimationFrame); });
  assert.match(await code.textContent(), /index only/);
  if (width < 680) await dialog.locator('.changes-back').click();
  await filter.fill('missing');
  assert.equal(await rows.count(), 0);
  await filter.fill('notes');
  await rows.first().click();
  assert.deepEqual(await log(), ['list', 'work', 'work', 'index', 'work', 'index']);
  assert.equal(await code.count(), 0);
  assert.ok(await fits());
  await page.evaluate(() => window.replaceSession());
  await page.locator('.session-row').filter({ hasText: 'Replacement' }).waitFor({ state: 'attached' });
  await refresh.click();
  assert.equal((await log()).length, 6);
  assert.match(await dialog.locator('.changes-list').textContent(), /会话已变化|Session changed/);
  await dialog.locator('.changes-close').click();
  await dialog.waitFor({ state: 'detached' });
  assert.deepEqual(await page.evaluate(() => unexpected), []);
  assert.deepEqual(errors, []);
  console.log(view, width, lang, 'passed');
}
