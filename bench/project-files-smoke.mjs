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
  console.log('Project files passed in Chrome ' + browser.version());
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
    data.extensions['project-files'] = true;
    localStorage.setItem('supera.extension.directory', view === 'inbox' ? 'off' : 'on');
    Object.defineProperty(navigator, 'clipboard', { value: { writeText(text) { window.copied = text; } } });
    window.requests = [];
    for (const s of data.sessions) s.createdAt = Date.now() - 60000;
    window.replaceSession = () => {
      data.sessions[0].createdAt++;
      data.sessions[0].title = 'Replacement';
      document.dispatchEvent(new Event('visibilitychange'));
    };
    window.disable = () => {
      data.extensions['project-files'] = false;
      document.dispatchEvent(new Event('visibilitychange'));
    };
    const roots = [
      { id: 'folder', name: 'src', directory: true },
      { id: 'readme', name: 'README.md', directory: false },
    ];
    const files = [
      { id: 'slow', name: 'other.ts', directory: false },
      { id: 'module', name: 'module.ts', directory: false },
    ];
    window.fetch = (url, options) => {
      if (!options?.method || options.method === 'GET') {
        if (url.startsWith('/api/sessions?') || url === '/api/sessions') return Promise.resolve(Response.json(data));
        if (url.endsWith('/model')) return Promise.resolve(Response.json({ model: 'fixture' }));
      }
      if (options?.method === 'POST' && url.endsWith('/extensions/changes')) {
        return Promise.resolve(Response.json({ files: [], directory: 'app', branch: 'main' }));
      }
      if (options?.method === 'POST' && url.endsWith('/extensions/project-files')) {
        const body = JSON.parse(options.body);
        if (body.createdAt !== data.sessions[0].createdAt || body.cwd !== '/demo/app' ||
            body.harness !== 'codex' || body.revision !== '' || new Headers(options.headers).get('x-supera-local') !== '1') {
          throw new Error('Incorrect target');
        }
        requests.push(body.item ?? 'root');
        if (body.item === 'slow') {
          return new Promise(resolve => {
            window.finishLate = () => resolve(Response.json({ text: 'obsolete' }));
          });
        }
        return Promise.resolve(Response.json(!body.item ? { items: roots } :
          body.item === 'folder' ? { items: files } : { text: 'const a = "<img>";\n\nexport { a };\n' }));
      }
      return fake(url, options);
    };
    await import('/app.mjs');
  }, { view, lang });
  if (view === 'inbox') await page.locator('.session-row[data-session-id="t1"]').click();
  const log = () => page.evaluate(() => requests);
  const dialog = page.locator('.project-browser');
  const filter = dialog.locator('.project-filter');
  const buttons = dialog.locator('.project-item');
  const first = buttons.first();
  const lines = dialog.locator('.project-line');
  const path = page.locator('.session-identity .task-directory');
  const trigger = page.locator('#hub-side .project-shortcut');
  const open = async () => {
    if (view === 'inbox') await trigger.press('Space');
    else {
      await page.locator('#extension-project-files:checked').waitFor({ state: 'attached' });
      await path.press('Enter');
      await page.locator('#session-path .browse-project').press('Enter');
    }
    await first.waitFor();
  };
  const fits = () => dialog.evaluate(el => [el, ...el.querySelectorAll('header,.project-heading,footer')]
    .every(item => item.scrollWidth <= item.clientWidth + 1));
  assert.deepEqual(await log(), []);
  await open();
  assert.equal(await dialog.locator('h2').textContent(), lang === 'en' ? 'Project files' : '项目文件');
  assert.deepEqual(await log(), ['root']);
  assert.ok(await fits());
  await page.keyboard.press('/');
  await page.keyboard.press('ArrowDown');
  assert.ok(await first.evaluate(el => document.activeElement === el));
  await first.press('ArrowUp');
  assert.ok(await filter.evaluate(el => document.activeElement === el));
  await filter.fill('sr');
  assert.equal(await buttons.count(), 1);
  await filter.press('Enter');
  await buttons.filter({ hasText: 'module.ts' }).waitFor();
  await buttons.filter({ hasText: 'other.ts' }).click();
  await page.waitForFunction(() => Boolean(window.finishLate));
  if (width < 680) await dialog.locator('.project-back').click();
  await buttons.filter({ hasText: 'module.ts' }).click();
  await lines.first().waitFor();
  await page.evaluate(() => { window.finishLate(); return new Promise(requestAnimationFrame); });
  assert.equal(await lines.count(), 3);
  assert.equal(await lines.last().getAttribute('data-line'), '3');
  assert.equal(await dialog.locator('img').count(), 0);
  assert.ok(await fits());
  await dialog.locator('.project-copy').click();
  assert.equal(await page.evaluate(() => window.copied), 'const a = "<img>";\n\nexport { a };\n');
  if (width < 680) await page.keyboard.press('Escape');
  await dialog.locator('.project-crumb').first().click();
  await first.waitFor();
  assert.equal(await filter.inputValue(), 'sr');
  assert.deepEqual(await log(), ['root', 'folder', 'slow', 'module', 'root']);
  await dialog.locator('.project-diff').click();
  await page.locator('.changes-dialog .changes-close').click();
  await open();
  await page.evaluate(() => window.replaceSession());
  await page.locator('.session-row').filter({ hasText: 'Replacement' }).waitFor({ state: 'attached' });
  await dialog.locator('.project-refresh').click();
  assert.match(await dialog.locator('.project-list').textContent(), /会话已变化|Session changed/);
  assert.equal((await log()).length, 6);
  await page.evaluate(() => window.disable());
  await dialog.waitFor({ state: 'detached' });
  await trigger.waitFor({ state: 'detached' });
  assert.deepEqual(await page.evaluate(() => unexpected), []);
  assert.deepEqual(errors, []);
  console.log(view, width, lang, 'passed');
}
