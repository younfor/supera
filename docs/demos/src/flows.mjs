const items = [
  [
    '登录流程回归',
    '版本验证',
    '登录页的回归测试结果怎么样？',
    '登录、退出、重新打开应用，三个场景都通过了。',
  ],
  [
    '发布清单',
    '版本验证',
    '这周的更新还差什么？',
    '还差两项。\n\n- 记录登录测试的结果\n- 补一张深色主题的截图',
  ],
  ['登录页面适配', '界面设计', '窄屏怎么显示？', '输入框保留 20 像素边距，辅助说明移到按钮下方。'],
  ['首页配色', '界面设计', '主色怎么搭配？', '可以用暖白和深灰，按钮用琥珀色。'],
  ['西湖日落', '周末计划', '傍晚去哪看日落？', '从柳浪闻莺往北走到涌金门，沿湖找一个能看见西山的位置。'],
];
const toggles = {
  3: ['route-learning'],
  7: ['collaboration'],
  8: ['paired'],
  12: ['subtask-lifecycle'],
};
const workspace = {
  4: 'temporary',
  5: 'related',
  6: 'shared-context',
  7: 'subtasks',
  9: 'available-terminals',
  10: 'session-message',
  12: 'subtasks',
};
const pause = (ms) => new Promise((r) => setTimeout(r, ms));
const now = Date.now() - 5000;
function turn([q, a], at, id = 'turn') {
  return {
    id,
    startedAt: at,
    status: 'completed',
    durationMs: 1900,
    messages: [
      { id: 'q' + id, role: 'user', text: q },
      { id: 'a' + id, role: 'assistant', text: a },
    ],
  };
}
export default async function flows(n, { browser, server, html, shot }) {
  const page = await browser.newPage({
    viewport: { width: 1120, height: 700 },
    deviceScaleFactor: 1.5,
    serviceWorkers: 'block',
    locale: 'zh-CN',
  });
  try {
    await run(page, n, { server, html, shot });
  } finally {
    await page.close();
  }
}
async function run(page, n, { server, html, shot }) {
  const title1 = '登录流程回归';
  const ext = workspace[n];
  const data = items.map(([title, category, q, a], i) => ({
    id: 't' + (i + 1),
    title,
    category,
    chat: true,
    harness: 'codex',
    state: 'done',
    cwd: i === 4 ? '/studio/trips' : '/studio/orbit',
    createdAt: now - 3600000 - i,
    updatedAt: now - 60000 * (1 + i * 3),
    turns: [turn([q, a], now - 60000 * (1 + i * 3))],
  }));
  if (n === 1) {
    data[0].cwd = '/studio/store';
    data[1].cwd = '/mobile/orbit';
    data[2].cwd = '/web/orbit';
    data[3].cwd = '/studio/design';
  }
  if (n === 3) {
    data[1].title = '登录接口联调';
    data[1].turns = [
      turn(
        ['接口的异常分支做完了吗？', '已处理会话超时和网络异常。接口重试还剩一个用例。'],
        data[1].updatedAt,
      ),
    ];
  }
  if (n === 5) {
    data[0].category = '登录体验';
    data[1].title = '登录文案校对';
    data[1].turns = [turn(['登录文案呢？', '已校对。'], data[1].updatedAt)];
  }
  if (n === 6 || n === 7 || n === 12) data.splice(2);
  if (n === 7 || n === 12) {
    data[0].subtasks = [
      ['登录回归测试', 'completed'],
      ['深色模式检查', 'completed'],
      ['兼容性报告', 'idle'],
      ['窄屏截图', 'working'],
      ['发布前核对', 'blocked'],
    ].map(([title, state], i) => ({
      id: 't' + (6 + i),
      title,
      state,
      tool: i % 2 ? 'claude' : 'codex',
      created: now - 1500000 - i * 10000,
      finished: state === 'completed',
      ...(state === 'completed' ? { ended: now - 90000 - i * 10000 } : {}),
    }));
    if (n === 7) {
      data[0].turns = [
        turn(
          [
            '<hc from="t6 review">登录、退出、重新打开三个场景都通过了。</hc>',
            '回归检查已完成，结果已写入发布清单。',
          ],
          data[0].updatedAt,
        ),
      ];
      data[0].subtasks = data[0].subtasks.filter((s) => ['t6', 't9', 't10'].includes(s.id));
    }
  }
  if (n === 10) data.splice(3);
  if (n === 45 || n === 50) {
    const demo =
      n === 45
        ? [
            [
              '周末露营清单',
              '山野计划',
              '两个人周末去露营，要准备什么？',
              '先把过夜和照明准备好。\n\n- 双人帐、一对睡袋和防潮垫\n- 头灯、营地灯和备用电池\n- 饮用水、简餐和手冲咖啡壶',
            ],
            ['湖边营地路线', '山野计划', '怎么走比较轻松？', '从东门沿湖边步道向南，绕开陡坡。'],
            ['露营晚餐', '山野计划', '两个人吃点什么？', '可以准备三明治和蔬菜汤。'],
            ['早餐搭配', '厨房笔记', '早上吃什么？', '鸡蛋、吐司和橙汁。'],
            [
              '手冲咖啡配比',
              '厨房笔记',
              '这袋浅烘的豆子怎么冲？',
              '试试 **1∶16** 的粉水比，15 克咖啡豆配 240 克水。',
            ],
          ]
        : [
            ['展览日程', '秋日影展', '影展什么时候开场？', '周六下午两点开场，三点有摄影师分享。'],
            [
              '入口海报',
              '秋日影展',
              '做一版入口处的竖幅海报。',
              '用宽边框保留照片的完整构图，底部放入展厅编号。',
            ],
            [
              '开幕海报',
              '秋日影展',
              '开幕海报的小字放哪儿？',
              '日期和地点挪到右上角，给主标题留出足够空间。',
            ],
            ['招募海报', '秋日影展', '志愿者的招募海报怎么排？', '优先突出报名时间，再列岗位和场次。'],
          ];
    data.length = demo.length;
    demo.forEach(([title, category, q, a], i) =>
      Object.assign(data[i], {
        title,
        category,
        cwd: n === 45 ? '/studio/notes' : '/studio/photo',
        turns: [turn([q, a], data[i].updatedAt)],
      }),
    );
  }
  const extensions = {
    'workspace-routing': true,
    'category-review': false,
    permissions: false,
    approvals: false,
    subtasks: false,
    changes: false,
    ...(ext ? { [ext]: true } : {}),
  };
  const project = {
    defaultCwd: '/studio/orbit',
    harnesses: [
      { id: 'codex', available: true, label: 'Codex' },
      { id: 'claude', available: true, label: 'Claude Code' },
    ],
    router: { configured: true, provider: 'http', model: 'deepseek-flash' },
    extensions,
  };
  const meta = ({ turns, ...s }) => s;
  const get = (id) => data.find((t) => t.id === id);
  let plan;
  page.setDefaultTimeout(2700);

  await page.addInitScript(
    ({ n, enabled }) => {
      localStorage.setItem('supera.view', [6, 7, 12].includes(n) ? 'inbox' : 'follow');
      localStorage.setItem('supera.language', 'zh-CN');
      for (const x of enabled) localStorage.setItem('supera.extension.' + x, 'on');
    },
    { n, enabled: toggles[n] || [] },
  );
  await page.routeWebSocket('**/*', (socket) => {
    const path = new URL(socket.url()).pathname;
    if (path === '/local-terminal') {
      socket.onMessage((m) => {
        if (typeof m !== 'string' || JSON.parse(m).type !== 'attach') return;
        socket.send(JSON.stringify({ type: 'status', status: 'attached' }));
        socket.send(
          Buffer.from(
            '\x1b[36morbit\x1b[0m  \x1b[35mmain\x1b[0m  ›  npm run dev\r\n\r\n> orbit@1.0.0 dev\r\n> vite\r\n\r\n  \x1b[1;32mVITE\x1b[0m  dev server\r\n\r\n  \x1b[32m➜\x1b[0m  Local    \x1b[36mhttp://localhost:5173/\x1b[0m\r\n  \x1b[32m➜\x1b[0m  press h + enter to show help\r\n\r\n  \x1b[90m[21:32:04]\x1b[0m  page reload  src/login.ts\r\n',
          ),
        );
      });
      socket.send(
        JSON.stringify({
          type: 'list',
          rows: [
            { id: 't7', tool: 'zsh', folder: 'orbit', ticket: 'example1' },
            { id: 't8', tool: 'zsh', folder: 'studio', ticket: 'example2' },
          ],
        }),
      );
    }
  });
  await page.route('**/*', (route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname;
    if (!req.url().startsWith(server.url)) return route.abort();
    if (path === '/') return route.fulfill({ contentType: 'text/html', body: html });
    if (!path.startsWith('/api/')) return route.continue();
    const ok = (json) => route.fulfill({ json });
    const body = req.postData() ? req.postDataJSON() : {};
    if (path === '/api/sessions') return ok({ ...project, sessions: data.map(meta) });
    if (path === '/api/route/local') return ok({ state: 'off' });
    if (path === '/api/route/detect') return ok(project.router);
    if (path.endsWith('/model')) return ok({ model: 'gpt-6.3-astra' });
    if (path.endsWith('/chat')) {
      const s = get(path.split('/')[3]);
      if (!s) return ok({});
      return ok({
        threadId: '01901234-1234-789a-8cde-123456789ab' + s.id.slice(-1),
        status: 'ready',
        timeline: s.turns,
        messages: s.turns.flatMap((t) => t.messages),
        trace: s.turns.map((t) => ({
          status: t.status,
          startedAt: t.startedAt,
          promptId: t.messages[0].id,
          answerId: t.messages[1].id,
          steps: [],
        })),
      });
    }
    if (path.endsWith('/extensions/related')) {
      if (body.action === 'preview')
        return ok({ rows: data.slice(1, 4).map((s, i) => ({ ...meta(s), suggested: i < 2 })) });
      get(body.id).category = data[0].category;
      return ok({ applied: true });
    }
    if (path.endsWith('/extensions/subtasks')) {
      const t = data[0].subtasks.find((c) => c.id === body.child);
      return ok({
        finished: true,
        timeline: [
          turn(
            [
              '请检查' + t.title + '。',
              t.id === 't6'
                ? '**全部通过**\n\n- 登录成功，进入首页\n- 退出后清除会话\n- 重新打开时显示登录页'
                : '深色模式的文字和按钮对比度都符合要求。',
            ],
            t.created + 100,
          ),
        ],
      });
    }
    if (path.endsWith('/extensions/session-message')) {
      if (body.action === 'preview')
        return ok({
          ticket: 'sample',
          text: body.note + (body.answer ? '\n\n来自「' + title1 + '」的答复\n' + body.answer : ''),
        });
      return ok({ delivery: 'sent' });
    }
    if (path.endsWith('/route/plan')) {
      plan = body;
      if ((n === 1 || n === 3 || n === 50) && !body.currentOnly) {
        return ok({
          routeId: 'r',
          action: 'clarify',
          mode: 'manual',
          ambiguous: true,
          reason: n === 1 ? '找到同名工作区，选择要继续的会话。' : '还没发送，选择要继续的会话',
          candidates: (n === 1 ? data.slice(1, 3) : n === 50 ? data.slice(1) : data.slice(0, 2)).map(meta),
          workspace: n === 1,
        });
      }
      return ok({
        action: body.createOnly ? 'create' : 'continue',
        mode: 'model',
        routeId: 'r',
        harness: 'codex',
        sessionId: n === 2 || n === 45 ? 't5' : body.currentSessionId,
        title: '茶饮店名',
      });
    }
    if (path.endsWith('/route/dispatch')) {
      if (plan.createOnly)
        data.unshift({
          ...data[0],
          id: 't8',
          createdAt: now,
          category: undefined,
          temporary: true,
          title: '临时会话',
          turns: [],
        });
      const s = get(plan.createOnly ? 't8' : n === 2 || n === 45 ? 't5' : plan.currentSessionId);
      const answers = {
        45: '沿用上次的 **1∶16**，两人份用 30 克咖啡豆、480 克水，刚好两杯。',
        50: '开幕海报的标题可以放大一档，时间和地点仍留在右上角。',
        1: '移动端的发布清单已更新，桌面版保持原样。',
        2: '在涌金门附近就能看日落。可以提前半小时沿湖散步，等天色慢慢变暖。',
        3: '接口重试的最后一个用例也通过了。',
        4: '**山雾** 和 **青芽**。一个安静，一个明快。',
        6: '已把三个通过的场景写进发布清单。',
        8: '清单已更新，下一步补充深色主题截图。',
      };
      s.updatedAt = Date.now() - 2000;
      s.turns.push(turn([plan.text, answers[n]], s.updatedAt, 'reply'));
      return ok({ session: meta(s), delivery: 'sent', turnId: 'reply' });
    }

    return route.fulfill({ status: 404, json: {} });
  });
  const l = (sel) => (typeof sel === 'string' ? page.locator(sel).first() : sel);
  const wait = (sel) => l(sel).waitFor({ state: 'visible' });
  const click = (sel) => l(sel).click();
  const snap = async (label, sel = null, opts = {}) => {
    if (sel) await l(sel).hover();
    await shot(page, label, sel && l(sel), opts);
  };
  const step = async (label, sel, opts) => {
    await snap(label, sel, opts);
    await click(sel);
  };
  const type = async (txt) => {
    const label = {
      1: '在消息里提到项目名称',
      2: '直接追问之前的话题',
      45: '直接问两人份的配比',
      50: '没指明哪一版，先看候选',
    }[n];
    if (label)
      for (let i = 2; i < txt.length; i += 2) {
        await l('#route-draft').fill(txt.slice(0, i));
        await shot(page, label, null, { hold: 11, wait: 5 });
      }
    await l('#route-draft').fill(txt);
  };
  const send = '#route-send';
  await page.goto(server.url);
  await wait('.session-row');
  await pause(340);
  if (![6, 7, 12].includes(n)) await wait('#active-title');
  if ([6, 7, 12].includes(n) && (await l('#hub-side-close').isVisible())) {
    await click('#hub-side-close');
    await pause(260);
  }
  switch (n) {
    case 1:
      await snap('当前在另一个项目里', '#route-draft');
      await type('帮我更新 orbit 项目的发布清单');
      await step('在消息里提到项目名称', send);
      await step('两个工作区同名，选移动端', page.locator('.suggested-task').filter({ hasText: '发布清单' }));
      await wait(page.locator('#chat-history').getByText('移动端的发布清单已更新', { exact: false }));
      await snap('进入选定的会话，保留原上下文', null, { wait: 540 });
      break;
    case 2:
      await snap('从登录测试切回周末话题', '#route-draft');
      await type('西湖日落，要提前多久到？');
      await step('直接追问之前的话题', send);
      await wait(page.locator('#chat-history').getByText('在涌金门附近就能看日落', { exact: false }));
      await snap('接回原来的西湖日落会话', null, { wait: 730 });
      break;
    case 50:
      await snap('一个项目里有三张不同的海报', '#route-draft');
      await type('帮我看看那版海报的标题');
      await step('没指明哪一版，先看候选', send);
      await step('选中想继续的开幕海报', page.locator('.suggested-task').filter({ hasText: '开幕海报' }));
      await wait(page.locator('#chat-history').getByText('开幕海报的标题可以放大', { exact: false }));
      await snap('在原会话里接着聊', null, { wait: 610 });
      break;
    case 45:
      await snap('聊着露营，想起之前的咖啡配方', '#route-draft');
      await type('手冲咖啡配比，两人份呢？');
      await page.evaluate(() => {
        const play = Element.prototype.animate;
        window.flight = [];
        Element.prototype.animate = function (...args) {
          const animation = play.apply(this, args);
          if (document.querySelector('.route-flight[data-phase="switch"]')) {
            animation.pause();
            window.flight.push(animation);
          }
          return animation;
        };
      });
      await step('直接问两人份的配比', send);
      await wait(page.locator('#chat-history').getByText('两人份用 30 克咖啡豆', { exact: false }));
      await pause(240);
      if (await page.evaluate(() => window.flight.length > 0)) {
        for (const t of Array.from({ length: 30 }, (_, i) => 10 + i * 36)) {
          await page.evaluate((t) => window.flight.forEach((a) => (a.currentTime = t)), t);
          await shot(page, '消息飞向侧栏，原会话展开', null, { hold: 5, wait: 0 });
        }
        await page.evaluate(() => window.flight.forEach((a) => a.play()));
      } else throw Error('Routing animation not captured');
      await snap('沿用上次的比例，直接换算', null, { wait: 640 });
      break;
    case 3:
      await type('登录这边进展如何？');
      await step('两个会话都在讨论登录', send);
      await step(
        '这次选「登录接口联调」',
        page.locator('.suggested-task').filter({ hasText: '登录接口联调' }),
      );
      await wait(page.locator('#chat-history').getByText('接口重试的最后一个用例', { exact: false }));
      await type('再看看登录的进度');
      await step('在同一页，再问一次登录', send);
      await wait('#previous-suggestion');
      await snap('上次的选择排在前面，等你确认');
      break;
    case 4:
      await step('点加号，新建会话', '#new-session');
      await step('切换为临时会话', '#temporary-toggle');
      await type('想两个简短的茶饮店名');
      await step('单独聊一件事', send);
      await wait('.session-row[data-session-id=t8]');
      await snap('单独收纳，不参与汇总和路由', null, { wait: 680 });
      break;
    case 5:
      await step('打开当前会话的菜单', '#session-menu summary');
      await step('查找同目录的相关会话', '#find-related');
      await step('勾选要一起整理的会话', '.review-list label');
      await click(l('.related-review').locator('.review-list label').nth(1));
      await step('移动到「登录体验」', '.review-confirm');
      await click(page.getByRole('button', { name: '关闭', exact: true }));
      await l('dialog.related-review').waitFor({ state: 'hidden' });
      await snap('分类已统一，聊天仍各自保留', null);
      break;
    case 6:
      await type('把测试结果写进发布清单');
      const src = l('#hub-log [data-key="t1/turn"] .reference-pick');
      await snap('在汇总里选中一轮问答', src);
      const dst = await l('#route-draft').boundingBox();
      await page.mouse.down();
      await page.mouse.move(dst.x + 120, dst.y + 18, { steps: 15 });
      await page.mouse.move(dst.x + 140, dst.y + 22, { steps: 4 });
      await wait('.reference-drop-hint');
      await shot(page, '拖到输入框，松开鼠标', { x: dst.x + 140, y: dst.y + 22 });
      await page.mouse.up();
      await wait('.reference-chip');
      await step('预览引用的原文', send);
      await wait('.reference-dialog');
      await snap('核对接收会话，再确认发送', '.reference-dialog .primary');
      break;
    case 7:
      await step('打开工作区工具', '#workspace-tools');
      await step('进入协作概览', '#workspace-choices #show-collaboration');
      await step(
        '查看协作方向，选中已完成的测试',
        page.locator('.collab-child').filter({ hasText: '登录回归' }),
      );
      await wait('#subtasks');
      await snap('直接查看子任务的结果', null, { wait: 540 });
      break;
    case 8:
      await type('记录回归结果');
      await step('打开会话菜单', '#session-menu summary');
      await step('选择并排查看', '#pair-session');
      await step('在右侧打开发布清单', '.pair-options button');
      await wait('#hub-draft');
      await l('#hub-draft').fill('更新测试进度');
      await snap('两栏可以分别起草和追问', '#hub-draft');
      break;
    case 9:
      await step('打开工作区工具', '#workspace-tools');
      await step('查找已有终端', '#workspace-choices #show-available-terminals');
      await step('连接 orbit 工作区的终端', '.available-row button');
      await wait('.available-dialog .xterm');
      await snap('断开连接后，进程仍会运行', '.available-dialog header button:visible', { wait: 550 });
      break;
    case 10: {
      await step('将最新答复转给另一个会话', '.session-message-open');
      await step('选择同目录的「发布清单」', '.session-message input[type=radio]');
      await l('.session-message-draft').fill('请补充到发布清单。');
      await l('.session-message input[type=checkbox]').check();
      await step('勾选附带答复，预览消息', '.session-message button.primary:visible');
      await step('核对内容后发送', page.getByRole('button', { name: '确认发送', exact: true }));
      await wait(page.getByText('已发送。你可以留在当前会话。'));
      await snap('消息已送达，仍留在当前会话');
      break;
    }
    case 12: {
      const hist = page.locator('.child-archive summary').filter({ hasText: '已结束' });
      if (!(await hist.isVisible())) await click('.child-disclosure');
      await step('待处理优先，展开已结束任务', hist);
      await step('查看已收纳的登录测试', page.locator('.child-row').filter({ hasText: '登录回归测试' }));
      await wait('#subtasks');
      await step('在详情里切换子任务', '.child-picker');
      await snap('运行、空闲和结束状态一目了然');
      break;
    }
  }
}
