// The real renderer, with a delayed synthetic right pane and no native process.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFile } from 'node:fs/promises';
import { serve } from './serve.mjs';

const { chromium } = createRequire(import.meta.url)('playwright-core');
const html = await readFile(new URL('../public/index.html', import.meta.url), 'utf8');
const server = await serve();
let browser;
try {
  browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--disable-background-networking'] });
  for (const [width, lang] of [[1280, 'zh-CN'], [390, 'en']]) {
    const page = await browser.newPage({ viewport: { width, height: 820 }, serviceWorkers: 'block' });
    try { await check(page, width, lang); }
    finally { await page.close(); }
  }
  console.log('Read-only comparison passed in Chrome ' + browser.version());
} finally {
  await browser?.close();
  await server.close();
}

async function check(page, width, language) {
  page.setDefaultTimeout(4500);
  const errors = [], requests = [];
  await page.addInitScript(lang => {
    localStorage.setItem('supera.language', lang);
    localStorage.setItem('supera.extension.paired', 'on');
    localStorage.setItem('supera.extension.compare', 'on');
    if (lang === 'en') localStorage.setItem('supera.theme', 'herdr-yellow');
  }, language);
  const now = Date.now() - 5000;
  const sessions = ['codex', 'claude', 'codex'].map((harness, i) => ({
    id: 't' + (i + 1), harness, state: 'done', updatedAt: now - i * 1000, createdAt: now - 3600000 - i,
    cwd: '/demo/site', title: ['Build review', 'Release check', 'Private'][i], chat: true, temporary: i === 2,
  }));
  const question = language === 'en' ? 'How can we verify the release?' : '上线前怎么验证这次改动？';
  const same = ['**先回归登录流程。**\n\n1. 切换账号并验证权限。\n2. 测试离线后重连。\n\n通过后做小范围发布。',
    '**先检查升级路径。**\n\n| 版本 | 重点 |\n|---|---|\n| 新装 | 登录 |\n| 升级 | 保留偏好 |\n\n最后观察错误率。'];
  if (language === 'en') same.splice(0, 2, '**Test account switching.**\n\n1. Check permissions.\n2. Simulate a reconnect.',
    '**Verify upgrades.**\n\n| Install | Check |\n|---|---|\n| New | Sign in |\n| Upgrade | Preferences |');
  const snapshots = sessions.map((session, i) => {
    const timeline = [1, 2].map(n => ({
      id: 'turn' + n, status: 'completed', startedAt: now - (3 - n) * 10000,
      steps: [], durationMs: i ? 5400 : 9300, messages: [
        { role: 'user', id: 'q' + n, text: n === 1 ? question : 'Other prompt ' + i },
        { role: 'assistant', id: 'a' + n, text: n === 1 ? same[i] : ('Latest ' + i + '\n\n').repeat(35) },
      ],
    }));
    return { threadId: '01901234-1234-789a-8cde-123456789ab' + i, status: 'ready', timeline,
      messages: timeline.flatMap(row => row.messages), trace: timeline.map(row => ({
        status: row.status, steps: [], durationMs: row.durationMs, startedAt: row.startedAt,
        promptId: row.messages[0].id, answerId: row.messages[1].id,
      })) };
  });
  const ready = Promise.withResolvers();
  page.on('pageerror', e => errors.push(e.message));
  await page.routeWebSocket('**/*', socket => { errors.push('unexpected socket'); socket.close(); });
  await page.route('**/*', async route => {
    const req = route.request();
    if (!req.url().startsWith(server.url)) { errors.push('unexpected origin'); return route.abort(); }
    const path = new URL(req.url()).pathname;
    if (path === '/') return route.fulfill({ contentType: 'text/html', body: html });
    if (!path.startsWith('/api/')) return route.continue();
    const key = req.method() + ' ' + path;
    requests.push(key);
    const ok = json => route.fulfill({ json });
    const router = { configured: true, provider: 'http', model: 'fixture' };
    if (key === 'GET /api/sessions') return ok({
      sessions, router, harnesses: [{ id: 'codex', available: true, label: 'Codex' }], extensions: {},
    });
    if (key === 'GET /api/route/local') return ok({ state: 'off' });
    if (key === 'POST /api/route/detect') return ok(router);
    if (key === 'GET /api/sessions/t1/model') return ok({ model: 'current-model-only' });
    if (key === 'GET /api/sessions/t1/chat') return ok(snapshots[0]);
    if (key === 'GET /api/sessions/t2/chat') { await ready.promise; return ok(snapshots[1]); }
    errors.push(key);
    return route.abort();
  });
  try {
    await page.goto(server.url);
    await page.locator('#chat-history .assistant').last().waitFor();
    const main = page.locator('#route-draft');
    await main.fill('Local draft A');
    const trigger = page.locator('.compare-open');
    assert.equal(await trigger.isVisible(), false);
    if (width < 600) await page.locator('#drawer-open').click();
    const row = page.locator('.session-row[data-session-id=t2]');
    await row.hover();
    await row.locator('..').locator('.session-pair').click();
    await trigger.click();
    await page.locator('.compare-hint').waitFor();
    const dialog = page.locator('.answer-compare');
    assert.equal(await dialog.count(), 0);
    ready.resolve();
    await page.locator('#hub-thread .hub-answer').first().waitFor();
    const side = page.locator('#hub-draft');
    await side.fill('Local draft B');
    const before = requests.length;
    await trigger.click();
    await dialog.waitFor();
    assert.equal(await dialog.locator('.compare-shared summary').innerText(), question);
    assert.equal(await dialog.locator('table').count(), 1);
    assert.equal(await dialog.locator('strong').count(), 2);
    assert.doesNotMatch(await dialog.textContent(), /current-model-only|Latest|Local draft/);
    assert.ok(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth));
    const [a, b] = await dialog.locator('.compare-pane').evaluateAll(nodes => nodes.map(el => el.getBoundingClientRect()));
    if (width >= 720) assert.ok(Math.abs(a.y - b.y) < 1 && a.right <= b.x + 1);
    else assert.ok(a.bottom <= b.y + 1 && Math.abs(a.x - b.x) < 1);
    await dialog.locator('.compare-next').first().click();
    assert.match(await dialog.textContent(), /Latest 0/);
    assert.equal(await dialog.locator('.compare-pane .compare-question').count(), 2);
    const scroll = dialog.locator('.compare-scroll');
    assert.ok(await scroll.first().evaluate(node => { node.scrollTop = 100; return node.scrollTop > 0; }));
    assert.equal(await scroll.last().evaluate(node => node.scrollTop), 0);
    await dialog.locator('.compare-prev').first().click();
    assert.equal(await dialog.locator('.compare-shared summary').count(), 1);
    assert.equal(requests.length, before);
    await page.keyboard.press('Escape');
    await dialog.waitFor({ state: 'detached' });
    assert.equal(await main.inputValue(), 'Local draft A');
    assert.equal(await side.inputValue(), 'Local draft B');
    await trigger.click();
    await dialog.waitFor();
    sessions[1].archived = true;
    await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
    await dialog.waitFor({ state: 'detached' });
    await trigger.waitFor({ state: 'hidden' });
    assert.equal(await main.inputValue(), 'Local draft A');
    assert.deepEqual(errors, []);
    console.log(width, language, 'passed');
  } finally { ready.resolve(); }
}
