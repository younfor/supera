import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { pathToFileURL } from 'node:url';

const root = new URL('../', import.meta.url);
const vendor = new Map([
  ['/vendor/marked.mjs', 'node_modules/marked/lib/marked.esm.js'],
  ['/vendor/xterm.js', 'node_modules/@xterm/xterm/lib/xterm.js'],
  ['/vendor/xterm.css', 'node_modules/@xterm/xterm/css/xterm.css'],
  ['/vendor/addon-fit.js', 'node_modules/@xterm/addon-fit/lib/addon-fit.js'],
  ['/vendor/addon-search.js', 'node_modules/@xterm/addon-search/lib/addon-search.js'],
]);
const mime = {
  mjs: 'text/javascript', js: 'text/javascript', css: 'text/css',
  png: 'image/png', webmanifest: 'application/manifest+json',
};
const bootstrap = `<script type="module">
  import('/bench/browser.mjs').then(module => module.run()).then(
    result => { window.__superaBench = result; },
    error => { window.__superaBench = { error: String(error), stack: error?.stack }; }
  );
</script>`;

// Serve static assets only. Never initialize the application server, PTYs,
// profile detection or any workspace APIs while timing the renderer.
export async function serve({ phone = false } = {}) {
  const html = await readFile(new URL('public/index.html', root), 'utf8');
  const entry = '<script type="module" src="/app.mjs"></script>';
  if (!html.includes(entry)) throw new Error('Cannot find SuperA module entry point');
  const page = html.replace(entry, phone ? '<script type="module" src="/bench/phone.mjs"></script>' : bootstrap);
  const server = createServer(async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Content-Security-Policy', phone
      ? "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; manifest-src 'self'; connect-src 'self'"
      : "connect-src 'none'");
    if (req.method !== 'GET') return res.writeHead(405).end();
    const path = req.url.split('?')[0];
    if (path === '/') return res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end(page);
    if (phone && path === '/bench/phone.mjs') {
      return res.writeHead(200, { 'Content-Type': 'text/javascript' })
        .end("import { installFixture } from './browser.mjs'; installFixture(); await import('/app.mjs');");
    }
    let file = vendor.get(path);
    if (path === '/bench/browser.mjs') file = 'bench/browser.mjs';
    if (/^\/(?:extensions\/)?[a-z][a-z0-9-]*\.(?:mjs|css|png|webmanifest)$/.test(path)) file = 'public' + path;
    if (!file) return res.writeHead(404).end();
    try {
      const bytes = await readFile(new URL(file, root));
      res.writeHead(200, { 'Content-Type': mime[path.split('.').at(-1)] }).end(bytes);
    } catch {
      res.writeHead(404).end();
    }
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  let closing;
  return {
    url: 'http://127.0.0.1:' + server.address().port + '/',
    close() {
      return closing ??= new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
    },
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { url, close } = await serve();
  process.once('SIGTERM', close);
  process.once('SIGINT', close);
  console.log(url);
}
