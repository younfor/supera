// Exercise the shared composer across views without opening an agent or a real workspace.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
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
const draft = '只问偏好设置';

async function check(browser, url, language, queue = false) {
  const page = await browser.newPage({
    viewport: { width: 1440, height: 900 }, serviceWorkers: 'block', reducedMotion: 'reduce',
  });
  page.setDefaultTimeout(5000);
  await page.addInitScript(lang => {
    localStorage.setItem('supera.view', 'inbox');
    localStorage.setItem('supera.language', lang);
  }, language);
  const now = Date.now();
  const sessions = ['检索索引', '消息队列', '偏好设置'].map((title, i) => ({
    id: 't' + (i + 1), title, updatedAt: now - i * 1000, createdAt: now - 60000,
    category: '开发', cwd: '/demo/app', harness: 'codex', chat: true, state: 'done',
  }));
  const target = sessions[2];
  target.revision = 'native-revision';
  if (queue) Object.assign(target, { harness: 'claude', state: 'working' });
  const errors = [], plans = [], dispatches = [];
  let outcome = 'failed', delayed;
  page.on('pageerror', error => errors.push(error.message));
  const setup = Promise.withResolvers();
  await page.routeWebSocket('**/*', socket => {
    const url = new URL(socket.url());
    if (outcome !== 'waiting' || url.searchParams.get('sessionId') !== target.id) {
      errors.push('Unexpected terminal');
      return socket.close();
    }
    socket.onMessage(data => { if (typeof data !== 'string') errors.push('Unexpected terminal input'); });
    socket.send(JSON.stringify({ type: 'status', status: 'attached' }));
    setup.resolve();
  });
  await page.route('**/*', async route => {
    const req = route.request();
    if (!req.url().startsWith(url)) { errors.push('Unexpected origin'); return route.abort(); }
    const path = new URL(req.url()).pathname;
    if (path === '/') return route.fulfill({ contentType: 'text/html', body: html });
    if (!path.startsWith('/api/')) return route.continue();
    const ok = json => route.fulfill({ json });
    const key = req.method() + ' ' + path;
    if (key === 'GET /api/codex/models' || key === 'GET /api/claude/models') {
      assert.equal(req.headers()['x-supera-local'], '1');
      assert.ok(new URL(req.url()).searchParams.get('cwd'));
      return ok({ models: [] });
    }
    if (key === 'GET /api/subscription') return ok({ expiresAt: Date.now() + 60000, groups: [] });
    if (key === 'GET /api/sessions') return ok({
      sessions, harnesses: [{ id: 'codex', label: 'Codex', available: true },
        { id: 'claude', label: 'Claude Code', available: true }],
      router: { configured: true, provider: 'http', model: 'fixture' },
      extensions: { subtasks: false, approvals: false, permissions: false, changes: false, 'category-review': false },
    });
    if (key === 'POST /api/route/plan') {
      const body = req.postDataJSON();
      plans.push(body);
      if (outcome === 'replaced') return route.fulfill({ status: 409, json: { error: '会话已变化，请重新选择。草稿已保留。' } });
      return ok({ mode: 'model', action: 'continue', sessionId: body.currentSessionId, routeId: 'mock-' + plans.length });
    }
    if (key === 'POST /api/route/dispatch') {
      dispatches.push(req.postDataJSON().routeId);
      const session = sessions.find(s => s.id === plans.at(-1).currentSessionId);
      if (delayed) {
        delayed.arrived.resolve();
        await delayed.release.promise;
      }
      if (queue) return ok({ delivery: 'sent', session, queued: true });
      if (outcome === 'failed') return route.fulfill({ status: 503, json: { delivery: 'not_sent', error: 'Fixture unavailable' } });
      if (outcome === 'unknown') return route.fulfill({ status: 502, json: { delivery: 'unknown', error: 'Check delivery' } });
      if (outcome === 'waiting') {
        session.state = 'blocked';
        return ok({ delivery: 'draft', session });
      }
      session.state = 'done';
      return ok({ delivery: 'sent', session });
    }
    for (const { id, title, updatedAt } of sessions) {
      if (key === 'GET /api/sessions/' + id + '/model') return ok({ model: 'fixture' });
      if (key !== 'GET /api/sessions/' + id + '/chat') continue;
      const messages = [
        { id: 'q', role: 'user', text: '检查' + title, referenced: id === 't2' },
        { id: 'a', role: 'assistant', text: title + '正常' },
      ];
      return ok({ threadId: id, status: 'ready', messages,
        timeline: [{ id: 'turn', startedAt: updatedAt, status: 'completed', messages }] });
    }
    errors.push(key);
    return route.fulfill({ status: 404, json: {} });
  });

  const click = selector => page.locator(selector).click();
  const editor = page.locator('#route-draft');
  const chip = page.locator('#hub-reply');
  const pin = async () => {
    await click('#hub-log [data-key="t3/turn"] .hub-ask');
    await editor.fill(draft);
  };
  const mode = async value => {
    await click('#conversation-mode-button');
    await click('#conversation-mode-menu [data-value="' + value + '"]');
  };
  const checkTarget = async () => {
    assert.ok(await chip.isVisible());
    assert.ok((await chip.textContent()).includes(target.title));
    assert.equal(await editor.inputValue(), draft);
  };
  const send = async () => {
    const count = plans.length;
    const writes = dispatches.length;
    const fail = outcome === 'failed';
    await checkTarget();
    await click('#route-send');
    await page.locator('#new-session:enabled').waitFor();
    assert.equal(plans.length, count + 1);
    assert.deepEqual(plans.at(-1), { inbox: true, text: draft, currentOnly: true,
      currentSessionId: target.id, currentRevision: target.revision, cwd: target.cwd,
      currentCreatedAt: target.createdAt, currentHarness: target.harness });
    assert.equal(dispatches.length, writes + 1);
    assert.equal(dispatches.at(-1), 'mock-' + plans.length);
    if (fail) await checkTarget();
    else assert.equal(await editor.inputValue(), '');
  };

  await page.goto(url);
  assert.equal(await page.locator('#route-harness, #hub-provider, #settings-provider').count(), 0);
  if (!queue) {
    await page.locator('#hub-log [data-key="t3/turn"] .hub-ask').waitFor();
    await editor.fill(draft);
    await click('#route-send');
    await page.locator('#route-wait').waitFor();
    assert.equal(plans.length, 0, 'unaddressed text must not be submitted');
    assert.equal(await editor.inputValue(), draft);
    await editor.fill('');
  }
  if (queue) {
    await pin();
    await mode('follow');
    await editor.press('Enter');
    await page.locator('#new-session:enabled').waitFor();
    assert.ok(await page.locator('#route-feedback').isHidden());
    assert.equal(await page.textContent('#route-preview'), '');
    assert.equal(await page.locator('#route-handoff').isVisible(), false);
    assert.equal(await editor.inputValue(), '');
    assert.equal(await chip.isVisible(), false);
    await editor.fill('下一条');
    assert.ok(await page.locator('#route-send').isEnabled());
    assert.equal(plans.length, 1);
    assert.equal(plans[0].currentSessionId, target.id);
    assert.equal(plans[0].currentOnly, true);
    assert.deepEqual(dispatches, ['mock-1']);

    // The side composer should stop showing its sending notice as soon as
    // the terminal accepts the follow-up, even while the old turn is busy.
    await mode('inbox');
    await click('.session-row[data-session-id="t3"]');
    const detail = page.locator('#hub-draft');
    const notice = page.locator('#hub-compose-status');
    delayed = { arrived: Promise.withResolvers(), release: Promise.withResolvers() };
    await detail.fill('继续核对');
    await detail.press('Enter');
    await notice.waitFor();
    delayed.release.resolve();
    await notice.waitFor({ state: 'hidden' });
    assert.equal(await detail.inputValue(), '');
    assert.equal(await editor.inputValue(), '下一条');
    assert.deepEqual(dispatches, ['mock-1', 'mock-2']);
    assert.deepEqual(errors, []);
    await page.close();
    return;
  }
  await pin();
  await click('.session-row[data-session-id="t2"]');
  for (const pane of ['#hub-log', '#hub-thread', '#chat-history']) {
    if (pane === '#chat-history') await click('#hub-process .hub-expand');
    const label = page.locator(pane + ' .hub-reference-label');
    await label.waitFor();
    assert.equal(await label.textContent(), language === 'en' ? 'Included a reference' : '已附问答摘录');
    await checkTarget();
  }
  await click('#hub-return');
  await send(); // A failed dispatch retains both the text and the explicit recipient.
  await mode('follow');
  outcome = 'sent';
  await send(); // Acknowledgment in follow mode must also clear the binding.
  await mode('inbox');
  await pin();
  await click('#new-session');
  await click('#route-send');
  await page.locator('#route-feedback').waitFor();
  assert.equal(plans.length, 2, 'A pinned reply must not create a new session');
  await checkTarget();
  await click('#hub-home');
  await send();

  // While A is pending, write B to a different conversation. Even identical
  // text must be distinguishable. Swapping twice cannot send on its own.
  for (const scenario of ['failed', 'waiting']) {
    const count = plans.length;
    outcome = scenario;
    delayed = { arrived: Promise.withResolvers(), release: Promise.withResolvers() };
    const second = scenario === 'failed' ? draft : '换个问题';
    await pin();
    await click('#route-send');
    const timer = setTimeout(() => delayed.arrived.reject(new Error('Missing ' + scenario + ' request')), 5000);
    try { await delayed.arrived.promise; } finally { clearTimeout(timer); }
    if (scenario === 'waiting') {
      delayed.release.resolve();
      await page.locator('#route-handoff[data-phase="waiting"]').waitFor();
      // A blocked reply shows its native prompt inline, even though it
      // does not have a new thread's automatic first-send reservation.
      await page.locator('.awaiting-confirmation #terminal-panel').waitFor();
      assert.ok(await page.locator('#chat-tab[aria-selected=true]').isVisible());
      await Promise.race([setup.promise, page.waitForTimeout(4000).then(() => assert.fail('No setup terminal'))]);
      const writes = dispatches.length;
      await click('#route-fold');
      assert.equal(await page.textContent('#route-fold-status'), language === 'en' ? 'Not sent' : '消息未发送');
      assert.ok(await editor.isHidden());
      await click('#route-fold');
      await checkTarget();
      assert.ok(await page.locator('#route-handoff[data-phase="waiting"]').isVisible());
      assert.equal(dispatches.length, writes);
      await click('#hub-return');
      await checkTarget();
      await click('#route-fold'); // Asking a different task should reveal the editor.
    }
    await click('#hub-log [data-key="t2/turn"] .hub-ask');
    assert.ok(await editor.isVisible());
    await editor.fill(second);
    if (scenario === 'waiting') await editor.press('Escape');
    delayed.release.resolve();
    await page.locator('.route-kept-row').waitFor();
    delayed = null;
    outcome = 'sent';
    const swap = () => click('.route-kept-row button:first-of-type');
    for (let i = 0; i < 2; i++) {
      assert.ok((await chip.textContent()).includes(sessions[1].title));
      assert.equal(await editor.inputValue(), second);
      await swap();
      assert.equal(await editor.inputValue(), draft);
      await checkTarget();
      if (!i) await swap();
    }
    assert.equal(plans.length, count + 1);
    await click('#route-send');
    await page.locator('#new-session:enabled').waitFor();
    assert.equal(plans.length, count + 2);
    assert.equal(plans.at(-1).currentOnly, true);
    assert.equal(plans.at(-1).currentSessionId, target.id);
    await swap();
    assert.ok((await chip.textContent()).includes(sessions[1].title));
    assert.equal(await editor.inputValue(), second);
    await click('#route-send');
    await page.locator('#new-session:enabled').waitFor();
    assert.equal(plans.at(-1).currentSessionId, 't2');
    assert.equal(plans.at(-1).currentOnly, true);
    assert.equal(plans.length, count + 3);
  }

  // Losing a receipt must not convert a repeated Enter into a second write.
  outcome = 'unknown';
  await pin();
  await editor.press('Enter');
  await page.locator('#new-session:enabled').waitFor();
  await checkTarget();
  await click('.session-row[data-session-id="t2"]');
  const review = page.locator('dialog.delivery-review[open]');
  await editor.press('Enter');
  await review.waitFor();
  assert.equal(await review.locator('strong').textContent(), target.title);
  const inspect = review.locator('button.subtle');
  assert.equal(await inspect.innerText(), language === 'en' ? 'View target session' : '查看目标会话');
  await inspect.click();
  await page.locator('#hub-thread [data-key="t3/turn"]').waitFor();
  await checkTarget();
  await editor.press('Enter');
  await review.locator('.primary').click();
  assert.equal(plans.length, 13);
  assert.equal(dispatches.length, 12);
  await checkTarget();
  // A legacy opt-out from another tab is honored without an exposed switch.
  assert.equal(await page.locator('#extension-delivery-review').count(), 0);
  await page.evaluate(() => {
    const key = 'supera.extension.delivery-review';
    localStorage.setItem(key, 'off');
    window.dispatchEvent(new StorageEvent('storage', { key, newValue: 'off' }));
  });
  await editor.press('Enter');
  await page.locator('#new-session:enabled').waitFor();
  await checkTarget();
  outcome = 'sent';
  await send();
  assert.equal(await review.count(), 0);
  assert.equal(plans.length, 15);
  assert.equal(dispatches.length, 14);

  // Reusing an ID for a different native session must invalidate the old binding.
  await pin();
  // The server may see a new workspace before the tab's next inventory read.
  outcome = 'replaced';
  await click('#route-send');
  await page.locator('#new-session:enabled').waitFor();
  await checkTarget();
  assert.equal(plans.at(-1).currentCreatedAt, target.createdAt);
  assert.equal(dispatches.length, 14);
  target.createdAt += 1000;
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await page.waitForFunction(title => !document.querySelector('#hub-reply').textContent.includes(title), target.title);
  await click('#route-send');
  await page.locator('#route-feedback').waitFor();
  assert.equal(await editor.inputValue(), draft);
  assert.equal(plans.length, 16);
  assert.equal(dispatches.length, 14);
  assert.deepEqual(errors, []);
  await page.close();
}

const server = await serve();
let browser;
try {
  browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--disable-background-networking'] });
  for (const language of ['zh-CN', 'en']) {
    await check(browser, server.url, language);
    await check(browser, server.url, language, true);
  }
  console.log('Targeted follow-up and reference smoke passed in Chrome ' + browser.version());
} finally {
  await browser?.close();
  await server.close();
}
