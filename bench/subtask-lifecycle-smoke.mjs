// Chrome against local assets and synthetic subtask events. No live workspaces.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { serve } from './serve.mjs';

const { chromium } = createRequire(import.meta.url)('playwright-core');
const html = await readFile(new URL('../public/index.html', import.meta.url), 'utf8');
const now = Date.now();

async function checkSplitters(page) {
  const width = async selector => Math.round((await page.locator(selector).boundingBox()).width);
  const resize = w => page.setViewportSize({ width: w, height: 840 });
  async function drag(selector, edge, dx) {
    const box = await page.locator(selector).boundingBox();
    const x = edge === 'left' ? box.x + box.width : box.x;
    const y = box.y + box.height / 2;
    assert.equal(await page.evaluate(([x, y]) => document.elementFromPoint(x, y).className, [x, y]), 'pane-split ' + edge);
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + dx, y, { steps: 8 });
    await page.mouse.up();
  }
  await resize(2000);
  await drag('#session-rail', 'left', 200);
  await drag('#hub-side', 'right', -600);
  assert.equal(await width('#session-rail'), 482);
  assert.equal(await width('#hub-side'), 1032);
  assert.deepEqual(await page.evaluate(() => ['session-rail', 'hub-side'].map(id =>
    localStorage.getItem('supera.width.' + id))), ['482px', '1032px']);
  await resize(1000);
  assert.ok(await width('.main-area') >= 400);
  assert.ok(await width('#hub-side') >= 250);
  await resize(2000);
  assert.equal(await width('#hub-side'), 1032);
  await page.locator('.pane-split.left').dblclick();
  assert.equal(await width('#session-rail'), 282);
  assert.equal(await width('#hub-side'), 1032);
  await page.locator('.pane-split.right').press('End');
  assert.equal(await width('.main-area'), 480);
  await page.locator('.pane-split.right').dblclick();
  assert.equal(await width('#hub-side'), 432);
  assert.equal(await page.evaluate(() => localStorage.getItem('supera.width.hub-side')), null);
  await resize(1300);
}

