import { readFile } from 'node:fs/promises';
const extras = {
  15: ['run-preview'],
  17: ['desks', 'paired'],
  20: ['deliverables'],
  21: ['devices'],
  22: ['handoff-scope'],
  24: ['attention'],
};
const titles = [
  [
    '结算页提速',
    '轻舟商店',
    '运费为什么会算三次？',
    '页面初始化、地址回填和手动选择都触发了请求。\n\n**现在只查一次**\n\n相同地址复用结果，换地址时再询价。',
  ],
  [
    '发布前检查',
    '轻舟商店',
    '这次改动怎么验收？',
    '先用两个地址交替下单，核对配送费。再模拟慢网，看旧结果会不会覆盖新地址。',
  ],
  [
    '商品详情页',
    '轻舟商店',
    '把库存信息放到价格旁边。',
    '库存和到货时间已放在同一行，缺货时显示「到货提醒」。',
  ],
  ['图标深色适配', '设计系统', '深色背景里哪些图标不够醒目？', '已提亮返回箭头和搜索框的边框。'],
  ['春季色板', '设计系统', '来一套暖色的组合。', '主色用杏仁黄，背景用米白，正文用石墨灰。'],
  ['西湖日落', '周末计划', '想拍日落，去哪里？', '可以从湖滨走到断桥，拍远山和湖面。'],
];
const app = '/Projects/Store';
const code = `export function shippingFee(region, subtotal) {
  if (subtotal >= 99) return 0

  const base = region === 'local' ? 5 : 12
  return base
}

export function formatFee(fee) {
  return fee === 0 ? '免运费' : '¥' + fee
}`;
const patch = `@@ -8,5 +8,6 @@ export function shippingFee(region, subtotal) {
-  if (subtotal > 99) return 0
+  if (subtotal >= 99) return 0

-  return region === 'local' ? 5 : 12
+  const base = region === 'local' ? 5 : 12
+  return base
 }

@@ -20,3 +21,3 @@ export function formatFee(fee) {
-  return '¥' + fee
+  return fee === 0 ? '免运费' : '¥' + fee
 }`;
