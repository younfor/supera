// Real renderer, isolated transcript and terminal. Refuse any attempted send.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { serve } from './serve.mjs';

const { chromium } = createRequire(import.meta.url)('playwright-core');
const html = await readFile(new URL('../public/index.html', import.meta.url), 'utf8');
const server = await serve();
const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--disable-background-networking'] });

async function check(width) {
  const compact = width < 600;
  const page = await browser.newPage({ viewport: { width, height: 780 }, reducedMotion: 'reduce', serviceWorkers: 'block' });
  page.setDefaultTimeout(6000);
  const errors = [], now = Date.now();
  const summaries = [];
  const goal = '精简侧栏，方便在设置旁直接连接手机。';
  const sessions = ['侧栏布局', '新话题'].map((title, i) => ({
    id: 't' + (i + 1), title, category: '产品设计', state: 'done', harness: 'claude', chat: true,
    cwd: '/sample/project', updatedAt: now - i * 1000, createdAt: now - 60000,
  }));
  const messages = [
    { id: 'q1', role: 'user', text: '精简 SuperA 侧栏，把「连接手机」移到设置旁边。' },
    { id: 'a1', role: 'assistant', text: '已移除三个低频入口。手机和设置已靠右排好，新版已经打包。\n等待确认安装时间。' },
    { id: 'q2', role: 'user', text: '找人评审一下' },
    { id: 'a2', role: 'assistant', text: '正在检查窄屏布局。' },
  ];
  await page.addInitScript(en => {
    localStorage.setItem('supera.view', 'follow');
    localStorage.setItem('supera.theme', en ? 'gallery' : 'graphite');
    localStorage.setItem('supera.language', en ? 'en' : 'zh-CN');
  }, compact);
  page.on('pageerror', err => errors.push(err.message));
  await page.routeWebSocket('**/*', socket => {
    socket.onMessage(message => { if (typeof message !== 'string') errors.push('terminal input'); });
    socket.send(JSON.stringify({ type: 'status', status: 'attached' }));
  });
  await page.route('**/*', route => {
    const req = route.request();
    if (req.url().startsWith(server.url) && req.method() === 'POST' && /\/api\/sessions\/t[12]\/summary$/.test(req.url())) {
      summaries.push(req.postDataJSON());
      if (req.url().endsWith('/t2/summary')) return route.fulfill({ json: { status: 'empty' } });
      const installed = messages.at(-1).text === '已完成安装。';
      return route.fulfill({ json: {
        status: 'ready', threadId: 'thread', requestId: 'q1', answerId: 'a2', updatedAt: now,
        goal, progress: installed ? '已完成安装。' : '已移除三个低频入口，手机按钮已移到设置旁。正在复核窄屏布局。',
        pending: installed ? '' : '等待确认安装时间。',
      } });
    }
    if (!req.url().startsWith(server.url) || req.method() !== 'GET') {
      errors.push(req.method() + ' ' + req.url());
      return route.abort();
    }
    const path = new URL(req.url()).pathname;
    if (path === '/') return route.fulfill({ contentType: 'text/html', body: html });
    if (!path.startsWith('/api/')) return route.continue();
    const ok = json => route.fulfill({ json });
    if (path === '/api/subscription') return ok({ expiresAt: now + 60000, groups: [] });
    if (path === '/api/sessions') return ok({
      sessions, defaultCwd: sessions[0].cwd, harnesses: [{ id: 'claude', label: 'Claude Code', available: true }],
      router: { configured: true, provider: 'http', model: 'fixture' },
    });
    if (path === '/api/sessions/t1/chat') return ok({
      threadId: 'thread', status: 'ready', messages,
      trace: [{ status: 'completed', promptId: 'q1', answerId: 'a1', startedAt: now - 3000, durationMs: 3000, steps: [] }],
    });
    if (path === '/api/sessions/t2/chat') return ok({ threadId: 'other', status: 'ready', messages: [] });
    return route.fulfill({ status: 404, json: {} });
  });
  const click = selector => page.locator(selector).click();
  const panel = page.locator('#brief-panel');
  try {
    await page.goto(server.url);
    await page.locator('#chat-history .assistant').last().waitFor();
    assert.equal(await page.locator('#session-brief').innerText(), '');
    assert.deepEqual(summaries, []);
    await click('#session-brief');
    await panel.waitFor();
    assert.equal(await panel.locator('#brief-title').innerText(), compact ? 'Session summary' : '会话摘要');
    await panel.getByText(goal).waitFor();
    assert.deepEqual(summaries, [{ createdAt: now - 60000, cwd: '/sample/project', harness: 'claude', model: 'fixture', provider: 'http' }]);
    assert.equal(await panel.locator('#brief-goal').innerText(), goal);
    assert.doesNotMatch(await panel.innerText(), /找人评审/);
    assert.equal(await panel.locator('#brief-pending p').innerText(), '等待确认安装时间。');
    const rect = await panel.boundingBox();
    assert.ok(rect.x >= 0 && rect.x + rect.width <= width);
    if (process.env.BRIEF_SCREENSHOTS) await page.screenshot({ path: 'brief-' + width + '.png' });
    await click('#brief-request');
    await panel.waitFor({ state: 'hidden' });
    await page.locator('.user .brief-source').waitFor();
    await click('#terminal-tab');
    await click('#session-brief');
    await panel.waitFor();
    assert.equal(await page.locator('#terminal-tab').getAttribute('aria-selected'), 'true');
    await page.keyboard.press('Escape');
    await panel.waitFor({ state: 'hidden' });
    messages.at(-1).text = '已完成安装。';
    await click('#session-brief');
    await panel.getByText('已完成安装。').waitFor();
    assert.equal(await panel.locator('#brief-pending').isVisible(), false);
    await click('#brief-answer');
    await page.locator('.assistant .brief-source').waitFor();
    assert.equal(await page.locator('#chat-tab').getAttribute('aria-selected'), 'true');
    if (compact) await click('#drawer-open');
    await click('.session-row[data-session-id=t2]');
    await click('#session-brief');
    await panel.getByText(compact ? 'No conversation to summarize yet.' : '暂无可摘要的对话。').waitFor();
    assert.doesNotMatch(await panel.innerText(), /侧栏|安装/);
    await click('#brief-close');
    await panel.waitFor({ state: 'hidden' });
    assert.deepEqual(errors, []);
  } finally {
    await page.close();
  }
}

try {
  for (const width of [1240, 375]) await check(width);
  console.log('Session summary passed in Chrome ' + browser.version());
} finally {
  await browser.close();
  await server.close();
}
