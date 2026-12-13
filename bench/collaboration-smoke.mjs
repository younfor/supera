// Real UI, synthetic inventory and messages. No sessions, native bridge or external network.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { serve } from './serve.mjs';

const { chromium } = createRequire(import.meta.url)('playwright-core');
const html = await readFile(new URL('../public/index.html', import.meta.url), 'utf8');

async function check(browser, url, language) {
  const en = language === 'en';
  const page = await browser.newPage({ viewport: { width: en ? 360 : 1360, height: 820 }, reducedMotion: 'reduce', serviceWorkers: 'block' });
  page.setDefaultTimeout(4500);
  await page.addInitScript(language => {
    localStorage.setItem('supera.view', 'inbox');
    localStorage.setItem('supera.language', language);
  }, language);
  const now = Date.now();
  const child = { id: 't2', created: now - 5000, title: 'Review', tool: 'codex', state: 'completed', finished: true };
  const root = { id: 't1', title: 'Project', state: 'done', harness: 'codex', cwd: '/example', chat: true,
    category: 'Work', createdAt: now - 60000, updatedAt: now - 1000, subtasks: [child] };
  const sessions = [
    root,
    { ...root, id: 't3', title: 'Research', subtasks: Array.from({ length: 5 }, (_, i) =>
      ({ ...child, id: 'th' + i, title: 'Research ' + i })) },
    { ...root, id: 't4', title: 'Private task', temporary: true, subtasks: [{ ...child, id: 't5' }] },
  ];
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
    if (key === 'GET /api/sessions') return ok({
      sessions, defaultCwd: root.cwd, harnesses: [{ id: 'codex', label: 'Codex', available: true }],
      router: { configured: false }, extensions: { subtasks: true },
    });
    if (key === 'POST /api/sessions/t1/extensions/subtasks') {
      reads.push(req.postDataJSON());
      return ok({ finished: true, timeline: [{ id: 'result', status: 'completed', startedAt: child.created,
        messages: [{ id: 'answer', role: 'assistant', text: 'Child result' }] }] });
    }
    for (const { id, updatedAt } of sessions.slice(0, 2)) {
      if (key === 'GET /api/sessions/' + id + '/model') return ok({ model: 'fixture' });
      if (key !== 'GET /api/sessions/' + id + '/chat') continue;
      const text = id === 't1' ? '<hc from="t2 review">Marker text</hc>' : 'Research notes';
      const messages = [{ id: 'q', role: 'user', text }, { id: 'a', role: 'assistant', text: 'Reply' }];
      return ok({ threadId: id, status: 'ready', messages, timeline: [{ id: 'turn', startedAt: updatedAt, status: 'completed', messages }] });
    }
    errors.push(key);
    return route.fulfill({ status: 404, json: {} });
  });

  await page.goto(url);
  const option = page.locator('#show-collaboration');
  const toggle = page.locator('#extension-collaboration');
  const panel = page.locator('.collab-dialog[open]');
  const open = async () => {
    const drawer = page.locator('#drawer-open');
    if (en && await drawer.getAttribute('aria-expanded') === 'false') await drawer.click();
    await page.locator('#workspace-tools').click();
    await option.waitFor();
    await page.waitForFunction(() => document.activeElement?.closest('#workspace-choices'));
    await option.press('Enter');
    await panel.waitFor();
  };
  await page.locator('#hub-log .relay-card[data-recipient="t1"]').waitFor();
  assert.equal(await toggle.isChecked(), false);
  assert.equal(await option.count(), 0);
  await toggle.evaluate(node => node.click());
  await option.waitFor({ state: 'attached' });
  await open();
  assert.ok(await panel.evaluate(node => node.scrollWidth <= node.clientWidth));
  assert.ok(await panel.locator('header button').evaluate(node => document.activeElement === node));
  assert.equal(await panel.locator('h2').innerText(), en ? 'Collaboration' : '协作概览');
  assert.deepEqual(await panel.locator('.collab-group h3 bdi').allTextContents(), ['Project', 'Research']);
  assert.deepEqual(await panel.locator('.collab-direction bdi').allTextContents(), ['Review', 'Project']);
  assert.deepEqual(await panel.locator('.collab-direction small').allTextContents(), ['t2', 't1']);
  assert.ok(!(await panel.innerText()).includes('Marker text'));
  assert.equal(await panel.locator('.collab-child').count(), 1);
  await panel.locator('summary').press('Enter');
  await panel.locator('.collab-child').nth(5).waitFor();
  await panel.locator('header button').press('Enter');
  await panel.waitFor({ state: 'hidden' });
  await open();
  await page.keyboard.press('Escape');
  await panel.waitFor({ state: 'hidden' });
  await open();
  root.subtasks = [];
  sessions[1].subtasks = [];
  events.send('updated');
  await panel.locator('.collab-empty').waitFor();
  assert.equal(await panel.locator('.collab-empty h3').innerText(), en ? 'No collaboration yet' : '暂无协作任务');
  assert.equal(await panel.locator('.collab-child').count(), 0);
  root.subtasks = [child];
  events.send('updated');
  await panel.locator('.collab-child').waitFor();
  assert.deepEqual(reads, []);
  await panel.locator('.collab-child').press('Enter');
  await page.locator('#subtasks').getByText('Child result').waitFor();
  assert.deepEqual(reads, [{ child: 't2', created: child.created, revision: '' }]);
  await open();
  await toggle.evaluate(node => node.click());
  await option.waitFor({ state: 'detached' });
  await panel.waitFor({ state: 'detached' });
  assert.equal(await page.locator('link[href="/extensions/collaboration.css"]').count(), 0);
  assert.deepEqual(errors, []);
  await page.close();
  console.log('collaboration:', language, 'passed');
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