// This address is fulfilled entirely from projects-preview.html inside the browser.
const preview = 'http://localhost:5173/';
const rootFiles = ['src', 'styles', 'docs', 'README.md', 'package.json'];
const folderFiles = [
  'address.ts',
  'basket.ts',
  'checkout.ts',
  'format.ts',
  'shipping.ts',
  'shipping.test.ts',
  'tax.ts',
];
const folderRows = (list) => list.map((name) => ({ id: name, name, directory: !name.includes('.') }));
const trees = [
  { path: app, current: true, branch: 'main', choice: 'root' },
  { path: app + '-mobile', branch: 'feature/mobile', choice: 'mobile' },
  { path: app + '-qa', branch: 'release/checkout', choice: 'qa' },
];
export default async function projects(n, { browser, server, html, shot }) {
  const ctx = await browser.newContext({
    viewport: { width: 1120, height: 700 },
    deviceScaleFactor: 1.5,
    locale: 'zh-CN',
    colorScheme: 'dark',
    serviceWorkers: 'block',
    reducedMotion: 'reduce',
  });
  const p = await ctx.newPage();
  p.setDefaultTimeout(2900);

  await ctx.addInitScript(
    ({ n, list }) => {
      localStorage.setItem('supera.language', 'zh-CN');
      localStorage.setItem('supera.view', n === 48 || n === 49 ? 'inbox' : 'follow');
      for (const ext of list) localStorage.setItem('supera.extension.' + ext, 'on');
      Object.defineProperty(navigator, 'clipboard', {
        value: {
          async writeText(s) {
            window.saved = s;
          },
        },
      });
    },
    { n, list: extras[n] || [] },
  );
  const now = Date.now() - 40000;
  const tasks = structuredClone(titles);
  if (n === 17) {
    tasks[0] = [
      '运费规则验收',
      '轻舟商店',
      '新版运费规则上线前怎么验证？',
      '**先检查金额边界。**\n\n- 满 99 元时运费为零。\n- 不满 99 元时按地区计费。\n- 退款后重新核对免邮门槛。',
    ];
    tasks[1] = [
      '配送体验回归',
      '轻舟商店',
      tasks[0][2],
      '**走一遍真实下单流程。**\n\n| 场景 | 预期 |\n|---|---|\n| 切换地址 | 运费更新 |\n| 重复点击 | 只提交一次 |\n| 弱网重试 | 保留选择 |',
    ];
  }
  if (n === 14 || n === 16)
    tasks[0] = [
      '满额免运费',
      '轻舟商店',
      '把免邮门槛改成满 99 元，结算页显示「免运费」。',
      '**结算规则已更新**\n\n- 金额达到 99 元就免运费。\n- 未达到门槛时，仍按地址计算配送费。\n- 结算页的零元运费改为「免运费」。\n\n关键逻辑在 `src/shipping.ts`，边界测试已通过。',
    ];
  if (n === 15 || n === 42)
    tasks[0] = [
      '春季上新页',
      '轻舟商店',
      '启动春季上新页，看看首屏效果。',
      '**本地预览已就绪**\n\n首屏放了春季系列的新款背包。标题和主按钮在左侧，插画在右侧。\n\n开发服务运行在 `localhost:5173`。',
    ];
  if (n === 18)
    tasks[1] = [
      '移动端购物车',
      '轻舟商店',
      '小屏幕上能同时看见总价和结算按钮吗？',
      '**可以。** 底部操作栏已经固定在安全区上方，金额和结算按钮并排显示。\n\n在 360 和 390 像素宽度下都做了检查。',
    ];
  if (n === 20)
    tasks[0] = [
      '结算页验收',
      '轻舟商店',
      '修正运费规则，生成一份验收报告，把复测命令也给我。',
      '运费规则已更新，已通过[验收清单](https://example.com/docs/checkout)中的两组边界测试。\n\n测试报告在 `reports/checkout.html`。在项目目录执行下面的命令，可以单独检查结算页。\n\n```sh\nnpm run test -- checkout\nnpm run report\n```',
    ];
  if (n === 22) tasks[0].push('改完以后呢？', '首屏只发一次请求。切换地址后，运费会重新计算。');
  if (n === 24) tasks[1] = ['结算流程回归', '轻舟商店', '跑一下结算页的回归测试。', ''];
  if (n === 48 || n === 49) {
    tasks[0].push(
      '同一地址需要等多久？',
      '缓存有效期为 **5 分钟**。切换收货地址时会立即重新计算。',
      '库存变化会影响结果吗？',
      '会。数量变化后会重新核对订单金额，避免免邮条件失效。',
      '满 99 元也免邮吗？',
      '**正好 99 元也免邮。** 已加上 98.99 元和 99 元两组边界测试。',
      '配送方式切换后呢？',
      '选择快递或同城配送时，会同时刷新运费和预计送达时间。',
      '有没有覆盖断网重连？',
      '已覆盖。网络恢复后沿用上次填写的地址，重新获取报价。',
      '帮我整理一下验收步骤。',
      '先在结算页切换两个地址，再检查优惠券抵扣后的金额，最后核对确认页的运费。',
      '还需要检查哪些页面？',
      '建议再看 **移动端购物车** 和 **订单确认页**，确保同一商品运费一致。',
    );
  }
  const sessions = tasks.map(([title, category], i) => ({
    id: 't' + (i + 1),
    category,
    title,
    harness: i === 1 && n !== 24 ? 'claude' : 'codex',
    state: n === 24 ? ['done', 'blocked', 'waiting', 'failed', 'done', 'done'][i] : 'done',
    updatedAt: now - [0, 5, 9, 17, 28, 34][i] * 60000,
    createdAt: now - 6000000 - i * 60000,
    cwd:
      n === 40
        ? '/Projects/Store/web/checkout'
        : i === 1 && n === 18
          ? app + '-mobile'
          : i < 3
            ? app
            : i < 5
              ? '/Projects/Icons'
              : '/Projects/Lake',
    chat: n !== 24 || i !== 3,
  }));
  const snapshots = sessions.map((s, i) => {
    const t = tasks[i],
      timeline = [];
    for (let j = 2; j < t.length; j += 2)
      timeline.push({
        id: 'turn' + j,
        status: t[j + 1] ? 'completed' : 'running',
        startedAt: s.updatedAt - (t.length - j - 2) * 140000,
        steps: [],
        durationMs: 5200 + i * 1800,
        messages: [
          { role: 'user', id: 'q' + j, text: t[j] },
          ...(t[j + 1] ? [{ role: 'assistant', id: 'a' + j, text: t[j + 1] }] : []),
        ],
      });
    return {
      threadId: '01901234-1234-789a-8cde-123456789ab' + i,
      status: n === 24 && i === 1 ? 'approval' : 'ready',
      timeline,
      messages: timeline.flatMap((t) => t.messages),
      trace: timeline.map((r) => ({
        status: r.status,
        steps: [],
        durationMs: r.durationMs,
        startedAt: r.startedAt,
        ...(n === 20 &&
          i === 0 && {
            files: [
              { name: 'checkout.html', kind: 'add' },
              { name: 'shipping.ts', kind: 'update' },
            ],
          }),
        promptId: r.messages[0].id,
        answerId: r.messages[1]?.id,
      })),
    };
  });
  const extensions = {
    approvals: n === 24,
    'codex-http': false,
    permissions: false,
    changes: n === 14 || n === 16 || n === 20,
    subtasks: false,
    'project-files': n === 16,
    worktrees: n === 18,
    'category-review': false,
  };
  const harnesses = [
    { id: 'codex', available: true, label: 'Codex' },
    { id: 'claude', available: true, label: 'Claude Code' },
  ];
  const router = { configured: true, provider: 'http', model: 'DeepSeek Flash' };
  let dispatchCount = 0;
  const sockets = [];
  await ctx.routeWebSocket('**/*', (sock) => {
    sock.onMessage(() => {});
    sockets.push(sock);
    sock.send(JSON.stringify({ type: 'status', status: 'attached' }));
  });
  await ctx.route('**/*', async (route) => {
    const req = route.request();
    const doc = (body) => route.fulfill({ contentType: 'text/html', body });
    if (req.url() === preview)
      return doc(await readFile(new URL('projects-preview.html', import.meta.url), 'utf8'));
    if (!req.url().startsWith(server.url)) return route.abort();
    const u = new URL(req.url()),
      path = u.pathname;
    if (path === '/') return doc(html);
    if (!path.startsWith('/api/')) return route.continue();
    const ok = (json) => route.fulfill({ json });
    if (path === '/api/sessions')
      return ok(
        u.searchParams.get('view') === 'desks'
          ? { sessions }
          : {
              sessions,
              harnesses,
              extensions,
              router,
              handoffEnabled: n === 22,
              handoffAvailable: n === 22,
            },
      );
    if (path === '/api/route/plan' && n === 47)
      return ok({
        mode: 'model',
        action: 'continue',
        routeId: 'demo',
        title: sessions[0].title,
        sessionId: 't1',
        harness: 'codex',
      });
    if (path === '/api/route/dispatch' && n === 47) {
      ++dispatchCount;
      return route.fulfill({
        status: 502,
        json: { error: '投递未确认。请先查看目标会话，再决定是否重新发送。' },
      });
    }
    if (path === '/api/route/local') return ok({ state: 'off' });
    if (path === '/api/route/detect') return ok(router);
    if (path.endsWith('/model')) return ok({ model: 'gpt-6.3-astra' });
    if (path.endsWith('/chat'))
      return ok(snapshots[sessions.findIndex((s) => path.includes('/' + s.id + '/'))]);
    if (path === '/api/devices')
      return ok({
        devices: [
          { alias: 'studio', port: 4317 },
          { alias: 'build-linux', port: 4317 },
          { alias: 'lab', port: 5050 },
        ],
      });
    const post = req.postData() ? req.postDataJSON() : {};
    if (path === '/api/directories') {
      const current = post.path || app;
      return ok({
        path: current,
        parent: '/Projects',
        entries: [
          'assets',
          'components',
          'design-system',
          'docs',
          'mobile',
          'ops',
          'storefront',
          'storefront-tests',
          'tools',
          'web',
        ].map((name) => ({ name, path: current + '/' + name })),
      });
    }
    if (path.endsWith('/extensions/changes'))
      return ok(
        post.file
          ? { patch }
          : {
              branch: 'feature/checkout',
              directory: 'Store',
              files: [
                { id: 's', name: 'src/shipping.ts', group: 'working', state: 'M' },
                { id: 't', name: 'test/shipping.spec.ts', group: 'working', state: 'A' },
                { id: 'c', name: 'src/checkout.ts', group: 'staged', state: 'M' },
                {
                  id: 'r',
                  name: n === 20 ? 'reports/checkout.html' : 'docs/release.md',
                  group: 'untracked',
                  state: '?',
                },
              ],
            },
      );
    if (path.endsWith('/extensions/project-files'))
      return ok(
        !post.item
          ? { items: folderRows(rootFiles) }
          : post.item === 'src'
            ? { items: folderRows(folderFiles) }
            : { text: code },
      );
    if (path.endsWith('/extensions/worktrees'))
      return ok(post.choice ? { cwd: trees.find((t) => t.choice === post.choice).path } : { items: trees });
    if (path.endsWith('/extensions/approvals'))
      return ok({
        approval: {
          command: 'npm run test -- checkout',
          reason: '运行结算页回归测试，检查免邮规则和地址切换。',
          cwd: app,
          token: 'demo',
          decisions: ['accept', 'decline'],
        },
      });
    if (path.endsWith('/handoff') && post.action === 'preview') {
      const rounds = snapshots[0].timeline.slice(post.scope === 'last' ? -1 : 0);
      return ok({
        from: 'codex',
        to: 'claude',
        scope: post.scope,
        token: 'preview',
        cwd: app,
        count: rounds.length,
        excerpt: rounds
          .map((t) => '用户：' + t.messages[0].text + '\n助手：' + t.messages[1].text.replaceAll('**', ''))
          .join('\n\n'),
      });
    }

    return ok({});
  });
  const $ = (a) => (typeof a === 'string' ? p.locator(a) : a);
  const snap = (label, loc) => shot(p, label, loc);
  const click = async (label, loc) => {
    await snap(label, loc);
    await $(loc).click();
  };
  const pair = async () => {
    const row = $('.session-row[data-session-id=t2]');
    await row.hover();
    const control = row.locator('..').locator('.session-pair');
    await control.click();
    await $('#hub-thread .hub-answer').first().waitFor();
  };
  const sm = '#session-menu > summary',
    rail = '#rail-view',
    term = '#terminal-tab';
  try {
    await p.goto(server.url);
    if (n === 48 || n === 49) await $('#hub-log [data-key="t1/turn8"]').waitFor();
    else await $('#chat-history .assistant').last().waitFor();
    await p.waitForTimeout(200);
    switch (n) {
      case 47: {
        const line = '再检查一下切换地址时的运费计算。';
        await $('#route-draft').fill(line);
        await click('发出一条追问', '#route-send');
        await $('#route-feedback').waitFor();
        await click('没有收到回执，再次点发送', '#route-send');
        const dialog = $('dialog.delivery-review[open]');
        await dialog.waitFor();
        await click('核对原会话后，点击已核对', dialog.locator('button.primary'));
        if (dispatchCount !== 1 || (await $('#route-draft').inputValue()) !== line)
          throw new Error('Resend guard failed');
        await snap('原文留在草稿里，不会自动重发');
        break;
      }
      case 48:
      case 49: {
        if (await $('#hub-side-close').isVisible()) await $('#hub-side-close').click();
        await p.waitForTimeout(200);
        const key = 't1/turn8';
        const link = $('#hub-log [data-key="' + key + '"] .hub-target');
        await link.evaluate((el) => el.scrollIntoView({ block: 'center' }));
        await p.waitForTimeout(300);
        if (n === 49) {
          await click('在汇总里点开之前的免邮问答', link);
          await $('#hub-thread [data-key="' + key + '"].turn-located').waitFor();
          await click('右栏定位原问答，点箭头回最新', '#hub-detail-jump');
          await $('#hub-detail-jump').waitFor({ state: 'hidden' });
          await snap('回到同一会话的最新一轮');
        } else {
          await snap('上翻汇总，阅读之前的对话');
          const s = snapshots[0];
          const row = {
            id: 'turn18',
            startedAt: Date.now() - 1500,
            durationMs: 1500,
            status: 'completed',
            steps: [],
            messages: [
              { id: 'q18', role: 'user', text: '帮我核对这两个页面的运费。' },
              {
                id: 'a18',
                role: 'assistant',
                text: '**两处金额一致。** 购物车和订单确认页都已正确显示满额免邮。',
              },
            ],
          };
          s.timeline.push(row);
          s.messages.push(...row.messages);
          s.trace.push({
            promptId: 'q18',
            answerId: 'a18',
            status: row.status,
            steps: [],
            startedAt: row.startedAt,
            durationMs: row.durationMs,
          });
          sessions[0].updatedAt = Date.now();
          await p.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
          await $('#hub-jump[data-new-reply]').waitFor();
          await click('新回复来了，阅读位置保持不变', '#hub-jump[data-new-reply]');
          await $('#hub-jump[data-new-reply]').waitFor({ state: 'hidden' });
          await snap('点击提示，跳到新回复');
        }
        break;
      }
      case 40:
        await click('点击标题旁的文件夹名称', '.session-identity .task-directory');
        await click('查看完整目录，点击复制路径', '#session-path button');
        await snap('已复制，可粘贴到其他工具');
        break;
      case 41:
        await $('#new-session').click();
        await click('在新会话里选择工作区', '#choose-directory');
        await $('.directory-row').first().waitFor();
        await snap('在路径末尾输入几个字母', '#directory-location');
        await $('#directory-location').fill(app + '/stfr');
        await click('用 stfr 找到 storefront', $('.directory-row').first());
        await click('确认使用这个目录', '#directory-confirm');
        await $('#route-draft').fill('帮我检查一下首页的移动端布局。');
        await snap('带着选好的工作区开始对话');
        break;
      case 42: {
        const land = await ctx.newPage();
        await land.goto(preview);
        await land.evaluate(() => document.fonts.ready.then(() => true));
        const src = (await land.screenshot({ scale: 'css' })).toString('base64');
        await land.close();
        await $('#route-draft').fill('能把这个页面也适配到手机上吗？');
        await p.evaluate((src) => {
          const dataTransfer = new DataTransfer();
          dataTransfer.items.add(
            new File([Uint8Array.from(atob(src), (x) => x.charCodeAt(0))], '春季上新页.png', {
              type: 'image/png',
            }),
          );
          window.demoDrag = (type) =>
            document
              .querySelector('#route-draft')
              .dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer }));
        }, src);
        await p.evaluate(() => window.demoDrag('dragover'));
        await $('#route-form.image-drop').waitFor();
        await snap('把页面截图拖到输入框', '#route-draft');
        await p.evaluate(() => window.demoDrag('drop'));
        await click('点击缩略图查看原图', '.image-preview');
        await $('.image-viewer[open]').waitFor();
        await snap('发送前，先核对图片细节');
        await p.keyboard.press('Escape');
        await snap('按 Esc 回到草稿，附件仍保留');
        break;
      }
      case 14:
        await click('打开工作区改动', '.workspace-changes:visible');
        await snap('按文件名筛选变更', '.changes-filter');
        await $('.changes-filter').fill('shipping');
        await click('查看运费规则的改动', $('.changes-file').first());
        await $('.patch-lines').waitFor();
        await snap('红色是删除，绿色是新增');
        break;
      case 16:
        await click('点开当前工作目录', '.session-identity .task-directory');
        await click('选择浏览项目文件', '#session-path .browse-project');
        await click('进入源码目录', $('.project-item').filter({ hasText: 'src' }));
        await $('.project-filter').fill('ship');
        await click('筛选并打开运费文件', $('.project-item').filter({ hasText: 'shipping.ts' }));
        await $('.project-line').first().waitFor();
        await snap('不离开对话就能查看源码');
        break;
      case 17:
        await pair();
        await click('打开工作区快照', '.desk-open');
        await $('.desk-name').fill('上线前双栏验收');
        await click('给当前双栏布局命名并保存', '.desk-save');
        await $('.desk-restore').waitFor();
        await $('.desk-close').click();
        await p.reload();
        await $('#chat-history .assistant').last().waitFor();
        await $('.session-row[data-session-id=t3]').click();
        await click('换了任务，也能找回旧布局', '.desk-open');
        await click('选择刚保存的快照', '.desk-restore');
        await $('#hub-thread .hub-answer').first().waitFor();
        await snap('上一次的两栏对话都回来了');
        break;
      case 18:
        await click('打开会话菜单', sm);
        await click('查看已有的 Git 工作树', '.worktrees-open');
        await click('回到移动端分支的现有任务', $('.worktree').nth(1).locator('.worktree-task'));
        await $('#active-title').filter({ hasText: '移动端购物车' }).waitFor();
        await snap('进入对应目录，原分支保持不动');
        break;
      case 20: {
        await click('打开会话菜单', sm);
        await click('打开这次会话的产物', '.outputs-open');
        const writes = $('.reply-outputs .output-record');
        await writes.filter({ hasText: 'shipping.ts' }).waitFor();
        await snap('区分工具新增和修改的文件', writes.filter({ hasText: 'checkout.html' }));
        const snippet = $('.reply-outputs .output-row').filter({ hasText: 'npm run test' });
        await click('展开答复里附带的复测命令', snippet.locator('summary'));
        await snippet.locator('pre').scrollIntoViewIfNeeded();
        await snap('文件、链接和命令都能回到原文', snippet.locator('.output-locate'));
        await click('另看整个工作区的改动', '.output-workspace button');
        await click('打开运费规则的 Git 差异', $('.changes-file').filter({ hasText: 'shipping.ts' }));
        await $('.patch-lines').waitFor();
        await snap('工作区也会包含其他任务的改动');
        break;
      }
      case 21:
        await click('打开设置', '#open-settings');
        await click('进入扩展', '#extensions-tab');
        await $('#extension-query').fill('SSH');
        await click('在「设备与权限」中管理 SSH 设备', '#show-devices');
        await click('复制工作站的连接命令', $('.device-copy').first());
        await snap('粘到终端后再执行连接');
        break;
      case 22:
        await click('打开会话菜单', sm);
        await click('选择用 Claude Code 接续', '#active-handoff');
        await click('把接续范围收窄到最近一轮', '#handoff-preview button[data-scope=last]');
        await $('#route-draft').fill('帮我检查一下弱网下的表现。');
        await snap('核对目录和摘录，再决定是否发送');
        break;
      case 24:
        await click('打开侧栏的会话菜单', rail);
        await click('进入待处理中心', '#rail-choices #show-attention');
        await click('优先查看需要确认的任务', $('.attention-item').filter({ hasText: '结算流程回归' }));
        await $('.command-card').first().waitFor();
        await snap('回到原会话，核对命令再决定');
        break;
      case 15: {
        await click('切换到终端', term);
        await $('#terminal-surface textarea:enabled').waitFor({ state: 'attached' });
        sockets
          .at(-1)
          .send(
            Buffer.from(
              '\x1b[36m~/Projects/Store\x1b[0m  \x1b[32mmain\x1b[0m  ❯  npm run dev\r\n\r\n> store@1.0.0 dev\r\n> vite\r\n\r\n  \x1b[1;32mVITE\x1b[0m   ready in 183 ms\r\n\r\n  \x1b[32m➜\x1b[0m  Local:    \x1b[36m' +
                preview +
                '\x1b[0m\r\n  \x1b[32m➜\x1b[0m  press h + enter to show help\r\n',
            ),
          );
        await $('a.run-preview').first().waitFor();
        const popup = ctx.waitForEvent('page', { timeout: 5000 });
        await click('点击本机地址的预览入口', $('a.run-preview').first());
        const q = await popup;
        await q.waitForLoadState();
        await shot(q, '新窗口打开本机开发页面', null);
        break;
      }
    }
  } finally {
    await ctx.close();
  }
}
