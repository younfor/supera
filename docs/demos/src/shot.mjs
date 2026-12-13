// Capture isolated pages against the repository's static benchmark server.
// The modules supply fictional data and intercept API, terminal and preview
// requests in Chrome. No application server or user workspace is needed.
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { chromium } from 'playwright-core';
import { serve } from '../../../bench/serve.mjs';
import { films } from './book.mjs';
import flows from './flows.mjs';
import projects from './projects.mjs';
import studio from './studio.mjs';
import mac from './mac.mjs';
import policy from './policy.mjs';

const groups = [
  [flows, [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 12, 45, 50]],
  [projects, [14, 15, 16, 17, 18, 20, 21, 22, 24, 40, 41, 42, 47, 48, 49]],
  [studio, [25, 32, 36, 37, 38, 51]],
  [mac, [29, 39, 43, 44, 46, 52]],
  [policy, [35]],
];

const scenes = new Map(groups.flatMap(([capture, ids]) => ids.map((id) => [id, capture])));
const requested = new Set(process.argv.slice(2).map(Number));
const selected = films.filter(({ id }) => !requested.size || requested.has(id));
if (requested.size && selected.length !== requested.size) throw Error('Unknown demo ID. See src/book.mjs.');

const root = new URL('../build/frames/', import.meta.url);

// Keep CSS-pixel coordinates alongside the high-resolution screenshot so the
// renderer can place the pointer on desktop, phone and window mockups alike.
async function record({ id, label }, env) {
  const capture = scenes.get(id);
  if (!capture) throw Error('No capture script for ' + label);
  const dir = new URL(label + '/', root);
  await mkdir(dir, { recursive: true });
  const steps = [];
  async function shot(page, caption, target = null, opts = {}) {
    if (typeof target === 'string') target = page.locator(target).first();
    if (target?.boundingBox) {
      await target.waitFor({ state: 'visible', timeout: 2600 });
      await target.scrollIntoViewIfNeeded({ timeout: 2200 });
    }
    await page.evaluate(() => document.fonts.ready.then(() => true));
    await page.waitForTimeout(opts.wait ?? 260);
    const box = target?.boundingBox ? await target.boundingBox() : target;
    const { width, height } = page.viewportSize();
    const pt = box ? { x: box.x + (box.width || 0) / 2, y: box.y + (box.height || 0) / 2 } : null;
    const file = String(steps.length).padStart(2, '0') + '.png';
    await writeFile(new URL(file, dir), await page.screenshot({ caret: 'hide', scale: 'device' }));
    steps.push({ label: caption, file, width, height, pt, ...opts });
  }
  await capture(id, { ...env, shot });
  if (steps.length < 2) throw Error('Incomplete scene ' + label);
  await writeFile(new URL('steps.json', dir), JSON.stringify(steps, null, 2));
}

const html = await readFile(new URL('../../../public/index.html', import.meta.url), 'utf8');
const browser = await chromium.launch({
  channel: 'chrome',
  headless: true,
  args: ['--disable-background-networking'],
});
let server;
try {
  server = await serve();
  for (const film of selected) {
    console.log('Capture', film.label, film.title);
    await record(film, { browser, server, html });
  }
} finally {
  await Promise.all([browser.close(), server?.close()]);
}
