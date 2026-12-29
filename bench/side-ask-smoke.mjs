// Real Chrome frames against API fixtures. The side-ask stream is a scripted
// ReadableStream, so no terminal or model is called.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { setTimeout as delay } from 'node:timers/promises';
import { readFile } from 'node:fs/promises';
import { serve } from './serve.mjs';

let chromium;
try {
  ({ chromium } = createRequire(import.meta.url)('playwright-core'));
} catch (error) {
  if (error.code !== 'MODULE_NOT_FOUND') throw error;
  console.error('Install playwright-core and Google Chrome as described in bench/README.md.');
  process.exit(1);
}
const html = await readFile(new URL('../public/index.html', import.meta.url), 'utf8');
const server = await serve();
let browser;
try {
  browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--disable-background-networking'] });
  const page = await browser.newPage({ viewport: { width: 1350, height: 820 }, serviceWorkers: 'block' });
  try { await check(page); }
  finally { await page.close(); }
  console.log('Side Ask passed in Chrome ' + browser.version());
} finally {
  await browser?.close();
  await server.close();
}

async function check(page) {
  page.setDefaultTimeout(6000);
  await page.addInitScript(() => {
    localStorage.setItem('supera.view', 'follow');
    localStorage.setItem('supera.language', 'zh-CN');
    const calls = [];
    window.__sideAsk = calls;
    window.__errs = [];
    window.addEventListener('error', event => window.__errs.push(event.message));
    window.addEventListener('unhandledrejection', event => window.__errs.push(String(event.reason)));
    const realFetch = window.fetch.bind(window);
    window.fetch = async (input, init) => {
      const url = typeof input === 'string' ? input : input.url;
      if (!url.includes('/chat/side-ask')) return realFetch(input, init);
      const call = { body: JSON.parse(init.body), push: null, end: null };
      calls.push(call);
      const stream = new ReadableStream({
        start(controller) {
          call.push = events => controller.enqueue(new TextEncoder()
            .encode(events.map(event => JSON.stringify(event) + '\n').join('')));
          call.end = () => controller.close();
          init.signal?.addEventListener('abort', () => controller.error(
            new DOMException('The user aborted a request.', 'AbortError')), { once: true });
        },
      });
      return new Response(stream, { status: 200 });
    };
  });

  const now = Date.now();
  const filler = 'pdp_job 的 ServiceConf 区域配置改造需要先确认仓库分支，再核对 diff 和预检接口。'.repeat(4);
  const messages = [];
  const trace = [];
  for (let i = 0; i < 14; i++) {
    const id = 'm' + i;
    messages.push({ id: id + 'q', role: 'user', text: '问题 ' + (i + 1) + '：' + filler });
    messages.push({ id: id + 'a', role: 'assistant', text: '回答 ' + (i + 1) + '：' + filler });
    trace.push({ promptId: id + 'q', answerId: id + 'a', status: 'completed', steps: [],
      startedAt: now - 100000 + i * 1000, durationMs: 1000, completedAt: now - 99000 + i * 1000 });
  }
  const session = { id: 't1', title: '控制面表', category: 'Work', state: 'done', harness: 'claude', chat: true,
    cwd: '/sample/project', updatedAt: now - 1000, createdAt: now - 600000 };
  const plans = [];
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.routeWebSocket('**/*', socket => { errors.push('Unexpected terminal'); return socket.close(); });
  await page.route('**/*', async route => {
    const req = route.request();
    if (!req.url().startsWith(server.url)) { errors.push('Unexpected origin'); return route.abort(); }
    const path = new URL(req.url()).pathname;
    if (path === '/') return route.fulfill({ contentType: 'text/html', body: html });
    if (!path.startsWith('/api/')) return route.continue();
    const ok = json => route.fulfill({ json });
    if (path === '/api/subscription') return ok({ expiresAt: now + 60000, groups: [] });
    if (path === '/api/sessions') return ok({
      sessions: [session], defaultCwd: session.cwd, router: { configured: true, provider: 'http', model: 'fixture' },
      harnesses: [{ id: 'claude', label: 'Claude Code', available: true }],
    });
    if (path === '/api/sessions/t1/chat') return ok({ threadId: 't1', status: 'ready', messages, trace });
    if (path === '/api/route/plan') {
      const body = req.postDataJSON();
      plans.push(body);
      return ok({ mode: 'model', routeId: 'r1', action: 'continue', sessionId: 't1', harness: 'claude' });
    }
    if (path === '/api/route/dispatch') return ok({ delivery: 'sent', session });
    if (path.endsWith('/models')) return ok({ models: [] });
    if (path.endsWith('/model')) return ok({ model: 'fixture' });
    errors.push(path);
    return route.fulfill({ status: 404, json: {} });
  });

  const panel = page.locator('#side-ask-panel');
  const input = page.locator('.side-ask-input');
  const stop = page.locator('.side-ask-stop');
  const send = page.locator('.side-ask-send');
  const queued = page.locator('.side-ask-msg.user[data-queued]');
  const answers = page.locator('.side-ask-msg.assistant .side-ask-body');
  const thinking = page.locator('.side-ask-thinking');
  const push = (index, events) => page.evaluate(([i, list]) => window.__sideAsk[i].push(list), [index, events]);
  const finish = index => page.evaluate(i => window.__sideAsk[i].end(), index);
  const calls = count => page.evaluate(() => window.__sideAsk.length).then(value => assert.equal(value, count));

  await page.goto(server.url);
  await page.locator('#chat-history .chat-message.assistant').nth(5).waitFor();

  // Select text inside a visible reply, then open Side Ask from the selection toolbar.
  const selectReply = async position => {
    const index = await page.evaluate(where => {
      const port = document.getElementById('chat-scroll').getBoundingClientRect();
      const bodies = [...document.querySelectorAll('#chat-history .chat-message.assistant .chat-message-body.markdown')];
      const visible = bodies.filter(body => {
        const rect = body.getBoundingClientRect();
        return rect.top >= port.top + 8 && rect.bottom <= port.bottom - 8;
      });
      const body = (where === 'last' ? visible.at(-1) : visible[0]);
      const node = body.querySelector('p, li, div')?.firstChild || body.firstChild;
      const range = document.createRange();
      range.setStart(node, 0);
      range.setEnd(node, Math.min(12, node.textContent.length));
      const selection = document.getSelection();
      selection.removeAllRanges();
      selection.addRange(range);
      return bodies.indexOf(body);
    }, position);
    assert.ok(index >= 0, 'a visible reply to select');
    const toolbar = page.locator('.quote-selection:not([hidden])');
    await toolbar.waitFor();
    return { index, toolbar };
  };

  const first = await selectReply('last');
  await first.toolbar.locator('.quote-side-ask').click();
  await panel.waitFor();
  assert.equal(await page.locator('.side-ask-title').innerText(), '旁问 · Claude');
  assert.match(await page.locator('.side-ask-quote').innerText(), /回答 \d+/);

  // 1. A running turn keeps Stop and turns Send into "queue behind it".
  await input.fill('有对比 blade 的表吗');
  await input.press('Enter');
  await calls(1);
  assert.equal(await stop.isVisible(), true);
  assert.equal(await send.isVisible(), true);
  assert.match(await send.getAttribute('class'), /\bis-queue\b/);
  assert.equal(await send.getAttribute('title'), '排队旁问');
  assert.equal(await page.locator('.side-ask-loading').innerText(), '思考中…');
  await delay(1150);
  assert.equal(await page.locator('.side-ask-loading').innerText(), '思考中… 1 秒');

  await input.fill('有 diff 的说一下');
  await input.press('Enter');
  await queued.waitFor();
  await calls(1);
  assert.match(await queued.innerText(), /有 diff 的说一下[\s\S]*排队中/);
  await input.fill('逐字段核对一下');
  await input.press('Enter');
  assert.equal(await queued.count(), 2);
  await queued.last().getByRole('button', { name: '取消' }).click();
  assert.equal(await queued.count(), 1);
  assert.doesNotMatch(await panel.innerText(), /逐字段核对一下/);

  // 2. Reasoning is shown in its own fold while it streams, then folds to a duration.
  await push(0, [{ type: 'thinking', text: '用户想要 blade 侧的表结构对比。' }]);
  await thinking.waitFor();
  assert.equal(await thinking.evaluate(node => node.open && !node.hidden), true);
  assert.match(await page.locator('.side-ask-thinking-body').innerText(), /blade 侧的表结构对比/);
  assert.equal(await page.locator('.side-ask-loading').count(), 0);
  await panel.screenshot({ path: process.env.SIDE_ASK_THINKING_SHOT || '/tmp/side-ask-thinking.png' });

  await push(0, [{ type: 'delta', text: '有，' }, { type: 'delta', text: '对应 `audit_log`。' }]);
  await answers.first().filter({ hasText: 'audit_log' }).waitFor();
  assert.equal(await thinking.evaluate(node => node.open), false);
  await panel.screenshot({ path: process.env.SIDE_ASK_DONE_SHOT || '/tmp/side-ask-done.png' });
  await push(0, [{ type: 'done', text: '有，对应 `audit_log`。', thinking: '用户想要 blade 侧的表结构对比。' }]);
  await finish(0);
  await page.locator('.side-ask-msg-actions').first().waitFor();
  assert.match(await answers.first().innerText(), /有，对应 audit_log。/);
  assert.match(await page.locator('.side-ask-thinking-label').first().innerText(), /^已思考 \d+ 秒$/);

  // 3. The queued question goes out next and sees the finished answer as history.
  await calls(2);
  assert.equal(await queued.count(), 0);
  const second = await page.evaluate(() => window.__sideAsk[1].body);
  assert.equal(second.question, '有 diff 的说一下');
  assert.deepEqual(second.history, [
    { role: 'user', text: '有对比 blade 的表吗' },
    { role: 'assistant', text: '有，对应 `audit_log`。' },
  ]);
  await push(1, [{ type: 'delta', text: 'diff 只在 `status` 字段。' }, { type: 'done', text: 'diff 只在 `status` 字段。' }]);
  await finish(1);
  await page.locator('.side-ask-msg-actions').nth(1).waitFor();
  assert.equal(await stop.isVisible(), false);
  assert.doesNotMatch(await send.getAttribute('class'), /\bis-queue\b/);

  // 4. Stop ends only the running turn; what was queued still goes out.
  await input.fill('那索引呢');
  await input.press('Enter');
  await calls(3);
  await input.fill('顺便说下分区');
  await input.press('Enter');
  assert.equal(await queued.count(), 1);
  await stop.click();
  await calls(4);
  assert.equal(await stop.isVisible(), true);
  // The stopped turn lost its empty reply row; the queued one now owns the live row.
  assert.equal(await answers.count(), 3);
  assert.equal(await answers.nth(2).innerText(), '思考中…');
  assert.match(await panel.innerText(), /顺便说下分区/);

  // 5. Closing the panel drops whatever is still queued.
  await stop.click();
  await page.locator('.side-ask-close').click();
  assert.equal(await panel.isVisible(), false);
  await selectReply('last').then(({ toolbar }) => toolbar.locator('.quote-side-ask').click());
  await panel.waitFor();
  assert.doesNotMatch(await panel.innerText(), /顺便说下分区|排队中/);
  await page.locator('.side-ask-close').click();
  await page.evaluate(() => document.getSelection().removeAllRanges());

  // 6. A reply quoted from selected text keeps the reading position when sent from up the thread.
  const scroller = page.locator('#chat-scroll');
  const top = await scroller.evaluate(node => { node.scrollTop = 90; return node.scrollTop; });
  assert.equal(top, 90);
  const before = await scroller.evaluate(node => node.scrollHeight);
  const quoted = await selectReply('first');
  await quoted.toolbar.locator('.quote-reply').click();
  await page.locator('#reply-quote').waitFor();
  const draft = page.locator('#route-draft');
  await draft.fill('这一段再展开讲');
  await draft.press('Enter');
  for (let i = 0; plans.length < 2 && i < 50; i++) await delay(100);
  await delay(700);
  assert.match(plans[0].text, /^\[回复：「回答 \d+/);
  assert.equal(plans[0].inbox, true);
  assert.equal(await scroller.evaluate(node => node.scrollTop), top, 'reply from a selection must not jump to the bottom');
  // The newest turn is out of view, so a way back down is offered.
  assert.equal(await page.locator('#chat-jump:visible, #codex-scroll-bottom:visible').count(), 1);

  // Control: a plain send from the same place still follows the newest turn.
  await page.evaluate(() => document.getElementById('chat-scroll').scrollTop = 90);
  await draft.fill('不引用直接发送');
  await draft.press('Enter');
  await delay(600);
  assert.ok(await scroller.evaluate(node => node.scrollHeight - node.clientHeight - node.scrollTop) < 4);

  assert.deepEqual(errors, []);
}
