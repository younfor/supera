// Exercise the real pairing page, bridge and browser UI against synthetic
// HTTP data on loopback. No native service, command, account or SSH connection.
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { setTimeout as delay } from 'node:timers/promises';
import { startLan } from '../mac/lan.mjs';
import { serve } from './serve.mjs';

const engines = createRequire(import.meta.url)('playwright-core');
const engine = process.env.PHONE_ENGINE || 'chromium';
const html = await readFile(new URL('../public/index.html', import.meta.url), 'utf8');
const command = 'Example only • ' + 'x'.repeat(156) + '\n' + '示例数据\n'.repeat(18) + 'end';
const title = 'Example';
const requestPath = '/api/sessions/t1/extensions/approvals';
const session = {
  id: 't1', updatedAt: Date.now(), createdAt: Date.now() - 9000, cwd: '/example/' + 'a'.repeat(96),
  title, category: 'Project', chat: true, harness: 'codex', state: 'blocked', revision: 'fixture',
};
const messages = [{ id: 'prompt', role: 'user', text: 'Fixture' }];
const chat = { threadId: 'demo', status: 'approval', messages, timeline: [
  { id: 'turn', startedAt: session.createdAt, status: 'inProgress', messages },
] };
const approval = { token: 'a'.repeat(64), command, reason: 'This is a synthetic request.',
  cwd: session.cwd, decisions: ['cancel', 'decline', 'accept'] };
const assets = await serve();
const actions = [], errors = [];
let browser, bridge, site, unsupported, relay;
const upstream = createServer(async (req, res) => {
  const path = req.url.split('?')[0];
  const json = (value, code = 200) => res.writeHead(code, { 'Content-Type': 'application/json' }).end(JSON.stringify(value));
  if (req.method === 'POST' && path === requestPath) {
    if (req.headers.origin !== site || req.headers.cookie) errors.push('Unexpected forwarding');
    let body = '';
    for await (const chunk of req) body += chunk;
    const data = JSON.parse(body);
    actions.push(data);
    if (data.action === 'inspect') return json({ approval: unsupported ? null : approval });
    return json({ error: 'Stale request' }, 409);
  }
  if (req.method === 'GET') {
    if (path === '/api/sessions') return json({
      sessions: [session], harnesses: [{ id: 'codex', label: 'Codex', available: true }],
      router: { configured: false }, extensions: { approvals: true },
    });
    if (path === '/api/sessions/t1/chat') return json(chat);
    if (path === '/api/sessions/t1/model') return json({ model: 'demo' });
    if (path === '/') {
      const sshMarker = '<script type="application/json" src="/_phone.mjs" data-supera-ssh="fixture"></script>';
      return res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' })
        .end(req.url === '/?ssh' ? html.replace('</head>', sshMarker + '</head>') : html);
    }
    if (!path.startsWith('/api/')) {
      // Keep the optional renderer behind the first inspection even on slow CI.
      if (path === '/extensions/relay.mjs' && relay) {
        await relay.promise;
        await delay(260);
      }
      const result = await fetch(assets.url + path.slice(1));
      return res.writeHead(result.status, { 'Content-Type': result.headers.get('content-type') || 'text/plain' })
        .end(Buffer.from(await result.arrayBuffer()));
    }
  }
  errors.push(req.method + ' ' + path);
  json({}, 404);
});

