// Real Chrome frames against API fixtures. Checks the harness marks in the sidebar.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFile } from 'node:fs/promises';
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
const server = await serve();
let browser;
try {
  browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--disable-background-networking'] });
  const page = await browser.newPage({ viewport: { width: 1350, height: 820 }, serviceWorkers: 'block' });
  try { await check(page); }
  finally { await page.close(); }
  console.log('Harness marks passed in Chrome ' + browser.version());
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
  const now = Date.now();
  const sessions = ['claude', 'codex', 'antigravity', 'claude'].map((harness, index) => ({
    id: 't' + (index + 1), title: '会话 ' + (index + 1), harness, state: 'done', chat: true,
    cwd: '/demo/app', updatedAt: now - index * 1000, createdAt: now - 120000 - index,
  }));
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.routeWebSocket('**/*', socket => { errors.push('unexpected terminal'); socket.close(); });
  await page.route('**/*', async route => {
    const req = route.request();
    if (!req.url().startsWith(server.url)) { errors.push('unexpected origin'); return route.abort(); }
    const path = new URL(req.url()).pathname;
    if (path === '/') return route.fulfill({ contentType: 'text/html', body: html });
    if (!path.startsWith('/api/')) return route.continue();
    const ok = json => route.fulfill({ json });
    if (path === '/api/subscription') return ok({ expiresAt: now + 60000, groups: [] });
    if (path === '/api/sessions') return ok({
      sessions, defaultCwd: '/demo/app', router: { configured: true, provider: 'http', model: 'fixture' },
      harnesses: ['claude', 'codex', 'antigravity'].map(id => ({ id, label: id, available: true })),
    });
    if (path.endsWith('/chat')) return ok({ threadId: 'fixture', status: 'ready', messages: [], trace: [] });
    if (path.endsWith('/models')) return ok({ models: [] });
    if (path.endsWith('/model')) return ok({ model: 'fixture' });
    errors.push(path);
    return route.fulfill({ status: 404, json: {} });
  });

  await page.goto(server.url);
  const marks = page.locator('#sessions .row-harness, .session-row .row-harness');
  await marks.first().waitFor();
  assert.equal(await marks.count(), 4);
  const claude = marks.filter({ has: page.locator('[data-tool="claude"]') });
  for (const mark of await marks.all()) {
    const shape = await mark.locator('svg').evaluate(svg => {
      const path = svg.firstChild;
      const box = svg.getBBox();
      return { viewBox: svg.getAttribute('viewBox'), fill: getComputedStyle(path).fill, ink: getComputedStyle(svg).color,
        stroke: getComputedStyle(path).stroke,
        d: path.getAttribute('d').slice(0, 16), covered: Math.round(box.width / svg.viewBox.baseVal.width * 100) };
    });
    const tool = await mark.getAttribute('data-tool');
    if (tool === 'claude') {
      // The official logomark, filled like the Codex mark rather than a stroked asterisk.
      assert.equal(shape.viewBox, '0 0 248 248');
      assert.equal(shape.d, 'M52.4285 162.873');
      assert.equal(shape.fill, shape.ink, 'filled in the sidebar colour, not stroked');
      assert.equal(shape.stroke, "none");
      assert.ok(shape.covered > 85, 'the mark fills its box: ' + shape.covered);
    } else if (tool === 'codex') {
      assert.equal(shape.fill, shape.ink);
      assert.equal(shape.stroke, "none");
    }
  }
  const box = await marks.first().boundingBox();
  await page.screenshot({ path: process.env.HARNESS_MARKS_SHOT || '/tmp/harness-marks.png',
    clip: { x: 0, y: Math.max(0, box.y - 24), width: 420, height: 190 } });
  await page.evaluate(() => { document.documentElement.style.zoom = '4'; });
  await page.locator('.session-row .row-harness').first().screenshot({ path: process.env.HARNESS_MARKS_ZOOM_SHOT || '/tmp/harness-marks-zoom.png' });
  assert.deepEqual(errors, []);
}
