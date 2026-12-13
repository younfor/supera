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

async function check(browser, url, language) {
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
  const errors = [], plans = [], dispatches = [];
  let fail = true;
  page.on('pageerror', error => errors.push(error.message));
  await page.routeWebSocket('**/*', socket => { errors.push('Unexpected terminal'); return socket.close(); });
  await page.route('**/*', route => {
    const req = route.request();
    if (!req.url().startsWith(url)) { errors.push('Unexpected origin'); return route.abort(); }
    const path = new URL(req.url()).pathname;
    if (path === '/') return route.fulfill({ contentType: 'text/html', body: html });
    if (!path.startsWith('/api/')) return route.continue();
    const ok = json => route.fulfill({ json });
    const key = req.method() + ' ' + path;
    if (key === 'GET /api/sessions') return ok({
      sessions, harnesses: [{ id: 'codex', label: 'Codex', available: true }],
      router: { configured: true, provider: 'http', model: 'fixture' },
      extensions: { subtasks: false, approvals: false, permissions: false, changes: false, 'category-review': false },
    });
    if (key === 'POST /api/route/plan') {
      const body = req.postDataJSON();
      plans.push(body);
      return ok({ mode: 'model', action: 'continue', sessionId: body.currentSessionId, routeId: 'mock-' + plans.length });
    }
    if (key === 'POST /api/route/dispatch') {
      dispatches.push(req.postDataJSON().routeId);
      if (fail) return route.fulfill({ status: 503, json: { delivery: 'not_sent', error: 'Fixture unavailable' } });
      return ok({ delivery: 'sent', session: target });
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
    await checkTarget();
    await click('#route-send');
    await page.locator(fail ? '#route-feedback' : '#hub-reply').waitFor({ state: fail ? 'visible' : 'hidden' });
    assert.equal(plans.length, count + 1);
    assert.deepEqual(plans.at(-1), { inbox: true, text: draft, currentOnly: true,
      currentSessionId: target.id, currentRevision: target.revision, cwd: target.cwd });
    assert.equal(dispatches.length, plans.length);
    assert.equal(dispatches.at(-1), 'mock-' + plans.length);
    if (fail) await checkTarget();
    else assert.equal(await editor.inputValue(), '');
  };

  await page.goto(url);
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
  fail = false;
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

  // Reusing an ID for a different native session must invalidate the old binding.
  await pin();
  target.createdAt += 1000;
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await page.waitForFunction(title => !document.querySelector('#hub-reply').textContent.includes(title), target.title);
  await click('#route-send');
  await page.locator('#route-feedback').waitFor();
  assert.equal(await editor.inputValue(), draft);
  assert.equal(plans.length, 3);
  assert.equal(dispatches.length, 3);
  assert.deepEqual(errors, []);
  await page.close();
}

const server = await serve();
let browser;
try {
  browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--disable-background-networking'] });
  for (const language of ['zh-CN', 'en']) await check(browser, server.url, language);
  console.log('Targeted follow-up and reference smoke passed in Chrome ' + browser.version());
} finally {
  await browser?.close();
  await server.close();
}
