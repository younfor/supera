// Capture high-DPI screenshots of the REAL SuperA web UI using clean synthetic demo sessions
// (Codex, Claude Code, Antigravity, Terminal, and Mobile). No personal sessions or data are read.
import http from 'node:http';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const repoRoot = join(__dirname, '../..');
const outDir = join(__dirname, 'captures');
await mkdir(outDir, { recursive: true });

const vendor = new Map([
  ['/vendor/marked.mjs', 'node_modules/marked/lib/marked.esm.js'],
  ['/vendor/xterm.js', 'node_modules/@xterm/xterm/lib/xterm.js'],
  ['/vendor/xterm.css', 'node_modules/@xterm/xterm/css/xterm.css'],
  ['/vendor/addon-fit.js', 'node_modules/@xterm/addon-fit/lib/addon-fit.js'],
  ['/vendor/addon-search.js', 'node_modules/@xterm/addon-search/lib/addon-search.js'],
]);
const mime = {
  mjs: 'text/javascript; charset=utf-8',
  js: 'text/javascript; charset=utf-8',
  css: 'text/css; charset=utf-8',
  png: 'image/png',
  svg: 'image/svg+xml',
  webmanifest: 'application/manifest+json',
  html: 'text/html; charset=utf-8',
};

const now = Date.now();
const resetsAt = now + 4 * 3600_000;

const sessions = [
  {
    id: 'demo-codex',
    title: 'Shipping rates cache',
    category: 'Checkout',
    harness: 'codex',
    cwd: '/Users/dev/studio/checkout',
    createdAt: now - 42 * 60_000,
    updatedAt: now - 2 * 60_000,
    state: 'done',
    archived: false,
    chat: true,
    archiveScope: 'local',
  },
  {
    id: 'demo-claude',
    title: 'Dark mode contrast audit',
    category: 'Design',
    harness: 'claude',
    cwd: '/Users/dev/studio/checkout',
    createdAt: now - 90 * 60_000,
    updatedAt: now - 5 * 60_000,
    state: 'done',
    archived: false,
    chat: true,
    archiveScope: 'local',
  },
  {
    id: 'demo-agy',
    title: 'Checkout pricing refactor',
    category: 'Core',
    harness: 'antigravity',
    cwd: '/Users/dev/studio/checkout',
    createdAt: now - 25 * 60_000,
    updatedAt: now - 30_000,
    state: 'done',
    archived: false,
    chat: true,
    archiveScope: 'local',
  },
  {
    id: 'demo-pi',
    title: 'Webhook retry backoff',
    category: 'Backend',
    harness: 'pi',
    cwd: '/Users/dev/studio/payments',
    createdAt: now - 3 * 3600_000,
    updatedAt: now - 28 * 60_000,
    state: 'done',
    archived: false,
    chat: true,
    archiveScope: 'local',
  },
];

const diffRates = [
  '--- a/src/checkout/rates.ts',
  '+++ b/src/checkout/rates.ts',
  '@@ -14,6 +14,16 @@ export async function getShippingRates(cart: Cart) {',
  '-  return fetchCarrierRates(cart);',
  '+  const key = `${cart.address.id}:${cart.weightGrams}`;',
  '+  const cached = rateCache.get(key);',
  '+  if (cached && cached.expiresAt > Date.now()) {',
  '+    return cached.rates;',
  '+  }',
  '+  const rates = await fetchCarrierRates(cart);',
  '+  rateCache.set(key, { rates, expiresAt: Date.now() + 5 * 60_000 });',
  '+  return rates;',
  ' }',
].join('\n');

const diffCss = [
  '--- a/styles/tokens.css',
  '+++ b/styles/tokens.css',
  '@@ -22,4 +22,4 @@',
  '-  --text-muted-dark: #6b7280;',
  '+  --text-muted-dark: #a6b0c3;',
  '-  --badge-border-dark: rgba(255,255,255,0.08);',
  '+  --badge-border-dark: rgba(255,255,255,0.18);',
].join('\n');

