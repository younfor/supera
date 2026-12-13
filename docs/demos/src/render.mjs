import { chromium } from 'playwright-core';
import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import { films } from './book.mjs';

import { createCanvas, loadImage, Path2D } from '@napi-rs/canvas';
import { spawn, execFileSync } from 'node:child_process';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = fileURLToPath(new URL('../', import.meta.url));
const build = path.join(root, 'build');
const outputDir = path.join(root, 'gif');
const args = process.argv.slice(2);
const replace = args.includes('--replace');
const requested = new Set(args.filter((arg) => arg !== '--replace').map(Number));
const selected = films.filter(({ id }) => !requested.size || requested.has(id));
if (requested.size && selected.length !== requested.size) throw Error('Unknown demo ID. See src/book.mjs.');
await fs.mkdir(outputDir, { recursive: true });
if (!replace) {
  const existing = new Set(await fs.readdir(outputDir));
  const conflict = selected.find(({ label }) => existing.has(label + '.gif'));
  if (conflict)
    throw Error('gif/' + conflict.label + '.gif already exists. Pass --replace to update existing demos.');
}

const ffmpeg = process.env.FFMPEG || 'ffmpeg';
execFileSync(ffmpeg, ['-version'], { stdio: 'ignore' });
const W = 1200,
  H = 820;
const logo = await fs.readFile(new URL('../../../public/supera-mark.png', import.meta.url), 'base64');
const escape = (s) => String(s).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
const browser = await chromium.launch({
  channel: 'chrome',
  headless: true,
  args: ['--disable-background-networking'],
});
const page = await browser.newPage({
  viewport: { width: W, height: H },
  locale: 'zh-CN',
  deviceScaleFactor: 1,
  serviceWorkers: 'block',
});
await page.route('**/*', (route) => route.abort());

