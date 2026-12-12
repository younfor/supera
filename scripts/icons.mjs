// After changing supera.svg, run `node scripts/icons.mjs` with librsvg installed.
// Commit the results so building or running SuperA needs no extra graphics tools.
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';

const source = readFileSync(new URL('supera.svg', import.meta.url), 'utf8');
const asset = name => new URL('../public/' + name, import.meta.url);
const wing = source.match(/<path id="wing" [^>]+\/>/)[0].replace(' id="wing"', '');
const trails = source.match(/<g id="trails">([\s\S]+?)<\/g>/)[1].trim();
const smallTrails = source.match(/<g id="small-trails">([\s\S]+?)<\/g>/)[1].trim();

function icon(file, size, { inset = 0, radius = 0, small = false } = {}) {
  const width = 1254 - 2 * inset;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1254 1254">
    <g transform="translate(${inset} ${inset}) scale(${width / 1254})">
      <rect width="1254" height="1254" rx="${radius}" fill="white"/>
      ${wing}
      ${small ? smallTrails : trails}
    </g>
  </svg>`;
  const png = execFileSync('rsvg-convert', ['--width', String(size), '--height', String(size)], { input: svg });
  writeFileSync(asset(file), png);
}

// Apple touch icons are masked by the OS. The Dock needs a transparent gutter.
icon('icon-180.png', 180);
icon('icon-192.png', 192, { radius: 284 });
icon('icon-512.png', 512, { inset: 110, radius: 284 });
icon('supera-mark.png', 144, { inset: 55, radius: 284, small: true });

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