const richPayloads = {
  'demo-codex': {
    threadId: '01900000-0000-7000-8000-000000000001',
    status: 'ready',
    usage: { used: 42800, limit: 200000, model: 'gpt-5.4-codex' },
    richTurns: [
      {
        id: 'codex-t1',
        status: 'completed',
        startedAt: now - 4 * 60_000,
        endedAt: now - 2 * 60_000,
        durationMs: 14200,
        userMessages: [
          {
            id: 'cu1',
            text: 'Cache shipping rates for 5 minutes keyed by address + cart weight, and add a regression test.',
          },
        ],
        items: [
          {
            id: 'cr1',
            type: 'reasoning',
            summary: 'Read src/checkout/rates.ts and tests, add a bounded 5-minute TTL cache keyed by address and weight, then verify with npm test.',
            status: 'completed',
          },
          {
            id: 'ce1',
            type: 'explore',
            action: 'read',
            target: 'src/checkout/rates.ts',
            status: 'completed',
          },
          {
            id: 'ce2',
            type: 'explore',
            action: 'read',
            target: 'test/shipping.test.ts',
            status: 'completed',
          },
          {
            id: 'cf1',
            type: 'fileChange',
            status: 'completed',
            changes: [
              {
                path: 'src/checkout/rates.ts',
                kind: 'update',
                added: 8,
                removed: 1,
                diff: diffRates,
              },
              {
                path: 'test/shipping.test.ts',
                kind: 'update',
                added: 14,
                removed: 0,
                diff: '--- a/test/shipping.test.ts\n+++ b/test/shipping.test.ts\n@@ -41,0 +42,14 @@\n+test("caches rates for 5 minutes per address", async () => {\n+  const a = await getShippingRates(cart);\n+  const b = await getShippingRates(cart);\n+  assert.deepEqual(a, b);\n+  assert.equal(fetchCalls, 1);\n+});',
              },
            ],
          },
          {
            id: 'cc1',
            type: 'command',
            command: 'npm test -- shipping',
            cwd: '/Users/dev/studio/checkout',
            output: '✔ fetches live carrier rates on cache miss (12ms)\n✔ caches rates for 5 minutes per address (3ms)\n✔ invalidates when shipping address changes (4ms)\n18 passing (142ms)',
            exitCode: 0,
            durationMs: 1420,
            status: 'completed',
          },
        ],
        diffSummary: {
          files: [
            { path: 'src/checkout/rates.ts', added: 8, removed: 1 },
            { path: 'test/shipping.test.ts', added: 14, removed: 0 },
          ],
          totalAdded: 22,
          totalRemoved: 1,
        },
        finalMessage: {
          id: 'ca1',
          text: 'Added a **5-minute TTL cache** in `src/checkout/rates.ts` keyed by `${cart.address.id}:${cart.weightGrams}`.\n\n- Cache hits skip `fetchCarrierRates()` until expiry.\n- Address or cart weight changes automatically compute a new cache key.\n- Added a regression test in `test/shipping.test.ts` — all **18 shipping tests** pass.',
        },
      },
    ],
    messages: [],
    trace: [],
  },

  'demo-claude': {
    threadId: '01900000-0000-7000-8000-000000000002',
    status: 'ready',
    usage: { used: 31200, limit: 200000, model: 'claude-opus-4-6' },
    richTurns: [
      {
        id: 'claude-t1',
        status: 'completed',
        startedAt: now - 7 * 60_000,
        endedAt: now - 5 * 60_000,
        durationMs: 11800,
        userMessages: [
          {
            id: 'clu1',
            text: 'Audit dark mode contrast across modals, muted badges and code chips, then fix any WCAG AA failures.',
          },
        ],
        items: [
          {
            id: 'clr1',
            type: 'reasoning',
            summary: 'Check styles/tokens.css and modal/badge selectors against WCAG AA (4.5:1 for body text, 3:1 for UI borders).',
            status: 'completed',
          },
          {
            id: 'cle1',
            type: 'explore',
            action: 'read',
            target: 'styles/tokens.css',
            status: 'completed',
          },
          {
            id: 'cle2',
            type: 'explore',
            action: 'search',
            target: '--text-muted-dark in styles/',
            status: 'completed',
          },
          {
            id: 'clf1',
            type: 'fileChange',
            status: 'completed',
            changes: [
              {
                path: 'styles/tokens.css',
                kind: 'update',
                added: 2,
                removed: 2,
                diff: diffCss,
              },
            ],
          },
          {
            id: 'clc1',
            type: 'command',
            command: 'npm run audit:contrast',
            cwd: '/Users/dev/studio/checkout',
            output: 'Checked 24 dark-surface pairs: 24/24 pass WCAG AA (>= 4.5:1)',
            exitCode: 0,
            durationMs: 920,
            status: 'completed',
          },
        ],
        diffSummary: {
          files: [{ path: 'styles/tokens.css', added: 2, removed: 2 }],
          totalAdded: 2,
          totalRemoved: 2,
        },
        finalMessage: {
          id: 'cla1',
          text: 'Updated the dark-surface contrast tokens in `styles/tokens.css`:\n\n- **Muted labels** (`--text-muted-dark`): `#6b7280` → `#a6b0c3` (contrast **3.4:1 → 6.1:1**)\n- **Badge & modal borders**: raised opacity from `0.08` to `0.18` so card edges remain legible on OLED displays.\n\nRan `npm run audit:contrast` — all **24 pairs pass WCAG AA**.',
        },
      },
    ],
    messages: [],
    trace: [],
  },

  'demo-agy': {
    threadId: '01900000-0000-7000-8000-000000000003',
    status: 'ready',
    usage: { used: 68500, limit: 200000, model: 'gemini-3-pro' },
    richTurns: [
      {
        id: 'agy-t1',
        status: 'completed',
        startedAt: now - 90_000,
        endedAt: now - 30_000,
        durationMs: 18600,
        userMessages: [
          {
            id: 'au1',
            text: 'Split checkout pricing into a pure service module, wire the new 5m rate cache, and verify the full test suite.',
          },
        ],
        items: [
          {
            id: 'ar1',
            type: 'reasoning',
            summary: 'Plan a 4-step refactor: extract pure pricing calculations, inject rateCache, update checkout controller imports, and run tests.',
            status: 'completed',
          },
          {
            id: 'ap1',
            type: 'plan',
            steps: [
              { text: 'Extract pure pricing calculator into src/checkout/pricing.ts', status: 'completed' },
              { text: 'Inject 5-minute TTL rate cache into quote pipeline', status: 'completed' },
              { text: 'Update checkout controller & TypeScript exports', status: 'completed' },
              { text: 'Run full checkout & pricing regression suite', status: 'completed' },
            ],
            status: 'completed',
          },
          {
            id: 'ae1',
            type: 'explore',
            action: 'read',
            target: 'src/checkout/controller.ts',
            status: 'completed',
          },
          {
            id: 'ae2',
            type: 'explore',
            action: 'read',
            target: 'src/checkout/rates.ts',
            status: 'completed',
          },
          {
            id: 'af1',
            type: 'fileChange',
            status: 'completed',
            changes: [
              {
                path: 'src/checkout/pricing.ts',
                kind: 'add',
                added: 46,
                removed: 0,
                diff: '--- /dev/null\n+++ b/src/checkout/pricing.ts\n@@ -0,0 +1,6 @@\n+export function computeCheckoutTotal(cart: Cart, shippingCents: number) {\n+  const subtotal = cart.items.reduce((sum, i) => sum + i.priceCents * i.qty, 0);\n+  const tax = Math.round(subtotal * cart.taxRate);\n+  return { subtotal, tax, shippingCents, total: subtotal + tax + shippingCents };\n+}',
              },
            ],
          },
          {
            id: 'ac1',
            type: 'command',
            command: 'npm test',
            cwd: '/Users/dev/studio/checkout',
            output: 'Test Suites: 6 passed, 6 total\nTests:       42 passed, 42 total\nTime:        1.84 s',
            exitCode: 0,
            durationMs: 1840,
            status: 'completed',
          },
        ],
        diffSummary: {
          files: [
            { path: 'src/checkout/pricing.ts', added: 46, removed: 0 },
            { path: 'src/checkout/controller.ts', added: 8, removed: 31 },
          ],
          totalAdded: 54,
          totalRemoved: 31,
        },
        finalMessage: {
          id: 'aa1',
          text: 'Extracted checkout pricing into `src/checkout/pricing.ts` as a pure, side-effect-free module and wired it to the cached shipping quote pipeline.\n\nAll **42 tests across 6 suites** pass with zero regressions.',
        },
      },
    ],
    messages: [],
    trace: [],
  },
};

