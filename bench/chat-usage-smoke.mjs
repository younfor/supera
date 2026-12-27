// All endpoints are fixtures. No terminal or model calls.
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
  for (const width of [1280, 390]) for (const language of ['zh-CN', 'en']) {
    const page = await browser.newPage({ viewport: { width, height: 820 }, serviceWorkers: 'block' });
    try { await check(page, width, language); }
    finally { await page.close(); }
  }
  console.log('Chat usage passed in Chrome ' + browser.version());
} finally {
  await browser?.close();
  await server.close();
}

async function check(page, width, language) {
  page.setDefaultTimeout(5000);
  await page.addInitScript(lang => localStorage.setItem('supera.language', lang), language);
  const now = Date.now();
  const sessions = ['codex', 'claude', 'codex'].map((harness, i) => ({
    id: 't' + (i + 1), harness, state: 'done', chat: true, updatedAt: now - i * 1000,
    createdAt: now - 120000 - i, title: ['SuperA', 'Studio', 'Legacy'][i], cwd: '/demo/app',
  }));
  const messages = [{ id: 'q', role: 'user', text: 'What changed?' }, { id: 'a', role: 'assistant', text: 'Updated the workspace.' }];
  const claudeMessages = [messages[0], { id: 'follow', role: 'user', text: 'And the tests?', startedAt: now - 4000 }, messages[1]];
  const trace = [{ promptId: 'q', answerId: 'a', status: 'completed', steps: [],
    startedAt: now - 65000, durationMs: 65000, completedAt: now }];
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.routeWebSocket('**/*', socket => { errors.push('unexpected terminal'); socket.close(); });
  await page.route('**/*', async route => {
    const req = route.request();
    const path = new URL(req.url()).pathname;
    if (!req.url().startsWith(server.url)) { errors.push('unexpected origin'); return route.abort(); }
    if (path === '/') return route.fulfill({ contentType: 'text/html', body: html });
    if (!path.startsWith('/api/')) return route.continue();
    const ok = json => route.fulfill({ json });
    const router = { configured: true, provider: 'http', model: 'fixture' };
    if (path === '/api/sessions') return ok({
      sessions, router, harnesses: sessions.map(s => ({ id: s.harness, label: s.harness, available: true })), extensions: {},
    });
    if (path === '/api/subscription') return ok({ expiresAt: now + 60000,
      codex: { checkedAt: now, groups: [{ name: 'Codex', windows: [{ remaining: 0, resetsAt: now + 60000 }] }] },
      claude: { groups: [] }, magpie: { groups: [{ name: 'MiniMax', checkedAt: now, windows: [{ remaining: 42 }] }] },
    });
    if (path === '/api/route/detect') return ok(router);
    if (path.endsWith('/model')) return ok({ model: 'fixture' });
    if (path.endsWith('/chat') && req.method() === 'GET') return ok({
      status: 'ready', threadId: path, messages: path.includes('/t2/') ? claudeMessages : messages, trace,
      usage: path.includes('/t1/') ? { used: 234331, limit: 258400, rate: 28.14, output: 1829,
        timing: { kind: 'message', tokens: 750, ms: 5000 } } :
        path.includes('/t2/') ? { used: 8800, reference: 512000, parts: { input: 350, cached: 8000, generated: 450 }, output: 450, timing: { kind: 'request', tokens: 450, ms: 6000 } } :
          { used: 12000, output: 650, rate: 10 },
    });
    errors.push(path);
    return route.abort();
  });
  await page.goto(server.url);
  const stats = page.locator('#chat-usage');
  await stats.waitFor();
  const stamp = page.locator('#chat-history .assistant .reply-stamp');
  assert.equal(await stamp.getAttribute('datetime'), new Date(now).toISOString());
  assert.match(await stamp.textContent(), language === 'en' ? / · 1m 5s/ : / · 1 分 5 秒/);
  assert.equal(await stats.innerText(), '');
  assert.match(await stats.getAttribute('title'), /234K \/ 258K/);
  await stats.click();
  const usagePanel = page.locator('#usage-detail');
  await usagePanel.waitFor();
  const detail = await usagePanel.innerText();
  assert.match(detail, /91%/);
  assert.match(detail, /150 token\/s/);
  assert.ok(detail.includes('750 tokens / 5 s'));
  assert.ok(detail.includes((language === 'en' ? 'Turn average ' : '整轮均速 ') + '≈28.1 token/s'));
  await page.keyboard.press('Escape');
  assert.match(await stats.getAttribute('aria-label'), language === 'en' ? /Context/ : /上下文/);
  const box = await stats.boundingBox();
  const send = await page.locator('#route-send').boundingBox();
  assert.ok(box.x >= 0 && box.x + box.width <= send.x && send.x + send.width <= width);
  assert.ok(Math.abs(box.y + box.height / 2 - send.y - send.height / 2) < 2);
  const drawer = page.locator('#drawer-open');
  if (await drawer.isVisible() && await drawer.getAttribute('aria-expanded') === 'false') await drawer.click();
  const toggle = page.locator('.rail-actions #theme-toggle');
  assert.equal(await toggle.count(), 1);
  assert.equal(await toggle.innerText(), '');
  const wasDark = await toggle.getAttribute('aria-pressed');
  await toggle.click();
  assert.notEqual(await toggle.getAttribute('aria-pressed'), wasDark);
  await toggle.click();
  assert.equal(await toggle.getAttribute('aria-pressed'), wasDark);
  await page.locator('#subscription').click();
  const quota = page.locator('#subscription-panel');
  assert.deepEqual(await quota.locator('.quota-title strong').allTextContents(), ['Codex', 'MiniMax']);
  assert.doesNotMatch(await quota.innerText(), /Magpie|Claude Code|Gemini/i);
  assert.match(await quota.innerText(), /0%/);
  await page.keyboard.press('Escape');
  if (process.env.SUPERA_CAPTURE) await page.screenshot({ path: 'chat-' + width + '-' + language + '.png' });
  const select = async id => {
    if (await drawer.isVisible() && await drawer.getAttribute('aria-expanded') === 'false') await drawer.click();
    await page.locator('.session-row[data-session-id=' + id + ']').click();
  };
  await select('t2');
  await page.locator('#chat-usage[title*="8.8K"]').waitFor();
  const prompts = page.locator('#chat-history .chat-message.user');
  assert.deepEqual(await prompts.locator('.chat-message-body').allTextContents(), ['What changed?', 'And the tests?']);
  const times = await prompts.locator('time').allTextContents();
  assert.equal(times.length, 2);
  assert.notEqual(times[0], times[1], 'A mid-turn follow-up has its own submission time');
  assert.match(await stats.getAttribute('title'), /8.8K \/ ≈512K/);
  await stats.click();
  assert.match(await usagePanel.innerText(), /75 token\/s/);
  assert.match(await usagePanel.innerText(), language === 'en' ? /first-token/ : /首字/);
  assert.match(await usagePanel.innerText(), language === 'en' ? /Published maximum/ : /模型标称上限/);
  assert.match(await usagePanel.innerText(), /8,000/);
  await page.keyboard.press('Escape');
  await select('t3');
  await page.locator('#chat-usage[title*="12K"]').waitFor();
  await stats.click();
  assert.match(await usagePanel.innerText(), /10 token\/s/);
  assert.match(await usagePanel.innerText(), language === 'en' ? /tools and waiting/ : /工具和等待/);
  assert.deepEqual(errors, []);
}
