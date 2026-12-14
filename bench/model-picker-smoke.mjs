// Static browser fixture. No CLI, account, workspace or model traffic.
import assert from 'node:assert/strict';
import { mkdir, readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { serve } from './serve.mjs';

const { chromium } = createRequire(import.meta.url)('playwright-core');
const html = await readFile(new URL('../public/index.html', import.meta.url), 'utf8');
const harnesses = Object.entries({ claude: 'Claude Code', codex: 'Codex', pi: 'Pi', gemini: 'Gemini CLI',
  antigravity: 'Antigravity CLI', trae: 'TRAE CLI' }).map(([id, label]) => ({ id, label, available: true }));
const models = [
  { id: 'auto/alpha', label: 'Alpha · routing group', magpie: true },
  { id: 'codex/gpt-6.3-astra', label: 'GPT-6.3 Astra · ChatGPT', magpie: true },
  { id: 'codex/gpt-6.1-sol', label: 'GPT-6.1 Sol · ChatGPT', magpie: true },
  { id: 'v/sonnet', label: 'Claude Sonnet · Claude Code', magpie: true },
  { id: 'v/opus', label: 'Claude Opus · Claude Code', magpie: true },
  { id: 'lab/alpha', label: 'Alpha · Studio' },
  { id: 'lab/beta', label: 'Beta · Studio' },
];

async function check(browser, url, lang) {
  const page = await browser.newPage({ viewport: { width: 1180, height: 795 }, reducedMotion: 'reduce', serviceWorkers: 'block' });
  page.setDefaultTimeout(4500);
  await page.addInitScript(locale => localStorage.setItem('supera.language', locale), lang);
  const errors = [], writes = [];
  const sessions = ['claude', 'codex', 'pi'].map((harness, i) => ({
    id: 't' + (i + 1), title: harnesses[i].label, cwd: '/demo', harness, state: 'done', chat: true,
    createdAt: Date.now() - 10000, updatedAt: Date.now() - i * 1000,
  }));
  page.on('pageerror', e => errors.push(e.message));
  await page.routeWebSocket('**/*', ws => ws.close());
  await page.route('**/*', async route => {
    const req = route.request(), path = new URL(req.url()).pathname;
    if (!req.url().startsWith(url)) return route.abort();
    if (path === '/') return route.fulfill({ contentType: 'text/html', body: html });
    if (!path.startsWith('/api/')) return route.continue();
    const ok = json => route.fulfill({ json });
    if (path === '/api/sessions') return ok({
      sessions, harnesses, router: { configured: true, provider: 'http', model: 'fixture' },
      extensions: { subtasks: false, approvals: false, changes: false, permissions: false },
    });
    if (path.endsWith('/chat')) return ok({ threadId: 'fixture', status: 'ready', messages: [], timeline: [] });
    if (req.method() === 'PATCH') {
      writes.push([path, req.postDataJSON()]);
      return ok({ model: req.postDataJSON().model, source: 'current' });
    }
    if (path.endsWith('/model')) return ok({ model: models[1].id, source: 'recent' });
    if (path.endsWith('/claude-models')) return ok({ models, revision: 'catalog' });
    if (path.endsWith('/pi-models')) return ok({ models: [models[6]], revision: 'pi' });
    if (path.endsWith('/models')) return ok({ models: [{ id: 'alpha', label: 'Alpha', efforts: ['high'] }],
      provider: 'openai', model: 'alpha', subscription: 'ChatGPT', effort: 'high' });
    return ok({});
  });
  const click = selector => page.locator(selector).click();
  const capture = async name => {
    if (!process.env.SUPERA_CAPTURE) return;
    await mkdir('output/playwright', { recursive: true });
    await page.screenshot({ path: 'output/playwright/' + name + '-' + lang + '.png' });
  };
  try {
    await page.goto(url);
    await click('.session-row[data-session-id="t1"]');
    await page.locator('#route-draft').fill('draft');
    await click('#active-tool');
    assert.equal(await page.locator('#model-picker').isVisible(), false);
    await capture('harness');
    await click('#picker-tool-list [data-harness="gemini"]');
    assert.equal(await page.locator('#active-tool').getAttribute('data-harness'), 'gemini');
    await click('#active-model-toggle');
    await page.locator('.source-heading').first().waitFor();
    assert.equal(await page.locator('#picker-tools').isVisible(), false);
    assert.equal(await page.locator('#model-scope').textContent(), 'Claude Code');
    assert.equal(await page.locator('#quick-options .model-group').count(), 4);
    assert.equal(await page.locator('#quick-options .magpie-label').count(), 3);
    await capture('models');
    await click('#source-tabs [data-source="plan"]');
    const rows = page.locator('#quick-options [role="option"]');
    assert.equal(await rows.count(), 4);
    const search = page.locator('#quick-search');
    await search.press('ArrowDown');
    await search.press('ArrowDown');
    assert.ok((await rows.nth(2).getAttribute('class')).includes('highlight'));
    await click('#source-tabs [data-source="configured"]');
    assert.equal(await rows.count(), 2);
    await search.fill('nothing');
    assert.equal(await rows.count(), 0);
    await search.press('Escape');
    await search.fill('lab/beta');
    await search.press('Enter');
    await page.locator('#model-picker').waitFor({ state: 'hidden' });
    assert.deepEqual(writes, [['/api/sessions/t1/claude-models', { model: 'lab/beta', revision: 'catalog' }]]);
    assert.equal(await page.locator('#route-draft').inputValue(), 'draft');
    await click('.session-row[data-session-id="t2"]');
    await click('#active-model-toggle');
    await page.locator('#quick-models [data-key="effort"]:enabled').waitFor();
    await capture('codex');
    await click('#quick-manage');
    await click('#model-picker-back');
    await page.keyboard.press('Escape');
    await click('.session-row[data-session-id="t3"]');
    await click('#active-model-toggle');
    await rows.first().waitFor();
    assert.equal(await rows.count(), 1);
    await page.keyboard.press('Escape');
    await click('.session-row[data-session-id="t1"]');
    await page.setViewportSize({ width: 375, height: 690 });
    await click('#active-model-toggle');
    await rows.first().waitFor();
    await capture('phone');
    assert.ok(await page.locator('#model-picker').evaluate(node =>
      node.getBoundingClientRect().right <= innerWidth && node.scrollWidth <= node.clientWidth));
    assert.equal(writes.length, 1);
    assert.deepEqual(errors, []);
  } catch (error) {
    await capture('failure');
    console.error(errors);
    throw error;
  } finally { await page.close(); }
}

const server = await serve();
let browser;
try {
  browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--disable-background-networking'] });
  for (const lang of ['zh-CN', 'en']) await check(browser, server.url, lang);
  console.log('Harness and model menu smoke passed', browser.version());
} finally {
  await browser?.close();
  await server.close();
}
