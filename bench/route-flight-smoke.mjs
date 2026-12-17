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
  const errors = [], writes = [], terminals = [];
  let target = 0, reject = false, gate, pending, hold, setup = false;
  let running;
  page.on('pageerror', error => errors.push(error.message));
  await page.routeWebSocket('**/*', socket => {
    const id = new URL(socket.url()).searchParams.get('sessionId');
    terminals.push(id);
    socket.onMessage(data => { if (typeof data !== 'string') errors.push('unexpected terminal input'); });
    socket.send(JSON.stringify({ type: 'status', status: 'attached' }));
    socket.send(Buffer.from('Terminal ' + id));
  });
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
      const index = sessions.findIndex(s => path === '/api/sessions/' + s.id + '/chat');
      if (index === 0 && running) return ok({ status: 'busy', threadId: path, messages: chats[index], trace: [running] });
      return ok({ status: 'ready', threadId: path, messages: chats[index], trace: [] });
    }
    if (path === '/api/route/plan') {
      pending = req.postDataJSON();
      if (gate) await gate.promise;
      if (target === null) return ok({
        mode: 'manual', action: 'clarify', routeId: 'clarify', candidates: sessions.map(({ id }) => ({ id })),
      });
      if (target === sessions.length) {
        return ok({ mode: 'model', action: 'create', harness: 'codex', title: pending.text, routeId: 'fixture-' + target });
      }
      return ok({ mode: 'model', action: 'continue', sessionId: sessions[target].id, routeId: 'fixture-' + target });
    }
    if (path === '/api/route/dispatch') {
      writes.push(req.postDataJSON().routeId);
      if (reject) return route.fulfill({ status: 409, json: { delivery: 'not_sent', error: 'Rejected' } });
      if (hold) await hold.promise;
      if (target === sessions.length) {
        sessions.push({ ...sessions[0], id: 't' + (target + 1), title: pending.text, createdAt: Date.now() });
        chats.push([]);
        if (setup) return ok({ delivery: 'draft', session: sessions[target], starting: true, waitingFor: 'codex-startup' });
      }
      if (setup && req.postDataJSON().startupThreadId !== '/api/sessions/' + sessions[target].id + '/chat') {
        errors.push('unexpected startup thread');
      }
      chats[target].push({ id: 'user-' + writes.length, role: 'user', text: pending.text });
      return ok({ delivery: 'sent', session: sessions[target] });
    }
    errors.push(path);
    return route.abort();
  });
  await page.goto(server.url);
  const editor = page.locator('#route-draft'), log = page.locator('#chat-history');
  const preview = page.locator('#chat-scroll > .pending-prompt');
  const status = page.locator('#chat-live[data-preview]');
  const request = action => page.waitForRequest(req => new URL(req.url()).pathname === '/api/route/' + action);
  const live = page.locator('#chat-live');
  const bubble = preview.locator('.chat-message-body');
  const layer = page.locator('.route-flight');
  const idle = async () => {
    await page.locator('#new-session:enabled').waitFor({ state: 'attached' });
    await layer.waitFor({ state: 'detached' });
    await preview.waitFor({ state: 'detached' });
    await status.waitFor({ state: 'detached' });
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
  const planning = request('plan');
  // Catch even a one-frame routing hint or a hide/show of the progress wave.
  const watch = await page.evaluateHandle(() => {
    const flashes = [];
    const observer = new MutationObserver(records => {
      for (const record of records) {
        if (record.attributeName === 'hidden' && record.oldValue === null) flashes.push('live hidden');
        for (const el of record.addedNodes) {
          if (/正在匹配|正在投递/.test(el.textContent) || el.classList?.contains('route-flight')) flashes.push(el.textContent);
        }
      }
    });
    observer.observe(document.body, { childList: true, subtree: true });
    observer.observe(document.querySelector('#chat-live'), {
      attributeFilter: ['hidden'], attributeOldValue: true, childList: true, subtree: true,
    });
    return { flashes, observer };
  });
  const question = '那条 MR 呢？';
  await ask(question);
  await bubble.waitFor();
  const original = await bubble.elementHandle();
  assert.equal(await bubble.innerText(), question);
  assert.equal(await status.innerText(), '正在处理');
  assert.equal(await page.locator('#chat-scroll .live-wave:visible').count(), 1);
  const matching = await status.boundingBox();
  const userRow = await preview.boundingBox();
  assert.ok(matching.y >= userRow.y + userRow.height);
  assert.equal(matching.x, userRow.x);
  assert.equal(await live.isVisible(), true);
  assert.equal(await page.locator('#route-cancel').isVisible(), false);
  assert.equal(await page.locator('#route-send').isVisible(), true);
  const wave = await status.locator('.live-wave').elementHandle();
  assert.equal(await status.locator('.live-wave').isVisible(), true);
  assert.equal(await preview.locator('time').isVisible(), true);
  assert.equal(await layer.count(), 0);
  assert.equal(await log.getByText(question).count(), 0);
  assert.equal((await planning).postDataJSON().text, question);
  assert.equal(await editor.inputValue(), '');
  const anchor = await bubble.boundingBox();
  if (width === 1280) {
    await page.locator('#route-cancel').waitFor();
    assert.equal(await page.locator('#route-wait').isVisible(), false);
    assert.deepEqual(await bubble.boundingBox(), anchor);
  }
  await capture('matching');
  await editor.fill('下一条草稿');
  assert.equal(writes.length, 0);
  hold = Promise.withResolvers();
  const delivery = request('dispatch');
  gate.resolve();
  await delivery;
  assert.equal(await status.innerText(), '正在处理');
  assert.deepEqual(await status.boundingBox(), matching);
  assert.deepEqual(await bubble.boundingBox(), anchor);
  assert.equal(await layer.count(), 0);
  // A busy snapshot can beat both the delivery receipt and the native echo.
  running = { status: 'inProgress', startedAt: Date.now(), steps: [] };
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await status.waitFor({ state: 'detached' });
  await live.getByText('正在处理').waitFor();
  assert.ok(await wave.evaluate(el => el.isConnected));
  assert.deepEqual(await watch.evaluate(({ observer, flashes }) => { observer.disconnect(); return flashes; }), []);
  assert.deepEqual(await live.boundingBox(), matching, 'Native progress stays in the same row');
  assert.equal(await status.count(), 0);
  await capture('processing');
  running.progress = [{ id: 'p1', text: '正在核对', after: 0 }];
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await page.locator('#chat-scroll > .progress-preview').waitFor();
  const checkOrder = async message => {
    assert.ok(await message.evaluate(el => {
      const row = el.closest('.chat-message').getBoundingClientRect();
      const update = document.querySelector('#chat-scroll > .progress-preview').getBoundingClientRect();
      const status = document.querySelector('#chat-live').getBoundingClientRect();
      return row.bottom <= update.top && update.bottom <= status.top;
    }), 'Progress must stay below the user message');
  };
  await checkOrder(original);
  hold.resolve();
  await log.getByText(question).waitFor();
  await idle();
  assert.ok(await original.evaluate(el => el.isConnected && !!el.closest('#chat-history')));
  await checkOrder(original);
  assert.equal(await log.getByText(question).count(), 1);
  assert.equal(await editor.inputValue(), '下一条草稿');
  assert.deepEqual(writes, ['fixture-0']);
  target = 1;
  gate = Promise.withResolvers();
  hold = null;
  await ask('西湖日落画好了吗？');
  await bubble.waitFor();
  assert.equal(await status.count(), 0);
  assert.doesNotMatch(await live.innerText(), /正在匹配|正在投递/);
  assert.equal(await page.locator('#chat-scroll .live-wave:visible').count(), 1);
  await checkOrder(bubble);
  await capture('follow-up');
  running = null;
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await status.waitFor();
  assert.equal(await status.innerText(), '正在处理');
  const outgoing = await bubble.elementHandle();
  assert.equal(await layer.count(), 0);
  assert.deepEqual(writes, ['fixture-0']);
  await editor.fill('保留草稿');
  gate.resolve();
  await page.locator('.flight-session').waitFor({ state: 'attached' });
  assert.ok(await outgoing.evaluate(el => !!el.closest('.route-flight')));
  assert.equal(await preview.count(), 0);
  assert.equal(await status.count(), 0);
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
    await editor.press('Escape');
    gate.resolve();
    await idle();
    assert.equal(await editor.inputValue(), '取消这条');
    assert.equal(writes.length, 2);
    target = null;
    gate = Promise.withResolvers();
    await ask('需要我选会话');
    await preview.waitFor();
    await page.locator('#route-cancel').waitFor();
    const choices = page.locator('#route-wait');
    assert.equal(await choices.isVisible(), false);
    gate.resolve();
    await choices.waitFor();
    await idle();
    assert.equal(await editor.inputValue(), '需要我选会话');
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
    const long = '好吧\n' + '还需要补充几处细节。'.repeat(32);
    await ask(long);
    await page.locator('#route-cancel').waitFor();
    assert.equal(await bubble.textContent(), long);
    assert.equal(await status.isVisible(), true);
    assert.ok(await status.evaluate(el => el.getBoundingClientRect().bottom <= el.closest('#chat-scroll').getBoundingClientRect().bottom + 1));
    assert.equal(await layer.count(), 0);
    gate.resolve();
    await log.getByText(/好吧/).waitFor();
    await idle();
    assert.equal(writes.length, 4);
    // Native echo before the HTTP acknowledgment, including repeated text.
    gate = null;
    hold = Promise.withResolvers();
    const early = request('dispatch');
    await ask(question);
    await early;
    chats[0].push({ id: 'user-5', role: 'user', text: question });
    await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
    await log.getByText(question).nth(1).waitFor();
    assert.equal(await preview.count(), 0);
    assert.equal(await status.innerText(), '正在处理');
    chats[0].pop();
    hold.resolve();
    await idle();
    assert.equal(await log.getByText(question).count(), 2);
    assert.equal(writes.length, 5);
    // A manual switch must clear the local echo and a late verdict must not
    // move the reader back. New typing remains independent of this delivery.
    hold = null;
    gate = Promise.withResolvers();
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await ask('只发给原会话');
    await preview.waitFor();
    await editor.fill('另外的问题');
    await page.locator('.session-row[data-session-id=t2]').click();
    await log.getByText(/小船/).waitFor();
    assert.equal(await preview.count(), 0);
    gate.resolve();
    await idle();
    assert.equal(writes.at(-1), 'fixture-0');
    assert.equal(writes.length, 6);
    assert.equal(await editor.inputValue(), '另外的问题');
    assert.equal(await log.getByText('只发给原会话').count(), 0);
    assert.equal(await log.getByText(/小船/).count(), 1);
  }
  assert.deepEqual(terminals, []);
  const attached = async id => {
    await page.locator('#terminal-panel:not([hidden]) .xterm-helper-textarea:enabled').waitFor({ state: 'attached' });
    assert.equal(await page.locator('#terminal-tab').getAttribute('aria-selected'), 'true');
    assert.equal(terminals.at(-1), id);
  };
  await page.locator('#terminal-tab').click();
  await attached('t2');
  const before = writes.length;
  target = 1;
  gate = Promise.withResolvers();
  const same = request('plan');
  await ask('继续上一个插画');
  await same;
  assert.equal(await layer.count(), 0);
  assert.equal(await page.locator('#follow-status').isVisible(), false);
  assert.equal(writes.length, before);
  gate.resolve();
  await idle();
  await attached('t2');
  assert.deepEqual(writes.slice(before), ['fixture-1']);
  target = sessions.length;
  gate = Promise.withResolvers();
  const other = request('plan');
  await ask('另起任务做个菜单');
  await other;
  assert.equal(await layer.count(), 0);
  assert.equal(await page.locator('#follow-status').isVisible(), false);
  await editor.fill('下一条终端草稿');
  gate.resolve();
  await idle();
  await attached('t3');
  assert.equal(await editor.inputValue(), '下一条终端草稿');
  await capture('terminal');

  // Existing targets open before dispatch. New ones open after the receipt.
  await page.emulateMedia({ reducedMotion: 'reduce' });
  gate = null;
  target = 0;
  await ask('回到 MR');
  await idle();
  await attached('t1');
  target = sessions.length;
  setup = true;
  await ask('新建需要启动的 Codex');
  await page.locator('#active-title').filter({ hasText: '新建需要启动的 Codex' }).waitFor();
  await attached('t4');
  await page.locator('#route-handoff').waitFor({ state: 'hidden' });
  await idle();
  await attached('t4');
  assert.deepEqual(writes.slice(before), ['fixture-1', 'fixture-2', 'fixture-0', 'fixture-3', 'fixture-3']);
  assert.equal(chats[3].length, 1);
  // A deliberate tab change during a slow creation takes precedence.
  setup = false;
  target = sessions.length;
  hold = Promise.withResolvers();
  const dispatch = page.waitForRequest(req => new URL(req.url()).pathname === '/api/route/dispatch');
  await ask('稍后启动的任务');
  await dispatch;
  await page.locator('#chat-tab').click();
  await log.getByText('新建需要启动的 Codex').waitFor();
  hold.resolve();
  await idle();
  assert.ok(await log.getByText('新建需要启动的 Codex').isVisible());
  assert.equal(chats[4].length, 1);
  assert.deepEqual(terminals, ['t2', 't3', 't1', 't4']);
  assert.deepEqual(errors, []);
  console.log(width + 'px: preview, same and cross delivery, draft retention, terminal routing and startup passed');
}
