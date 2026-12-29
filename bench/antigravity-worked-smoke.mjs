// Real Chrome frames. A synthetic Antigravity trajectory is projected with the real
// rich-turn parser, so no CLI, terminal or model is involved.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFile } from 'node:fs/promises';
import { serve } from './serve.mjs';
import { antigravityRichTurns } from '../src/native/rich-thread.mjs';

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
  console.log('Antigravity worked group passed in Chrome ' + browser.version());
} finally {
  await browser?.close();
  await server.close();
}

async function check(page) {
  page.setDefaultTimeout(6000);
  await page.addInitScript(() => {
    localStorage.setItem('supera.view', 'follow');
    localStorage.setItem('supera.language', 'zh-CN');
  });
  // A turn that thinks before every command: the shape that used to render as an
  // alternating list of Thought / Ran command rows.
  const rows = [{ step_index: 1, type: 'USER_INPUT', source: 'USER_EXPLICIT', created_at: '2026-12-26T15:00:00Z',
    content: '<USER_REQUEST>\n检查一下状态\n</USER_REQUEST>' }];
  const plans = ['先看 git status', '再读 app.mjs', '跑一遍测试', '最后看 diff'];
  plans.forEach((thinking, index) => {
    const clock = index + 2;
    rows.push({ step_index: clock * 2, type: 'PLANNER_RESPONSE', source: 'MODEL',
      created_at: `2026-12-26T15:00:0${clock * 2}Z`, thinking,
      tool_calls: [{ name: index % 2 ? 'read_file' : 'run_command', args: index % 2
        ? { Path: '"/repo/public/app.mjs"' }
        : { CommandLine: '"git status"', toolSummary: '"Check git status"' } }] });
    rows.push({ step_index: clock * 2 + 1, type: 'GENERIC', source: 'MODEL', exit_code: 0, content: 'On branch main' });
  });
  rows.push({ step_index: 12, type: 'PLANNER_RESPONSE', source: 'MODEL', created_at: '2026-12-26T15:00:09Z', content: '工作区干净。' });
  const richTurns = antigravityRichTurns(rows, { cwd: '/repo', isBusy: false });
  assert.equal(richTurns[0].items.filter(item => item.type === 'reasoning').length, 4);

  const now = Date.now();
  const target = { id: 't1', title: 'Worked group', harness: 'antigravity', state: 'done', chat: true,
    cwd: '/repo', updatedAt: now - 1000, createdAt: now - 60000 };
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.routeWebSocket('**/*', socket => socket.close());
  await page.route('**/*', async route => {
    const req = route.request();
    if (!req.url().startsWith(server.url)) { errors.push('unexpected origin'); return route.abort(); }
    const path = new URL(req.url()).pathname;
    if (path === '/') return route.fulfill({ contentType: 'text/html', body: html });
    if (!path.startsWith('/api/')) return route.continue();
    const ok = json => route.fulfill({ json });
    if (path === '/api/sessions') return ok({ sessions: [target], defaultCwd: target.cwd,
      harnesses: [{ id: 'antigravity', label: 'Antigravity CLI', available: true }],
      router: { configured: true, provider: 'http', model: 'fixture' } });
    if (path === '/api/subscription') return ok({ expiresAt: now + 60000, groups: [] });
    if (path === '/api/sessions/t1/chat') return ok({ threadId: 'fixture', status: 'ready', messages: [], richTurns,
      trace: [{ promptId: richTurns[0].userMessages[0].id, answerId: richTurns[0].finalMessage?.id,
        status: 'completed', steps: [], startedAt: now - 5000, durationMs: 5000, completedAt: now }] });
    if (path.endsWith('/models')) return ok({ models: [] });
    if (path.endsWith('/model')) return ok({ model: 'fixture' });
    errors.push(path);
    return route.fulfill({ status: 404, json: {} });
  });

  await page.goto(server.url);
  const turn = page.locator('#chat-history .cx-turn[data-style="antigravity"]').first();
  await turn.waitFor();
  const groups = turn.locator('.ag-progress-group');
  await turn.locator('.ag-progress-label').filter({ hasText: 'Worked for' }).waitFor();
  assert.equal(await groups.count(), 1, 'the whole turn is one row');
  assert.equal(await turn.locator('.ag-thought').count(), 0, 'no separate Thought rows');
  assert.equal(await groups.first().evaluate(node => node.open), false);
  await turn.screenshot({ path: process.env.AGY_WORKED_SHOT || '/tmp/agy-worked-collapsed.png' });

  await groups.first().locator('.ag-progress-summary').click();
  await groups.first().locator('.ag-step-row').first().waitFor();
  const stepKeys = await groups.first().locator('.ag-step-row').evaluateAll(nodes => nodes.map(node => node.dataset.agStepKey));
  assert.deepEqual(stepKeys.map(key => key.split(':')[0]),
    ['reasoning', 'command', 'reasoning', 'exp', 'reasoning', 'command', 'reasoning', 'exp']);
  await turn.screenshot({ path: process.env.AGY_WORKED_OPEN_SHOT || '/tmp/agy-worked-open.png' });
  assert.deepEqual(errors, []);
}
