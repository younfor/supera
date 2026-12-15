// No system clipboard or live accounts. All chat and route endpoints are synthetic.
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
    const page = await browser.newPage({ viewport: { width, height: 820 }, serviceWorkers: 'block' });
    try { await check(page, width); }
    finally { await page.close(); }
  }
  console.log('Artifacts and workspace handoff passed in Chrome ' + browser.version());
} finally {
  await browser?.close();
  await server.close();
}

async function check(page, width) {
  const narrow = width < 600;
  page.setDefaultTimeout(4000);
  await page.addInitScript(mobile => {
    localStorage.setItem('supera.language', mobile ? 'en' : 'zh-CN');
    localStorage.setItem('supera.extension.deliverables', 'on');
    localStorage.setItem('supera.extension.code', 'on');
    if (mobile) localStorage.setItem('supera.theme', 'herdr-yellow');
    window.testCopies = [];
    Object.defineProperty(navigator, 'clipboard', { value: {
      async writeText(value) { window.testCopies.push(value); },
    } });
  }, narrow);
  const now = Date.now();
  const sessions = ['Launch', 'Other'].map((title, i) => ({
    id: 't' + (i + 1), harness: narrow ? 'claude' : 'codex', state: 'done', chat: true, updatedAt: now - i * 1000,
    createdAt: now - 120000 - i, title, cwd: '/demo/release',
  }));
  const code = 'const total = 42;\nconsole.log("<b>", total);';
  const url = 'https://docs.example.org/start?page=2#setup';
  const fence = '\x60\x60\x60';
  const latest = narrow ? 'Release notes' : '最新版说明';
  const text = [
    '[Old link](' + url + ')\n\n\x60reports/coverage.html\x60',
    '[' + latest + '](' + url + ')\n\n\x60docs/release.md\x60\n\n' + fence + 'js\n' + code + '\n' + fence,
    '不属于成果 \x60/fast\x60 [Private link](https://example.org/?signature=dummy) \x60.env\x60\n\n' +
      '> [Quoted](https://example.org/quoted)\n\n~~\x60retired.txt\x60~~\n\n' + fence + '\nTOKEN=not_real\n' + fence,
    '[Interrupted](https://example.org/interrupted)',
    '比较用的普通正文，避免额外请求。\n\n'.repeat(50),
  ];
  const messages = text.flatMap((answer, i) => [
    { id: 'q' + i, role: 'user', text: 'User \x60hidden.txt\x60' },
    { id: 'note' + i, role: 'assistant', text: 'Before \x60preliminary.csv\x60' },
    { id: 'a' + i, role: 'assistant', text: answer },
  ]);
  const trace = text.map((_, i) => ({
    promptId: 'q' + i, answerId: 'a' + i, status: i === 3 ? 'interrupted' : 'completed', steps: [],
    startedAt: now - (text.length - i) * 1000, durationMs: 1000,
  }));
  const last = trace.at(-1);
  last.files = [{ kind: narrow ? 'write' : 'add', name: 'coverage.html' }, { kind: 'update', name: 'shipping.ts' },
    { kind: 'delete', name: 'obsolete.md' }];
  last.steps = [{ kind: 'edit', detail: 'coverage.html', status: 'completed', count: 1 }];
  const snapshot = { status: 'ready', threadId: '01901234-1234-789a-8cde-123456789abc', messages, trace };
  const errors = [];
  let chatReads = 0, changeReads = 0;
  page.on('pageerror', error => errors.push(error.message));
  await page.routeWebSocket('**/*', socket => { errors.push('unexpected terminal'); socket.close(); });
  await page.route('**/*', async route => {
    const req = route.request();
    if (!req.url().startsWith(server.url)) { errors.push('unexpected origin'); return route.abort(); }
    const path = new URL(req.url()).pathname;
    if (path === '/') return route.fulfill({ contentType: 'text/html', body: html });
    if (!path.startsWith('/api/')) return route.continue();
    const key = req.method() + ' ' + path;
    const ok = json => route.fulfill({ json });
    const router = { configured: true, provider: 'http', model: 'fixture' };
    if (key === 'GET /api/sessions') return ok({
      sessions, router, harnesses: [{ id: sessions[0].harness, available: true, label: 'Demo' }], extensions: { changes: !narrow },
    });
    if (key === 'GET /api/subscription') return ok({ expiresAt: Date.now() + 60000, groups: [] });
    if (key === 'GET /api/route/local') return ok({ state: 'off' });
    if (key === 'POST /api/route/detect') return ok(router);
    if (key === 'GET /api/sessions/t1/model') return ok({ model: 'fixture' });
    if (key === 'GET /api/sessions/t1/chat') { chatReads++; return ok(snapshot); }
    if (!narrow && key === 'POST /api/sessions/t1/extensions/changes') {
      changeReads++;
      assert.equal(req.postDataJSON().cwd, sessions[0].cwd);
      return ok({ files: [{ id: 'example', name: 'other-session.txt', group: 'untracked', state: '?' }] });
    }
    errors.push(key);
    return route.abort();
  });
  const dialog = page.locator('.reply-outputs');
  const items = dialog.locator('.output-row:has(.output-description)');
  const writes = dialog.locator('.output-row:has(.output-record)');
  const open = async () => {
    await page.locator('#session-menu summary').click();
    await page.locator('.outputs-open').click();
    await dialog.waitFor();
  };
  try {
    await page.goto(server.url);
    await page.locator('#chat-history a.chat-link').first().waitFor();
    if (!narrow) await page.locator('.session-actions .workspace-changes').waitFor();
    const draft = page.locator('#route-draft');
    await draft.fill('Keep this draft');
    const reads = chatReads;
    await open();
    assert.equal(await dialog.locator('h2').textContent(), narrow ? 'Artifacts' : '产物');
    assert.equal(await writes.count(), 2);
    assert.equal(await dialog.locator('.output-row').first().locator('bdi').textContent(), 'coverage.html');
    assert.equal(await writes.first().locator('small').textContent(), narrow ? 'Written by tool' : '工具新增');
    assert.equal(await items.count(), 4);
    assert.equal(await dialog.locator('.output-workspace').count(), narrow ? 0 : 1);
    assert.equal(changeReads, 0);
    if (process.env.SUPERA_ARTIFACT_SHOTS) {
      await dialog.screenshot({ path: process.env.SUPERA_ARTIFACT_SHOTS + '/artifacts-' + width + '.png' });
    }
    assert.equal(await dialog.locator('a, b, script, img').count(), 0);
    assert.doesNotMatch(await dialog.textContent(), /other-session|obsolete|Old link|hidden|preliminary|Quoted|Interrupted|Private|signature|dummy|\.env|TOKEN|fast/);
    assert.equal(await items.first().locator('pre').textContent(), url);
    assert.equal(await items.nth(1).locator('pre').textContent(), 'docs/release.md');
    await items.nth(2).locator('summary').click();
    assert.equal(await items.nth(2).locator('pre').textContent(), code);
    assert.ok(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth));
    for (const index of [0, 1, 2]) await items.nth(index).locator('.output-copy').click();
    assert.deepEqual(await page.evaluate(() => window.testCopies), [url, 'docs/release.md', code]);
    assert.equal(chatReads, reads);
    await items.first().locator('.output-locate').click();
    await dialog.waitFor({ state: 'detached' });
    const located = page.locator('#chat-history .output-located');
    assert.equal(await located.innerText(), latest);
    assert.ok(await located.evaluate(el => {
      const box = el.getBoundingClientRect();
      const pane = document.getElementById('chat-scroll').getBoundingClientRect();
      return box.top >= pane.top && box.bottom <= pane.bottom;
    }));
    assert.equal(await draft.inputValue(), 'Keep this draft');
    await open();
    await writes.first().locator('.output-copy').click();
    assert.equal(await page.evaluate(() => window.testCopies.at(-1)), 'coverage.html');
    await writes.first().locator('.output-locate').click();
    await dialog.waitFor({ state: 'detached' });
    await page.locator('#chat-history details.turn-details[open] .step-detail').waitFor();
    assert.equal(await draft.inputValue(), 'Keep this draft');
    await open();
    assert.equal(changeReads, 0);
    if (!narrow) {
      await dialog.locator('.output-workspace button').click();
      await page.locator('.changes-dialog .changes-file').waitFor();
      assert.equal(changeReads, 1);
      await page.keyboard.press('Escape');
      await page.locator('.changes-dialog').waitFor({ state: 'detached' });
      await open();
    }
    // Changing an existing address invalidates a copy even without replacing its node.
    await page.locator('#chat-history a.chat-link').nth(1).evaluate(link => { link.href = 'https://example.org/different'; });
    await items.first().locator('.output-copy').click();
    await dialog.waitFor({ state: 'detached' });
    assert.equal(await page.evaluate(() => window.testCopies.length), 4);
    await open();
    await page.locator('#chat-history').evaluate(el => el.replaceChildren());
    await dialog.waitFor({ state: 'detached' });
    if (narrow) await page.locator('#drawer-open').click();
    await page.locator('#open-settings').click();
    await page.locator('#extensions-tab').click();
    await page.locator('#extension-deliverables').click();
    await page.locator('.outputs-open').waitFor({ state: 'detached' });
    assert.deepEqual(errors, []);
  } catch (error) {
    console.error({ width, errors, chatReads, modal: await dialog.allTextContents() });
    throw error;
  }
}
