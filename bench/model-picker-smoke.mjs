// Static browser fixture. No CLI, account, workspace or model traffic.
import assert from 'node:assert/strict';
import { mkdir, readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { serve } from './serve.mjs';

const { chromium } = createRequire(import.meta.url)('playwright-core');
const html = await readFile(new URL('../public/index.html', import.meta.url), 'utf8');
const harnesses = Object.entries({ claude: 'Claude Code', codex: 'Codex', pi: 'Pi',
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

async function check(browser, url, lang, labelsOnly = false) {
  const page = await browser.newPage({ viewport: { width: 1180, height: 795 }, reducedMotion: 'reduce', serviceWorkers: 'block' });
  page.setDefaultTimeout(4500);
  await page.addInitScript(locale => {
    localStorage.setItem('supera.language', locale);
    if (locale === 'zh-CN') localStorage.setItem('supera.theme', 'gallery');
  }, lang);
  const errors = [], writes = [], plans = [];
  const router = {
    configured: true, detectedAt: Date.now(), provider: 'magpie', model: 'traex/deepseek-v4.1-flash',
    alternatives: [
      { provider: 'deepseek', model: 'deepseek-flash' },
      { provider: 'magpie:cloud/alpha', model: 'cloud/alpha', displayName: 'Alpha' },
      { provider: 'magpie:lab/alpha', model: 'lab/alpha', displayName: 'Alpha' },
      { provider: 'magpie:lab/beta', model: 'lab/beta', displayName: 'Beta' },
      { provider: 'dsh:deepseek-v4-pro', model: 'deepseek-v4-pro', displayName: 'DeepSeek V4 Pro' },
      { provider: 'codex', model: 'gpt-6.3-astra' },
      { provider: 'ollama:local', model: 'local' },
    ],
  };
  let fast = false, effort = 'high', modelRead;
  let agyReads = 0, routed = false, localOnly = false;
  const agyOption = { id: 'agy-cli/neon-high[1m]', label: 'Neon (High) · Antigravity CLI', magpie: true };
  const sessions = ['claude', 'codex', 'pi'].map((harness, i) => ({
    id: 't' + (i + 1), title: ['登录流程回归', '优化会话搜索', '工作区整理'][i], cwd: '/demo', harness, state: 'done', chat: true,
    createdAt: Date.now() - 10000, updatedAt: Date.now() - i * 1000,
  }));
  let agyModel = { model: 'Neon', effort: 'high' };
  sessions.push({ id: 't4', title: 'Antigravity 模型切换', cwd: '/demo', harness: 'antigravity', state: 'done', chat: true,
    createdAt: Date.now() - 4000, updatedAt: Date.now() - 4000 });
  page.on('pageerror', e => errors.push(e.message));
  await page.routeWebSocket('**/*', ws => ws.close());
  await page.route('**/*', async route => {
    const req = route.request(), path = new URL(req.url()).pathname;
    if (!req.url().startsWith(url)) return route.abort();
    if (path === '/') return route.fulfill({ contentType: 'text/html', body: html });
    if (!path.startsWith('/api/')) return route.continue();
    const ok = json => route.fulfill({ json });
    if (path === '/api/route/plan') {
      plans.push(req.postDataJSON());
      return route.fulfill({ status: 400, json: { error: '这个工具的模型列表已变化，请重新选择。' } });
    }
    if (req.method() === 'POST' && (path === '/api/sessions' || path.endsWith('/handoff'))) {
      writes.push([path, req.postDataJSON()]);
      return ok({});
    }
    if (path === '/api/sessions') return ok({
      sessions, harnesses, router,
      extensions: { retrieval: true, subtasks: false, approvals: false, changes: false, permissions: false },
    });
    if (path.endsWith('/chat')) return ok({ threadId: 'fixture', status: 'ready', messages: [], timeline: [] });
    if (req.method() === 'PATCH') {
      writes.push([path, req.postDataJSON()]);
      if (path === '/api/sessions/t2/preferences') {
        fast = req.postDataJSON().fast;
        return ok({ fast });
      }
      if (path === '/api/sessions/t4/antigravity-models') {
        const { model } = req.postDataJSON();
        agyModel = { model: model.startsWith('carbon') ? 'Carbon' : 'Neon', effort: model.split('-')[1] };
        return ok({ model, source: 'current' });
      }
      if (path === '/api/sessions/t2/model') effort = req.postDataJSON().effort;
      return ok({ model: req.postDataJSON().model, effort, source: 'current' });
    }
    if (path.endsWith('/model') && modelRead) return modelRead(route, ok);
    if (path === '/api/sessions/t2/model') return ok({ model: 'gpt-6.3-astra', effort, source: 'current',
      ...(new URL(req.url()).searchParams.has('controls') && { fast, efforts: ['high', 'xhigh'] }) });
    if (path === '/api/sessions/t1/model') return ok({
      model: 'remote/claude/claude-sonnet-5-5', source: 'recent', display: models[3],
    });
    if (path === '/api/sessions/t4/model') return ok({ ...agyModel, source: 'current' });
    if (path === '/api/sessions/t4/antigravity-models') return ok({ models: [
      { id: 'neon-high', label: 'Neon (High)' }, { id: 'neon-xhigh', label: 'Neon (XHigh)' },
      { id: 'carbon-medium', label: 'Carbon (Medium)' }, { id: 'carbon-high', label: 'Carbon (High)' },
    ], revision: 'agy' });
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
    if (path === '/api/codex/models' && new URL(req.url()).searchParams.get('cwd') === '/demo') {
      return ok({ provider: 'openai', defaultModel: 'codex-new', defaultFast: false, models: [
        { id: 'codex-new', label: 'GPT Workspace', efforts: ['medium', 'xhigh'], defaultEffort: 'medium', supportsFast: true },
        { id: 'codex-second', label: 'Second model', efforts: ['medium', 'xhigh'], defaultEffort: 'medium', supportsFast: true },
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
    if (path.endsWith('/models')) return ok({ models: [{ id: 'gpt-6.3-astra', label: 'GPT-6.3 Astra', efforts: ['high', 'xhigh'] }],
      provider: 'openai', model: 'gpt-6.3-astra', subscription: 'ChatGPT', effort, fast });
    return ok({});
  });
  const click = selector => page.locator(selector).click();
  const capture = async name => {
    if (!process.env.SUPERA_CAPTURE) return;
    await mkdir('output/playwright', { recursive: true });
    await page.screenshot({ path: 'output/playwright/' + name + '-' + lang + '.png' });
  };
  try {
    if (labelsOnly) {
      const name = page.locator('#active-model-name');
      const source = page.locator('#active-model-source');
      const switchTo = id => click('.session-row[data-session-id="' + id + '"]');
      modelRead = (route, ok) => ok({ model: null, configuredLabel: 'Claude Opus · Claude Code' });
      await page.goto(url);
      await name.filter({ hasText: 'Claude Opus' }).waitFor();
      await source.filter({ hasText: '配置默认' }).waitFor();
      await capture('configured');
      modelRead = (route, ok) => ok({ model: null, launchLabel: 'Claude Opus 5.5 · Remote' });
      await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
      await source.filter({ hasText: '启动模型' }).waitFor();
      assert.equal(await name.textContent(), 'Claude Opus 5.5');
      await capture('launch-model');
      await click('#active-model-toggle');
      await page.locator('#quick-options [role=option]').first().waitFor();
      assert.equal(await page.locator('#quick-options [aria-selected=true]').count(), 0);
      await page.keyboard.press('Escape');
      modelRead = undefined;
      await switchTo('t2');
      await page.locator('#model-fast[data-fast="false"]').waitFor();
      await switchTo('t1');
      await name.filter({ hasText: 'Claude Sonnet 5.5' }).waitFor();
      let reads = 0;
      modelRead = (route, ok) => ++reads === 1 ? route.fulfill({ status: 503, json: {} }) :
        ok({ model: 'gpt-6.1-sol', source: 'current' });
      await switchTo('t2');
      await source.filter({ hasText: '最近使用' }).waitFor();
      assert.equal(await name.textContent(), 'GPT-6.3 Astra');
      assert.equal(await page.locator('#model-fast').isVisible(), false);
      assert.equal(await page.locator('#model-effort').isVisible(), false);
      await name.filter({ hasText: 'GPT-6.1 Sol' }).waitFor();
      assert.equal(reads, 2);
      modelRead = (route, ok) => ok({ model: null, launchLabel: 'Claude Opus 5.5 · Remote' });
      await switchTo('t1');
      await source.filter({ hasText: '最近使用' }).waitFor();
      assert.equal(await name.textContent(), 'Claude Sonnet 5.5');
      // Reuse of a terminal address must not inherit the previous model.
      sessions[0].createdAt += 1;
      sessions[0].updatedAt += 1;
      modelRead = (route, ok) => ok({ model: null });
      await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
      await name.filter({ hasText: '选择模型' }).waitFor();
      assert.equal(await source.isVisible(), false);
      assert.deepEqual(writes, []);
      assert.deepEqual(errors, []);
      console.log('Model label fallback, retry, recovery and session reuse passed');
      return;
    }
    await page.goto(url);
    await click('#conversation-mode-button');
    await click('#conversation-mode-menu [data-value="inbox"]');
    await page.locator('#route-toolbar #active-tool').waitFor();
    await click('#hub-provider-button');
    assert.equal(await page.locator('#model-picker[data-routing=true]').isVisible(), true);
    assert.equal(await page.locator('#model-origin optgroup').count(), 0);
    await page.keyboard.press('Escape');
    assert.equal(await page.locator('#hub-provider-button').getAttribute('aria-expanded'), 'false');
    await click('#active-tool');
    assert.equal(await page.locator('#picker-current-tool').isVisible(), false);
    await page.keyboard.press('Escape');
    await click('#conversation-mode-button');
    await click('#conversation-mode-menu [data-value="follow"]');
    await click('.session-row[data-session-id="t1"]');
    await page.locator('#active-model-name').filter({ hasText: 'Claude Sonnet 5.5' }).waitFor();
    assert.match(await page.locator('#active-model').getAttribute('title'), /remote\/claude\/claude-sonnet-5-5$/);
    const checkToolbar = async () => {
      const tool = await page.locator('#route-toolbar #active-tool').boundingBox();
      const model = await page.locator('#active-model-control').boundingBox();
      assert.ok(tool && model && tool.width > 0 && tool.x + tool.width <= model.x);
      assert.equal(await page.locator('.session-identity #route-harness-button').isVisible(), true);
    };
    await checkToolbar();
    await capture('toolbar');
    await page.locator('#route-draft').fill('draft');
    await click('#open-settings');
    const replies = page.locator('#route-replies');
    assert.equal(await replies.isChecked(), false);
    await replies.check();
    await click('#settings-provider-button');
    const routeSearch = page.locator('#quick-search');
    const routeRows = page.locator('#quick-options [role=option]');
    const saved = () => page.evaluate(() => [localStorage.getItem('supera.route-provider'), localStorage.getItem('supera.category-provider')]);
    assert.equal(await page.locator('#model-scope-note').innerText(), lang === 'en' ? 'Routing model' : '自动路由模型');
    assert.equal(await page.locator('#quick-manage:visible, #quick-models:visible, #model-terminal:visible, #model-picker-native:visible').count(), 0);
    assert.match(await routeRows.first().textContent(), /DeepSeek Flash/);
    assert.match(await routeRows.first().textContent(), /Magpie · traex/);
    assert.equal(await routeRows.first().getAttribute('aria-selected'), 'true');
    await capture('route-picker');
    await click('#source-tabs [data-source="magpie"]');
    await routeSearch.fill('alpha');
    assert.equal(await routeRows.count(), 1);
    await routeSearch.press('Enter');
    assert.equal(await routeRows.count(), 2);
    await capture('route-sources');
    await page.keyboard.press('Escape');
    assert.equal(await routeSearch.inputValue(), 'alpha');
    assert.equal(await page.locator('#source-tabs [aria-pressed=true]').getAttribute('data-source'), 'magpie');
    assert.deepEqual(await saved(), [null, null]);
    await routeRows.first().click();
    await routeRows.filter({ hasText: 'lab/alpha' }).click();
    assert.deepEqual(await saved(), ['magpie:lab/alpha', null]);
    assert.equal(await page.locator('#hub-provider').inputValue(), 'magpie:lab/alpha');
    assert.equal(await page.locator('#settings-provider-button:focus').count(), 1);
    assert.equal(await replies.isChecked(), false, 'changing the router must not inherit consent');
    await replies.check();
    assert.match(await page.locator('#category-provider-button').textContent(), /Alpha/);
    await click('#category-provider-button');
    assert.equal(await page.locator('#model-scope-note').innerText(), lang === 'en' ? 'Category model' : '自动分类模型');
    assert.equal(await page.locator('#quick-option-follow').getAttribute('aria-selected'), 'true');
    await page.setViewportSize({ width: 375, height: 660 });
    const bounds = await page.locator('#model-picker').boundingBox();
    assert.ok(bounds.x >= 0 && bounds.y >= 0 && bounds.x + bounds.width <= 375 && bounds.y + bounds.height <= 660);
    assert.ok(Math.abs(bounds.x * 2 + bounds.width - 375) < 1);
    await capture('category-picker');
    await page.locator('#model-origin').selectOption('Magpie · lab');
    assert.equal(await routeRows.count(), 2);
    await routeSearch.fill('missing');
    assert.equal(await page.locator('#quick-empty').isVisible(), true);
    await routeSearch.fill('lab/beta');
    await routeSearch.press('Enter');
    assert.deepEqual(await saved(), ['magpie:lab/alpha', 'magpie:lab/beta']);
    await page.setViewportSize({ width: 1180, height: 795 });
    await click('#category-provider-button');
    assert.match(await page.locator('#quick-options .highlight').innerText(), /Beta/);
    await routeSearch.fill(lang === 'en' ? 'use router' : '跟随路由');
    assert.equal(await routeRows.count(), 1);
    await click('#quick-option-follow');
    assert.deepEqual(await saved(), ['magpie:lab/alpha', '']);
    await click('#settings-provider-button');
    await routeSearch.fill('lab/beta');
    // Simulate re-detection replacing an option while the picker is open.
    await page.locator('#settings-provider option[value="magpie:lab/beta"]').evaluate(o => o.replaceWith(o.cloneNode(true)));
    await routeSearch.press('Enter');
    assert.deepEqual(await saved(), ['magpie:lab/alpha', '']);
    await click('#settings-close');
    assert.equal(await page.locator('#route-draft').inputValue(), 'draft');
    assert.equal(await page.locator('#active-model-name').textContent(), 'Claude Sonnet 5.5');
    assert.deepEqual(writes, []);
    await click('#route-harness-button');
    await capture('routing');
    await click('#route-harness-menu [data-value="current"]');
    assert.equal(await page.locator('#route-harness').inputValue(), 'current');
    assert.equal(await page.locator('#active-tool').getAttribute('data-harness'), 'claude');
    await click('#route-harness-button');
    await click('#route-harness-menu [data-value=""]');
    assert.equal(await page.locator('#route-harness').inputValue(), '');
    assert.equal(await page.locator('#route-draft').inputValue(), 'draft');
    assert.deepEqual(writes, []);
    await click('#active-tool');
    assert.equal(await page.locator('#model-picker').isVisible(), false);
    await page.locator('#picker-tools').waitFor();
    await capture('harness');
    const menu = await page.locator('#picker-tools').boundingBox();
    const button = await page.locator('#active-tool').boundingBox();
    assert.ok(Math.abs(menu.x - button.x) < 6 && menu.y + menu.height <= button.y);
    const preference = page.locator('#new-task-preference');
    assert.equal(await preference.isVisible(), false);
    await click('#picker-tool-list [data-harness="codex"]');
    const modelName = page.locator('#active-model-name');
    await page.locator('#model-fast[data-fast="false"]').waitFor();
    assert.equal(await modelName.innerText(), 'GPT Workspace');
    assert.equal(await page.locator('#active-model-source').isVisible(), false);
    await checkToolbar();
    await capture('harness-choice');
    await click('#active-model-toggle');
    await page.locator('#quick-options .quick-row').filter({ hasText: 'Second model' }).waitFor();
    assert.match(await page.locator('#model-scope-note').innerText(), /Codex/);
    await page.locator('#quick-options .quick-row').filter({ hasText: 'Second model' }).click();
    assert.equal(await modelName.innerText(), 'Second model');
    await click('#model-effort');
    await click('#quick-models [data-key="option-1"]');
    await click('#model-fast');
    await click('#quick-models [data-key="priority"]');
    await page.locator('#model-fast[data-fast="true"]').waitFor();
    const request = page.waitForResponse(response => response.url().endsWith('/api/route/plan'));
    await click('#route-send');
    await request;
    await page.locator('#route-send:enabled').waitFor();
    assert.equal(plans.length, 1);
    assert.equal(plans[0].currentSessionId, 't1');
    assert.deepEqual(plans[0].replyContext, { provider: 'magpie:lab/alpha', model: 'lab/alpha' });
    assert.equal(plans[0].defaultHarness, 'codex');
    assert.equal(plans[0].cwd, undefined);
    assert.deepEqual(plans[0].newTaskModel, { cwd: '/demo', id: 'codex-second', effort: 'xhigh', fast: true });
    assert.equal(await modelName.innerText(), 'Second model');
    assert.equal(await preference.isVisible(), true);
    assert.equal(await page.locator('#active-harness').innerText(), 'Claude Code');
    assert.match(await preference.innerText(), lang === 'en' ? /New tasks\s*Codex/ : /新任务\s*Codex/);
    assert.match(await page.locator('#active-tool').getAttribute('aria-label'), /Claude Code.*Codex/s);
    assert.equal(await page.locator('#route-draft').inputValue(), 'draft');
    assert.deepEqual(writes, []);
    await click('#active-tool');
    assert.equal(await page.locator('#picker-tool-list [aria-checked=true]').getAttribute('data-harness'), 'codex');
    await click('#picker-tool-list [data-harness="claude"]');
    assert.equal(await modelName.innerText(), 'Claude Sonnet 5.5');
    assert.equal(await page.locator('#model-fast').isVisible(), false);
    await capture('harness-same');
    assert.equal(await preference.isVisible(), false);
    const trigger = page.locator('#active-tool');
    assert.equal((await trigger.innerText()).trim(), 'Claude Code');
    const shared = lang === 'en' ? 'Current session and new tasks' : '当前会话与新任务';
    assert.equal(await trigger.getAttribute('title'), shared + ' · Claude Code');
    assert.equal((await trigger.getAttribute('aria-label')).match(/Claude Code/g)?.length, 1);
    assert.equal(await page.locator('#route-draft').inputValue(), 'draft');
    assert.deepEqual(writes, []);
    await click('#active-tool');
    assert.equal(await page.locator('#picker-tool-list [aria-checked=true]').getAttribute('data-harness'), 'claude');
    await click('#picker-tool-list [data-harness=""]');
    assert.equal(await preference.isVisible(), false);
    await click('#active-tool');
    assert.equal(await page.locator('#picker-tool-list [data-harness="gemini"]').count(), 0);
    await click('#picker-tool-list [data-harness="trae"]');
    assert.match(await preference.innerText(), /TRAE CLI/);
    assert.equal(await page.locator('#active-model-control').isVisible(), false);
    await click('#active-tool');
    await click('#picker-tool-list [data-harness=""]');
    assert.equal(await page.locator('#active-tool').getAttribute('data-harness'), 'claude');
    await click('#active-model-toggle');
    await page.locator('#quick-options .quick-row').first().waitFor();
    assert.equal(await page.locator('#picker-tools').isVisible(), false);
    assert.equal(await page.locator('.session-identity #route-harness-button').isVisible(), true);
    assert.equal(await page.locator('#route-form #route-harness-button, .session-identity #active-tool, #model-harnesses').count(), 0);
    assert.equal(await page.locator('#quick-options .quick-row').count(), 6);
    assert.equal(await page.locator('#model-fast').isVisible(), false);
    assert.equal(await page.locator('#model-effort').isVisible(), false);
    assert.equal(await page.locator('#active-model-name').textContent(), 'Claude Sonnet 5.5');
    assert.match(await page.locator('#quick-options [role=option]').filter({ hasText: 'Sonnet 5.5' }).textContent(), /最近使用|Recent/i);
    await capture('models');
    assert.ok(await page.locator('#model-picker-native-open').evaluate(node =>
      node.getBoundingClientRect().bottom <= node.closest('dialog').getBoundingClientRect().bottom));
    const origin = page.locator('#model-origin');
    const browse = id => origin.selectOption(':directory:' + id);
    assert.equal(await origin.locator('optgroup option').count(), 3);
    assert.equal(await page.locator('#model-create, #model-handoff, #model-launch').count(), 0);
    const alpha = page.locator('#quick-options .quick-row').filter({ hasText: 'Alpha' });
    assert.equal(await alpha.count(), 1);
    await alpha.click();
    await capture('sources');
    assert.equal(await page.locator('#quick-search').isVisible(), false);
    await page.keyboard.press('ArrowDown');
    assert.equal(await page.locator('#quick-options .highlight .quick-id').textContent(), 'auto/alpha');
    assert.deepEqual(await page.locator('#quick-options .quick-id').allTextContents(), ['lab/alpha', 'auto/alpha']);
    await page.keyboard.press('Escape');
    assert.equal(await alpha.count(), 1);
    assert.equal(await page.locator('#quick-options .highlight .quick-label').textContent(), 'Alpha');
    await page.locator('#quick-search').fill('alpha');
    await page.locator('#quick-search').press('Enter');
    await click('#model-sources-back');
    assert.equal(await page.locator('#quick-search').inputValue(), 'alpha');
    await page.locator('#quick-search').press('Escape');
    assert.deepEqual(writes, []);
    assert.equal(await page.locator('.quick-toolbar #model-origin').count(), 1);
    assert.equal(await origin.locator('option').first().textContent(), lang === 'en' ? 'All sources' : '全部来源');
    await origin.selectOption(':native');
    assert.equal(await page.locator('#quick-options [role="option"]').count(), 2);
    assert.equal(await page.locator('#source-gateway').isVisible(), false);
    await origin.selectOption(':magpie');
    assert.equal(await page.locator('#quick-options [role="option"]').count(), 5);
    assert.equal(await page.locator('#source-gateway').isVisible(), true);
    await origin.selectOption('Studio');
    assert.deepEqual(await page.locator('#quick-options .source-name').allTextContents(), ['Studio', 'Studio']);
    await click('#source-tabs [data-source="plan"]');
    assert.equal(await origin.inputValue(), '');
    assert.equal(await origin.locator(':scope > option').count(), 3);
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
    assert.equal(await origin.locator('option[value="ChatGPT"]').count(), 0);
    await click('#source-tabs [data-source="all"]');
    await origin.selectOption('Studio');
    await browse('codex');
    await page.locator('#source-tabs [data-source="plan"]').waitFor();
    assert.equal(await page.locator('#model-scope').textContent(), 'Codex');
    assert.equal(await origin.inputValue(), '');
    assert.equal(await page.locator('#active-tool').getAttribute('data-harness'), 'claude');
    assert.equal(await page.locator('#quick-manage').isVisible(), false);
    assert.equal(await page.locator('#quick-options [role="option"]').count(), 2);
    assert.match(await page.locator('#model-scope-note').textContent(), /Claude Code/);
    await capture('other');
    await browse('antigravity');
    await page.locator('#quick-retry').waitFor();
    assert.match(await page.locator('#quick-empty-message').textContent(), /超时|timed out/);
    await click('#quick-retry');
    await page.locator('#quick-options').getByText('Neon (High)', { exact: true }).waitFor({ timeout: 17000 });
    assert.equal(agyReads, 2);
    assert.equal(await page.locator('#quick-retry').isVisible(), false);
    assert.equal(await page.locator('#directory-cache').isVisible(), true);
    assert.equal(await page.locator('#quick-options .source-name').first().textContent(), 'Antigravity CLI');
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
    await browse('pi');
    await click('#source-tabs [data-source="configured"]');
    assert.equal(await page.locator('#quick-options .quick-label').textContent(), 'My default');
    assert.equal(await page.locator('#quick-options [role="option"]').getAttribute('aria-disabled'), 'true');
    await click('#source-tabs [data-source="plan"]');
    assert.equal(await page.locator('#quick-options [role="option"]').getAttribute('aria-disabled'), null);
    await browse('claude');
    await page.locator('#source-tabs [data-source="plan"]').waitFor();
    assert.equal(await page.locator('#active-tool').getAttribute('data-harness'), 'claude');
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
    await browse('pi');
    await page.locator('#quick-search').fill('opus');
    await page.locator('#quick-options .quick-label').first().waitFor();
    await page.locator('#quick-search').press('Enter');
    await page.locator('#model-picker').waitFor({ state: 'hidden' });
    assert.deepEqual(writes[1], ['/api/sessions/t1/claude-models', { model: 'v/opus', revision: 'catalog' }]);
    assert.equal(await page.locator('#active-tool').getAttribute('data-harness'), 'claude');
    assert.equal(await page.locator('#route-draft').inputValue(), 'draft');
    await click('.session-row[data-session-id="t2"]');
    await page.locator('#model-fast[data-fast="false"]').waitFor();
    await capture('controls');
    await click('#model-fast');
    await click('#quick-models [data-key="priority"]');
    await page.locator('#model-picker').waitFor({ state: 'hidden' });
    assert.equal(await page.locator('#model-fast').getAttribute('data-fast'), 'true');
    assert.deepEqual(writes.splice(2), [['/api/sessions/t2/preferences', { fast: true }]]);
    await click('#model-effort');
    await click('#quick-models [data-key="option-1"]');
    await page.locator('#model-picker').waitFor({ state: 'hidden' });
    assert.deepEqual(writes.splice(2), [['/api/sessions/t2/model', { model: 'gpt-6.3-astra', effort: 'xhigh' }]]);
    await capture('fast');
    await click('#active-model-toggle');
    await page.locator('#quick-models [data-key="effort"]:enabled').waitFor();
    await capture('codex');
    await click('#quick-models [data-key="effort"]');
    assert.equal(await page.locator('#quick-catalog').isVisible(), false);
    await click('#quick-models [data-key="back"]');
    await page.locator('#quick-catalog').waitFor();
    await click('#quick-manage');
    await click('#model-picker-back');
    await page.keyboard.press('Escape');
    await click('.session-row[data-session-id="t3"]');
    await click('#active-model-toggle');
    await rows.first().waitFor();
    assert.equal(await rows.count(), 1);
    await page.keyboard.press('Escape');
    await click('.session-row[data-session-id="t1"]');
    // A slow preview must never repaint the current session after switching back.
    const workspaceCatalog = url => url.pathname === '/api/codex/models' && url.searchParams.has('cwd');
    const read = page.waitForRequest(req => workspaceCatalog(new URL(req.url())));
    const release = Promise.withResolvers();
    const done = Promise.withResolvers();
    await page.route(workspaceCatalog, async route => {
      await release.promise;
      await route.fulfill({ json: { defaultModel: 'stale', models: [{ id: 'stale', label: 'Stale' }] } });
      done.resolve();
    }, { times: 1 });
    await click('#active-tool');
    await click('#picker-tool-list [data-harness="codex"]');
    await read;
    await click('#route-harness-button');
    await click('#route-harness-menu [data-value="current"]');
    release.resolve();
    await done.promise;
    await modelName.filter({ hasText: 'Claude Sonnet 5.5' }).waitFor();
    await click('#route-harness-button');
    await click('#route-harness-menu [data-value=""]');
    await modelName.filter({ hasText: 'GPT Workspace' }).waitFor();
    await page.setViewportSize({ width: 375, height: 690 });
    await checkToolbar();
    await capture('toolbar-phone');
    assert.ok(await preference.locator('svg').isVisible());
    assert.ok(await page.locator('#route-toolbar').evaluate(el => el.scrollWidth <= el.clientWidth + 1));
    await click('#active-tool');
    await click('#picker-tool-list [data-harness=""]');
    await click('#active-model-toggle');
    await rows.first().waitFor();
    await capture('phone');
    assert.ok(await page.locator('#model-picker').evaluate(node =>
      node.getBoundingClientRect().right <= innerWidth && node.scrollWidth <= node.clientWidth));
    assert.equal(writes.length, 2);
    await origin.selectOption('Studio');
    assert.equal(await rows.count(), 2);
    await browse('codex');
    await page.getByText('GPT-6.1 Sol', { exact: true }).last().click();
    await page.locator('#model-picker').waitFor({ state: 'hidden' });
    assert.deepEqual(writes.slice(2), [['/api/sessions/t1/claude-models', { model: 'codex/gpt-6.1-sol', revision: 'catalog' }]]);
    assert.equal(await page.locator('#route-draft').inputValue(), 'draft');
    await click('#active-model-toggle');
    await browse('antigravity');
    await click('#source-tabs [data-source="alternate"]');
    await rows.first().click();
    await page.locator('#model-picker').waitFor({ state: 'hidden' });
    assert.deepEqual(writes[3], ['/api/sessions/t1/claude-models', { model: 'v/opus', revision: 'catalog' }]);
    routed = true;
    await click('#active-model-toggle');
    await browse('antigravity');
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
    assert.equal(await page.locator('#active-tool').getAttribute('data-harness'), 'claude');
    assert.equal(await page.locator('#route-draft').inputValue(), 'draft');
    await click('#active-model-toggle');
    await alpha.click();
    await page.locator('#quick-options .quick-row').filter({ hasText: 'lab/alpha' }).click();
    await page.locator('#model-picker').waitFor({ state: 'hidden' });
    assert.deepEqual(writes.splice(5), [['/api/sessions/t1/claude-models', { model: 'lab/alpha', revision: 'with-route' }]]);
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
    await browse('codex');
    await rows.getByText('Studio Alpha', { exact: true }).waitFor();
    assert.equal(await rows.count(), 2);
    assert.equal(await page.locator('#quick-options [aria-disabled=true]').count(), 2);
    assert.equal(await page.locator('#directory-cache').isVisible(), false);
    assert.equal(await page.locator('#source-gateway').isVisible(), false);
    await capture('codex-native');
    await browse('claude');
    await rows.getByText('sonnet', { exact: true }).waitFor();
    await capture('claude-native');
    await page.keyboard.press('Escape');
    assert.equal(await preference.isVisible(), false);
    await click('#active-tool');
    await click('#picker-tool-list [data-harness="codex"]');
    await click('#active-model-toggle');
    await page.locator('#quick-options .quick-row').filter({ hasText: 'Second model' }).click();
    await click('#new-session');
    await page.locator('#active-tool').waitFor();
    assert.equal(await modelName.innerText(), 'Second model');
    assert.equal(await page.locator('#active-tool').getAttribute('data-harness'), 'codex');
    assert.equal(await page.locator('#route-draft').inputValue(), 'draft');
    assert.equal(writes.length, 5);
    // An Antigravity session switches in place through /model and keeps the
    // footer model marked as current.
    await page.goto(url);
    await click('.session-row[data-session-id="t4"]');
    await page.locator('#active-model-name').filter({ hasText: 'Neon' }).waitFor();
    await click('#active-model-toggle');
    await page.locator('#quick-options [role=option]').first().waitFor();
    assert.equal(await page.locator('#quick-options [aria-disabled=true]').count(), 0);
    assert.equal(await page.locator('#quick-options [role=option]').count(), 2);
    assert.equal(await page.locator('#quick-options [aria-selected=true] .quick-label').textContent(), 'Neon');
    assert.equal(await page.locator('#model-terminal').isVisible(), false);
    await capture('agy-switch');
    await page.locator('#quick-options .quick-row').filter({ hasText: 'Carbon' }).click();
    await page.locator('#active-model-name').filter({ hasText: 'Carbon' }).waitFor();
    assert.deepEqual(writes.at(-1), ['/api/sessions/t4/antigravity-models', { model: 'carbon-high', revision: 'agy' }]);
    await click('#model-effort');
    const levels = page.locator('#quick-models [aria-current]');
    await levels.first().waitFor();
    assert.equal(await levels.count(), 2);
    assert.equal(await levels.last().getAttribute('aria-current'), 'true');
    await levels.first().click();
    await page.locator('#model-picker').waitFor({ state: 'hidden' });
    assert.deepEqual(writes.at(-1), ['/api/sessions/t4/antigravity-models', { model: 'carbon-medium', revision: 'agy' }]);
    assert.match(await page.locator('#model-effort').innerText(), /中|medium/i);
    assert.equal(await modelName.innerText(), 'Carbon');
    assert.equal(writes.length, 7);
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
  await check(browser, server.url, 'zh-CN', true);
  for (const lang of ['zh-CN', 'en']) await check(browser, server.url, lang);
  console.log('Harness and model menu smoke passed', browser.version());
} finally {
  await browser?.close();
  await server.close();
}
