// Reload the production page in one tab. Only synthetic session data ever reaches the editor.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { serve } from './serve.mjs';

const { chromium } = createRequire(import.meta.url)('playwright-core');
const html = await readFile(new URL('../public/index.html', import.meta.url), 'utf8');
const server = await serve();
let browser;
try {
  browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--disable-background-networking'] });
  const failures = [];
  for (const language of ['zh-CN', 'en']) {
    for (const scenario of ['same', 'rename', 'other-draft', 'revision', 'createdAt', 'append', 'pending', 'race']) {
      const page = await browser.newPage({ serviceWorkers: 'block', reducedMotion: 'reduce' });
      try { await check(page, language, scenario); }
      catch (error) { failures.push(new Error(language + ' / ' + scenario, { cause: error })); }
      finally { await page.close(); }
    }
  }
  if (failures.length) throw new AggregateError(failures, 'Draft reload checks failed');
  console.log('Draft reload and recipient checks passed in Chrome ' + browser.version());
} finally {
  await browser?.close();
  await server.close();
}

async function check(page, language, scenario) {
  page.setDefaultTimeout(5000);
  await page.addInitScript(lang => {
    localStorage.setItem('supera.view', 'inbox');
    localStorage.setItem('supera.language', lang);
    window.draftBackup = JSON.parse(sessionStorage.getItem('supera.unsent.v1'));
  }, language);
  const now = Date.now();
  const sessions = ['检索索引', '消息队列', '偏好设置'].map((title, i) => ({
    id: 't' + (i + 1), title, updatedAt: now - i * 1000, createdAt: now - 60000,
    chat: true, harness: 'codex', state: 'done', cwd: '/demo/app', category: '开发',
  }));
  const [, other, target] = sessions;
  target.revision = 'native-a';
  const router = { configured: true, provider: 'http', model: 'fixture' };
  const errors = [], plans = [], writes = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.routeWebSocket('**/*', socket => { errors.push('Unexpected terminal'); return socket.close(); });
  await page.route('**/*', route => {
    const req = route.request();
    if (!req.url().startsWith(server.url)) { errors.push('Unexpected origin'); return route.abort(); }
    const path = new URL(req.url()).pathname;
    if (path === '/') return route.fulfill({ contentType: 'text/html', body: html });
    if (!path.startsWith('/api/')) return route.continue();
    const ok = json => route.fulfill({ json });
    const key = req.method() + ' ' + path;
    if (key === 'GET /api/sessions') return ok({
      sessions, router, harnesses: [{ id: 'codex', available: true, label: 'Codex' }],
      extensions: { subtasks: false, approvals: false, permissions: false, changes: false, 'category-review': false },
    });
    if (key === 'GET /api/route/local') return ok({ state: 'off' });
    if (key === 'POST /api/route/detect') return ok(router);
    if (key === 'POST /api/route/plan') {
      const body = req.postDataJSON();
      plans.push(body);
      return ok({ mode: 'model', action: 'continue', sessionId: body.currentSessionId, routeId: 'mock-' + plans.length });
    }
    if (key === 'POST /api/route/dispatch') {
      writes.push(req.postDataJSON().routeId);
      return ok({ delivery: 'sent', session: sessions.find(s => s.id === plans.at(-1).currentSessionId) });
    }
    const session = sessions.find(s => key === 'GET /api/sessions/' + s.id + '/chat');
    if (session) return ok({ threadId: session.id, status: 'ready', timeline: [{
      id: 'turn', startedAt: session.updatedAt, status: 'completed',
      messages: [{ id: 'q', role: 'user', text: session.title }, { id: 'a', role: 'assistant', text: 'OK' }],
    }] });
    errors.push(key);
    return route.fulfill({ status: 404, json: {} });
  });

  const click = selector => page.locator(selector).click();
  const ask = session => click('#hub-log [data-key="' + session.id + '/turn"] .hub-ask');
  const editor = page.locator('#route-draft');
  const chip = page.locator('#hub-reply');
  const saved = 'A\n只问偏好设置', current = 'B 只问队列';
  const restore = page.locator('#route-form .recover-draft button:first-of-type');
  const toggleDrafts = async expected => {
    await click('#open-settings');
    await click('#extensions-tab');
    assert.equal(await page.isChecked('#extension-drafts'), expected);
    await click('#extension-drafts');
    await click('#settings-close');
  };
  async function send(session, text) {
    assert.equal(await editor.inputValue(), text);
    assert.ok(await chip.isVisible(), 'Recipient missing after restore');
    assert.ok((await chip.textContent()).includes(session.title));
    const count = plans.length;
    await click('#route-send');
    await page.locator('#new-session:enabled').waitFor();
    assert.equal(plans.length, count + 1);
    assert.deepEqual(plans.at(-1), { inbox: true, text, currentOnly: true,
      currentSessionId: session.id, currentRevision: session.revision || '', cwd: session.cwd,
      currentCreatedAt: session.createdAt, currentHarness: session.harness });
    assert.equal(writes.length, plans.length);
    assert.equal(writes.at(-1), 'mock-' + plans.length);
  }

  await page.goto(server.url);
  await toggleDrafts(false);
  if (scenario === 'pending') await page.evaluate(() => { crypto.subtle.digest = () => new Promise(() => {}); });
  if (scenario !== 'append') await ask(target);
  await editor.fill(saved);
  if (scenario === 'rename') target.title = '偏好设置（已改名）';
  if (scenario === 'revision') target.revision = 'native-b';
  if (scenario === 'createdAt') target.createdAt++;
  await page.reload();
  await page.locator('#hub-log [data-key="t3/turn"]').waitFor();
  const backup = await page.evaluate(() => window.draftBackup);
  assert.equal(backup.length, 1);
  assert.equal(backup[0].length, 3);
  assert.equal(backup[0][1], saved);
  assert.equal(typeof backup[0][2], 'number');
  if (scenario === 'append') assert.equal(backup[0][0], 'main');
  else if (scenario === 'pending') assert.equal(backup[0][0], 'main:stale');
  else assert.match(backup[0][0], /^main:[0-9a-f]{64}$/);
  assert.equal(await page.isChecked('#extension-drafts'), true);
  assert.equal(await editor.inputValue(), '');
  await restore.waitFor();
  const en = language === 'en';
  if (scenario !== 'append') {
    assert.equal(await page.locator('#route-form .recover-draft span').textContent(),
      (en ? 'Follow-up draft' : '追问草稿') + ' · ' + saved);
  }
  if (scenario === 'race') {
    await whileMatching(page, restore, () => editor.fill(current));
    assert.ok(await restore.isVisible());
    assert.equal(await editor.inputValue(), current);
    await whileMatching(page, restore, () => ask(other));
    assert.ok((await chip.textContent()).includes(other.title));
    await whileMatching(page, restore, () => toggleDrafts(true));
    assert.ok(!await restore.isVisible());
    assert.equal(await editor.inputValue(), current);
    assert.deepEqual([errors, plans, writes], [[], [], []]);
    return;
  }
  if (scenario === 'append') {
    await editor.fill(current);
    assert.equal(await restore.innerText(), en ? 'Append' : '追加');
    await restore.click();
    assert.equal(await editor.inputValue(), current + '\n' + saved);
    assert.deepEqual([errors, plans, writes], [[], [], []]);
    return;
  }
  if (scenario === 'other-draft') {
    await ask(other);
    await editor.fill(current);
    assert.equal(await restore.innerText(), en ? 'Swap draft' : '换回草稿');
  }
  await restore.click();
  await restore.waitFor({ state: 'hidden' });
  assert.equal(await editor.inputValue(), saved, 'Recovery merged unrelated drafts');
  assert.deepEqual(plans, []);
  assert.deepEqual(writes, []);
  if (['revision', 'createdAt', 'pending'].includes(scenario)) {
    assert.ok(await chip.isVisible(), 'Replacement session silently removed the binding');
    await editor.press('Enter');
    await page.locator('#route-feedback').waitFor();
    assert.deepEqual(plans, [], 'Stale draft reached the router');
    assert.deepEqual(writes, []);
    assert.equal(await editor.inputValue(), saved);
    await click('#hub-reply button');
    await ask(other);
    await send(other, saved);
  } else {
    await send(target, saved);
    if (scenario === 'other-draft') {
      await click('#route-kept .route-kept-row button:first-of-type');
      await send(other, current);
    }
  }
  assert.deepEqual(errors, []);
}

// Hold only the Web Crypto results, so a UI action reliably wins this race.
async function whileMatching(page, restore, act) {
  await page.evaluate(() => {
    const digest = crypto.subtle.digest.bind(crypto.subtle);
    const gate = new Promise(resolve => { window.resumeMatch = resolve; });
    const waiting = window.waiting = [];
    crypto.subtle.digest = (...args) => {
      const pending = digest(...args);
      waiting.push(pending);
      return Promise.all([pending, gate]).then(([hash]) => hash);
    };
  });
  await restore.click();
  await page.evaluate(async () => {
    delete crypto.subtle.digest;
    if (!window.waiting.length) throw new Error('Expected a recipient check');
    await Promise.all(window.waiting);
  });
  await act();
  await page.evaluate(() => window.resumeMatch());
}
