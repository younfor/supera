// Real composer, simulated Antigravity inventory and receipts. No CLI input.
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
  for (const scenario of ['done', 'idle', 'queued', 'image', 'image-only', 'image-fail', 'image-next',
    'cancel', 'edit', 'blocked', 'replaced', 'uncertain', 'new-after-unknown']) {
    const page = await browser.newPage({ serviceWorkers: 'block', reducedMotion: 'reduce' });
    try { await check(page, scenario); }
    finally { await page.close(); }
    console.log(scenario, 'ok');
  }
} finally {
  await browser?.close();
  await server.close();
}

async function check(page, scenario) {
  const image = scenario.startsWith('image');
  const failed = scenario === 'image-fail' || scenario === 'image-next';
  let release;
  const receipt = new Promise(resolve => { release = resolve; });
  const queued = scenario === 'queued' || image;
  const target = { id: 't1', title: 'Follow-up', harness: 'antigravity', state: 'working', chat: true,
    cwd: '/demo', updatedAt: Date.now(), createdAt: Date.now() - 60000 };
  const plans = [], errors = [], writes = [];
  page.setDefaultTimeout(6000);
  await page.addInitScript(() => {
    localStorage.setItem('supera.view', 'follow');
    localStorage.setItem('supera.language', 'zh-CN');
  });
  page.on('pageerror', error => errors.push(error.message));
  await page.routeWebSocket('**/*', socket => {
    socket.onMessage(data => { if (typeof data !== 'string') errors.push('terminal input'); });
    socket.send(JSON.stringify({ type: 'status', status: 'attached' }));
  });
  await page.route('**/*', async route => {
    const req = route.request();
    if (!req.url().startsWith(server.url)) return route.abort();
    const path = new URL(req.url()).pathname;
    if (path === '/') return route.fulfill({ contentType: 'text/html', body: html });
    if (!path.startsWith('/api/')) return route.continue();
    const ok = json => route.fulfill({ json });
    if (path === '/api/sessions') return ok({ sessions: [target], defaultCwd: target.cwd,
      harnesses: [{ id: 'antigravity', label: 'Antigravity CLI', available: true }],
      router: { configured: true, provider: 'http', model: 'fixture' } });
    if (path === '/api/subscription') return ok({ expiresAt: Date.now() + 60000, groups: [] });
    if (path === '/api/sessions/t1/chat') return ok({ threadId: 'fixture', status: 'ready', trace: [],
      messages: [{ id: 'q', role: 'user', text: 'First' }] });
    if (path === '/api/route/plan') {
      plans.push(req.postDataJSON());
      if (scenario === 'new-after-unknown' && plans.length === 2) {
        return ok({ mode: 'model', action: 'create', harness: 'antigravity', routeId: 'new' });
      }
      return ok({ mode: 'model', action: 'continue', sessionId: target.id, routeId: 'plan-' + plans.length });
    }
    if (path === '/api/route/dispatch') {
      writes.push(req.postDataJSON().routeId);
      if (scenario === 'new-after-unknown') {
        if (writes.length === 1) return ok({ delivery: 'draft', session: target, fillUnknown: true });
        return ok({ delivery: 'sent', session: { ...target, id: 't2', title: 'New', createdAt: Date.now() } });
      }
      if (image && req.postDataJSON().images?.length !== 1) errors.push('missing attachment');
      if (image) await receipt;
      if (failed) return route.fulfill({ status: 503, json: { delivery: 'not_sent', error: 'Test failure' } });
      if (queued || writes.length > 1) return ok({ delivery: 'sent', queued, session: target });
      return ok({ delivery: 'draft', session: target, fillUnknown: scenario === 'uncertain', waitingFor: 'antigravity-idle' });
    }
    if (req.method() !== 'GET') errors.push(path);
    return route.fulfill({ status: 404, json: {} });
  });
  await page.goto(server.url);
  await page.locator('#terminal-tab').waitFor();
  // The shared composer is hidden in the Terminal tab. Exercise the Chat entry point.
  await page.locator('#chat-tab').click();
  const editor = page.locator('#route-draft');
  const handoff = page.locator('#route-handoff');
  const refresh = async state => {
    target.state = state;
    target.updatedAt++;
    const received = page.waitForResponse(r => new URL(r.url()).pathname === '/api/sessions');
    await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
    await received;
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  };
  if (scenario === 'image-only') await editor.focus();
  else await editor.fill('second');
  let submitted;
  if (image) {
    const png = await readFile(new URL('../public/icon-180.png', import.meta.url), 'base64');
    await editor.evaluate((field, data) => {
      const clipboardData = new DataTransfer();
      clipboardData.items.add(new File([Uint8Array.from(atob(data), c => c.charCodeAt(0))], 'test.png', { type: 'image/png' }));
      field.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData }));
    }, png);
    await page.locator('#route-images img').waitFor();
    submitted = await editor.inputValue();
    const dispatch = page.waitForRequest(r => new URL(r.url()).pathname === '/api/route/dispatch');
    await page.keyboard.press('Enter');
    await dispatch;
    try {
      assert.ok(await editor.isVisible());
      assert.equal(await editor.inputValue(), '');
      assert.equal(await page.locator('#route-images img').count(), 0);
      if (scenario === 'image-next') await editor.fill('next');
    } finally {
      release();
    }
  } else await editor.press('Enter');
  await page.waitForFunction(() => !document.querySelector('#new-session').disabled);
  assert.deepEqual(errors, []);
  assert.equal(writes.length, 1);
  if (scenario === 'new-after-unknown') {
    await page.locator('#route-handoff[data-phase="unknown"]').waitFor();
    await page.click('#new-session');
    assert.equal(await editor.inputValue(), '', 'a new conversation must not inherit the pending message');
    await editor.fill('new question');
    assert.ok(await page.locator('#route-send').isEnabled(), 'a pending receipt cannot disable another conversation');
    await editor.press('Enter');
    await page.waitForFunction(() => !document.querySelector('#new-session').disabled);
    assert.deepEqual(writes, ['plan-1', 'new']);
    assert.equal(plans[1].createOnly, true);
    assert.equal(plans[1].text, 'new question');
    assert.equal(plans[1].currentSessionId, undefined);
    await page.click('.session-row[data-session-id="t1"]');
    assert.equal(await editor.inputValue(), 'second');
    await page.locator('#route-handoff[data-phase="unknown"]').waitFor();
    await editor.press('Enter');
    await refresh('done');
    assert.deepEqual(writes, ['plan-1', 'new']);
    assert.deepEqual(errors, []);
    return;
  }
  if (failed) {
    if (scenario === 'image-next') {
      assert.equal(await editor.inputValue(), 'next');
      await page.locator('#route-kept .route-kept-row button').first().click();
    }
    assert.equal(await editor.inputValue(), submitted);
    assert.equal(await page.locator('#route-images img').count(), 1);
    return;
  }
  if (scenario === 'image-only') {
    assert.equal(plans[0].text, '');
    assert.equal(plans[0].imageCount, 1);
    assert.equal(plans[0].currentSessionId, target.id);
  }
  if (queued) {
    assert.ok(await handoff.isHidden());
    assert.equal(await page.locator('#route-images img').count(), 0);
    assert.equal(await editor.inputValue(), '');
  } else if (scenario === 'uncertain') {
    await page.locator('#route-handoff[data-phase="unknown"]').waitFor();
  } else {
    assert.equal(await handoff.getAttribute('data-phase'), 'deferred', await handoff.textContent());
    await handoff.waitFor();
    assert.equal(await editor.inputValue(), 'second');
    assert.ok(await page.locator('#route-copy').isHidden());
    if (scenario === 'cancel') await page.locator('#route-dismiss').click();
    if (scenario === 'edit') {
      await editor.fill('changed');
      await editor.fill('second');
    }
    if (scenario === 'blocked') await refresh('blocked');
    if (scenario === 'replaced') target.createdAt++;
  }
  await refresh(scenario === 'idle' ? 'idle' : 'done');
  const sent = ['done', 'idle'].includes(scenario);
  if (sent) {
    await handoff.waitFor({ state: 'hidden' });
    assert.equal(await editor.inputValue(), '');
    assert.equal(plans[1].currentOnly, true);
    assert.equal(plans[1].currentSessionId, target.id);
    assert.equal(plans[1].currentCreatedAt, target.createdAt);
    assert.equal(plans[1].text, 'second');
  } else if (!queued) assert.equal(await editor.inputValue(), 'second');
  await refresh('done');
  assert.deepEqual(writes, sent ? ['plan-1', 'plan-2'] : ['plan-1']);
  assert.deepEqual(errors, []);
}
