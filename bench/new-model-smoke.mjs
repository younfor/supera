// Exercise the real new-session composer against isolated model catalogs.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { serve } from './serve.mjs';

const { chromium } = createRequire(import.meta.url)('playwright-core');
const html = await readFile(new URL('../public/index.html', import.meta.url), 'utf8');
const harnesses = Object.entries({ claude: 'Claude Code', codex: 'Codex', pi: 'Pi',
  antigravity: 'Antigravity CLI', shell: 'Shell' }).map(([id, label]) => ({ id, label, available: true }));
const catalogs = {
  claude: [
    { id: 'remote/opus[1m]', label: 'Claude Opus · Claude Code', magpie: true },
    { id: 'studio/opus', label: 'Claude Opus · Studio' },
    { id: 'lab/beta', label: 'Beta · Studio' },
  ],
  pi: [{ id: 'studio/pi', label: 'Studio Pi', provider: 'Studio' }],
  codex: [{ id: 'codex-demo', label: 'Codex demo' }],
  antigravity: [{ id: 'neon-high', label: 'Gemini Neon (High)' }],
};
const server = await serve();
const browser = await chromium.launch({ channel: 'chrome', headless: true });
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 820 }, reducedMotion: 'reduce', serviceWorkers: 'block' });
  page.setDefaultTimeout(4500);
  await page.addInitScript(() => {
    if (!localStorage.getItem('supera.language')) localStorage.setItem('supera.language', 'zh-CN');
  });
  const writes = [], errors = [], reads = [];
  let offline = false;
  page.on('pageerror', error => errors.push(error.message));
  await page.route('**/*', async route => {
    const request = route.request();
    const { pathname, searchParams } = new URL(request.url());
    if (!request.url().startsWith(server.url)) return route.abort();
    if (pathname === '/') return route.fulfill({ contentType: 'text/html', body: html });
    if (!pathname.startsWith('/api/')) return route.continue();
    const ok = json => route.fulfill({ json });
    if (pathname === '/api/directories') {
      const { path } = request.postDataJSON();
      return ok({ path, entries: path === '/demo' ? [{ path: '/demo/project', name: 'project' }] : [], parent: '/demo' });
    }
    if (request.method() !== 'GET') {
      writes.push([pathname, request.postDataJSON()]);
      // Simulate a stale model so the original draft must survive both entry points.
      return route.fulfill({ status: 400, json: { error: '这个工具的模型列表已变化，请重新选择。' } });
    }
    if (pathname === '/api/sessions') return ok({ sessions: [], harnesses, defaultCwd: '/demo', router: { configured: false } });
    if (pathname.endsWith('/models')) {
      const tool = pathname.split('/')[2];
      reads.push([tool, searchParams.get('cwd'), request.headers()['x-supera-local']]);
      if (offline) return route.fulfill({ status: 503, json: { error: '无法读取可用模型。' } });
      return ok({ models: catalogs[tool] });
    }
    return ok({});
  });
  const model = page.locator('#new-model');
  const input = page.locator('#route-draft');
  const rows = page.locator('#quick-options');
  const tool = async id => {
    await page.click('#harness-button');
    await page.click('#harness-menu [data-value="' + id + '"]');
  };
  const choose = async label => {
    await model.click();
    await rows.getByText(label, { exact: true }).click();
    await page.locator('#model-picker').waitFor({ state: 'hidden' });
  };
  const submit = async selector => {
    await Promise.all([page.waitForResponse(r => r.status() === 400), page.click(selector)]);
    await page.locator('#new-model:enabled').waitFor();
    assert.equal(await input.inputValue(), '保留这条草稿');
  };
  await page.goto(server.url);
  await page.click('#new-session');
  await tool('claude');
  await input.fill('保留这条草稿');
  await model.click();
  await rows.getByText('Claude Opus').waitFor();
  assert.deepEqual(reads, [['claude', '/demo', '1']]);
  assert.equal(await page.locator('#model-origin optgroup').count(), 0);
  if (process.env.SUPERA_CAPTURE) await page.screenshot({ path: 'new-model-menu.png' });
  await rows.getByText('Claude Opus').click();
  await rows.getByText('remote/opus[1m]', { exact: true }).click();
  assert.match(await model.innerText(), /Claude Opus/);
  assert.deepEqual(writes, []);
  if (process.env.SUPERA_CAPTURE) await page.screenshot({ path: 'new-model.png' });
  await submit('#route-send');
  assert.equal(writes[0][0], '/api/route/plan');
  assert.equal(writes[0][1].createOnly, true);
  assert.equal(writes[0][1].initialModel, 'remote/opus[1m]');
  assert.equal(writes[0][1].defaultHarness, 'claude');
  await choose('默认模型');
  await submit('#launch');
  assert.deepEqual(writes[1], ['/api/sessions', { harness: 'claude', cwd: '/demo' }]);
  await choose('Beta');
  await page.click('#choose-directory');
  await page.click('.directory-row[data-path="/demo/project"]');
  await page.click('#directory-confirm');
  await page.locator('#directory-dialog').waitFor({ state: 'hidden' });
  await page.locator('#choose-directory[title="/demo/project"]').waitFor();
  assert.match(await model.innerText(), /默认模型/);
  await tool('pi');
  offline = true;
  await model.click();
  await page.locator('#quick-retry').waitFor();
  offline = false;
  await page.click('#quick-retry');
  await rows.getByText('Studio Pi', { exact: true }).waitFor();
  await page.fill('#quick-search', 'studio/pi');
  await page.press('#quick-search', 'Enter');
  await submit('#launch');
  assert.deepEqual(writes[2], ['/api/sessions', { harness: 'pi', initialModel: 'studio/pi', cwd: '/demo/project' }]);
  assert.deepEqual(reads.at(-1), ['pi', '/demo/project', '1']);
  await tool('antigravity');
  assert.match(await model.innerText(), /默认模型/);
  await choose('Gemini Neon (High)');
  await submit('#launch');
  assert.deepEqual(writes[3], ['/api/sessions', { harness: 'antigravity', antigravityModel: 'neon-high', cwd: '/demo/project' }]);
  await page.setViewportSize({ width: 390, height: 844 });
  await model.click();
  await rows.getByText('Gemini Neon (High)').waitFor();
  if (process.env.SUPERA_CAPTURE) await page.screenshot({ path: 'new-model-mobile.png' });
  await page.keyboard.press('Escape');
  await tool('shell');
  assert.ok(await model.isHidden());
  // A fresh draft must start on the default in either locale.
  await page.evaluate(() => localStorage.setItem('supera.language', 'en'));
  await page.setViewportSize({ width: 1280, height: 820 });
  await page.reload();
  await page.click('#new-session');
  await page.setViewportSize({ width: 390, height: 844 });
  await tool('claude');
  assert.equal(await model.innerText(), 'Default model');
  await model.click();
  await rows.getByText('Default model', { exact: true }).waitFor();
  const box = await page.locator('#model-picker').boundingBox();
  assert.ok(box.x >= 0 && box.x + box.width <= 390 && box.y >= 0 && box.y + box.height <= 844);
  assert.equal(writes.length, 4);
  assert.deepEqual(errors, []);
  console.log('New session model, provider, draft, workspace, retry, terminal and mobile checks passed');
} finally {
  await browser.close();
  await server.close();
}
