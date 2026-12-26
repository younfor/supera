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
  console.log('Direct send passed in Chrome ' + browser.version());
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
    if (path === '/api/sessions') {
      return ok({ sessions, router, harnesses: [{ id: 'codex', label: 'Codex', available: true }], extensions: {} });
    }
    if (path === '/api/subscription') return ok({ expiresAt: Date.now() + 60000, groups: [] });
    if (path === '/api/route/detect') return ok(router);
    if (path === '/api/codex/models' || path === '/api/claude/models') return ok({ models: [] });
    if (path.endsWith('/model')) return ok({ model: 'fixture' });
    if (path.endsWith('/chat') && req.method() === 'GET') {
      const index = sessions.findIndex(s => path === '/api/sessions/' + s.id + '/chat');
      if (index === 0 && running) return ok({ status: 'busy', threadId: path, messages: chats[index], trace: [running] });
      return ok({ status: 'ready', threadId: path, messages: chats[index], trace: [] });
    }
    const current = () => sessions.findIndex(s => s.id === pending?.currentSessionId);
    if (path === '/api/route/plan') {
      pending = req.postDataJSON();
      if (gate) await gate.promise;
      if (pending.createOnly) {
        return ok({ mode: 'model', action: 'create', harness: 'codex', title: pending.text, routeId: 'create' });
      }
      const index = current();
      return ok({ mode: 'model', action: 'continue', sessionId: sessions[index < 0 ? 0 : index].id,
        routeId: 'fixture-' + (index < 0 ? 0 : index) });
    }
    if (path === '/api/route/dispatch') {
      writes.push(req.postDataJSON().routeId);
      if (reject) return route.fulfill({ status: 409, json: { delivery: 'not_sent', error: 'Rejected' } });
      if (hold) await hold.promise;
      if (pending.createOnly) {
        sessions.push({ ...sessions[0], id: 't' + (sessions.length + 1), title: pending.text, createdAt: Date.now(), chat: false });
        chats.push([{ id: 'user-' + writes.length, role: 'user', text: pending.text }]);
        if (setup) return ok({ delivery: 'draft', session: sessions.at(-1), starting: true, waitingFor: 'codex-startup' });
        return ok({ delivery: 'sent', session: sessions.at(-1) });
      }
      const index = current();
      chats[index < 0 ? 0 : index].push({ id: 'user-' + writes.length, role: 'user', text: pending.text });
      return ok({ delivery: 'sent', session: sessions[index < 0 ? 0 : index] });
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
  // Open a task explicitly, as a user would from the sidebar.
  const openTask = async id => {
    if (await page.locator('#drawer-open').isVisible()) await page.locator('#drawer-open').click();
    await page.locator('.session-row[data-session-id=' + id + ']').click();
  };
  await openTask('t1');
  await log.getByText(/CI/).waitFor();
  // A message goes straight to the open task.
  gate = Promise.withResolvers();
  const planning = request('plan');
  const question = '那条 MR 呢？';
  await ask(question);
  const plan = await planning;
  await bubble.waitFor();
  assert.equal(await bubble.innerText(), question);
  assert.equal(await status.innerText(), '正在处理');
  assert.equal(await page.locator('#route-cancel').isVisible(), false);
  assert.equal(await page.locator('#route-wait').isVisible(), false);
  assert.equal(await editor.inputValue(), '');
  assert.equal(plan.postDataJSON().currentSessionId, 't1');
  assert.equal(plan.postDataJSON().currentOnly, true);
  const delivery = request('dispatch');
  gate.resolve();
  await delivery;
  await idle();
  assert.ok(await log.getByText(question).count() >= 1);
  assert.deepEqual(writes, ['fixture-0']);
  await capture('direct');

  // A rejected delivery keeps the text so it can be sent again.
  reject = true;
  await ask('发送失败时保留');
  await idle();
  assert.equal(await editor.inputValue(), '发送失败时保留');
  assert.equal(await log.getByText('发送失败时保留').count(), 0);
  reject = false;
  await ask('发送失败时保留');
  await idle();
  assert.equal(await editor.inputValue(), '');
  assert.equal(writes.length, 3); // success, rejected attempt, retry

  // Switching the open session changes the destination, without a picker.
  await openTask('t2');
  await log.getByText(/小船/).waitFor();
  await ask('西湖日落画好了吗？');
  await idle();
  assert.equal(await page.locator('#route-wait').isVisible(), false);
  assert.equal(await log.getByText('西湖日落画好了吗？').count(), 1);
  assert.equal(writes.at(-1), 'fixture-1');
  assert.equal(writes.length, 4);
  assert.equal(await page.locator('.session-row[aria-current=true]').getAttribute('data-session-id'), 't2');

  // Explicit creation still works from the composer.
  if (width === 1280) {
    await page.locator('#new-session').click();
    await page.locator('#session-title').waitFor();
    await ask('另起一个任务');
    await page.locator('.session-row[data-session-id=t3]').waitFor();
    assert.equal(writes.at(-1), 'create');
    assert.equal(writes.length, 5);
  }
  // Only the explicitly created session opens a terminal.
  assert.deepEqual(terminals.filter(id => id !== 't3'), []);
  assert.deepEqual(errors, []);
  console.log(width + 'px: direct send, draft retention and explicit creation passed');
}