async function check(width, en, source) {
  actions.length = 0;
  unsupported = false;
  approval.command = command;
  approval.token = 'a'.repeat(64);
  const paired = source === 'phone';
  relay = en && paired ? Promise.withResolvers() : null;
  chat.timeline[0].messages = relay ? [...messages, {
    role: 'user', id: 'relayed', text: '<hc from="t2">Example message</hc>',
  }] : messages;
  if (paired) bridge = await startLan({ origin: site, address: '127.0.0.1' }, ip => peer => peer === ip);
  const page = await browser.newPage({
    viewport: { width, height: 750 }, isMobile: true, hasTouch: true, reducedMotion: 'reduce', serviceWorkers: 'block',
  });
  page.on('pageerror', error => errors.push(error.message));
  page.setDefaultTimeout(6500);
  await page.addInitScript(({ en, paired }) => {
    localStorage.setItem('supera.language', en ? 'en' : 'zh-CN');
    localStorage.setItem('supera.view', en ? 'inbox' : 'follow');
    if (!paired) localStorage.setItem('supera.extension.phone-approvals', 'on');
  }, { en, paired });
  await page.goto(paired ? bridge.url : site + (source === 'ssh' ? '/?ssh' : '/'), { waitUntil: 'domcontentloaded' });
  const toggle = page.locator('#extension-phone-approvals');
  const card = page.locator('.approval-slot .command-card');
  const badge = card.locator('.phone-command-location');
  await card.waitFor();
  assert.equal(await badge.count(), 0);
  if (!paired) {
    assert.equal(await toggle.count(), 0);
    await page.close();
    return;
  }
  assert.ok(bridge.paired());
  assert.equal(await toggle.isChecked(), false);
  const original = await card.getAttribute('aria-label');
  const flip = () => toggle.evaluate(el => el.click());
  const verifyLayout = async () => {
    await badge.waitFor();
    await read.waitFor();
    assert.equal(await badge.innerText(), en ? 'Runs on paired computer' : '在配对电脑上执行');
    assert.match(await card.getAttribute('aria-label'), /paired computer|配对电脑/);
    await page.waitForFunction(() => document.querySelector('.command-choices button')?.getBoundingClientRect().height >= 44);
    assert.equal(await card.locator('pre').textContent(), command);
    assert.equal(await card.locator('.command-path span').textContent(), session.cwd);
    assert.ok(await card.evaluate(el => [el, el.querySelector('pre'), ...el.querySelectorAll('button')].every(node =>
      node.scrollWidth <= node.clientWidth && (node.tagName !== 'BUTTON' || node.offsetHeight >= 44))));
    assert.ok(await card.locator('pre').evaluate(el => { el.scrollTop = el.scrollHeight; return el.scrollTop > 0; }));
  };
  const read = card.locator('.phone-command-read');
  const dialog = page.locator('.phone-command-reader');
  const checkReader = async () => {
    await read.tap();
    await dialog.waitFor();
    assert.equal(await dialog.locator('pre').textContent(), command);
    assert.equal(await dialog.locator('span').textContent(), session.cwd);
    assert.equal(await dialog.locator('p').textContent(), approval.reason);
    assert.equal(await dialog.locator('button').count(), 1);
    assert.ok(await dialog.locator('div').evaluate(el => el.scrollWidth <= el.clientWidth));
  };
  const initial = actions.length;
  assert.equal(initial, 1);
  await flip();
  await verifyLayout();
  await checkReader();
  if (relay) {
    const originalCard = await card.elementHandle();
    const relayed = page.locator('#hub-thread .relay-card');
    assert.equal(await relayed.count(), 0);
    relay.resolve();
    await relayed.waitFor({ state: 'attached' });
    await page.locator('#hub-log .relay-card').waitFor({ state: 'attached' });
    assert.equal(actions.length, initial, 'Loading message cards must not inspect the same approval again');
    assert.ok(await originalCard.evaluate(el => el.isConnected), 'Approval card replaced during review');
    assert.ok(await dialog.isVisible());
  }
  if (process.env.PHONE_SHOTS) {
    await page.screenshot({ path: process.env.PHONE_SHOTS + '/reader-' + width + '.png' });
  }
  await page.keyboard.press('Escape');
  await dialog.waitFor({ state: 'detached' });
  if (process.env.PHONE_SHOTS) {
    await card.screenshot({ path: process.env.PHONE_SHOTS + '/approval-' + width + '.png' });
    await page.screenshot({ path: process.env.PHONE_SHOTS + '/screen-' + width + '.png' });
  }
  await checkReader();
  await flip();
  await dialog.waitFor({ state: 'detached' });
  await badge.waitFor({ state: 'detached' });
  assert.equal(await card.getAttribute('aria-label'), original);
  assert.equal(await page.locator('link[href="/extensions/phone-approvals.css"]').count(), 0);
  await flip();
  await verifyLayout();
  assert.equal(actions.length, initial);
  await checkReader();
  if (en) {
    // Simulate the detail view going away while the reader is up.
    await page.locator('#hub-side-close').evaluate(button => button.click());
    await dialog.waitFor({ state: 'detached' });
    await page.locator('#hub-log .command-card').waitFor();
  } else {
    // The computer handled this request. Losing the card also clears the reader.
    chat.status = 'ready';
    await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
    await dialog.waitFor({ state: 'detached' });
    assert.equal(await card.count(), 0);
    chat.status = 'approval';
    await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
    await read.waitFor();
  }
  approval.command = 'Short';
  await card.locator('.command-choices button').first().tap();
  await card.locator('pre').filter({ hasText: 'Short' }).waitFor();
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  assert.equal(await read.isVisible(), false);
  approval.command = command;
  unsupported = true;
  await card.locator('.command-choices button').first().tap();
  const fallback = page.locator('.approval-fallback').first();
  await fallback.locator('button').nth(1).waitFor();
  assert.equal(await card.count(), 0);
  unsupported = false;
  await fallback.locator('button').first().tap();
  await verifyLayout();
  await checkReader();
  await dialog.locator('button').tap();
  await dialog.waitFor({ state: 'detached' });
  assert.ok(actions.every(row => row.action === 'inspect'));
  // A synthetic stale response exercises the one-shot guard. No process
  // receives the decision, even if an assertion fails midway.
  await card.locator('.primary').tap();
  await fallback.locator('button').nth(1).waitFor();
  await fallback.locator('button').first().tap();
  await fallback.locator('button').nth(1).waitFor();
  assert.equal(await card.count(), 0);
  assert.deepEqual(actions.filter(row => row.action !== 'inspect'), [
    { action: 'decide', token: approval.token, revision: session.revision, decision: 'accept' },
  ]);
  approval.token = 'b'.repeat(64);
  await fallback.locator('button').first().tap();
  await checkReader();
  await bridge.close();
  await page.locator('#phone-curtain[open]').waitFor();
  await dialog.waitFor({ state: 'detached' });
  assert.equal(actions.filter(row => row.action === 'decide').length, 1);
  await page.close();
}

try {
  upstream.listen(0, '127.0.0.1');
  await once(upstream, 'listening');
  site = 'http://127.0.0.1:' + upstream.address().port;
  browser = await engines[engine].launch({ headless: true,
    ...(engine === 'chromium' && { channel: 'chrome', args: ['--disable-background-networking'] }),
    executablePath: process.env.PHONE_BROWSER });
  await check(390, false, 'phone');
  await check(320, true, 'phone');
  await check(390, false, 'local');
  await check(390, false, 'ssh');
  assert.deepEqual(errors, []);
  console.log('Paired approval cards passed in ' + engine + ' ' + browser.version());
} finally {
  relay?.resolve();
  await browser?.close();
  await bridge?.close();
  upstream.closeAllConnections();
  upstream.close();
  await assets.close();
}