async function check(browser, url, language) {
  const page = await browser.newPage({ reducedMotion: 'reduce', serviceWorkers: 'block', viewport: { width: 1300, height: 840 } });
  page.setDefaultTimeout(4500);
  await page.addInitScript(language => {
    localStorage.setItem('supera.language', language);
    localStorage.setItem('supera.view', 'inbox');
  }, language);
  const en = language === 'en';
  const root = { id: 't1', title: 'Check', state: 'done', harness: 'codex', cwd: '/example', chat: true,
    category: 'Work', createdAt: now - 60000, updatedAt: now - 1000 };
  const task = (n, state, title) => ({ id: 't' + n, created: now - n * 100, state, title, tool: 'codex',
    finished: state === 'completed' || state === 'exited' });
  const history = Array.from({ length: 25 }, (_, i) => ({ ...task(i + 5, 'completed', 'Result ' + i), ended: now - 400 + i }));
  const errors = [], reads = [];
  let events;
  page.on('pageerror', err => errors.push(err.message));
  await page.routeWebSocket('**/*', socket => {
    if (new URL(socket.url()).pathname === '/subtask-events') events = socket;
    else { errors.push('Unexpected WebSocket'); socket.close(); }
  });
  await page.route('**/*', async route => {
    const req = route.request();
    if (!req.url().startsWith(url)) { errors.push('Unexpected origin'); return route.abort(); }
    const path = new URL(req.url()).pathname;
    if (path === '/') return route.fulfill({ contentType: 'text/html', body: html });
    if (!path.startsWith('/api/')) return route.continue();
    const ok = json => route.fulfill({ json });
    const key = req.method() + ' ' + path;
    if (key === 'GET /api/sessions') return ok({ sessions: [root], defaultCwd: root.cwd,
      harnesses: [{ id: 'codex', label: 'Codex', available: true }],
      router: { configured: false }, extensions: { subtasks: true } });
    if (key === 'GET /api/subscription') return ok({ expiresAt: Date.now() + 60000, groups: [] });
    if (key === 'GET /api/sessions/t1/model') return ok({ model: 'fixture' });
    if (key === 'GET /api/sessions/t1/chat') return ok({ status: 'ready', threadId: 't1', messages: [], timeline: [] });
    if (key === 'POST /api/sessions/t1/extensions/subtasks') {
      reads.push(req.postDataJSON());
      return ok({ finished: true, timeline: [{ id: 'result', status: 'completed', startedAt: now,
        messages: [{ id: 'a', role: 'assistant', text: 'Finished task output' }] }] });
    }
    errors.push(key);
    return route.fulfill({ status: 404, json: {} });
  });
  await page.goto(url);
  await page.locator('#subtasks').waitFor({ state: 'attached' });
  const draft = page.locator('#route-draft');
  await draft.fill('keep this draft');
  const working = task(2, 'working', 'Run');
  const waiting = task(3, 'blocked', 'Review');
  const idle = task(4, 'idle', 'Ready');
  root.subtasks = [...history, working, idle, waiting];
  events.send('updated');
  const toggle = page.locator('#extension-subtask-lifecycle');
  const disclosure = page.locator('.child-disclosure');
  const row = page.locator('.child-row[data-state="working"]');
  await row.waitFor();
  assert.equal(await toggle.isChecked(), false);
  const rows = () => page.locator('.child-row .row-title').allTextContents();
  assert.deepEqual(await rows(), ['Run', 'Ready', 'Review']);
  await row.focus();
  await toggle.evaluate(node => node.click());
  await page.locator('.child-disclosure[data-organized]').waitFor();
  assert.ok(await row.evaluate(node => node === document.activeElement));
  assert.deepEqual(await rows(), ['Review', 'Run']);
  assert.deepEqual(await page.locator('.child-archive summary').allTextContents(),
    [en ? 'Idle · 1' : '空闲 · 1', en ? 'Finished · 25' : '已结束 · 25']);
  await toggle.evaluate(node => node.click());
  await page.locator('.child-disclosure:not([data-organized])').waitFor();
  assert.ok(await row.evaluate(node => node === document.activeElement));
  assert.deepEqual(await rows(), ['Run', 'Ready', 'Review']);
  await toggle.evaluate(node => node.click());
  await page.locator('.child-disclosure[data-organized]').waitFor();

  // An explicitly expanded parent used to unfold all history on the last exit.
  await disclosure.click();
  await disclosure.click();
  await row.focus();
  root.subtasks = [...history, { ...working, state: 'completed', finished: true, ended: now }, idle];
  events.send('updated');
  await page.locator('.child-archive summary').filter({ hasText: '26' }).waitFor();
  assert.equal(await disclosure.getAttribute('data-tone'), 'history');
  assert.ok(await disclosure.evaluate(node => node === document.activeElement));
  assert.deepEqual(await rows(), []);
  assert.deepEqual(reads, []);
  await page.locator('.child-archive summary').filter({ hasText: '26' }).click();
  const latest = page.locator('.child-row').first();
  await latest.waitFor();
  assert.deepEqual((await rows()).slice(0, 2), ['Run', 'Result 24']);
  if (!en) {
    // Exercise the very first frame, including when WebKit pauses a background window.
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await page.addStyleTag({ content: '#hub-side { animation-play-state: paused !important; }' });
  }
  await latest.click();
  await page.locator('#subtasks').getByText('Finished task output').waitFor();
  if (!en) await checkSplitters(page);
  await page.locator('.child-picker').click();
  await page.locator('.child-menu-status').first().waitFor();
  assert.equal(await page.locator('.child-menu-status').first().innerText(), en ? 'Idle' : '空闲');
  assert.equal(await page.locator('.child-menu-status').nth(1).innerText(), en ? 'Finished' : '已结束');
  assert.deepEqual(reads, [{ child: 't2', created: working.created, revision: '' }]);
  assert.equal(await draft.inputValue(), 'keep this draft');
  assert.deepEqual(errors, []);
  await page.close();
  console.log('subtask lifecycle:', language, 'passed');
}

const server = await serve();
let browser;
try {
  browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--disable-background-networking'] });
  for (const language of ['zh-CN', 'en']) await check(browser, server.url, language);
} finally {
  await browser?.close();
  await server.close();
}