const style = /* CSS */ `
  * {
    box-sizing: border-box;
  }
  body {
    margin: 0;
    overflow: hidden;
    background: #eeeae1;
    color: #222322;
    font:
      500 20px -apple-system,
      BlinkMacSystemFont,
      sans-serif;
    -webkit-font-smoothing: antialiased;
  }
  header {
    padding: 0 34px;
    height: 88px;
    display: flex;
    align-items: center;
    gap: 12px;
  }
  header img {
    width: 44px;
  }
  b {
    font-size: 27px;
    letter-spacing: -1.3px;
    font-weight: 690;
  }
  i {
    width: 1px;
    height: 23px;
    margin: 0 10px;
    background: #c9c6be;
  }
  h1 {
    font-weight: 620;
    font-size: 24px;
    margin: 0;
    letter-spacing: -0.6px;
  }
  header small {
    font-size: 14px;
    color: #6d695f;
    margin-left: 5px;
  }
  strong {
    margin-left: auto;
    font-weight: 530;
    font-size: 21px;
    letter-spacing: 0.2px;
    color: #282a2a;
  }
  span {
    display: flex;
    gap: 6px;
    align-items: center;
    margin-left: 7px;
  }
  em {
    background: #cac6bc;
    border-radius: 6px;
    width: 9px;
    height: 9px;
  }
  em.current {
    background: #dc8e00;
    width: 30px;
  }
  em.done {
    background: #6d6555;
  }
  main {
    position: absolute;
    overflow: hidden;
    border-radius: 17px;
    box-shadow:
      0 12px 21px #382b181a,
      0 3px 5px #2221,
      0 0 0 1px #17131312;
    background: #18191d;
  }
  main img {
    width: 100%;
    height: 100%;
    object-fit: fill;
    display: block;
  }
  aside {
    position: absolute;
    left: 90px;
    top: 213px;
    width: 485px;
  }
  aside label {
    color: #756548;
    letter-spacing: 2px;
    font-size: 15px;
  }
  aside h2 {
    font-size: 41px;
    line-height: 1.18;
    margin: 22px 0 45px;
    letter-spacing: -1.8px;
  }
  article {
    display: flex;
    align-items: center;
    gap: 20px;
    margin: 22px 0;
    font-size: 22px;
    color: #79766f;
  }
  article.active {
    color: #141516;
    font-weight: 630;
  }
  article u {
    flex: none;
    text-decoration: none;
    border-radius: 50%;
    width: 41px;
    height: 41px;
    display: grid;
    place-content: center;
    background: #e2dcd0;
    font: bold 18px Menlo;
  }
  article.active u {
    background: #ffbf29;
  }
`;
const ease = (t) => t * t * (3 - 2 * t);
async function prepare(item, steps) {
  const { label, title } = item,
    dir = path.join(build, 'frames', label);
  const stage = [],
    labels = [...new Set(steps.map((s) => s.label))];
  for (const [index, step] of steps.entries()) {
    const img = (await fs.readFile(dir + '/' + step.file)).toString('base64'),
      m = step.height > step.width;
    const scale = m
      ? Math.min(685 / step.height, 530 / step.width)
      : Math.min(1136 / step.width, 700 / step.height);
    const w = Math.round(step.width * scale),
      h = Math.round(step.height * scale);
    const x = m ? Math.round(833 - w / 2) : Math.round((W - w) / 2),
      y = Math.round(88 + (700 - h) / 2);
    const point = step.pt
      ? { x: Math.round(x + step.pt.x * scale), y: Math.round(y + step.pt.y * scale) }
      : null;
    const notes = m
      ? '<aside><label>配对设备　/　手机</label><h2>先读完，再决定</h2>' +
        steps
          .map(
            (s, j) =>
              '<article class="' +
              (index === j ? 'active' : '') +
              '"><u>' +
              (j + 1) +
              '</u>' +
              escape(s.label) +
              '</article>',
          )
          .join('') +
        '</aside>'
      : '';
    await page.setContent(
      '<!doctype html><html lang="zh-CN"><meta charset="utf-8"><style>' +
        style +
        '</style><body><header><img src="data:image/png;base64,' +
        logo +
        '"><b>SuperA</b><i></i><h1>' +
        escape(title) +
        '</h1>' +
        (item.mode === '界面演示' ? '' : '<small>· ' + escape(item.mode) + '</small>') +
        '<strong>' +
        escape(step.label) +
        '</strong><span>' +
        labels
          .map(
            (_, j) =>
              '<em class="' +
              (j < labels.indexOf(step.label) ? 'done' : j === labels.indexOf(step.label) ? 'current' : '') +
              '"></em>',
          )
          .join('') +
        '</span></header>' +
        notes +
        '<main style="left:' +
        x +
        'px;top:' +
        y +
        'px;width:' +
        w +
        'px;height:' +
        h +
        'px;' +
        (m ? 'border-radius:25px;box-shadow:0 0 0 7px #16171a,0 15px 24px #24160833' : '') +
        '"><img src="data:image/png;base64,' +
        img +
        '"></main>',
    );
    await page.evaluate(() => Promise.all(Array.from(document.images, (f) => f.decode())).then(() => true));
    const buf = await page.screenshot({ type: 'png' });
    stage.push({ image: await loadImage(buf), label: step.label, hold: step.hold, point });
  }
  return stage;
}
const drawArrow = new Path2D('M0 0 L1 25 Q1 27 2.5 25 L8 19 L13 30 L18 28 L13 17 L22 17 Q24 17 22 15 Z');
function arrow(c, x, y, pressure = 0, glow = 0) {
  c.save();
  c.translate(Math.round(x), Math.round(y));
  const ring = 17 + glow * 15;
  c.beginPath();
  c.arc(0, 0, ring, 0, Math.PI * 2);
  c.fillStyle = 'rgba(255,191,41,' + (0.17 + glow * 0.09) + ')';
  c.fill();
  c.strokeStyle = 'rgba(255,190,43,' + (0.93 - glow * 0.42) + ')';
  c.lineWidth = 2.7;
  c.stroke();
  c.scale(0.82 - pressure * 0.15, 0.82 - pressure * 0.15);
  c.rotate(-0.09);
  c.lineWidth = 3.5;
  c.lineJoin = 'round';
  c.strokeStyle = '#191b1e';
  c.fillStyle = '#fff';
  c.stroke(drawArrow);
  c.fill(drawArrow);
  c.restore();
}
// GIF delays are in hundredths of a second. Retiming the graphics control
// extensions preserves long reading pauses without encoding duplicate frames.
function changeDelays(bytes, delays) {
  let offset = 13 + (bytes[10] & 128 ? 3 * (2 << (bytes[10] & 7)) : 0),
    count = 0;
  while (offset < bytes.length) {
    const s = bytes[offset++];
    if (s === 0x3b) break;
    if (s === 0x21) {
      const kind = bytes[offset++];
      if (kind === 0xf9) {
        bytes.writeUInt16LE(delays[count++], offset + 2);
      }
    } else if (s === 0x2c) {
      const flag = bytes[offset + 8];
      offset += 9;
      if (flag & 128) offset += 3 * (2 << (flag & 7));
      offset++;
    } else throw Error('Unknown GIF block at ' + offset);
    while (bytes[offset]) offset += 1 + bytes[offset];
    offset++;
  }
  if (count !== delays.length) throw Error(count + ' frames for ' + delays.length);
  return bytes;
}
async function encode(item, stage) {
  const { id, label } = item,
    folder = path.join(build, 'stills', label);
  await fs.mkdir(folder, { recursive: true });
  const c = createCanvas(W, H),
    ctx = c.getContext('2d'),
    delays = [];
  const output = path.join(build, label + '.gif');
  const args = [
    '-v',
    'error',
    '-y',
    '-f',
    'rawvideo',
    '-pixel_format',
    'rgba',
    '-s',
    W + 'x' + H,
    '-r',
    '20',
    '-i',
    '-',
    '-filter_complex',
    'split[m][g];[g]palettegen=max_colors=256:stats_mode=full[p];[m][p]paletteuse=dither=none:diff_mode=rectangle',
    '-loop',
    '0',
    output,
  ];
  const ff = spawn(ffmpeg, args, { stdio: ['pipe', 'ignore', 'inherit'] });
  const closed = once(ff, 'close');
  // Stream one RGBA frame at a time to bound memory even on long scenes.
  async function frame(dur) {
    delays.push(dur);
    if (!ff.stdin.write(Buffer.from(c.data()))) await once(ff.stdin, 'drain');
  }
  const start = [],
    labels = [];
  try {
    let last = { x: 615, y: 514 };
    for (const [j, s] of stage.entries()) {
      const final = j === stage.length - 1;
      const fresh = labels.at(-1) !== s.label;
      if (fresh) {
        labels.push(s.label);
        start.push(delays.reduce((a, b) => a + b, 0));
      }
      const draw = () => {
        ctx.drawImage(s.image, 0, 0);
      };
      draw();
      if (s.point) arrow(ctx, s.point.x, s.point.y);
      // Pick a stable still for each caption, including the midpoint of the routing flight.
      if (fresh || !s.hold || (id === 45 && s.hold === 5 && j === stage.length - 10))
        await fs.writeFile(folder + '/' + (labels.length - 1) + '.webp', c.toBuffer('image/webp', 91));
      if (s.hold) {
        await frame(s.hold);
        continue;
      }
      if (!s.point) {
        if (id === 35) {
          // Move the request indicator across the access diagram.
          for (let q = 0; q <= 15; q++) {
            draw();
            let k = ease(q / 15);
            ctx.fillStyle = '#ffbd48';
            ctx.beginPath();
            ctx.arc(373 + k * 374, 345, 6, 0, 2 * Math.PI);
            ctx.fill();
            await frame(q === 0 ? 26 : 5);
          }
          draw();
          await frame(170);
        } else {
          await frame(final ? 243 : 175);
        }
        continue;
      }
      const { x, y } = s.point,
        dist = Math.hypot(last.x - x, last.y - y);
      const n = Math.min(13, Math.max(6, Math.round(dist / 55)));
      for (let i = 0; i <= n; i++) {
        const t = ease(i / n);
        draw();
        arrow(
          ctx,
          last.x + (x - last.x) * t,
          last.y + (y - last.y) * t - Math.sin(Math.PI * t) * Math.min(35, dist / 10),
        );
        await frame(i === 0 ? 24 : i === n ? (final ? 202 : Math.max(62, s.label.length * 5)) : 5);
      }
      if (!final) {
        for (const q of [0.12, 0.3, 0.54, 0.8, 1]) {
          draw();
          arrow(ctx, x, y, Math.sin(Math.PI * q), q);
          await frame(5);
        }
      }
      last = { x, y };
    }
  } finally {
    ff.stdin.end();
  }
  if ((await closed)[0] !== 0) throw Error('ffmpeg failed');
  const gif = changeDelays(await fs.readFile(output), delays);
  const dst = path.join(outputDir, label + '.gif');
  await fs.writeFile(dst, gif, { flag: replace ? 'w' : 'wx' });
  const meta = {
    ...item,
    steps: labels,
    start,
    duration: delays.reduce((a, b) => a + b, 0),
    frames: delays.length,
    bytes: gif.length,
    sha256: createHash('sha256').update(gif).digest('hex'),
  };
  await fs.writeFile(path.join(build, label + '.json'), JSON.stringify(meta, null, 2));
}
try {
  for (const f of selected) {
    console.log('Render', f.label, f.title);
    const steps = JSON.parse(await fs.readFile(path.join(build, 'frames', f.label, 'steps.json'), 'utf8'));
    if (steps.length < 2) throw Error('Incomplete capture for ' + f.label);
    await encode(f, await prepare(f, steps));
  }
} finally {
  await browser.close();
}
