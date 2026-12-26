// Real page and handoff planner, synthetic views, temporary mapping, no
// native tools, outbound requests, workspace data or terminal input.
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHandoff } from '../src/sessions/handoff.mjs';
import { serve } from './serve.mjs';

const { chromium } = createRequire(import.meta.url)('playwright-core');
const html = await readFile(new URL('../public/index.html', import.meta.url), 'utf8');
const server = await serve();
let browser;
try {
  browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--disable-background-networking'] });
  for (const [width, language] of [[1200, 'zh-CN'], [360, 'en']]) {
    const page = await browser.newPage({ viewport: { width, height: 810 }, serviceWorkers: 'block', reducedMotion: 'reduce' });
    const home = await mkdtemp(join(tmpdir(), 'handoff-fixture-'));
    try { await check(page, home, language); }
    finally { await page.close(); await rm(home, { recursive: true, force: true }); }
  }
  console.log('Handoff scope passed in Chrome ' + browser.version());
} finally {
  await browser?.close();
  await server.close();
}

async function check(page, home, language) {
  page.setDefaultTimeout(10000);
  await page.addInitScript(lang => {
    localStorage.setItem('supera.language', lang);
    if (lang === 'en') localStorage.setItem('supera.theme', 'herdr-yellow');
  }, language);
  const cwd = '/demo/Projects/设置/' + 'a'.repeat(22) + '/SuperA';
  const now = Date.now() - 10000;
  const root = { address: 't1', created_ms: now, cwd, state: 'live',
    labels: { 'supera.chat': 'source', 'supera.harness': 'codex' } };
  const terminals = [root];
  const turn = (id, text, answer) => ({
    id, status: 'completed', startedAt: now, files: [], steps: [],
    messages: [{ role: 'user', id: 'q' + id, text }, { role: 'assistant', id: 'r' + id, text: answer }],
  });
  const snapshots = {
    t1: { status: 'ready', threadId: 'source', timeline: [turn('a', '登录回归', '早期结果'), turn('b', '检查会话', '进度保留。')] },
    t2: { status: 'ready', threadId: 'target', timeline: [] },
  };
  const sent = [], errors = [], bodies = [], assets = [];
  const engine = await createHandoff({
    home, list: async () => terminals, archiving: new Set(), archived: () => false, available: () => true,
    read: async t => snapshots[t.address],
    async launch() {
      const next = { address: 't2', created_ms: now + 1, state: 'live', cwd,
        labels: { 'supera.harness': 'claude', 'supera.claude': 'target', 'supera.parent': 'source' } };
      terminals.push(next);
      return next;
    },
    async send(t, text, cursor, check) {
      const snapshot = snapshots[t.address];
      await check(snapshot.threadId);
      snapshot.timeline.push(turn('c', text, 'OK'));
      sent.push(text);
      return { sent: true };
    },
  });
  function session() {
    const [t] = engine.project(terminals);
    return { id: 't1', chat: true, cwd, state: 'done', title: 'Fixture', updatedAt: now, createdAt: t.created_ms,
      harness: t.labels['supera.harness'], revision: t.link?.info.stamp };
  }
  let hold;
  page.on('pageerror', error => errors.push(error.message));
  await page.routeWebSocket('**/*', socket => { errors.push('Unexpected terminal'); socket.close(); });
  await page.route('**/*', async route => {
    const req = route.request();
    if (!req.url().startsWith(server.url)) { errors.push('external request'); return route.abort(); }
    const path = new URL(req.url()).pathname;
    if (path === '/') return route.fulfill({ contentType: 'text/html', body: html });
    if (path.includes('handoff-scope')) assets.push(path);
    if (!path.startsWith('/api/')) return route.continue();
    const key = req.method() + ' ' + path;
    const ok = json => route.fulfill({ json });
    if (key === 'GET /api/subscription') return ok({ expiresAt: Date.now() + 60000, groups: [] });
    if (key === 'GET /api/sessions') return ok({
      sessions: [session()], handoffEnabled: true, handoffAvailable: true, router: { configured: false },
      harnesses: [{ id: 'codex', label: 'Codex', available: true }, { id: 'claude', label: 'Claude Code', available: true }],
    });
    if (key === 'GET /api/sessions/t1/chat') {
      const data = session().harness === 'codex' ? snapshots.t1 : snapshots.t2;
      return ok({ ...data, messages: data.timeline.flatMap(t => t.messages) });
    }
    if (key === 'GET /api/sessions/t1/model') return ok({ model: 'fixture' });
    if (key === 'POST /api/sessions/t1/handoff') {
      const body = req.postDataJSON();
      bodies.push(body);
      if (hold) await hold;
      try {
        const result = await engine.run('t1', body);
        return ok(result.sent ? { ...result, session: session() } : result);
      } catch (error) { return route.fulfill({ status: error.status || 500, json: { error: error.message } }); }
    }
    errors.push(key);
    await route.abort();
  });
  await page.goto(server.url);
  const click = selector => page.locator(selector).click();
  const open = async () => {
    await click('#session-menu > summary');
    await click('#active-handoff');
    await page.locator('#handoff-preview summary').waitFor();
  };
  const toggle = page.locator('#extension-handoff-scope');
  const toggleScope = () => toggle.evaluate(el => el.click());
  const style = page.locator('link[href$="/extensions/handoff-scope.css"]');
  const panel = page.locator('#handoff-preview .handoff-scope');
  const input = page.locator('#route-draft');
  const send = page.locator('#route-send');
  const last = panel.locator('button[data-scope=last]');
  const activeLast = panel.locator('button[data-scope=last][aria-pressed=true]');
  const draft = 'Continue this task';
  await click('#active-tool');
  await click('#picker-tool-list [data-harness="claude"]');
  assert.equal(bodies.length, 0);
  assert.equal(await page.locator('#active-tool').getAttribute('data-harness'), 'codex');
  await click('#active-tool');
  await click('#native-handoff');
  await page.locator('#handoff-preview summary').waitFor();
  assert.equal(await page.locator('#active-tool').isVisible(), false);
  assert.equal(await page.locator('#route-harness-button').isVisible(), false);
  assert.equal(await toggle.isChecked(), false);
  assert.equal(await panel.count(), 0);
  assert.deepEqual(assets, []);
  assert.deepEqual(bodies[0], { action: 'preview', from: 'codex' });
  await click('#cancel-handoff');
  await page.locator('#active-tool').waitFor();
  assert.equal(await page.locator('#route-harness-button').count(), 0);
  await toggleScope();
  await style.waitFor({ state: 'attached' });
  await open();
  await input.fill(draft);
  assert.equal(await panel.locator('bdi').textContent(), cwd);
  assert.match(await panel.innerText(), language === 'en' ? /New terminal on send/ : /发送时新开终端/);
  assert.match(await panel.locator('pre').textContent(), /早期结果/);
  assert.ok(await panel.evaluate(el => el.scrollWidth <= el.clientWidth + 1 && el.getBoundingClientRect().right <= innerWidth));
  let release;
  hold = new Promise(resolve => { release = resolve; });
  await last.press('Enter');
  await page.locator('#handoff-preview [aria-busy=true]').waitFor();
  assert.ok(await send.isDisabled());
  await input.press('Enter');
  assert.equal(bodies.filter(row => row.action === 'send').length, 0);
  release();
  hold = null;
  await activeLast.waitFor();
  assert.doesNotMatch(await panel.locator('pre').textContent(), /早期结果/);
  assert.equal(await input.inputValue(), draft);
  await toggleScope();
  await panel.waitFor({ state: 'detached' });
  assert.equal(await style.count(), 0);
  assert.ok(await send.isDisabled());
  await click('#cancel-handoff');
  assert.equal(await input.inputValue(), draft);
  await toggleScope();
  await style.waitFor({ state: 'attached' });
  await open();
  await last.click();
  await activeLast.waitFor();
  snapshots.t1.timeline.at(-1).messages[1].text = 'Updated before send';
  await send.click();
  await page.locator('#route-feedback').waitFor();
  assert.equal(sent.length, 0);
  assert.equal(terminals.length, 1);
  assert.ok(await send.isDisabled());
  assert.equal(await input.inputValue(), draft);
  await last.click();
  await panel.locator('pre').filter({ hasText: 'Updated before send' }).waitFor();
  const visible = await panel.locator('pre').textContent();
  await send.click();
  await panel.waitFor({ state: 'detached' });
  assert.equal(sent.length, 1);
  assert.equal(JSON.parse(sent[0].split('【当前用户请求】')[0].slice(sent[0].indexOf('"'))), visible);
  assert.ok(sent[0].endsWith('【当前用户请求】' + draft));
  await open();
  assert.match(await panel.innerText(), language === 'en' ? /Return to original terminal/ : /回到原终端/);
  assert.doesNotMatch(await panel.locator('pre').textContent(), /早期结果|Updated before send/);
  await input.press('Escape');
  await panel.waitFor({ state: 'detached' });
  assert.deepEqual(errors, []);
}