const subscriptionSnapshot = {
  checkedAt: now,
  geminiAvailable: true,
  minimax: false,
  codex: {
    checkedAt: now,
    groups: [
      {
        name: 'Codex',
        provider: 'codex',
        checkedAt: now,
        windows: [{ minutes: 300, remaining: 84, resetsAt }],
      },
    ],
  },
  claude: {
    checkedAt: now,
    groups: [
      {
        name: 'Claude Code',
        provider: 'claude',
        checkedAt: now,
        windows: [{ minutes: 300, remaining: 91, resetsAt }],
      },
    ],
  },
  groups: [
    {
      name: 'Codex',
      provider: 'codex',
      checkedAt: now,
      windows: [{ minutes: 300, remaining: 84, resetsAt }],
    },
    {
      name: 'Claude Code',
      provider: 'claude',
      checkedAt: now,
      windows: [{ minutes: 300, remaining: 91, resetsAt }],
    },
  ],
};

const geminiSubscription = {
  checkedAt: now,
  groups: [
    {
      name: 'Gemini',
      provider: 'gemini',
      checkedAt: now,
      windows: [{ minutes: 300, remaining: 96, resetsAt }],
    },
  ],
};

const indexHtml = await readFile(join(repoRoot, 'public/index.html'), 'utf8');

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://127.0.0.1');
  const p = url.pathname;
  const json = (obj) => {
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify(obj));
  };

  if (p === '/') {
    res.writeHead(200, { 'Content-Type': mime.html, 'Cache-Control': 'no-store' });
    return res.end(indexHtml);
  }
  if (p === '/api/sessions') {
    return json({
      sessions,
      startupCodex: null,
      handoffEnabled: true,
      handoffAvailable: true,
      extensions: {
        'workspace-routing': false,
        'category-review': false,
        permissions: false,
        approvals: true,
        subtasks: false,
        changes: false,
        'personal-model': false,
      },
      harnesses: [
        { id: 'codex', label: 'Codex', available: true },
        { id: 'claude', label: 'Claude Code', available: true },
        { id: 'antigravity', label: 'Antigravity CLI', available: true },
        { id: 'pi', label: 'Pi', available: true },
        { id: 'trae', label: 'TRAE CLI', available: true },
        { id: 'shell', label: 'Shell', available: true },
      ],
      defaultCwd: '/Users/dev/studio/checkout',
      router: { configured: false },
    });
  }
  if (p === '/api/subscription') {
    if (url.searchParams.get('source') === 'gemini') return json(geminiSubscription);
    return json(subscriptionSnapshot);
  }
  if (p === '/api/directories') {
    return json({
      directories: ['/Users/dev/studio/checkout', '/Users/dev/studio/payments'],
      defaultCwd: '/Users/dev/studio/checkout',
    });
  }
  if (p === '/api/categories') {
    return json({ categories: ['Checkout', 'Design', 'Core', 'Backend'] });
  }
  const chatMatch = /^\/api\/sessions\/([^/]+)\/chat$/.exec(p);
  if (chatMatch) {
    const sid = decodeURIComponent(chatMatch[1]);
    const payload = richPayloads[sid] || richPayloads['demo-codex'];
    if (url.searchParams.get('view') === 'usage') {
      return json({ usage: payload.usage });
    }
    return json(payload);
  }
  const modelMatch = /^\/api\/sessions\/([^/]+)\/model$/.exec(p);
  if (modelMatch) {
    const sid = decodeURIComponent(modelMatch[1]);
    const m = sid === 'demo-claude' ? 'claude-opus-4-6' : sid === 'demo-agy' ? 'gemini-3-pro' : 'gpt-5.4-codex';
    return json({
      model: m,
      effort: 'high',
      controls: {
        models: [{ id: m, label: m }],
        efforts: ['low', 'medium', 'high'],
      },
    });
  }
  if (p.startsWith('/api/')) {
    return json({});
  }

  let rel = vendor.get(p);
  if (!rel && /^\/(?:extensions\/|themes\/)?[a-zA-Z0-9._/-]+$/.test(p)) {
    rel = 'public' + p;
  }
  if (!rel) {
    res.writeHead(404).end();
    return;
  }
  try {
    const data = await readFile(join(repoRoot, rel));
    const ext = p.split('.').pop();
    res.writeHead(200, { 'Content-Type': mime[ext] || 'application/octet-stream', 'Cache-Control': 'no-store' });
    res.end(data);
  } catch {
    res.writeHead(404).end();
  }
});

