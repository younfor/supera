import fs from 'node:fs/promises';
const load = (name, enc = 'utf8') => fs.readFile(new URL(name, import.meta.url), enc);
const [desktop, win, reader, appIcon] = await Promise.all([
  load('mac-shell.html'),
  load('../../../mac/window.js'),
  load('../../../mac/SessionWindow.swift'),
  load('../../../public/icon-180.png', 'base64'),
]);
const options = {
  deviceScaleFactor: 1.5,
  serviceWorkers: 'block',
  locale: 'zh-CN',
  colorScheme: 'dark',
  reducedMotion: 'reduce',
};
const svg = (child, extra = '') =>
  '<svg ' +
  extra +
  ' width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">' +
  child +
  '</svg>';
const ico = {
  battery: svg(
    '<rect x="0" y="6" width="21" height="12" rx="3"/><rect x="2.7" y="8.6" width="14" height="6.8" rx="1" fill="currentColor" stroke="none"/><path d="M23.5 11v2"/>',
    'style="width:23px;height:23px"',
  ),
  wifi: svg('<path d="M2 9Q12 1 22 9M5.5 13Q12 7.5 18.5 13M9 17q3-2.8 6 0M12 20h.01" stroke-width="3"/>'),
  search: svg('<circle cx="10.5" cy="10.5" r="7.5"/><path d="m16 16 5 5" stroke-width="2.4"/>'),
  control: svg(
    '<g fill="currentColor" stroke="none"><rect x="2" y="3" width="20" height="7.7" rx="4"/><rect x="2" y="13.5" width="20" height="7.7" rx="4"/></g><g stroke="none" fill="#273954"><circle cx="6" cy="6.9" r="2.4"/><circle cx="18" cy="17.3" r="2.4"/></g>',
  ),
  refresh: svg('<path d="M19 7a8 8 0 1 0 .65 8M19 3v5h-5"/>'),
};
const data = [
  [
    '结算页提速',
    '轻舟商店',
    '结算页为什么要等两秒？',
    '运费接口在首屏请求了 **3 次**，其中两次参数完全相同。\n\n- 复用同一地址的运费查询。\n- 地址变化时，重新计算运费。\n- 支付前再核对一次最终金额。',
    '改完以后呢？',
    '首屏只请求 **1 次**，等待时间从 2.1 秒降到了 **0.8 秒**。切换地址后也能重新计算运费。',
  ],
  [
    '商品卡片',
    '轻舟商店',
    '给商品列表做一版手机布局。',
    '已改为双列，图片按 **4 ∶ 5** 裁切。\n\n### 手机布局\n\n- 卡片之间保留 12 像素间距。\n- 商品标题从左侧对齐。\n- 缺图时仍能看到商品名。',
    '哪些尺寸测过了？',
    '已核对 360、390 和 430 像素三种宽度。**长标题**还需要处理。',
  ],
  [
    '发布前检查',
    '轻舟商店',
    '列一下发布前需要确认的事。',
    '先测退款，再测断网重试。最后用测试账号从下单走到收据页。',
  ],
  ['深色图标', '设计系统', '图标太暗，能调整下吗？', '已提升图标对比度，保留文字层次。'],
  ['春季色板', '设计系统', '想要温暖的感觉。', '试试 **杏仁黄** 和暖白。'],
  ['西湖日落', '周末计划', '西湖拍日落选哪里？', '傍晚可以沿湖滨散步。'],
];
function nav(active = '') {
  const bar = ['SuperA', '工作区', '编辑', '显示', '窗口'];
  return (
    '<span style="font:20px -apple-system;padding:0 5px 0 6px"></span>' +
    bar
      .map(
        (l, i) =>
          '<span id="' +
          (!i ? 'active' : 'm' + i) +
          '" class="' +
          (active === l ? 'chosen' : '') +
          '">' +
          l +
          '</span>',
      )
      .join('') +
    '<div class="right">' +
    ico.battery +
    ico.wifi +
    ico.search +
    ico.control +
    '' +
    new Intl.DateTimeFormat('zh-CN', {
      weekday: 'short',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).format(new Date()) +
    '</div>'
  );
}
function menu(items, left, width = 230) {
  return (
    '<div class="menu pop" style="left:' +
    left +
    'px;width:' +
    width +
    'px">' +
    items
      .map((it) =>
        it
          ? '<div class="' +
            (it[2] || '') +
            '" id="' +
            (it[3] || '') +
            '">' +
            it[0] +
            (it[1] ? '<span>' + it[1] + '</span>' : '') +
            '</div>'
          : '<hr>',
      )
      .join('') +
    '</div>'
  );
}
const appMenu = () =>
  menu(
    [
      ['关于 SuperA'],
      ['检查更新…'],
      ['自动检查更新', null, 'hover', 'auto'],
      null,
      ['设置…', '⌘,'],
      null,
      ['隐藏 SuperA', '⌘H'],
      ['退出 SuperA', '⌘Q'],
    ],
    42,
  );
function alert(title, text, ok, extra = '') {
  return (
    '<div id="glass"></div><div class="pop mid alert"><img src="data:image/png;base64,' +
    appIcon +
    '"><b>' +
    title +
    '</b><p>' +
    text +
    '</p>' +
    extra +
    '<footer><div class="action" id="later">' +
    (ok ? '稍后' : '取消') +
    '</div>' +
    (ok ? '<div id="positive" class="action">' + ok + '</div>' : '') +
    '</footer></div>'
  );
}
async function create(n, { browser, server, html }) {
  const p = await browser.newPage({
    ...options,
    viewport: n >= 43 ? { width: 1120, height: 700 } : { width: 1064, height: 622 },
  });
  p.setDefaultTimeout(2600);
  const now = Date.now();
  const sessions = data.map(([title, category], i) => ({
    id: 't' + (i + 1),
    title,
    category,
    chat: true,
    harness: 'codex',
    cwd: '/Projects/Store',
    state: 'done',
    createdAt: now - 5000000 - i,
    updatedAt: now - i * 79000,
  }));
  const router = { provider: 'dsh', configured: true, model: 'deepseek-flash' };
  const history = (i) => {
    let messages = [],
      trace = [];
    if (n === 46) {
      const turns = [
        [
          '再测一次结算页，放心上线了吗？',
          '**12 项测试全部通过。** 切换地址后运费会重新计算，同一地址只请求一次。',
        ],
        ['窄屏的商品标题调好了吗？', '标题最多两行，价格和购买按钮已经对齐。'],
        ['检查一下支付回调。', '两次回调都复用了同一份订单。'],
        ['深色图标调好了吗？', '已提高对比度，保留文字层次。'],
        ['春季色板用哪组？', '试试杏仁黄和暖白。'],
        ['西湖日落在哪里看？', '从湖滨步行过去，傍晚能看到湖面。'],
      ];
      const [q, a] = turns[i];
      return {
        status: 'ready',
        threadId: sessions[i].id,
        timeline: [
          {
            id: 'r1',
            startedAt: now - 42000 - i * 152000,
            durationMs: 18000,
            status: 'completed',
            messages: [
              { id: 'q', role: 'user', text: q },
              { id: 'a', role: 'assistant', text: a },
            ],
            steps: [
              ['read', 'src/checkout.ts'],
              ['read', 'tests/checkout.spec.ts'],
              ['command', 'npm test -- checkout'],
            ].map(([kind, detail]) => ({ kind, detail, count: 1, status: 'completed' })),
          },
        ],
      };
    }
    const pairs =
      n === 52 && i === 0
        ? [
            '让测试会话把弱网结果发过来。',
            '测试项目包括结算、地址切换和断网重试。',
            '<hc from="t3 checkout-tests">弱网回归已完成，共 12 项。\n结算流程  6 项通过\n地址切换  4 项通过\n断网重试  2 项通过\n没有产生重复订单。</hc>',
            '收到测试结果，**12 项全部通过**，可以继续核对发布清单。',
          ]
        : n === 43 && i === 0
          ? [
              '同一地址的请求怎么复用？',
              [
                '先按地址缓存进行中的请求，收到结果后立刻移除。',
                '',
                '```ts',
                'const cache = new Map<string, Promise<number>>();',
                '',
                'function shipping(address: string) {',
                '  const existing = cache.get(address);',
                '  if (existing) return existing;',
                '',
                '  const url = "/api/checkout/shipping/estimate?currency=CNY&service=standard&address=" + encodeURIComponent(address);',
                '  const fee = fetch(url).then(res => res.json())',
                '    .finally(() => cache.delete(address));',
                '  cache.set(address, fee);',
                '  return fee;',
                '}',
                '```',
                '',
                '同个地址只发一次请求，切换地址会重新计算。',
              ].join('\n'),
            ]
          : data[i].slice(2);
    for (let j = 0; j < pairs.length; j += 2) {
      messages.push(
        { id: 'q' + j, role: 'user', text: pairs[j] },
        { id: 'a' + j, role: 'assistant', text: pairs[j + 1] },
      );
      trace.push({
        promptId: 'q' + j,
        answerId: 'a' + j,
        status: 'completed',
        steps: [],
        startedAt: now - 400000 + j * 138000,
        durationMs: 4600,
      });
    }
    return { status: 'ready', threadId: '01901234-1234-789a-8cde-123456789ab' + i, messages, trace };
  };
  await p.addInitScript((id) => {
    if (id === 43)
      Object.defineProperty(navigator, 'clipboard', {
        value: {
          async writeText(text) {
            window.lastCopied = text;
          },
        },
      });
    localStorage.setItem('supera.language', 'zh-CN');
    localStorage.setItem('supera.view', id === 46 ? 'inbox' : 'follow');
    if (id === 29) localStorage.setItem('supera.extension.session-window', 'on');
  }, n);
  await p.routeWebSocket('**/*', (s) => s.close());
  await p.route('**/*', async (route) => {
    let req = route.request(),
      url = req.url(),
      path = new URL(url).pathname;
    if (!url.startsWith(server.url)) return route.abort();
    if (path === '/') return route.fulfill({ contentType: 'text/html', body: html });
    if (!path.startsWith('/api/')) return route.continue();
    const ok = (json) => route.fulfill({ json });
    if (path === '/api/sessions')
      return ok({
        sessions,
        router,
        harnesses: [{ id: 'codex', label: 'Codex', available: true }],
        extensions: { permissions: false, approvals: false, subtasks: false, changes: false },
      });
    if (path.endsWith('/chat')) return ok(history(Number(path.split('/')[3].slice(1)) - 1));
    if (path.endsWith('/model')) return ok({ model: 'gpt-5.4', effort: 'high' });
    if (path === '/api/route/local') return ok({ state: 'off' });
    if (path === '/api/route/detect') return ok(router);
    return ok({});
  });
  await p.goto(server.url);
  if (n >= 43) {
    await p
      .locator(n === 46 ? '#hub-log .hub-answer' : '.chat-message.user')
      .first()
      .waitFor();
    await p.waitForTimeout(370);
    return p;
  }
  await p.evaluate(() => {
    window.webkit = { messageHandlers: {} };
  });
  await p.addScriptTag({ content: win });
  await p.evaluate(() => {
    document.documentElement.dataset.sessionWindow = 'true';
  });
  await p.locator('.chat-message.user').first().waitFor();
  await p.waitForTimeout(390);
  return p;
}
// The app content comes from the real UI. The menu bar, desktop, and
// native dialogs are reconstructed in a second isolated page.
export default async function mac(n, env) {
  const { browser, server, shot } = env;
  const host = await browser.newPage({ ...options, viewport: { width: 1120, height: 700 } });
  await host.route('**/*', (r) =>
    r.request().url() === server.url + 'desktop'
      ? r.fulfill({ contentType: 'text/html', body: desktop })
      : r.abort(),
  );
  await host.goto(server.url + 'desktop');

  try {
    const app = await create(n, env);
    try {
      await capture(n, app, host, shot);
    } finally {
      await app.close();
    }
  } finally {
    await host.close();
  }
}
async function capture(n, app, host, shot) {
  const stage = async (menu = '', layer = '') => {
    const png = (await app.screenshot({ caret: 'hide' })).toString('base64');
    await host.evaluate(
      async ({ png, bar, layer }) => {
        document.querySelector('nav').innerHTML = bar;
        document.querySelector('#layer').innerHTML = layer;
        const el = document.querySelector('#app');
        el.src = 'data:image/png;base64,' + png;
        await el.decode();
      },
      { png, bar: nav(menu), layer },
    );
  };
  const snap = (title, where = null) => shot(host, title, where, { wait: 125 });
  const point = async (sel) => {
    const r = await app.locator(sel).boundingBox();
    if (!r) throw Error(sel + ' missing');
    return { x: r.x + 28 + r.width / 2, y: r.y + 55 + r.height / 2 };
  };
  if (n === 46) {
    const side = app.locator('#hub-side-close');
    if (await side.isVisible()) await side.click();
    const link = app.locator('#hub-log .hub-target').filter({ hasText: '结算页提速' });
    await shot(app, '汇总里点任务名，查看详情', link);
    await link.click();
    const activity = app.locator('#hub-thread .turn-details > summary');
    await shot(app, '在右栏展开执行过程', activity);
    await activity.click();
    await app.locator('#hub-thread .step').first().waitFor();
    if (await app.locator('#hub-log .turn-details').count()) throw Error('non-compact');
    await shot(app, '右栏看命令，主栏保留结论');
    await app.locator('#hub-draft').fill('再测一遍离线恢复');
    await shot(app, '单独追问，草稿只留在右栏');
  } else if (n === 52) {
    const card = app.locator('#chat-history .relay-card');
    await card.waitFor();
    const more = card.locator('summary');
    await app.waitForFunction(() =>
      document.querySelector('.relay-source')?.textContent.includes('t3→当前会话'),
    );
    await shot(app, '看来源与方向，点开长消息', more.locator('svg'));
    await more.click();
    await card.locator('.relay-content').waitFor();
    await shot(app, '核对测试明细，再收起消息', more.locator('svg'));
    await more.click();
    await app.locator('#route-draft').fill('把这份结果加进发布清单。');
    await shot(app, '结合收到的消息继续追问');
  } else if (n === 43) {
    const wrap = app.locator('.code-tools [aria-pressed]'),
      fold = app.locator('.code-fold'),
      copy = app.locator('.code-tools [aria-live]');
    await shot(app, '长行超出时，打开自动换行', wrap);
    await wrap.click();
    await shot(app, '读完后，点行数收起代码', fold);
    await fold.click();
    await app.locator('pre.chat-code').waitFor({ state: 'hidden' });
    await shot(app, '折叠后依然能复制整段代码', copy);
    await copy.click();
    await app.waitForFunction(() => window.lastCopied?.includes('return fee;'));
    await shot(app, '已复制完整代码，便于粘贴使用');
  } else if (n === 44) {
    const input = app.locator('#route-draft');
    await input.fill('多个标签页同时打开时呢？');
    const row = app
      .locator('#chat-history .chat-message-body.markdown')
      .filter({ hasText: '首屏只请求' })
      .locator('p')
      .first();
    await row.waitFor();
    await shot(app, '选中想要追问的原句', row);
    await row.evaluate((el) => {
      const text = el.firstChild;
      const end = el.querySelector('strong:nth-of-type(2)').nextSibling;
      const range = document.createRange();
      range.setStart(text, 0);
      range.setEnd(end, 1);
      const selection = document.getSelection();
      selection.removeAllRanges();
      selection.addRange(range);
    });
    const quote = app.locator('.quote-selection');
    await shot(app, '点「引用到输入框」', quote);
    await quote.click();
    if (!(await input.inputValue()).startsWith('> 首屏只请求')) throw Error('Quote did not attach');
    await shot(app, '引用放在前面，保留刚才的草稿');
  } else if (n === 29) {
    await stage();
    await snap('打开当前会话菜单', await point('#session-menu summary'));
    await app.locator('#session-menu summary').click();
    await app.locator('#session-window-open').waitFor();
    await stage();
    await snap('选择「在独立窗口阅读」', await point('#session-window-open'));
    await app.locator('#session-window-open').click();
    const source = await app.evaluate(() => {
      const button = document.querySelector('#session-window-open');
      return button.readSnapshot(button.dataset.readKey);
    });
    const shotdata = JSON.parse(source);
    const content = shotdata.entries
      .map(
        (entry) =>
          '<article><header>' +
          entry.question +
          '</header>' +
          entry.content.map((token) => (token[0] === ' ' ? token.slice(1) : '<' + token + '>')).join('') +
          '</article>',
      )
      .join('');
    const styles = reader.split('color-scheme" content="light dark"><style>')[1].split('</style>')[0];
    const readerDoc =
      '<!doctype html><meta charset="utf-8"><style>' +
      styles +
      '</style><h1>' +
      shotdata.title +
      '</h1>' +
      content;
    const pane =
      '<section id="reader" class="pop"><header><div class="dots"><i></i><i></i><i></i></div>SuperA · 只读快照 · 最新在前' +
      ico.refresh +
      '</header><iframe srcdoc="' +
      readerDoc.replaceAll('&', '&amp;').replaceAll('"', '&quot;') +
      '"></iframe></section>';
    await stage('', pane);
    const t2 = '.session-row[data-session-id=t2]';
    await snap('保留问答，主窗口切到另一项', await point(t2));
    await app.locator(t2).click();
    await app.waitForTimeout(430);
    await stage('', pane);
    await snap('原来的答复仍在独立窗口里');
  } else if (n === 39) {
    await stage();
    await snap('打开 Mac 顶部的 SuperA 菜单', '#active');
    await stage('SuperA', appMenu());
    await snap('开启每日自动检查', '#auto');
    await stage(
      '',
      alert(
        '发现新版 SuperA 0.2.1',
        '当前版本 0.2.0 #100。从 GitHub 下载 49 MB，校验后会再次询问。现在不会重启。',
        '下载',
      ),
    );
    await snap('示例版本，确认后才下载', '#positive');
    await stage(
      '',
      alert('正在验证安装包', '正在核对版本、签名和安装位置。', '', '<div class="progress"></div>'),
    );
    await snap('正式包还需通过签名与公证校验');
    await stage(
      '',
      alert(
        '安装 SuperA 0.2.1？',
        '请先保存未发送的草稿。安装将关闭并重新打开 SuperA，原应用会保留在备份目录。',
        '安装并重新启动',
      ),
    );
    await snap('安装前再次询问，可选「稍后」');
  }
}
