const data = [
  [
    '结算页提速',
    '轻舟商店',
    '结算页为什么要等两秒？',
    '运费接口在首屏请求了 **3 次**。其中两次来自地址更新，参数完全相同。\n\n### 建议先合并请求\n\n- 复用同一地址的运费查询。\n- 地址变化时，重新计算运费。\n- 支付前再核对一次最终金额。',
    '改完以后呢？',
    '首屏只发 **1 次** 请求。模拟订单的等待时间从 2.1 秒降到了 **0.8 秒**，切换地址时也能正确刷新。',
  ],
  [
    '商品卡片',
    '轻舟商店',
    '把商品卡片改成适合手机的布局。',
    '已换成双列网格。标题最多两行，价格和购买按钮固定在底部。\n\n**已检查**\n\n- 360 和 390 宽度都能排下。\n- 缺图时会保留商品名称。',
  ],
  [
    '发布前检查',
    '轻舟商店',
    '列一下发布前需要确认的事。',
    '先测退款，再测断网重试。最后用测试账号从下单走到收据页。',
  ],
  ['深色图标', '设计系统', '图标很暗，能调整下吗？', '已提升图标对比度，保留文字层次。'],
  ['春季色板', '设计系统', '想要温暖的感觉。', '试试 **杏仁黄** 和暖白。'],
  ['西湖日落', '周末计划', '西湖拍日落选哪里？', '傍晚可以沿湖滨散步。'],
];
export default async function studio(n, { browser, server, html, shot }) {
  const mobile = n === 25;
  const p = await browser.newPage({
    viewport: mobile ? { width: 400, height: 844 } : { width: 1120, height: 700 },
    deviceScaleFactor: mobile ? 2 : 1.5,
    isMobile: mobile,
    hasTouch: mobile,
    locale: 'zh-CN',
    serviceWorkers: 'block',
    colorScheme: 'dark',
    reducedMotion: 'reduce',
  });
  const $ = (s) => (typeof s === 'string' ? p.locator(s) : s);
  p.setDefaultTimeout(2800);
  const enabled =
    {
      25: ['phone-approvals'],
      36: ['extension-timing', 'paired', 'shortcuts'],
    }[n] || [];
  await p.addInitScript((ids) => {
    localStorage.setItem('supera.language', 'zh-CN');
    localStorage.setItem('supera.view', 'follow');
    for (const id of ids) localStorage.setItem('supera.extension.' + id, 'on');
  }, enabled);
  const now = Date.now(),
    sessions = data.map(([title, category], i) => ({
      id: 't' + (i + 1),
      title,
      category,
      chat: true,
      harness: i === 1 ? 'claude' : 'codex',
      cwd: '/Projects/' + ['store', 'store', 'store', 'design', 'design', 'lake'][i],
      createdAt: now - 5400000 - i * 180000,
      updatedAt: now - [1, 7, 15, 27, 44, 52][i] * 60000,
      state: mobile ? 'blocked' : 'done',
      revision: 'r101',
    }));
  if (mobile) {
    sessions.splice(1);
    sessions[0].title = '结算回归测试';
  }
  const harnesses = [
    { id: 'codex', label: 'Codex', available: true },
    { id: 'claude', label: 'Claude Code', available: true },
  ];
  const router = {
    provider: 'dsh',
    configured: true,
    model: 'deepseek-flash',
    alternatives: [
      { provider: 'codex', model: 'gpt-5.4' },
      { provider: 'ollama', model: 'qwen3:8b' },
    ],
  };
  const history = (i) => {
    const turns = data[i].slice(2);
    let timeline = [];
    for (let j = 0; j < turns.length; j += 2)
      timeline.push({
        id: 'round' + j,
        startedAt: now - 360000 - j * 17500,
        durationMs: 3000,
        status: 'completed',
        messages: [
          { role: 'user', id: 'user' + j, text: turns[j] },
          { role: 'assistant', id: 'a' + j, text: turns[j + 1] },
        ],
      });
    if (mobile)
      timeline = [
        {
          id: 'round',
          startedAt: now - 42000,
          status: 'inProgress',
          messages: [{ id: 'q', role: 'user', text: '跑一遍结算流程的回归测试。' }],
        },
      ];
    return {
      threadId: sessions[i].id,
      status: mobile ? 'approval' : 'ready',
      timeline,
      messages: timeline.flatMap((t) => t.messages),
    };
  };
  await p.routeWebSocket('**/*', (s) => s.close());
  await p.route('**/*', async (r) => {
    const req = r.request(),
      url = req.url(),
      path = new URL(url).pathname;
    if (!url.startsWith(server.url)) return r.abort();
    if (path === '/')
      return r.fulfill({
        contentType: 'text/html',
        body: mobile
          ? html.replace('</head>', '<script type="application/json" src="/_phone.mjs"></script></head>')
          : html,
      });
    if (!path.startsWith('/api/')) return r.continue();
    const ok = (json) => r.fulfill({ json });
    if (path === '/api/sessions')
      return ok({
        sessions,
        harnesses,
        router,
        extensions: {
          approvals: true,
          'category-review': true,
          'workspace-routing': true,
          changes: true,
          'project-files': true,
          worktrees: true,
          retrieval: true,
          temporary: false,
          related: false,
          'shared-context': false,
          permissions: false,
        },
      });
    if (path.endsWith('/model')) return ok({ model: 'gpt-5.4', effort: 'high' });
    if (path.endsWith('/chat')) return ok(history(Number(path.split('/')[3].slice(1)) - 1));
    if (path === '/api/route/detect') return ok(router);
    if (path === '/api/route/local') return ok({ state: 'off' });
    if (path.endsWith('/extensions/approvals'))
      return ok({
        approval: {
          command: [
            'npm run test:checkout --',
            '  --project=webkit',
            '  --project=chromium',
            '  --workers=2',
            '  --reporter=list',
            '  --retries=1',
            '  --timeout=30000',
            '  --trace=retain-on-failure',
            '  --output=reports/checkout',
            '  tests/checkout/summary.spec.ts',
            '  tests/checkout/address.spec.ts',
            '  tests/checkout/delivery.spec.ts',
            '  tests/checkout/payment.spec.ts',
            '  tests/checkout/discount.spec.ts',
            '  tests/checkout/shipping.spec.ts',
            '  tests/checkout/email.spec.ts',
            '  tests/checkout/receipt.spec.ts',
            '  tests/checkout/refund.spec.ts',
          ].join(' \\\n'),
          reason: '用两个浏览器验证下单和支付流程。',
          token: 'b'.repeat(64),
          cwd: '/Projects/store',
          decisions: ['accept', 'decline', 'cancel'],
        },
      });
    return ok({});
  });
  const shotAt = (label, t, opts) => shot(p, label, t ? $(t) : null, opts);
  const go = async (label, t) => {
    await shotAt(label, t);
    await $(t).click();
  };
  const settings = async () => {
    await $('#open-settings').click();
    await $('#extensions-tab').click();
    await $('#extension-query').waitFor();
  };
  try {
    await p.goto(server.url);
    await $('#chat-history .chat-message.user').first().waitFor();
    await p.waitForTimeout(330);
    switch (n) {
      case 51:
        await settings();
        await shotAt('扩展按用途分组', '#extensions-routing-heading');
        await shotAt('在扩展里搜索关键词', '#extension-query');
        await $('#extension-query').fill('工作');
        await go('只看已启用的匹配项', '.extension-filter-enabled');
        await shotAt('按分组查看已启用的功能', '#extensions-project-heading');
        break;
      case 25: {
        const read = $('.phone-command-read').first();
        await go('点开手机上的完整命令', read);
        await shotAt('核对执行目录和命令参数', '.phone-command-reader button');
        await $('.phone-command-reader button').click();
        await shotAt('回到确认卡，再决定是否批准', null);
        break;
      }
      case 32:
        await settings();
        await $('#extension-query').fill('快捷键一览');
        await go('在扩展里启用快捷键一览', '#extension-shortcuts');
        await go('打开快捷键一览', '#shortcuts-open');
        await shotAt('按场景查找可用的组合键', null);
        break;
      case 36:
        await settings();
        await $('#extension-query').fill('扩展性能');
        await go('从设置打开性能记录', '#extension-timing-open');
        await shotAt('查看本页的加载和激活用时', null);
        await $('#extension-timing-dialog header button').click();
        await go('关闭记录会清空样本', '#extension-extension-timing');
        await shotAt('停用后不再计时', null);
        break;
      case 37:
        await go('打开设置', '#open-settings');
        await go('重新检测本机可用的路由模型', '#route-detect');
        await go('查看自动路由的模型选项', '#settings-provider-button');
        await go('选本机服务来判断消息去向', '#settings-provider-menu [data-value=ollama]');
        await go('打开独立的分类选项', '#category-provider-button');
        await go('让另一个模型负责归类', '#category-provider-menu [data-value=dsh]');
        await shotAt('路由和分类分别生效', null);
        break;
      case 38:
        await $('#open-settings').click();
        await go('进入外观与偏好', '#general-tab');
        await go('先试试峡湾蓝', '[data-preview=fjord]');
        await go('再切到浅色的琥珀黄', '[data-preview=herdr-yellow]');
        await go('选用演示同款的画册白', '[data-preview=gallery]');
        await go('关闭设置，回到会话', '#settings-close');
        await $('html[data-theme=gallery]').waitFor();
        await shotAt('用画册白继续对话', null);
        break;
    }
  } finally {
    await p.close();
  }
}
