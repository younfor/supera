// An isolated PTY with a deliberately split TUI redraw. No CLI or workspace input.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { nativeFixture } from './native-fixture.mjs';

const { chromium } = createRequire(import.meta.url)('playwright-core');
const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--disable-background-networking'] });
try {
  await nativeFixture(async ({ shared, cwd, url }) => {
    const program = [
      'const out = process.stdout;',
      'let timer;',
      String.raw`const draw = () => out.write('\x1b[HREADY ' + out.rows + ' rows');`,
      String.raw`out.write('\x1b[?1049h');`,
      'draw();',
      'out.on("resize", () => {',
      '  clearTimeout(timer);',
      String.raw`  out.write('\x1b[2J\x1b[H');`,
      '  timer = setTimeout(draw, 110);',
      '});',
      'process.stdin.resume();',
    ].join('\n');
    const { address } = await shared.request('terminal.run', {
      argv: [process.execPath, '-e', program], cwd, no_notify: true, size: { cols: 80, rows: 24 },
      labels: { 'supera.owner': 'native', 'supera.harness': 'pi', 'supera.title': 'Resize fixture' },
    });
    const page = await browser.newPage({ viewport: { width: 1180, height: 800 }, reducedMotion: 'reduce' });
    page.setDefaultTimeout(5000);
    const errors = [], sizes = [];
    let connections = 0, inputs = 0;
    page.on('pageerror', error => errors.push(error.message));
    page.on('websocket', socket => {
      if (new URL(socket.url()).pathname !== '/terminal') return;
      connections++;
      socket.on('framesent', ({ payload }) => {
        if (typeof payload !== 'string') return void inputs++;
        const msg = JSON.parse(payload);
        if (msg.type === 'resize') sizes.push(msg.rows);
      });
    });
    try {
      await page.goto(url);
      await page.locator('.session-row[data-session-id="' + address + '"]').click();
      await page.locator('#terminal-tab').click();
      const live = page.locator('#terminal-surface .xterm-screen > .xterm-rows');
      await live.getByText(/^READY \d+ rows/).waitFor();
      const rows = await live.locator('> div').count();
      await live.getByText('READY ' + rows + ' rows').waitFor();
      const start = sizes.length;
      await page.evaluate(() => {
        const surface = document.querySelector('#terminal-surface');
        window.blankFrames = 0;
        function sample() {
          if (!surface.innerText.includes('READY')) window.blankFrames++;
          window.sampleFrame = requestAnimationFrame(sample);
        }
        sample();
      });
      let previous = rows;
      for (const expanded of [false, true]) {
        await page.locator('#route-fold').click();
        await page.waitForFunction(n => document.querySelector('.xterm-screen > .xterm-rows').childElementCount !== n, previous);
        const count = await live.locator('> div').count();
        assert.ok(expanded ? count === rows : count > rows);
        await live.getByText('READY ' + count + ' rows').waitFor();
        assert.equal(await page.locator('.terminal-fold-frame:visible').count(), 0);
        previous = count;
      }
      // Reverse mid-clear, when the live rows have no text to copy.
      await page.locator('#route-fold').click();
      await page.waitForFunction(() => {
        if (document.querySelector('.xterm-screen > .xterm-rows').textContent.trim()) return false;
        document.querySelector('#route-fold').click();
        return true;
      });
      await live.getByText('READY ' + rows + ' rows').waitFor();
      await page.locator('.terminal-fold-frame').waitFor({ state: 'detached' });
      const blanks = await page.evaluate(() => {
        cancelAnimationFrame(window.sampleFrame);
        return window.blankFrames;
      });
      console.log({ rows, resizeRows: sizes.slice(start), connections, inputs, blanks });
      assert.deepEqual(errors, []);
      assert.equal(connections, 1);
      assert.equal(inputs, 0);
      assert.equal(sizes.length, start + 4);
      assert.equal(sizes.at(-1), rows);
      assert.equal(blanks, 0, 'A clear-only terminal frame became visible');
    } finally {
      await page.close();
    }
  });
} finally {
  await browser.close();
}
