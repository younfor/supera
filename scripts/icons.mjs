// After changing supera.svg or the Dock artwork, run `node scripts/icons.mjs` with librsvg installed.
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

// The Dock bird has a folded wing. The lower tail flows into the body.
// Open the gaps between the plumes and omit the shadow at 16 and 32 px.
function dockIcon(file, size, small = false) {
  const gutter = small ? 19 : 43;
  const width = 400 + 2 * gutter;
  const tail = small
    ? `C168 289 119 320 67 353 C118 295 177 274 226 253
       C157 268 103 269 30 304 C91 239 156 267 230 231
       C172 250 92 236 27 244 C101 201 179 249 248 220`
    : `C169 287 121 312 68 340 C118 289 178 269 226 255
       C159 268 102 277 40 306 C103 247 172 258 232 235
       C179 254 102 242 33 252 C111 206 178 251 248 220`;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="-${gutter} -${gutter} ${width} ${width}">
    <defs>
      <linearGradient id="rim" x2="0" y2="1">
        <stop stop-color="#ffffff"/><stop offset="1" stop-color="#ffe3bc"/>
      </linearGradient>
      <linearGradient id="ivory" x2=".25" y2="1">
        <stop stop-color="#fffdf9"/><stop offset="1" stop-color="#fff0db"/>
      </linearGradient>
      <linearGradient id="wing" x1=".45" y1=".02" x2=".4" y2=".94">
        <stop stop-color="#ffb900"/><stop offset=".4" stop-color="#ff8800"/>
        <stop offset=".7" stop-color="#f45600"/><stop offset="1" stop-color="#dc4000"/>
      </linearGradient>
      <linearGradient id="fold" x1=".04" y1=".13" x2=".85" y2=".85">
        <stop stop-color="#dc4a00"/><stop offset=".48" stop-color="#ff7400"/>
        <stop offset="1" stop-color="#ff9200"/>
      </linearGradient>
      <g id="bird">
        <path fill="url(#fold)" d="M59 159 C59 194 115 215 190 224
          C102 196 94 144 124 145 C97 127 65 132 59 159Z"/>
        <path fill="url(#wing)" d="M59 159 C59 114 96 80 143 82
          C207 84 257 169 283 169 C301 169 307 137 332 138
          C341 138 345 143 353 144 L368 146
          C341 151 336 165 321 193 C300 232 273 249 230 264
          ${tail} C204 186 151 145 124 145
          C98 136 67 138 59 159Z"/>
      </g>
      <filter id="shade" color-interpolation-filters="sRGB">
        <feGaussianBlur stdDeviation="4"/>
      </filter>
    </defs>
    <rect width="400" height="400" rx="91" fill="url(#rim)"/>
    <rect x="3" y="5" width="394" height="389" rx="88" fill="url(#ivory)"/>
    ${small ? '' : '<use xlink:href="#bird" y="5" filter="url(#shade)" opacity=".14"/>'}
    <use xlink:href="#bird"/>
  </svg>`;
  writeFileSync(new URL('../mac/' + file, import.meta.url), raster(svg, size));
}
dockIcon('icon-1024.png', 1024);
dockIcon('icon-small.png', 128, true);

// The sidebar and empty view share the same transparent, inline mark (matching the folded-wing Dock bird).
const index = asset('index.html');
const html = readFileSync(index, 'utf8');
const mark = /<symbol id="route-bird"[^>]*>[\s\S]*?<\/symbol>/;
if (!mark.test(html)) throw new Error('Missing SuperA symbol');
const dockSmallTail = 'C168 289 119 320 67 353 C118 295 177 274 226 253 C157 268 103 269 30 304 C91 239 156 267 230 231 C172 250 92 236 27 244 C101 201 179 249 248 220';
const dockInline = [
  '<path fill="url(#route-bird-fold)" d="M59 159 C59 194 115 215 190 224 C102 196 94 144 124 145 C97 127 65 132 59 159Z"/>',
  `<path fill="url(#route-bird-wing)" d="M59 159 C59 114 96 80 143 82 C207 84 257 169 283 169 C301 169 307 137 332 138 C341 138 345 143 353 144 L368 146 C341 151 336 165 321 193 C300 232 273 249 230 264 ${dockSmallTail} C204 186 151 145 124 145 C98 136 67 138 59 159Z"/>`,
].join('\n            ');
writeFileSync(index, html.replace(mark, `<symbol id="route-bird" viewBox="22 76 352 284" stroke="none">
            ${dockInline}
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
