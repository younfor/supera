// Run with a local SUPERA_HC. --browser adds Chrome + Playwright to the
// same isolated exercise. Only temporary cat processes receive input.
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createRequire } from 'node:module';
import WebSocket from 'ws';
import { nativeFixture } from './native-fixture.mjs';

function stream(url, origin = url, path = '/local-terminal') {
  return new WebSocket('ws://' + new URL(url).host + path, { origin, handshakeTimeout: 2500 });
}

async function list(url) {
  const ws = stream(url);
  const [message] = await once(ws, 'message', { signal: AbortSignal.timeout(4500) });
  const event = JSON.parse(message.toString());
  assert.equal(event.type, 'list');
  return { ws, rows: event.rows };
}

async function connect(url, id) {
  const { ws, rows } = await list(url);
  assert.deepEqual(rows.map(row => row.id), [id]);
  const ready = Promise.withResolvers();
  ws.on('message', (data, binary) => {
    if (binary) {
      ws.send(JSON.stringify({ type: 'credit', bytes: data.length }));
      return;
    }
    const event = JSON.parse(data.toString());
    if (event.status === 'attached') ready.resolve();
    if (event.type === 'error') ready.reject(new Error(event.error));
  });
  ws.send(JSON.stringify({ type: 'attach', ticket: rows[0].ticket, cols: 84, rows: 23 }));
  await Promise.race([ready.promise, once(ws, 'close', { signal: AbortSignal.timeout(4500) })
    .then(() => { throw new Error('Closed before attach'); })]);
  return ws;
}

async function chrome(browser, url, id, language, verify) {
  const page = await browser.newPage({ reducedMotion: 'reduce', serviceWorkers: 'block' });
  page.setDefaultTimeout(5000);
  const errors = [], streams = [];
  page.on('pageerror', err => errors.push(err.message));
  page.on('websocket', ws => { if (ws.url().endsWith('/local-terminal')) streams.push(ws); });
  await page.route('**/*', route => route.request().url().startsWith(url + '/') ? route.continue() : route.abort());
  await page.addInitScript(language => localStorage.setItem('supera.language', language), language);
  await page.goto(url);
  const option = page.locator('#show-available-terminals');
  const dialog = page.locator('.available-dialog[open]');
  const click = selector => page.locator(selector).click();
  async function toggle(enabled) {
    await click('#open-settings');
    await click('#extensions-tab');
    const box = page.locator('#extension-available-terminals');
    assert.equal(await box.isChecked(), !enabled);
    await box.click();
    await option.waitFor({ state: enabled ? 'attached' : 'detached' });
    await click('#settings-close');
  }
  await toggle(true);
  assert.equal(streams.length, 0);
  await click('#workspace-tools');
  await option.click();
  const button = dialog.locator('.available-row button');
  await button.waitFor();
  const en = language === 'en';
  assert.equal(await dialog.locator('h2').innerText(), en ? 'Connect to terminal' : '连接已有终端');
  assert.deepEqual(await dialog.locator('.available-row small').allTextContents(), [id]);
  assert.equal(await dialog.locator('.xterm').count(), 0);
  assert.equal(streams.length, 1);
  await button.click();
  await dialog.getByText(en ? /Input goes to/ : /直接输入到终端/).waitFor();
  await dialog.locator('.xterm-helper-textarea:focus').waitFor({ state: 'attached' });
  const sample = 'screen-' + language;
  await page.keyboard.type(sample);
  await page.keyboard.press('Enter');
  await verify(sample);
  await dialog.getByRole('button', { name: en ? 'Disconnect' : '断开' }).click();
  await dialog.waitFor({ state: 'detached' });
  await toggle(false);
  assert.deepEqual(errors, []);
  await page.close();
}

let browser;
try {
  if (process.argv.includes('--browser')) {
    const { chromium } = createRequire(import.meta.url)('playwright-core');
    browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--disable-background-networking'] });
  }
  await nativeFixture(async ({ request, cwd, shared, url }) => {
    const run = fields => shared.request('terminal.run', {
      argv: ['/bin/cat'], cwd, no_notify: true, size: { cols: 80, rows: 24 }, ...fields,
    });
    const { address: id } = await run();
    await run({ parent: id });
    await run({ labels: { 'supera.test': 'reserved' } });
    const target = () => shared.request('terminal.get', { terminal: id });
    const verify = async sample => {
      for (let i = 0; i < 30; i++) {
        const { text } = await shared.request('terminal.read', { terminal: id, lines: 20 });
        if (text.includes(sample)) return;
        await new Promise(resolve => setTimeout(resolve, 40));
      }
      assert.fail('Input did not reach the selected terminal');
    };
    const settings = async (enabled, local = true) => {
      const res = await fetch(url + '/api/settings/extensions/available-terminals', {
        method: 'PATCH', headers: { Origin: url, 'Content-Type': 'application/json', ...(local && { 'X-SuperA-Local': '1' }) },
        body: JSON.stringify({ enabled }),
      });
      assert.equal(res.status, local ? 200 : 403);
    };
    assert.equal((await request('sessions')).extensions['available-terminals'], false);
    await assert.rejects(once(stream(url), 'open'), /403/);
    await settings(true, false);
    await settings(true);
    await assert.rejects(once(stream(url, 'http://localhost:1234'), 'open'), /403/);
    await assert.rejects(once(stream(url, url, '/local-terminal?sessionId=t1'), 'open'), /403/);
    const preview = await list(url);
    assert.deepEqual(preview.rows.map(row => row.id), [id]);
    assert.equal((await target()).cols, 80);
    // A task that was claimed while the list was visible cannot be attached.
    const mark = value => shared.request('terminal.label', { terminal: id, labels: { 'supera.test': value } });
    await mark('reserved');
    const end = once(preview.ws, 'close', { signal: AbortSignal.timeout(3000) });
    const frames = [];
    preview.ws.on('message', (bytes, binary) => frames.push(binary ? 'bytes' : JSON.parse(bytes).type));
    preview.ws.send(JSON.stringify({ type: 'attach', ticket: preview.rows[0].ticket, cols: 92, rows: 30 }));
    await end;
    assert.deepEqual(frames, ['error']);
    assert.equal((await target()).cols, 80);
    assert.deepEqual((await list(url)).rows, []);
    await mark('');
    const first = await connect(url, id);
    first.send(Buffer.from('test-first\r'));
    await verify('test-first');
    assert.equal((await target()).cols, 84);
    first.close();
    await once(first, 'close');
    const second = await connect(url, id);
    const closed = once(second, 'close', { signal: AbortSignal.timeout(4000) });
    const pending = await list(url);
    const expired = once(pending.ws, 'close', { signal: AbortSignal.timeout(4000) });
    await settings(false);
    await Promise.all([closed, expired]);
    await assert.rejects(once(stream(url), 'open'), /403/);
    if (browser) for (const language of ['zh-CN', 'en']) await chrome(browser, url, id, language, verify);
    const live = await target();
    assert.equal(live.state, 'live');
    assert.deepEqual(live.labels, {});
    assert.deepEqual((await request('sessions')).sessions, []);
    console.log('Verified isolated native selection, I/O, disconnect, revoke' + (browser ? ' and bilingual Chrome UI.' : '.'));
  });
} finally {
  await browser?.close();
}
