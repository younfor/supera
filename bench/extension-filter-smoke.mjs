// Exercise the real settings tabs and switches with a fake workspace only.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { serve } from './serve.mjs';

const { chromium } = createRequire(import.meta.url)('playwright-core');

async function check(page, url, en) {
  const errors = [], assets = [];
  page.setDefaultTimeout(6000);
  page.on('pageerror', error => errors.push(error.message));
  await page.routeWebSocket('**/*', socket => { errors.push('Unexpected terminal'); socket.close(); });
  await page.route('**/*', route => {
    const req = route.request();
    if (!req.url().startsWith(url) || req.method() !== 'GET') {
      errors.push(req.method() + ' ' + req.url());
      return route.abort();
    }
    if (req.url() === url + 'bench/browser.mjs') {
      return route.fulfill({ contentType: 'text/javascript', body: 'export function run() {}' });
    }
    if (req.url().includes('extensions/extension-filter.')) assets.push(req.url());
    return route.continue();
  });
  await page.goto(url);
  await page.evaluate(async en => {
    const { installFixture } = await import('/bench/browser.mjs?fixture');
    window.unexpected = installFixture();
    // An old saved preference must not disable a built-in search field.
    localStorage.setItem('supera.extension.extension-filter', 'off');
    localStorage.setItem('supera.extension.desks', 'on');
    localStorage.setItem('supera.extension.collaboration', 'on');
    localStorage.setItem('supera.builtin.code', 'on');
    if (en) localStorage.setItem('supera.extension.code', 'off');
    if (en) {
      localStorage.setItem('supera.language', 'en');
      localStorage.setItem('supera.theme', 'herdr-yellow');
    }
    const fake = window.fetch;
    window.fetch = async (url, options) => {
      if (url === '/api/route/local') return Response.json({ state: 'off' });
      if (url === '/api/route/detect') return Response.json({ provider: 'http', model: 'fixture', configured: true });
      if (url === '/api/sessions') {
        const data = await (await fake(url, options)).json();
        data.extensions['available-terminals'] = true;
        data.extensions.changes = true;
        return Response.json(data);
      }
      return fake(url, options);
    };
    await import('/app.mjs');
  }, en);
  const dialog = page.locator('#settings-dialog[open]');
  const panel = page.locator('#extensions-settings');
  const query = panel.locator('#extension-query');
  const only = panel.locator('.extension-filter-enabled');
  const empty = panel.locator('.extension-filter-empty');
  const artifacts = page.locator('#extension-deliverables');
  const move = page.locator('.setting-block:has(#extension-deliverables) .feature-move');
  const active = panel.locator('.setting-block:visible input[role=switch]');
  const ids = () => active.evaluateAll(items => items.map(el => el.id));
  const click = selector => page.locator(selector).click();
  const open = async (first = false) => {
    const drawer = page.locator('#drawer-open');
    if (await drawer.isVisible() && await drawer.getAttribute('aria-expanded') === 'false') await drawer.click();
    await click('#open-settings');
    if (first) {
      await click('#general-tab');
      assert.ok(await page.locator('#builtins').isHidden());
      const restore = page.locator('#restore-interactions');
      assert.equal(await restore.isVisible(), en);
      if (en) {
        await restore.click();
        assert.ok(await restore.isHidden());
        assert.equal(await page.evaluate(() => localStorage.getItem('supera.extension.code')), null);
      }
      assert.deepEqual(assets, [], 'other tabs must not load extension filters');
    }
    await click('#extensions-tab');
    await query.waitFor();
    assert.equal(await page.locator('#extension-desks, .desk-open, .desk-manager').count(), 0);
    assert.equal(await page.locator('#workspace-tools, #workspace-choices, #extension-collaboration, #extension-available-terminals, #extension-changes, .workspace-changes').count(), 0);
    assert.equal(await page.locator('link[href="/extensions/desks.css"], link[href="/extensions/changes.css"]').count(), 0);
    await page.waitForFunction(() => document.querySelector('link[href="/extensions/extension-filter.css"]')?.sheet);
  };
  await page.locator('.session-row').first().waitFor({ state: 'attached' });
  assert.deepEqual(assets, [], 'must not load for normal conversation');
  await open(true);
  const core = ['extension-filter', 'code', 'quote', 'directory', 'folders', 'relay', 'turn-links', 'new-reply',
    'delivery-review', 'suggestions', 'compact', 'images', 'route-flight'];
  assert.equal(await page.locator(core.map(id => '#extension-' + id).join(',')).count(), 0);
  assert.equal(await query.getAttribute('placeholder'), en ? 'Filter extensions' : '筛选扩展');
  const initial = await ids();
  assert.ok(initial.includes('extension-deliverables'));
  assert.ok(!initial.includes('extension-first-use'));
  assert.ok(await panel.evaluate(el => el.scrollWidth <= el.clientWidth + 1));
  await query.fill('  ＡＲＴＩＦＡＣＴＳ  产物  ');
  await query.press('Enter');
  assert.deepEqual(await ids(), ['extension-deliverables']);
  const groups = panel.locator(':scope > [role=group]');
  const visibleGroups = panel.locator(':scope > [role=group]:visible');
  const names = await groups.evaluateAll(items => items.map(el => el.id));
  assert.deepEqual(names, ['extensions-routing', 'extensions-collab', 'extensions-project', 'extensions-devices', 'extensions-general']);
  assert.equal(await query.getAttribute('aria-controls'), names.join(' '));
  assert.equal(await visibleGroups.count(), 1);
  assert.equal(await visibleGroups.getAttribute('id'), 'extensions-project');
  await only.click();
  assert.equal(await visibleGroups.count(), 0);
  assert.equal(await empty.locator('p').innerText(), en ? 'No matching extensions' : '没有匹配的扩展');
  assert.deepEqual(await ids(), []);
  await page.keyboard.press('Escape');
  assert.ok(await dialog.isVisible());
  assert.equal(await query.inputValue(), '');
  assert.deepEqual(await ids(), initial);
  await query.fill('first-use');
  assert.ok(await empty.isVisible());
  assert.equal(await page.locator('#extension-first-use').evaluate(el => el.closest('.setting-block').hidden), true);
  await click('.extension-filter-reset');
  await query.fill('workspace-routing');
  const unsupported = page.locator('#extension-workspace-routing');
  assert.ok(await unsupported.isVisible() && await unsupported.isDisabled());
  await query.fill(en ? '产物' : 'artifacts');
  await click('#general-tab');
  assert.equal(await panel.locator('.extension-filter-out').count(), 0);
  await click('#interface-language label[lang="' + (en ? 'zh-CN' : 'en') + '"]');
  await click('#extensions-tab');
  assert.equal(await query.getAttribute('placeholder'), en ? '筛选扩展' : 'Filter extensions');
  assert.deepEqual(await ids(), ['extension-deliverables']);
  await artifacts.click();
  await only.click();
  assert.deepEqual(await ids(), ['extension-deliverables']);
  await artifacts.press('Space');
  assert.ok(await empty.isVisible());
  assert.ok(await only.evaluate(el => el === document.activeElement));
  await page.evaluate(() => dispatchEvent(new StorageEvent('storage', {
    key: 'supera.extension.deliverables', newValue: 'on',
  })));
  await move.press('Enter');
  assert.ok(await empty.isVisible());
  assert.ok(await only.evaluate(el => el === document.activeElement));
  await click('#general-tab');
  await click('#interface-language label[lang="' + (en ? 'en' : 'zh-CN') + '"]');
  await click('#builtins summary');
  assert.ok(await artifacts.isVisible() && await artifacts.isChecked());
  await move.click();
  await click('#extensions-tab');
  assert.deepEqual(await ids(), ['extension-deliverables']);
  await click('.extension-filter-clear');
  assert.ok(await active.evaluateAll(items => items.length && items.every(el => el.checked)));
  await only.click();
  await artifacts.click();
  await query.fill('no-such-extension');
  await query.press('Escape');
  await query.press('Escape');
  await dialog.waitFor({ state: 'detached' });
  await open();
  assert.equal(await query.inputValue(), '');
  assert.deepEqual((await ids()).sort(), initial.sort());
  await query.fill('workspace-routing');
  await only.click();
  assert.ok(await empty.isVisible());
  await click('#settings-close');
  await dialog.waitFor({ state: 'detached' });
  assert.equal(await page.locator('.extension-filter-out,.extension-filter-only').count(), 0);
  await open();
  assert.equal(await query.inputValue(), '');
  assert.equal(await only.getAttribute('aria-pressed'), 'false');
  assert.ok(await artifacts.isVisible());
  assert.ok(await unsupported.isDisabled());
  assert.ok(await page.locator('#extension-first-use').isHidden());
  assert.equal(assets.filter(asset => asset.endsWith('.mjs')).length, 1);
  assert.equal(assets.filter(asset => asset.endsWith('.css')).length, 1);
  assert.deepEqual(await page.evaluate(() => unexpected), []);
  assert.deepEqual(errors, []);
}

const server = await serve();
let browser;
try {
  browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--disable-background-networking'] });
  for (const width of [1220, 350]) {
    const page = await browser.newPage({
      viewport: { width, height: 820 }, reducedMotion: 'reduce', serviceWorkers: 'block', hasTouch: width < 600,
    });
    try { await check(page, server.url, width < 600); }
    finally { await page.close(); }
  }
  console.log('Extension filters passed in Chrome ' + browser.version());
} finally {
  await browser?.close();
  await server.close();
}
