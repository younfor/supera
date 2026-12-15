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
  { id: 'remote/claude/claude-sonnet-5-5[1m]', label: 'Claude Sonnet 5.5 · Claude Code', magpie: true },
  { id: 'v/opus', label: 'Claude Opus · Claude Code', magpie: true },
  { id: 'lab/alpha', label: 'Alpha · Studio' },
  { id: 'lab/beta', label: 'Beta · Studio' },
];

async function check(browser, url, lang) {
  const page = await browser.newPage({ viewport: { width: 1180, height: 795 }, reducedMotion: 'reduce', serviceWorkers: 'block' });
  page.setDefaultTimeout(4500);
  await page.addInitScript(locale => localStorage.setItem('supera.language', locale), lang);
  const errors = [], writes = [];
  let agyReads = 0, routed = false, localOnly = false;
  const agyOption = { id: 'agy-cli/neon-high[1m]', label: 'Neon (High) · Antigravity CLI', magpie: true };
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
    if (req.method() === 'POST' && (path === '/api/sessions' || path.endsWith('/handoff'))) {
      writes.push([path, req.postDataJSON()]);
      return ok({});
    }
    if (path === '/api/sessions') return ok({
      sessions, harnesses, router: { configured: true, provider: 'http', model: 'fixture' },
      extensions: { subtasks: false, approvals: false, changes: false, permissions: false },
    });
    if (path.endsWith('/chat')) return ok({ threadId: 'fixture', status: 'ready', messages: [], timeline: [] });
    if (req.method() === 'PATCH') {
      writes.push([path, req.postDataJSON()]);
      return ok({ model: req.postDataJSON().model, source: 'current' });
    }
    if (path === '/api/sessions/t1/model') return ok({
      model: 'remote/claude/claude-sonnet-5-5', source: 'recent', display: models[3],
    });
    if (path.endsWith('/model')) return ok({ model: models[1].id, source: 'recent' });
    if (path === '/api/pi/models') return ok({ models: [
      { ...models[4], id: 'magpie/v/opus' }, { id: 'pi-test', label: 'My default' },
    ] });
    if (path === '/api/claude/models') return ok({ models });
    if (localOnly && path.endsWith('/claude-models')) {
      return ok({ models: [], revision: 'native', discovered: [
        { id: 'sonnet', label: 'sonnet', origin: 'alias' },
        { id: 'studio/beta', label: 'Beta', origin: 'custom' },
      ] });
    }
    if (localOnly && path === '/api/codex/models') {
      if (new URL(req.url()).searchParams.has('preview')) {
        return ok({ cached: true, refreshing: true, models: [{ id: 'alpha', label: 'alpha' }] });
      }
      return ok({ provider: 'openai', subscription: 'ChatGPT', models: [{ id: 'alpha', label: 'Alpha' }],
        discovered: [{ id: 'alpha', label: 'Studio Alpha', provider: 'Studio', origin: 'profile' }] });
    }
    if (path === '/api/codex/models') return ok({ cached: true, models: [
      { id: 'gpt-6.3-astra', label: 'gpt-6.3-astra' }, { id: 'gpt-6.1-sol', label: 'gpt-6.1-sol' },
    ] });
    if (path === '/api/antigravity/models') {
      if (++agyReads === 1) return ok({ models: [], issue: 'timeout' });
      if (agyReads === 2 && lang === 'zh-CN' && process.env.SUPERA_SLOW_AGY) {
        await new Promise(resolve => setTimeout(resolve, 11615));
      }
      return ok({ cached: !routed, models: [
        { id: 'neon-high', label: 'Neon (High)' }, { id: 'neon-low', label: 'Neon (Low)' },
        { id: 'opus-low', label: 'Claude Opus (Low)' },
      ] });
    }
    if (path.endsWith('/claude-models')) return ok(routed
      ? { models: [...models, agyOption], revision: 'with-route' } : { models, revision: 'catalog' });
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
    await page.locator('#active-model-name').filter({ hasText: 'Claude Sonnet 5.5' }).waitFor();
    assert.match(await page.locator('#active-model').getAttribute('title'), /remote\/claude\/claude-sonnet-5-5$/);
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
    assert.equal(await page.locator('#active-model-name').textContent(), 'Claude Sonnet 5.5');
    assert.match(await page.locator('#quick-options [role=option]').filter({ hasText: 'Sonnet 5.5' }).textContent(), /最近使用|Recent/i);
    await capture('models');
    assert.ok(await page.locator('#model-picker-native-open').evaluate(node =>
      node.getBoundingClientRect().bottom <= node.closest('dialog').getBoundingClientRect().bottom));
    assert.ok(await page.locator('#model-harness-list [aria-current] span').evaluate(n => n.scrollWidth <= n.clientWidth));
    const rail = id => '#model-harness-list [data-harness="' + id + '"]';
    assert.equal(await page.locator('#model-harness-list button').count(), 4);
    assert.equal(await page.locator('#model-create, #model-handoff, #model-launch').count(), 0);
    const origin = page.locator('#model-origin');
    assert.equal(await page.locator('#model-harnesses button').count(), 4);
    assert.equal(await page.locator('#model-harnesses').getByText('Claude Code', { exact: true }).count(), 1);
    assert.equal(await page.locator('.quick-toolbar #model-origin').count(), 1);
    assert.equal(await origin.locator('option').first().textContent(), lang === 'en' ? 'All sources' : '全部来源');
    await origin.selectOption(':native');
    assert.equal(await page.locator('#quick-options [role="option"]').count(), 2);
    assert.equal(await page.locator('#source-gateway').isVisible(), false);
    await origin.selectOption(':magpie');
    assert.equal(await page.locator('#quick-options [role="option"]').count(), 5);
    assert.equal(await page.locator('#source-gateway').isVisible(), true);
    await origin.selectOption('Studio');
    assert.equal(await page.locator('#quick-options .source-name').textContent(), 'Studio');
    await click('#source-tabs [data-source="plan"]');
    assert.equal(await origin.inputValue(), '');
    assert.equal(await origin.locator('option').count(), 3);
    assert.match(await page.locator('#quick-search').getAttribute('placeholder'), /4/);
    assert.equal(await origin.locator('option[value="Studio"]').count(), 0);
    await origin.selectOption('ChatGPT');
    assert.equal(await page.locator('#source-tabs [aria-pressed=true]').getAttribute('data-source'), 'plan');
    assert.equal(await page.locator('#quick-options [role="option"]').count(), 2);
    assert.match(await page.locator('#quick-search').getAttribute('placeholder'), /2/);
    await page.locator('#quick-search').fill('6.1');
    assert.equal(await page.locator('#quick-options .quick-label').textContent(), 'GPT-6.1 Sol');
    await page.locator('#quick-search').press('Escape');
    assert.equal(await origin.inputValue(), 'ChatGPT');
    await origin.selectOption('');
    assert.equal(await page.locator('#quick-options [role="option"]').count(), 4);
    await click('#source-tabs [data-source="third"]');
    assert.equal(await origin.isVisible(), false);
    await click('#source-tabs [data-source="all"]');
    await origin.selectOption('Studio');
    assert.ok(await page.locator('#model-harnesses').evaluate(n =>
      n.getBoundingClientRect().right <= document.querySelector('#quick-search').getBoundingClientRect().left));
    await click(rail('codex'));
    await page.locator('#source-tabs [data-source="plan"]').waitFor();
    assert.equal(await page.locator(rail('codex')).getAttribute('aria-pressed'), 'true');
    assert.equal(await origin.isVisible(), false);
    assert.equal(await origin.inputValue(), '');
    assert.equal(await page.locator(rail('claude')).getAttribute('aria-current'), 'true');
    assert.equal(await page.locator('#quick-manage').isVisible(), false);
    assert.equal(await page.locator('#quick-options [role="option"]').count(), 2);
    assert.match(await page.locator('#model-scope-note').textContent(), /Claude Code/);
    await capture('other');
    await click(rail('antigravity'));
    await page.locator('#quick-retry').waitFor();
    assert.match(await page.locator('#quick-empty-message').textContent(), /超时|timed out/);
    await click('#quick-retry');
    await page.locator('#quick-options').getByText('Neon (High)', { exact: true }).waitFor({ timeout: 17000 });
    assert.equal(agyReads, 2);
    assert.equal(await page.locator('#quick-retry').isVisible(), false);
    assert.equal(await page.locator('#directory-cache').isVisible(), true);
    assert.equal(await page.locator('#quick-options .source-name').textContent(), 'Antigravity CLI');
    assert.equal(await page.locator('#quick-options [aria-disabled=true]').count(), 3);
    assert.match(await page.locator('#catalog-note').textContent(), /Antigravity/);
    assert.match(await page.locator('#model-picker-native-note').textContent(), /仅查看|View only/);
    await capture('agy-no-route');
    await page.locator('#quick-options [role="option"]').first().dispatchEvent('click');
    await page.locator('#quick-search').press('Enter');
    await click('#source-tabs [data-source="alternate"]');
    assert.equal(await page.locator('#quick-options .source-name').textContent(), 'Claude Code');
    assert.equal(await page.locator('#quick-options .quick-label').textContent(), 'Claude Opus');
    assert.match(await page.locator('#catalog-note').textContent(), /额度|quota/);
    assert.equal(await page.locator('#directory-cache').isVisible(), false);
    assert.match(await page.locator('#model-picker-native-note').textContent(), /切换|Switch/);
    await capture('agy-other');
    assert.deepEqual(writes, []);
    await click(rail('pi'));
    await click('#source-tabs [data-source="configured"]');
    assert.equal(await page.locator('#quick-options .quick-label').textContent(), 'My default');
    assert.equal(await page.locator('#quick-options [role="option"]').getAttribute('aria-disabled'), 'true');
    await click('#source-tabs [data-source="plan"]');
    assert.equal(await page.locator('#quick-options [role="option"]').getAttribute('aria-disabled'), null);
    await click(rail('claude'));
    await page.locator('#source-tabs [data-source="plan"]').waitFor();
    assert.equal(await page.locator('#active-tool').getAttribute('data-harness'), 'gemini');
    assert.deepEqual(writes, []);
    await click('#source-tabs [data-source="plan"]');
    const rows = page.locator('#quick-options [role="option"]');
    assert.equal(await rows.count(), 4);
    const search = page.locator('#quick-search');
    await search.press('ArrowDown');
    await search.press('ArrowDown');
    assert.ok((await rows.nth(2).getAttribute('class')).includes('highlight'));
    await click('#source-tabs [data-source="third"]');
    assert.equal(await rows.count(), 2);
    await search.fill('nothing');
    assert.equal(await rows.count(), 0);
    await search.press('Escape');
    await search.fill('lab/beta');
    await search.press('Enter');
    await page.locator('#model-picker').waitFor({ state: 'hidden' });
    assert.equal(await page.locator('#active-model-name').textContent(), 'Beta');
    assert.deepEqual(writes, [['/api/sessions/t1/claude-models', { model: 'lab/beta', revision: 'catalog' }]]);
    assert.equal(await page.locator('#route-draft').inputValue(), 'draft');
    await click('#active-model-toggle');
    await click(rail('pi'));
    await page.locator('#quick-search').fill('opus');
    await page.locator('#quick-options .quick-label').first().waitFor();
    await page.locator('#quick-search').press('Enter');
    await page.locator('#model-picker').waitFor({ state: 'hidden' });
    assert.deepEqual(writes[1], ['/api/sessions/t1/claude-models', { model: 'v/opus', revision: 'catalog' }]);
    assert.equal(await page.locator('#active-tool').getAttribute('data-harness'), 'gemini');
    assert.equal(await page.locator('#route-draft').inputValue(), 'draft');
    await click('.session-row[data-session-id="t2"]');
    await click('#active-model-toggle');
    await page.locator('#quick-models [data-key="effort"]:enabled').waitFor();
    await capture('codex');
    await click('#quick-models [data-key="effort"]');
    assert.equal(await page.locator('#model-harnesses').isVisible(), false);
    await click('#quick-models [data-key="back"]');
    await page.locator('#model-harnesses').waitFor();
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
    assert.equal(writes.length, 2);
    await origin.selectOption('Studio');
    assert.equal(await rows.count(), 2);
    await click(rail('codex'));
    await page.getByText('GPT-6.1 Sol', { exact: true }).last().click();
    await page.locator('#model-picker').waitFor({ state: 'hidden' });
    assert.deepEqual(writes.slice(2), [['/api/sessions/t1/claude-models', { model: 'codex/gpt-6.1-sol', revision: 'catalog' }]]);
    assert.equal(await page.locator('#route-draft').inputValue(), 'draft');
    await click('#active-model-toggle');
    await click(rail('antigravity'));
    await click('#source-tabs [data-source="alternate"]');
    await rows.first().click();
    await page.locator('#model-picker').waitFor({ state: 'hidden' });
    assert.deepEqual(writes[3], ['/api/sessions/t1/claude-models', { model: 'v/opus', revision: 'catalog' }]);
    routed = true;
    await click('#active-model-toggle');
    await click(rail('antigravity'));
    await page.locator('#source-tabs [data-source="available"]').waitFor();
    assert.equal(await page.locator('#quick-options [aria-disabled=true]').count(), 2);
    assert.equal(await page.locator('#catalog-note').isVisible(), false);
    await capture('agy-routed');
    await click('#source-tabs [data-source="available"]');
    assert.equal(await rows.count(), 1);
    assert.equal(await rows.locator('.quick-label').textContent(), 'Neon (High)');
    assert.equal(await page.locator('#source-gateway').isVisible(), true);
    assert.equal(writes.length, 4);
    await search.press('Enter');
    await page.locator('#model-picker').waitFor({ state: 'hidden' });
    assert.deepEqual(writes.slice(4), [['/api/sessions/t1/claude-models', { model: agyOption.id, revision: 'with-route' }]]);
    assert.equal(await page.locator('#active-tool').getAttribute('data-harness'), 'gemini');
    assert.equal(await page.locator('#route-draft').inputValue(), 'draft');
    localOnly = true;
    await page.setViewportSize({ width: 1180, height: 795 });
    await click('#active-model-toggle');
    await rows.getByText('sonnet', { exact: true }).waitFor();
    assert.equal(await rows.count(), 2);
    assert.equal(await page.locator('#source-gateway').isVisible(), false);
    assert.equal(await page.locator('#quick-options [aria-disabled=true]').count(), 2);
    await search.fill('studio/beta');
    await search.press('Enter');
    assert.equal(writes.length, 5);
    await click(rail('codex'));
    await rows.getByText('Studio Alpha', { exact: true }).waitFor();
    assert.equal(await rows.count(), 2);
    assert.equal(await page.locator('#quick-options [aria-disabled=true]').count(), 2);
    assert.equal(await page.locator('#directory-cache').isVisible(), false);
    assert.equal(await page.locator('#source-gateway').isVisible(), false);
    await capture('codex-native');
    await click(rail('claude'));
    await rows.getByText('sonnet', { exact: true }).waitFor();
    await capture('claude-native');
    assert.equal(await page.locator('#route-draft').inputValue(), 'draft');
    assert.equal(writes.length, 5);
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
