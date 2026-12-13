// Run after npm run gallery. No SuperA process, credentials or live sessions.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { createServer } from 'node:http';
import { chromium } from 'playwright-core';
import { films } from './book.mjs';

const server = createServer(async (req, res) => {
  const path = new URL(req.url, 'http://localhost').pathname.slice('/supera/'.length) || 'index.html';
  if (!/^([\w/-]+\.)?(html|gif|webp|png)$/.test(path)) return res.writeHead(404).end();
  try {
    const type = path.endsWith('.html') ? 'text/html' : 'image/' + path.split('.').at(-1);
    const bytes = await readFile('build/pages/' + path);
    res.writeHead(200, { 'Content-Type': type }).end(bytes);
  } catch { res.writeHead(404).end(); }
});
const browser = await chromium.launch({ channel: 'chrome', headless: true });
try {
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const site = 'http://127.0.0.1:' + server.address().port + '/supera/';
  for (const url of [site, pathToFileURL('index.html').href, pathToFileURL('build/SuperA-功能演示.html').href]) {
    const page = await browser.newPage({ viewport: { width: 1320, height: 870 }, acceptDownloads: true });
    page.setDefaultTimeout(6000);
    const errors = [];
    page.on('pageerror', err => errors.push(err.message));
    page.on('response', response => { if (!response.ok()) errors.push(response.url().slice(0, 100)); });
    await page.goto(url + '#38');
    assert.equal(await page.locator('#name').innerText(), films.find(f => f.id === 38).title);
    assert.equal(await page.locator('nav button').count(), films.length);
    await page.fill('#q', 'SSH');
    await page.press('#q', 'Enter');
    assert.equal(await page.locator('#name').innerText(), 'SSH 设备');
    await page.click('#steps button:nth-child(2)');
    await page.click('#zoom');
    await page.locator('dialog[open]').waitFor();
    await page.keyboard.press('Escape');
    await page.fill('#q', '');
    await page.click('#replay');
    if (url === site || url.includes('build/')) {
      const downloaded = page.waitForEvent('download');
      await page.click('#save');
      assert.ok((await readFile(await (await downloaded).path())).equals(await readFile('gif/21.gif')));
    }
    await page.setViewportSize({ width: 390, height: 844 });
    await page.click('#menu');
    await page.click('#show20');
    assert.equal(await page.locator('#name').innerText(), '产物');
    assert.ok(await page.evaluate(() => document.body.scrollWidth <= innerWidth));
    await page.setViewportSize({ width: 1320, height: 870 });
    let steps = 0;
    for (const film of films) {
      await page.evaluate(id => document.getElementById('show' + id).click(), film.id);
      await page.waitForFunction(() => document.getElementById('time').textContent.includes(' s'));
      assert.equal(await page.locator('#name').innerText(), film.title);
      steps += await page.evaluate(async () => {
        const screen = document.getElementById('screen');
        const check = async () => {
          await screen.decode();
          if (screen.naturalWidth !== 1200 || screen.naturalHeight !== 820) throw Error('Missing frame');
        };
        await check();
        const buttons = [...document.querySelectorAll('#steps button')];
        for (const button of buttons) {
          button.click();
          await check();
        }
        return buttons.length;
      });
    }
    assert.deepEqual(errors, []);
    console.log(url === site ? 'Pages' : 'Offline', films.length, 'GIFs and', steps, 'stills');
    await page.close();
  }
} finally {
  server.close();
  await browser.close();
}