await new Promise((r) => server.listen(0, '127.0.0.1', r));
const port = server.address().port;
const baseUrl = `http://127.0.0.1:${port}/`;

const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const CDP_PORT = 19228;
const chrome = spawn(CHROME, [
  '--headless=new',
  `--remote-debugging-port=${CDP_PORT}`,
  '--user-data-dir=/tmp/supera-tour-cdp-capture',
  '--window-size=1280,800',
  '--force-device-scale-factor=2',
  '--no-first-run',
  '--disable-gpu',
  '--hide-scrollbars',
  baseUrl,
], { stdio: 'ignore' });

function fetchJson(url) {
  return new Promise((resolve, reject) => {
    http.get(url, (res) => {
      let b = '';
      res.on('data', (c) => (b += c));
      res.on('end', () => {
        try { resolve(JSON.parse(b)); } catch (e) { reject(e); }
      });
    }).on('error', reject);
  });
}

try {
  let target;
  for (let i = 0; i < 40; i++) {
    await new Promise((r) => setTimeout(r, 250));
    try {
      const list = await fetchJson(`http://127.0.0.1:${CDP_PORT}/json`);
      target = list.find((t) => t.type === 'page' && t.url.includes(String(port)));
      if (target) break;
    } catch {}
  }
  if (!target) throw new Error('CDP page not ready');

  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    ws.addEventListener('open', resolve);
    ws.addEventListener('error', reject);
  });

  let mid = 0;
  const pending = new Map();
  ws.addEventListener('message', (ev) => {
    const msg = JSON.parse(ev.data);
    if (msg.id && pending.has(msg.id)) {
      const { resolve, reject } = pending.get(msg.id);
      pending.delete(msg.id);
      if (msg.error) reject(new Error(msg.error.message));
      else resolve(msg.result);
    }
  });
  const send = (method, params = {}) => new Promise((resolve, reject) => {
    const id = ++mid;
    pending.set(id, { resolve, reject });
    ws.send(JSON.stringify({ id, method, params }));
  });
  const evalJs = async (expression) => {
    const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) {
      throw new Error(r.exceptionDetails.text + ' ' + (r.exceptionDetails.exception?.description || ''));
    }
    return r.result.value;
  };

  await send('Page.enable');
  await send('Runtime.enable');
  await send('Emulation.setDeviceMetricsOverride', {
    width: 1280,
    height: 760,
    deviceScaleFactor: 2,
    mobile: false,
  });

  // Navigate explicitly and wait for load so origin is http://127.0.0.1:<port>
  await send('Page.navigate', { url: baseUrl });
  for (let i = 0; i < 30; i++) {
    await new Promise((r) => setTimeout(r, 200));
    const ready = await evalJs(`location.origin.startsWith('http://127.0.0.1') && document.readyState === 'complete'`);
    if (ready) break;
  }

  // Set English locale cleanly and reload so the UI boots with English labels & light mode
  await evalJs(`(() => {
    localStorage.setItem('supera.language', 'en');
    localStorage.setItem('supera.theme', 'light');
    localStorage.setItem('supera.harnessTheme', 'auto');
    return true;
  })()`);
  await send('Page.reload', { ignoreCache: true });
  await new Promise((r) => setTimeout(r, 2400));

  async function selectSession(sid, extraSetup = null) {
    await evalJs(`(async () => {
      const row = document.querySelector('[data-session-id="${sid}"]');
      if (!row) throw new Error('Row not found: ${sid}');
      (row.querySelector('button, .row-main') || row).click();
      await new Promise(r => setTimeout(r, 900));
      const log = document.querySelector('#chat-log, .chat-log, main');
      if (log) log.scrollTop = log.scrollHeight;
      await document.fonts.ready;
      return {
        theme: document.documentElement.dataset.theme,
        harnessTheme: document.documentElement.dataset.harnessTheme,
        title: document.querySelector('#session-title, .session-title')?.textContent?.trim() || '',
        turns: document.querySelectorAll('.cx-turn').length,
      };
    })()`);
    if (extraSetup) await evalJs(extraSetup);
    await new Promise((r) => setTimeout(r, 500));
  }

  async function snap(filename) {
    const { data } = await send('Page.captureScreenshot', { format: 'png' });
    const file = join(outDir, filename);
    await writeFile(file, Buffer.from(data, 'base64'));
    console.log('CAPTURED:', filename);
  }

  // 1. Codex native chat (dark default)
  await selectSession('demo-codex', `(() => {
    const draft = document.getElementById('route-draft');
    if (draft) { draft.value = 'Check cache hit ratio in staging'; draft.dispatchEvent(new Event('input', { bubbles: true })); }
    const diffBtn = document.querySelector('.cx-diff-summary-toggle, .cx-diff-pill');
    if (diffBtn) diffBtn.click();
    return true;
  })()`);
  await snap('codex-chat.png');

  // 2. Claude Code native chat (warm Claude Desktop dark theme)
  await selectSession('demo-claude', `(() => {
    const draft = document.getElementById('route-draft');
    if (draft) { draft.value = ''; draft.dispatchEvent(new Event('input', { bubbles: true })); }
    return true;
  })()`);
  await snap('claude-chat.png');

  // 3. Antigravity native chat (dark frost + snow + expanded 4/4 step plan)
  await selectSession('demo-agy', `(() => {
    const chip = document.querySelector('.sqd, .cx-ag-plan-chip');
    if (chip) chip.click();
    const draft = document.getElementById('route-draft');
    if (draft) { draft.value = 'Run the tests in terminal'; draft.dispatchEvent(new Event('input', { bubbles: true })); }
    return true;
  })()`);
  await snap('antigravity-dark.png');

  // 4. Antigravity light mode (click real #theme-toggle -> crisp daylight frost UI)
  await evalJs(`(() => {
    const btn = document.getElementById('theme-toggle');
    if (btn) btn.click();
    return document.documentElement.dataset.theme;
  })()`);
  await new Promise((r) => setTimeout(r, 800));
  await snap('antigravity-light.png');

  // 5. Switch back to dark mode for mobile shot (clean dark mobile view)
  await evalJs(`(() => {
    const btn = document.getElementById('theme-toggle');
    if (btn) btn.click();
    const draft = document.getElementById('route-draft');
    if (draft) { draft.value = ''; draft.dispatchEvent(new Event('input', { bubbles: true })); }
    return document.documentElement.dataset.theme;
  })()`);
  await new Promise((r) => setTimeout(r, 400));
  await send('Emulation.setDeviceMetricsOverride', {
    width: 390,
    height: 780,
    deviceScaleFactor: 2,
    mobile: true,
  });
  await new Promise((r) => setTimeout(r, 800));
  await snap('mobile-chat.png');

  ws.close();
} finally {
  chrome.kill('SIGTERM');
  server.close();
}
