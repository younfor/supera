// Only fixture data. Block external requests and never open a terminal or model.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { serve } from './serve.mjs';

const { chromium } = createRequire(import.meta.url)('playwright-core');
const html = await readFile(new URL('../public/index.html', import.meta.url), 'utf8');
const server = await serve();
const browser = await chromium.launch({ channel: 'chrome', headless: true });
const summary = {
  version: 1,
  days: Array.from({ length: 7 }, (_, i) => ({
    date: '2026-06-0' + (i+1),
    sources: [{ name: 'Workbench', count: [320,720,240,580,370,610,510][i] }, { name: 'Assistant', count: 185 }],
    operations: [{ name: 'file.read', source: 'Workbench', count: 38, fields: ['path'] },
      ...(i === 6 ? [{ name: 'geo.find', source: 'Assistant', count: 123, fields: ['area'] }] : [])],
    samples: i === 6 ? [{ operation: 'geo.find', fields: ['area'], input: '<img src=x>', output: 'demo' }] : [],
  })),
  results: ['Agent A', 'Agent B'].flatMap((model,i) => ['Lookup', 'Multi-step', 'Clarify'].map((category,j) =>
    ({ suite: 'Offline', model, category, correct: 10-i-j, total: 10 }))),
};

async function check(lang) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce', serviceWorkers: 'block' });
  page.setDefaultTimeout(5000);
  const errors = [], writes = [], requests = [];
  let mode = 'summary';
  const item = { id: 't1', title: 'Demo', state: 'done', chat: true, harness: 'codex', cwd: '/demo', createdAt: 7, updatedAt: Date.now() };
  await page.addInitScript(locale => localStorage.setItem('supera.language', locale), lang);
  page.on('pageerror', e => errors.push(e.message));
  await page.routeWebSocket('**/*', socket => socket.close());
  await page.route('**/*', async route => {
    const req = route.request(), path = new URL(req.url()).pathname;
    if (!req.url().startsWith(server.url)) return route.abort();
    if (path === '/') return route.fulfill({ contentType: 'text/html', body: html });
    if (!path.startsWith('/api/')) return route.continue();
    if (req.method() !== 'GET') writes.push(path);
    const ok = json => route.fulfill({ json });
    if (path === '/api/sessions') return ok({
      sessions: [item], harnesses: [{ id: 'codex', label: 'Codex', available: true }],
      router: { configured: true, provider: 'magpie', model: 'demo', alternatives: [] },
      extensions: { subtasks: false, approvals: false, permissions: false, changes: false },
    });
    if (path.endsWith('/chat')) return ok({ threadId: 'fixture', messages: [], timeline: [], status: 'ready' });
    if (path === '/api/personal-model') {
      requests.push(req.headers()['x-supera-local']);
      if (mode === 'error') return route.fulfill({ status: 422, json: { error: 'invalid' } });
      return ok({ summary: mode === 'missing' ? null : summary });
    }
    return ok({});
  });
  const click = selector => page.locator(selector).click();
  const root = page.locator('#personal-model');
  const open = '#open-personal-model';
  const draft = page.locator('#route-draft');
  try {
    await page.goto(server.url);
    await click('.session-row[data-session-id="t1"]');
    await draft.fill('keep this');
    await click('#terminal-tab');
    assert.equal(requests.length, 0);
    const before = writes.length;
    await click(open);
    await root.locator('.pm-facts').waitFor();
    assert.deepEqual(requests, ['1']);
    assert.equal(await root.locator('h2').innerText(), lang === 'en' ? 'Personal model' : '私有模型');
    assert.equal(await page.locator(open + ' + #open-settings').count(), 1);
    assert.equal(await page.locator('.main-area').evaluate(node => node.inert), true);
    assert.deepEqual(await root.locator('.pm-facts strong').allTextContents(), ['695','2','1','1']);
    if (process.env.SUPERA_CAPTURE) await page.screenshot({ path: 'personal-' + lang + '.png' });
    await root.locator('.pm-col').first().click();
    assert.equal(await root.locator('.pm-facts strong').nth(2).innerText(), '—');
    await root.locator('.pm-top select').selectOption('6');
    await root.locator('.pm-card select').last().selectOption('1');
    assert.match(await root.innerText(), /9 \/ 10/);
    await click('.pm-compare');
    assert.equal(await root.locator('.pm-table td').count(), 6);
    assert.equal(await root.locator('.pm-table td').first().innerText().then(s => s.startsWith('100%')), true);
    await click('.pm-compare');
    await root.locator('button[aria-pressed=false]:not(.pm-col)').click();
    assert.equal(await root.locator('.pm-operation').count(), 1);
    await root.locator('input').fill('area');
    await click('.pm-operation > summary');
    await click('.pm-operation .pm-sample summary');
    assert.equal(await root.locator('img').count(), 0);
    assert.equal(await root.locator('pre').first().innerText(), '<img src=x>');
    await page.setViewportSize({ width: 380, height: 750 });
    assert.ok(await root.evaluate(node => node.scrollWidth <= node.clientWidth));
    await page.setViewportSize({ width: 1280, height: 800 });
    await root.focus();
    await page.keyboard.press('Escape');
    await root.waitFor({ state: 'hidden' });
    assert.equal(await page.locator('#terminal-tab').getAttribute('aria-selected'), 'true');
    assert.equal(await draft.inputValue(), 'keep this');
    mode = 'missing';
    await click(open);
    await root.locator('.pm-empty').waitFor();
    mode = 'error';
    await click('.pm-top button:not(.pm-close)');
    await root.locator('.pm-warning').waitFor();
    await click('.session-row[data-session-id="t1"]');
    await root.waitFor({ state: 'hidden' });
    assert.equal(await draft.inputValue(), 'keep this');
    assert.deepEqual(writes.slice(before), []);
    assert.deepEqual(errors, []);
  } finally {
    if (errors.length) console.error(errors);
    await page.close();
  }
}
try {
  for (const lang of ['zh-CN', 'en']) await check(lang);
  console.log('Personal model navigation, filters, examples, scores, fallback and session restoration passed');
} finally {
  await browser.close();
  await server.close();
}
