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
  const pictures = [await readFile(new URL('../mac/icon-1024.png', import.meta.url)),
    await readFile(new URL('../public/herdr.png', import.meta.url))];
  const key = n => String(n).repeat(64);
  const sessions = [{ id: 't1', title: '图片预览', category: '产品设计', harness: 'antigravity',
    state: 'done', chat: true, cwd: '/sample/project', updatedAt: now, createdAt: now - 60000 }];
  const messages = [
    { id: 'q1', role: 'user', text: '[图片 ×1] ［图片 1］看看这个问题', images: [key(1)] },
    { id: 'a1', role: 'assistant', text: '已收到图片。' },
    { id: 'q2', role: 'user', text: '[图片 ×2]', images: [key(1), key(2)] },
    { id: 'q3', role: 'user', text: '[图片 ×2] ［图片 1］［图片 2］原文保留', images: [null, key(3)] },
    { id: 'q4', role: 'user', text: '占位符示例［图片 1］' },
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
      sessions, defaultCwd: sessions[0].cwd, harnesses: [{ id: 'antigravity', label: 'Antigravity CLI', available: true }],
      router: { configured: true, provider: 'http', model: 'fixture' },
    });
    if (path === '/api/sessions/t1/chat') return ok({
      threadId: 'thread', status: 'ready', messages,
      trace: [{ status: 'completed', promptId: 'q1', answerId: 'a1', startedAt: now - 3000, durationMs: 3000, steps: [] }],
    });
    if (path.startsWith('/api/sessions/t1/chat/images/')) {
      const token = path.split('/').at(-1);
      const body = pictures.find((_, i) => key(i + 1) === token);
      return body ? route.fulfill({ contentType: 'image/png', body }) : route.fulfill({ status: 404 });
    }
    return route.fulfill({ status: 404, json: {} });
  });
  try {
    await page.goto(server.url);
    const rows = page.locator('#chat-history .chat-message.user > .chat-message-body');
    const imgs = rows.locator('.chat-image img');
    await page.waitForFunction(() => document.querySelectorAll('#chat-history .chat-image img').length === 3 &&
      [...document.querySelectorAll('#chat-history .chat-image img')].every(img => img.naturalWidth > 0));
    assert.equal(await imgs.count(), 3);
    assert.equal((await rows.first().innerText()).trim(), '看看这个问题');
    assert.equal((await rows.nth(1).innerText()).trim(), '');
    assert.equal(await rows.nth(2).locator('.image-unavailable').count(), 1);
    assert.match(await rows.nth(2).innerText(), compact ? /Image unavailable/ : /图片不可用/);
    assert.match(await rows.nth(2).innerText(), /原文保留/);
    assert.equal((await rows.last().innerText()).trim(), '占位符示例［图片 1］');
    for (const thumb of await imgs.all()) {
      const rect = await thumb.boundingBox();
      assert.ok(rect.width > 60 && rect.x >= 0 && rect.x + rect.width <= width);
    }
    await rows.first().scrollIntoViewIfNeeded();
    if (process.env.IMAGE_SCREENSHOTS) await page.screenshot({ path: 'images-' + width + '.png' });
    await imgs.nth(1).click();
    const dialog = page.locator('.image-viewer');
    await dialog.waitFor();
    const photo = dialog.locator('img');
    assert.ok((await photo.getAttribute('src')).endsWith(key(1)));
    await page.keyboard.press('ArrowRight');
    assert.ok((await photo.getAttribute('src')).endsWith(key(2)));
    await page.keyboard.press('ArrowLeft');
    assert.ok((await photo.getAttribute('src')).endsWith(key(1)));
    await page.keyboard.press('Escape');
    await dialog.waitFor({ state: 'hidden' });
    assert.deepEqual(errors, []);
  } finally {
    await page.close();
  }
}

try {
  for (const width of [1240, 375]) await check(width);
  console.log('Image messages passed in Chrome ' + browser.version());
} finally {
  await browser.close();
  await server.close();
}
