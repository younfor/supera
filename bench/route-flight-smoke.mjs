// Drive the real Follow composer against controlled, local plan/dispatch receipts.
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
  for (const width of [1280, 390]) {
    const page = await browser.newPage({ viewport: { width, height: 820 }, serviceWorkers: 'block', reducedMotion: 'no-preference' });
    try { await check(page, width); }
    finally { await page.close(); }
  }
  console.log('Route flight passed in Chrome ' + browser.version());
} finally {
  await browser?.close();
  await server.close();
}

async function check(page, width) {
  page.setDefaultTimeout(6000);
  await page.addInitScript(() => localStorage.setItem('supera.language', 'zh-CN'));
  const sessions = ['MR 合入进度', '西湖日落插画'].map((title, i) => ({
    id: 't' + (i + 1), title, harness: 'codex', state: 'done', chat: true, cwd: '/demo',
    updatedAt: Date.now() - i * 1000, createdAt: Date.now() - 60000, category: i ? '创意与生活' : '研发项目',
  }));
  const chats = sessions.map((s,i) => [
    { id: 'q', role: 'user', text: i ? '给西湖画张日落。' : '还有哪些 MR 没合入？' },
    { id: 'a', role: 'assistant', text: i ? '画面左下角停着一艘小船。' : 'MR !11 的 4 项 CI 都已通过，还在等审批。' },
  ]);
  const router = { configured: true, provider: 'http', model: 'fixture' };
  const errors = [], writes = [];
  let target = 0, reject = false, gate, pending, hold;
  page.on('pageerror', error => errors.push(error.message));
  await page.routeWebSocket('**/*', socket => { errors.push('unexpected terminal'); socket.close(); });
  await page.route('**/*', async route => {
    const req = route.request(), path = new URL(req.url()).pathname;
    if (!req.url().startsWith(server.url)) return route.abort();
    if (path === '/') return route.fulfill({ contentType: 'text/html', body: html });
    if (!path.startsWith('/api/')) return route.continue();
    const ok = json => route.fulfill({ json });
    if (path === '/api/sessions') return ok({
      sessions, router, harnesses: [{ id: 'codex', label: 'Codex', available: true }], extensions: {},
    });
    if (path === '/api/subscription') return ok({ expiresAt: Date.now() + 60000, groups: [] });
    if (path === '/api/route/detect') return ok(router);
    if (path.endsWith('/model')) return ok({ model: 'fixture' });
    if (path.endsWith('/chat') && req.method() === 'GET') {
      return ok({ status: 'ready', threadId: path, messages: chats[path.includes('/t1/') ? 0 : 1], trace: [] });
    }
    if (path === '/api/route/plan') {
      pending = req.postDataJSON();
      if (gate) await gate.promise;
      return ok({ mode: 'model', action: 'continue', sessionId: sessions[target].id, routeId: 'fixture-' + target });
    }
    if (path === '/api/route/dispatch') {
      writes.push(req.postDataJSON().routeId);
      if (reject) return route.fulfill({ status: 409, json: { delivery: 'not_sent', error: 'Rejected' } });
      if (hold) await hold.promise;
      chats[target].push({ id: 'user-' + writes.length, role: 'user', text: pending.text });
      return ok({ delivery: 'sent', session: sessions[target] });
    }
    errors.push(path);
    return route.abort();
  });
  await page.goto(server.url);
  const editor = page.locator('#route-draft'), log = page.locator('#chat-history');
  const preview = page.locator('.flight-message'), layer = page.locator('.route-flight');
  const idle = async () => {
    await page.locator('#new-session:enabled').waitFor({ state: 'attached' });
    await layer.waitFor({ state: 'detached' });
    assert.equal(await page.locator('.flight-slot').count(), 0);
  };
  const ask = async text => {
    await editor.fill(text);
    await editor.press('Enter');
  };
  const capture = async phase => {
    if (process.env.SUPERA_CAPTURE) await page.screenshot({ path: 'flight-' + width + '-' + phase + '.png' });
  };
  await log.getByText(/CI/).waitFor();
  gate = Promise.withResolvers();
  await ask('那条 MR 呢？');
  await preview.waitFor();
  await page.locator('.flight-slot .flight-message').waitFor();
  assert.equal(await log.getByText('那条 MR 呢？').count(), 0);
  assert.equal(await editor.inputValue(), '');
  await capture('matching');
  await editor.fill('下一条草稿');
  assert.equal(writes.length, 0);
  hold = Promise.withResolvers();
  gate.resolve();
  await page.locator('.flight-message.landing').waitFor();
  assert.equal(await page.locator('.flight-session').count(), 0);
  hold.resolve();
  await log.getByText('那条 MR 呢？').waitFor();
  await idle();
  assert.equal(await editor.inputValue(), '下一条草稿');
  assert.deepEqual(writes, ['fixture-0']);
  target = 1;
  gate = Promise.withResolvers();
  hold = null;
  await ask('西湖日落画好了吗？');
  await page.locator('.flight-slot .flight-message').waitFor();
  await editor.fill('保留草稿');
  gate.resolve();
  await page.locator('.flight-session').waitFor({ state: 'attached' });
  assert.equal(await page.locator('.flight-session').textContent(), sessions[1].title);
  // Inspect the transition without making the dispatch wait for its animation.
  await page.evaluate(() => {
    for (const a of document.querySelector('.route-flight').getAnimations({ subtree: true })) {
      if (a.constructor.name !== 'Animation') continue;
      a.pause();
      a.currentTime = 480;
    }
  });
  await log.getByText('西湖日落画好了吗？').waitFor();
  assert.deepEqual(writes, ['fixture-0', 'fixture-1']);
  assert.equal(chats[0].length, 3);
  assert.equal(await editor.inputValue(), '保留草稿');
  await capture('return');
  await page.evaluate(() => {
    for (const a of document.querySelector('.route-flight').getAnimations({ subtree: true })) a.play();
  });
  await idle();
  await capture('done');
  if (width === 1280) {
    await page.locator('.session-row[data-session-id=t1]').click();
    await log.getByText('那条 MR 呢？').waitFor();
    assert.equal(await layer.count(), 0);
    assert.equal(await log.getByText('西湖日落画好了吗？').count(), 0);
    gate = Promise.withResolvers();
    await ask('取消这条');
    await preview.waitFor();
    await page.locator('#route-cancel').click();
    gate.resolve();
    await idle();
    assert.equal(await editor.inputValue(), '取消这条');
    assert.equal(writes.length, 2);
    target = 0;
    gate = null;
    reject = true;
    await ask('发送失败时保留');
    await idle();
    assert.equal(await editor.inputValue(), '发送失败时保留');
    assert.equal(await log.getByText('发送失败时保留').count(), 0);
    reject = false;
    await page.emulateMedia({ reducedMotion: 'reduce' });
    gate = Promise.withResolvers();
    await ask('好吧');
    await page.locator('#route-cancel').waitFor();
    assert.equal(await layer.count(), 0);
    gate.resolve();
    await log.getByText('好吧').waitFor();
    await idle();
    assert.equal(writes.length, 4);
  }
  assert.deepEqual(errors, []);
  console.log(width + 'px: preview, same and cross delivery, draft retention passed');
}
