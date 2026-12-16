// Optional Chrome check. Real drag events, synthetic conversations, no model or PTY.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { serve } from './serve.mjs';
import { referenceBlock } from '../public/extensions/context-excerpt.mjs';

const { chromium } = createRequire(import.meta.url)('playwright-core');
const html = await readFile(new URL('../public/index.html', import.meta.url), 'utf8');
const server = await serve();
let browser;
try {
  browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--disable-background-networking'] });
  await check('zh-CN', { width: 1350, height: 820 });
  await check('en', { width: 412, height: 860 });
  console.log('Reference drag and confirmation passed in Chrome ' + browser.version());
} finally {
  await browser?.close();
  await server.close();
}

async function check(language, viewport) {
  const page = await browser.newPage({ viewport, serviceWorkers: 'block', reducedMotion: 'reduce' });
  page.setDefaultTimeout(5000);
  const errors = [], plans = [], dispatches = [];
  const now = Date.now();
  const base = { category: '项目', chat: true, cwd: '/demo/app', harness: 'codex', createdAt: now - 600000, state: 'done' };
  const sessions = [
    { ...base, id: 't1', title: '登录测试', updatedAt: now - 1000 },
    { ...base, id: 't2', title: '发布清单', updatedAt: now - 2000 },
    { ...base, id: 't3', title: '个人草稿', updatedAt: now - 3000, temporary: true },
    { ...base, id: 't4', title: '其他项目', updatedAt: now - 4000, cwd: '/demo/other' },
  ];
  const earlier = { question: '需要验证哪些场景？', answer: '覆盖登录、退出和重新打开。', language };
  const latest = { question: '测试结果如何？', answer: '三个场景全部通过。', language };
  function turn(id, { question, answer }, offset) {
    return { id, startedAt: now - offset, durationMs: 100, status: 'completed', messages: [
      { id: 'q' + id, role: 'user', text: question }, { id: 'a' + id, role: 'assistant', text: answer },
    ] };
  }
  await page.addInitScript(lang => {
    localStorage.setItem('supera.view', 'inbox');
    localStorage.setItem('supera.language', lang);
    if (lang === 'en') localStorage.setItem('supera.theme', 'herdr-yellow');
    window.drops = [];
    document.addEventListener('drop', event => {
      window.drops.push(event.dataTransfer.types.map(type => [type, event.dataTransfer.getData(type)]));
    }, true);
  }, language);
  page.on('pageerror', error => errors.push(error.message));
  await page.routeWebSocket('**/*', socket => { errors.push('Unexpected terminal'); return socket.close(); });
  await page.route('**/*', async route => {
    const req = route.request();
    if (!req.url().startsWith(server.url)) { errors.push('Unexpected origin'); return route.abort(); }
    const path = new URL(req.url()).pathname;
    if (path === '/') return route.fulfill({ contentType: 'text/html', body: html });
    if (!path.startsWith('/api/')) return route.continue();
    const ok = json => route.fulfill({ json });
    if (req.method() === 'GET' && path === '/api/subscription') return ok({ expiresAt: Date.now() + 60000, groups: [] });
    if (req.method() === 'GET' && path === '/api/codex/models') return ok({ models: [] });
    if (path === '/api/sessions') return ok({
      sessions, defaultCwd: base.cwd, harnesses: [{ id: 'codex', available: true, label: 'Codex' }],
      router: { configured: true, provider: 'http', model: 'fixture' },
      extensions: { 'shared-context': true, temporary: true },
    });
    for (const { id } of sessions) {
      if (path !== '/api/sessions/' + id + '/chat') continue;
      if (id === 't3') errors.push('Read temporary history');
      const timeline = id === 't1' ? [turn('first', earlier, 60000), turn('second', latest, 40000)] :
        [turn('task', { question: '准备发布清单', answer: '清单已创建。' }, 80000)];
      return ok({ threadId: '01901234-2222-789a-8cde-123456789ab' + id.slice(1), status: 'ready', timeline });
    }
    if (path === '/api/route/plan') {
      plans.push(req.postDataJSON());
      return ok({ action: 'continue', mode: 'model', sessionId: 't2', routeId: 'mock' });
    }
    if (path === '/api/route/dispatch') {
      dispatches.push(req.postDataJSON());
      return ok({ delivery: 'sent', session: sessions[1] });
    }
    errors.push(path);
    return route.fulfill({ status: 404, json: {} });
  });
  await page.goto(server.url);
  const input = page.locator('#route-draft');
  const explicit = page.locator('#hub-log [data-key="t1/first"] .reference-pick');
  const chip = page.locator('.reference-chip');
  const block = chip.locator('.reference-text');
  const dialog = page.locator('.reference-dialog');
  const send = page.locator('#route-send');
  const draft = '整理一份发布说明。';
  await explicit.waitFor();
  await input.fill(draft);
  if (viewport.width > 600) {
    await page.locator('#session-list .session-row[data-session-id="t1"]').dragTo(input);
    await block.waitFor();
    assert.equal(await block.textContent(), referenceBlock(latest));
    await page.locator('#session-list .session-row[data-session-id="t4"]').dragTo(input);
    assert.equal(await block.textContent(), referenceBlock(latest));
    await chip.locator('.reference-expand').click();
    assert.equal(await block.isVisible(), false);
    await chip.locator('.reference-remove').click();
    assert.equal(await chip.isVisible(), false);
    await explicit.dragTo(input);
    const drops = await page.evaluate(() => window.drops);
    assert.equal(drops.length, 2);
    for (const entry of drops) {
      assert.deepEqual(entry.map(([key]) => key), ['application/x-supera-reference']);
      assert.match(entry[0][1], /^\d+-\d+$/);
    }
  } else {
    await explicit.click();
  }
  await block.waitFor();
  assert.equal(await block.textContent(), referenceBlock(earlier));
  assert.equal(await input.inputValue(), draft);
  await send.click();
  await dialog.waitFor();
  assert.equal(await dialog.locator('blockquote').textContent(), referenceBlock(earlier));
  assert.equal(await dialog.locator('select').last().locator('option').count(), 1);
  assert.equal(await dialog.locator('select').last().inputValue(), 't2');
  assert.equal(await dialog.locator('select:enabled').count(), 0);
  await page.keyboard.press('Escape');
  await dialog.waitFor({ state: 'detached' });
  assert.equal(await input.inputValue(), draft);
  assert.equal(await chip.isVisible(), true);
  assert.equal(plans.length + dispatches.length, 0);
  await send.click();
  await Promise.all([page.waitForResponse('**/api/route/dispatch'), dialog.locator('.button.primary').click()]);
  await page.locator('#new-session:enabled').waitFor({ state: 'attached' });
  assert.equal(plans.length, 1);
  assert.equal(plans[0].currentOnly, true);
  assert.equal(plans[0].currentSessionId, 't2');
  assert.equal(plans[0].text, draft);
  assert.equal(plans[0].reference, undefined);
  assert.equal(dispatches.length, 1);
  const { reference } = dispatches[0];
  assert.equal(reference.source, 't1');
  assert.equal(reference.turnId, 'first');
  assert.equal(referenceBlock(reference), referenceBlock(earlier));
  assert.equal(await chip.isVisible(), false);
  if (viewport.width > 600) {
    await explicit.click();
    await block.waitFor();
    await page.locator('#new-session').click();
    await page.locator('#temporary-toggle').click();
    await page.locator('.workspace[data-temporary]').waitFor();
    assert.equal(await chip.isVisible(), false);
    assert.equal(await block.textContent(), '');
  }
  assert.deepEqual(errors, []);
  await page.close();
}
