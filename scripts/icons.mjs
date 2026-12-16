// After changing supera.svg, run `node scripts/icons.mjs` with librsvg installed.
// Commit the results so building or running SuperA needs no extra graphics tools.
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';

const source = readFileSync(new URL('supera.svg', import.meta.url), 'utf8');
const asset = name => new URL('../public/' + name, import.meta.url);
const wing = source.match(/<path id="wing" [^>]+\/>/)[0].replace(' id="wing"', '');
const trails = source.match(/<g id="trails">([\s\S]+?)<\/g>/)[1].trim();
const smallTrails = source.match(/<g id="small-trails">([\s\S]+?)<\/g>/)[1].trim();

function raster(svg, size) {
  return execFileSync('rsvg-convert', ['--width', String(size), '--height', String(size)], { input: svg });
}

function icon(file, size, { inset = 0, radius = 0, small = false } = {}) {
  const width = 1254 - 2 * inset;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1254 1254">
    <g transform="translate(${inset} ${inset}) scale(${width / 1254})">
      <rect width="1254" height="1254" rx="${radius}" fill="white"/>
      ${wing}
      ${small ? smallTrails : trails}
    </g>
  </svg>`;
  writeFileSync(asset(file), raster(svg, size));
}

// Apple touch icons are masked by the OS. The Dock needs a transparent gutter.
icon('icon-180.png', 180);
icon('icon-192.png', 192, { radius: 284 });
icon('icon-512.png', 512, { inset: 110, radius: 284 });
icon('supera-mark.png', 144, { inset: 55, radius: 284, small: true });

// Give the Dock its own finish without changing the flat in-app mark or
// mobile assets. Use the wider gaps and omit soft shadows at 16 and 32 px.
function dockIcon(file, size, small = false) {
  const inset = small ? 55 : 110;
  const colors = ['wing', 'upper', 'middle', 'lower'];
  const bird = (wing + (small ? smallTrails : trails)).replace(/fill="[^"]+"/g, () => `fill="url(#${colors.shift()})"`);
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="0 0 1254 1254">
    <defs>
      <linearGradient id="rim" x2="0" y2="1">
        <stop stop-color="#ffffff"/><stop offset="1" stop-color="#ffe3bc"/>
      </linearGradient>
      <linearGradient id="ivory" x2=".25" y2="1">
        <stop stop-color="#fffdf9"/><stop offset="1" stop-color="#fff0db"/>
      </linearGradient>
      <linearGradient id="wing" x1=".45" y1=".1" x2=".34" y2="1">
        <stop stop-color="#ffbe00"/><stop offset=".44" stop-color="#ff8900"/>
        <stop offset=".78" stop-color="#ef5900"/><stop offset="1" stop-color="#c63900"/>
      </linearGradient>
      <linearGradient id="upper" x2=".9" y2=".6">
        <stop stop-color="#ff8a00"/><stop offset="1" stop-color="#ee4b00"/>
      </linearGradient>
      <linearGradient id="middle" x2=".85" y2=".55">
        <stop stop-color="#ff6600"/><stop offset="1" stop-color="#d93700"/>
      </linearGradient>
      <linearGradient id="lower" x2=".35" y2="1">
        <stop stop-color="#ed5000"/><stop offset="1" stop-color="#b93000"/>
      </linearGradient>
      <g id="bird">${bird}</g>
      <filter id="shade" color-interpolation-filters="sRGB">
        <feGaussianBlur stdDeviation="14"/>
      </filter>
    </defs>
    <g transform="translate(${inset} ${inset}) scale(${1 - 2 * inset / 1254})">
      <rect width="1254" height="1254" rx="284" fill="url(#rim)"/>
      <rect x="10" y="17" width="1234" height="1217" rx="274" fill="url(#ivory)"/>
      ${small ? '' : '<use xlink:href="#bird" y="23" filter="url(#shade)" opacity=".2"/>'}
      <use xlink:href="#bird"/>
    </g>
  </svg>`;
  writeFileSync(new URL('../mac/' + file, import.meta.url), raster(svg, size));
}
dockIcon('icon-1024.png', 1024);
dockIcon('icon-small.png', 128, true);

// The sidebar and empty view share the same transparent, inline mark.
const index = asset('index.html');
const html = readFileSync(index, 'utf8');
const mark = /<symbol id="route-bird"[^>]*>[\s\S]*?<\/symbol>/;
if (!mark.test(html)) throw new Error('Missing SuperA symbol');
const inline = [wing, ...smallTrails.split(/\n\s*/)].join('\n            ');
writeFileSync(index, html.replace(mark, `<symbol id="route-bird" viewBox="100 161 1054 894" stroke="none">
            ${inline}
          </symbol>`));

// Keep the README artwork in sync with the small, transparent app mark.
for (const theme of ['light', 'dark']) {
  const banner = new URL('../docs/brand/banner-' + theme + '.svg', import.meta.url);
  const svg = readFileSync(banner, 'utf8');
  const slot = /(<g id="route-bird"[^>]*>)[\s\S]*?<\/g>/;
  if (!slot.test(svg)) throw new Error('Missing banner symbol');
  const paths = [wing, ...smallTrails.split(/\n\s*/)].join('\n    ');
  writeFileSync(banner, svg.replace(slot, '$1\n    ' + paths + '\n  </g>'));
}
