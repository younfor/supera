// Optional real Chrome check: static assets, fake workspace, no native tools.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { serve } from './serve.mjs';

const { chromium } = createRequire(import.meta.url)('playwright-core');
const server = await serve();
let browser;
try {
  browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--disable-background-networking'] });
  for (const [view, width, lang] of [['follow', 1240, 'zh-CN'], ['inbox', 390, 'en'], ['new', 320, 'zh-CN']]) {
    const page = await browser.newPage({ viewport: { width, height: 820 }, serviceWorkers: 'block' });
    try { await check(page, view, width, lang); }
    finally { await page.close(); }
  }
  console.log('Task templates passed in Chrome ' + browser.version());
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
    localStorage.setItem('supera.extension.native-templates', 'on');
    localStorage.setItem('supera.extension.images', 'on');
    const fake = window.fetch;
    const data = await (await fake('/api/sessions')).json();
    data.defaultCwd = '/demo/app';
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
      return fake(url, options);
    };
    await import('/app.mjs');
  }, { view, lang });
  const input = page.locator('#route-draft');
  const open = page.locator('#task-templates');
  const dialog = page.locator('.template-dialog');
  const fields = dialog.locator('.template-fields input');
  const preview = dialog.locator('pre');
  const insert = dialog.locator('.dialog-actions button').last();
  await page.locator('.session-row').first().waitFor({ state: 'attached' });
  if (view === 'new') {
    await page.locator('#drawer-open').click();
    await page.locator('#new-session').click();
  }
  assert.ok(await page.locator('#route-toolbar').evaluate(el => el.scrollWidth <= el.clientWidth + 1));
  const seed = 'keep my draft';
  await input.fill(seed);
  await input.evaluate(el => el.setSelectionRange(1, 5));
  await open.click();
  assert.equal(await dialog.locator('h2').textContent(), lang === 'en' ? 'Task templates' : '任务模板');
  await dialog.locator('.template-options button').nth(1).click();
  await fields.first().fill('symptom');
  assert.ok(await insert.isDisabled());
  await fields.last().fill('expected');
  const first = await preview.textContent();
  assert.ok(first.includes('symptom') && first.includes('expected'));
  await fields.last().press('Enter');
  assert.equal(await input.inputValue(), seed);
  await insert.click();
  const after = seed + '\n\n' + first;
  assert.equal(await input.inputValue(), after);

  await open.click();
  const file = dialog.locator('[type=file]');
  const choose = content => file.setInputFiles({ name: 'role.md', mimeType: 'text/markdown', buffer: Buffer.from(content) });
  await choose('---\nname: test\ncommand: unused\n---\nInspect {{Scope}}');
  await dialog.locator('.template-fields label').filter({ hasText: 'Scope' }).waitFor();
  await fields.first().fill('Demo');
  assert.equal(await preview.textContent(), 'Inspect Demo');
  await insert.click();
  assert.equal(await input.inputValue(), after + '\n\nInspect Demo');
  await open.click();
  await choose('---\ncommand: incomplete');
  await preview.waitFor({ state: 'hidden' });
  assert.ok(await insert.isDisabled());
  await page.keyboard.press('Escape');
  assert.equal(await input.inputValue(), after + '\n\nInspect Demo');

  await open.click();
  await fields.first().fill('New');
  await input.evaluate(el => {
    el.value = 'a later draft';
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await insert.click();
  assert.ok(await insert.isDisabled());
  assert.equal(await input.inputValue(), 'a later draft');
  await page.keyboard.press('Escape');
  if (view === 'follow') {
    await open.click();
    await fields.first().fill('New');
    await page.evaluate(() => window.replaceSession());
    await page.locator('.session-row').filter({ hasText: 'Replacement' }).waitFor();
    await insert.click();
    assert.ok(await insert.isDisabled());
    assert.equal(await input.inputValue(), 'a later draft');
    await page.keyboard.press('Escape');
  }
  await page.evaluate(() => window.dispatchEvent(new StorageEvent('storage', {
    key: 'supera.extension.native-templates', newValue: 'off',
  })));
  await open.waitFor({ state: 'detached' });
  assert.deepEqual(await page.evaluate(() => unexpected), []);
  assert.deepEqual(errors, []);
  console.log(view, width, lang, 'passed');
}
