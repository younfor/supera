import { ui, original } from './i18n.mjs';
// Only bundled modules may be activated. A preference is a boolean, never
// a script name or a URL supplied by the workspace, model or storage.
export const conversation = { compact: false, approval: null };
export const EXTENSION_API_VERSION = 1;

class IncompatibleExtension extends Error {}

// An omitted declaration always means the original v1 contract, even if
// a future host bumps its version. Reject unknown versions before activation.
function checkVersion(version = 1) {
  if (version !== EXTENSION_API_VERSION) throw new IncompatibleExtension('扩展接口版本不兼容');
}

function install(key, value, signal) {
  if (signal.aborted) return;
  const previous = conversation[key];
  conversation[key] = value;
  signal.addEventListener('abort', () => {
    conversation[key] = previous;
    // A callback can fail mid-render. Finish that render before falling back.
    queueMicrotask(() => document.dispatchEvent(new Event('conversation-settings')));
  }, { once: true });
  document.dispatchEvent(new Event('conversation-settings'));
}

// Only offer the guide on machines with a shell but no assistant. A running
// session can outlive its executable, so preserve that workspace too.
export function needsSetup(tools, sessions) {
  return Boolean(tools?.some(t => t.id === 'shell' && t.available)) &&
    !tools.some(t => t.id !== 'shell' && t.available) &&
    !sessions.some(s => !s.archived && s.state !== 'finished' && s.harness !== 'shell');
}

const catalog = [
  {
    id: 'extension-filter', core: true, title: '扩展筛选', apiVersion: 1, defaultOn: true,
    note: '按名称、用途或启用状态筛选此列表。',
    load: () => import('./extensions/extension-filter.mjs'),
  },
  {
    id: 'first-use', title: '首次使用引导', apiVersion: 1, defaultOn: true,
    note: '未检测到编程助手时，显示终端入口和安装提示。',
    load: () => import('./extensions/first-use.mjs'),
  },
  {
    id: 'route-flight', core: true, title: '跨会话动效', apiVersion: 1, defaultOn: true,
    note: '跟随模式切换任务时，消息飞向侧栏，再展开目标会话。尊重系统的减少动态效果设置。',
    load: () => import('./extensions/route-flight.mjs'),
  },
  {
    id: 'codex-http', title: 'Codex 网络兼容模式', workspace: true, settingOnly: true, defaultOn: false,
    note: '仅新建的 Codex 会话改用 HTTP，适合 WebSocket 连接反复超时的网络。使用独立的服务标识，原会话和配置文件不变。',
  },
  {
    id: 'workspace-routing', title: '智能工作区路由', workspace: true, settingOnly: true,
    note: '提到项目名时，在对应目录的会话里匹配。遇到同名目录会先让你选择。仅使用当前会话列表，不扫描磁盘。',
  },
  {
    id: 'retrieval', title: '近期会话检索', workspace: true, settingOnly: true,
    note: '从标题、任务摘要和已读问答匹配追问。问答关键词仅在本机保留 30 分钟，关闭即清空。',
  },
  {
    id: 'temporary', title: '临时会话', apiVersion: 1, workspace: true, defaultOn: false,
    note: '在新会话中单独聊天，不参与汇总、路由和分类。原生工具仍可能保留记录。',
    load: () => import('./extensions/temporary.mjs'),
  },
  {
    id: 'category-review', operation: true, title: '重新分类', workspace: true, timeout: 23000,
    note: '从侧栏「自动分类」菜单预览建议。只移动你勾选的会话。',
    load: () => import('./extensions/category-review.mjs'),
  },
  {
    id: 'related', operation: true, readsSession: true, title: '相关会话', workspace: true, apiVersion: 1, defaultOn: false,
    note: '从已分类会话的「…」中找同目录的相关会话，勾选后归到同一分类。',
    load: () => import('./extensions/related.mjs'),
  },
  {
    id: 'paired', title: '并排查看', apiVersion: 1, defaultOn: false,
    note: '从侧栏或会话「…」固定另一个任务。两栏可以分别对话或查看终端。',
    load: () => import('./extensions/paired.mjs'),
  },
  {
    id: 'compare', title: '答复对照', apiVersion: 1, defaultOn: false,
    note: '在并排的两个对话中对照已完成的答复。需要开启「并排查看」。',
    load: () => import('./extensions/compare.mjs'),
  },
  {
    id: 'deliverables', title: '答复中的成果', apiVersion: 1, defaultOn: false,
    note: '从会话菜单查找已显示的答复中的链接、文件路径和代码，点选可定位原文。',
    load: () => import('./extensions/deliverables.mjs'),
  },
  {
    id: 'available-terminals', local: true, title: '连接已有终端', apiVersion: 1, workspace: true,
    note: '从侧栏分类菜单连接本工作区的独立终端。仅限本机，断开后进程继续运行。',
    load: () => import('./extensions/available-terminals.mjs'),
  },
  {
    id: 'run-preview', local: true, title: '运行预览', apiVersion: 1, defaultOn: false,
    note: '终端显示本机开发地址时，点标题栏的地址打开预览。',
    load: () => import('./extensions/run-preview.mjs'),
  },
  {
    id: 'services', local: true, title: '运行服务', apiVersion: 1, defaultOn: false,
    note: '从侧栏分类菜单查看本页见过的开发地址，回到对应终端。',
    load: () => import('./extensions/services.mjs'),
  },
  {
    id: 'devices', local: true, title: 'SSH 设备', apiVersion: 1, defaultOn: false,
    note: '从分类菜单查看本机登记的设备，复制连接命令。',
    load: () => import('./extensions/devices.mjs'),
  },
  {
    id: 'handoff-scope', title: '接续范围', apiVersion: 1, defaultOn: false,
    note: '跨工具接续时，核对工作目录，选择带入最近一轮或近期对话。',
    load: () => import('./extensions/handoff-scope.mjs'),
  },
  {
    id: 'quick-draft', mac: 0, local: true, title: 'Mac 快速草稿', apiVersion: 1, defaultOn: false,
    note: '按 ⌥⇧空格随手记下想法。⌘↩ 带回空白主输入框，不会发送。',
    load: () => import('./extensions/quick-draft.mjs'),
  },
  {
    id: 'task-status', mac: 1, local: true, title: 'Mac 菜单栏任务', apiVersion: 1, defaultOn: false,
    note: '在菜单栏查看运行、等待和失败的数量，点开回到工作区。',
    load: () => import('./extensions/task-status.mjs'),
  },
  {
    id: 'selection-service', mac: 2, local: true, title: 'Mac 剪贴板草稿', apiVersion: 1, defaultOn: false,
    note: '从「编辑」菜单预览复制的文字，确认后带入空白草稿。',
    load: () => import('./extensions/selection-service.mjs'),
  },
  {
    id: 'extension-timing', local: true, title: '扩展性能', apiVersion: 1, defaultOn: false,
    note: '在本页查看扩展的导入和激活用时。计时从开启后开始。',
    load: () => import('./extensions/extension-timing.mjs'),
  },
  {
    id: 'session-window', local: true, title: '独立阅读窗口', apiVersion: 1, defaultOn: false,
    note: '从会话菜单单独打开本机已完成的问答。只读，不会启动另一个任务。',
    load: () => import('./extensions/session-window.mjs'),
  },
  {
    id: 'shortcuts', title: '快捷键一览', local: true, apiVersion: 1, defaultOn: false,
    note: '在设置顶部查看当前平台和已启用功能的快捷键。',
    load: () => import('./extensions/shortcuts.mjs'),
  },
  {
    id: 'focus-mode', title: '专注模式', apiVersion: 1, defaultOn: false,
    note: '在会话菜单放大当前会话，退出后恢复两侧布局。',
    load: () => import('./extensions/focus-mode.mjs'),
  },
  {
    id: 'resources', local: true, title: '机器资源概览', apiVersion: 1, defaultOn: false,
    note: '从分类菜单查看本机负载、内存和工作区服务进程用量。',
    load: () => import('./extensions/resources.mjs'),
  },
  {
    id: 'resume-native', local: true, title: '恢复入口', apiVersion: 1, defaultOn: false,
    note: '在会话菜单复制原生恢复命令和工作目录。已退出时使用工具自带的会话选择器。',
    load: () => import('./extensions/resume-native.mjs'),
  },
  {
    id: 'attention', title: '待处理中心', apiVersion: 1, defaultOn: false,
    note: '点侧栏待处理数量，查看哪些会话在等输入或执行失败。',
    load: () => import('./extensions/attention.mjs'),
  },
  {
    id: 'phone-approvals', phone: true, title: '手机确认卡布局', apiVersion: 1, defaultOn: false,
    note: '在配对手机上显示命令执行位置，放大原有确认卡的按钮。',
    load: () => import('./extensions/phone-approvals.mjs'),
  },
  {
    id: 'desks', local: true, title: '工作区快照', apiVersion: 1, defaultOn: false,
    note: '保存当前会话和分栏布局，稍后在本机恢复。聊天记录仍由原工具保管。',
    load: () => import('./extensions/desks.mjs'),
  },
  {
    id: 'session-message', operation: true, title: '跨会话发送', workspace: true, apiVersion: 1, defaultOn: false,
    note: '在最新答复下点「发给…」，预览后发给同目录的空闲会话。可选附上答复。',
    load: () => import('./extensions/session-message.mjs'),
  },
  {
    id: 'collaboration', title: '协作概览', apiVersion: 1, defaultOn: false,
    note: '从侧栏分类菜单查看各会话的子任务和消息方向。需要开启「原生子任务」。',
    load: () => import('./extensions/collaboration.mjs'),
  },
  {
    id: 'subtasks', operation: true, title: '原生子任务', workspace: true,
    note: '点会话名前的箭头查看子任务。运行时可接入终端，结束后收起，保留可读取的对话。',
    load: () => import('./extensions/subtasks.mjs'),
  },
  {
    id: 'subtask-lifecycle', title: '子任务收纳', apiVersion: 1, defaultOn: false,
    note: '优先展示等待输入的子任务，收起空闲和已结束的任务。需要开启「原生子任务」。',
    load: () => import('./extensions/subtask-lifecycle.mjs'),
  },
  {
    id: 'relay-notes', title: '跨会话消息与通知', workspace: true, settingOnly: true,
    note: '为智能体互发的消息标注来源，并向父会话自动发送子任务状态，可能触发新一轮回复。仅影响此工作区。',
  },
  {
    id: 'relay', core: true, title: '跨会话消息卡片', defaultOn: true,
    note: '将带来源标记的消息显示为卡片。关闭后显示原文，不改变消息收发。',
    load: () => import('./extensions/relay.mjs'),
  },
  {
    id: 'compact', core: true, title: '精简汇总', defaultOn: true,
    note: '主栏只展示问题、任务状态和答复。点任务名在右栏查看完整过程。',
    load: async () => ({ activate: ({ signal }) => install('compact', true, signal) }),
  },
  {
    id: 'delivery-review', core: true, title: '重发前核对', apiVersion: 1, defaultOn: true,
    note: '上次投递结果不明时，再发同一条消息前提醒你检查目标会话。',
    load: () => import('./extensions/delivery-review.mjs'),
  },
  {
    id: 'new-reply', core: true, title: '新回复提示', apiVersion: 1, defaultOn: true,
    note: '回看历史时，点亮的向下箭头可跳到新回复的开头。',
    load: () => import('./extensions/new-reply.mjs'),
  },
  {
    id: 'turn-links', core: true, title: '定位原对话', apiVersion: 1, defaultOn: true,
    note: '在汇总中点任务名，右栏跳到对应问答。点向下箭头回到最新。',
    load: () => import('./extensions/turn-links.mjs'),
  },
  {
    id: 'permissions', operation: true, title: '会话权限菜单', workspace: true,
    note: '在输入框旁调整当前 Codex 会话的批准方式。关闭菜单会保留已有权限。',
    load: () => import('./extensions/permissions.mjs'),
  },
  {
    id: 'approvals', operation: true, title: '命令确认卡片', workspace: true,
    note: '在对话中处理 Codex 的单次本机命令请求。其他确认仍在终端完成。',
    load: () => import('./extensions/approvals.mjs'),
  },
  {
    id: 'changes', operation: true, readsSession: true, title: '工作区改动', workspace: true,
    note: '点会话右上角的 Git 图标查看文件差异。',
    load: () => import('./extensions/changes.mjs'),
  },
  {
    id: 'project-files', operation: true, readsSession: true, local: true, title: '项目文件', apiVersion: 1, workspace: true, defaultOn: false,
    note: '从会话的工作目录浏览 Git 已跟踪的文本文件。仅本机，只读。',
    load: () => import('./extensions/project-files.mjs'),
  },
  {
    id: 'worktrees', operation: true, readsSession: true, local: true, title: 'Git 工作树', workspace: true, apiVersion: 1, defaultOn: false,
    note: '从会话菜单查看分支和已有工作树，切回会话或在对应目录开始新对话。',
    load: () => import('./extensions/worktrees.mjs'),
  },
  {
    id: 'desktop', apiVersion: 1, title: '在 Mac 打开', defaultOn: true,
    note: '开启后，点侧栏底部的「本地工作区」即可在客户端继续工作。',
    load: () => import('./extensions/desktop.mjs'),
  },
  {
    id: 'drafts', title: '刷新后找回草稿', defaultOn: false,
    note: '在当前标签页暂存未发文字，恢复追问时核对原会话。关闭后清除备份。',
    load: () => import('./extensions/drafts.mjs'),
  },
  {
    id: 'directory', core: true, title: '显示工作目录', defaultOn: true,
    note: '在标题和汇总对话中显示目录，点开可复制完整路径。',
    load: () => import('./extensions/directory.mjs'),
  },
  {
    id: 'folders', core: true, apiVersion: 1, title: '工作区模糊匹配', defaultOn: true,
    note: '输入文件夹名或简写，按 Tab 补全路径，回车进入目录。',
    load: () => import('./extensions/folders.mjs'),
  },
  {
    id: 'images', core: true, title: '图片拖放与预览', defaultOn: true,
    note: '将图片拖到主输入框，点缩略图查看原图。',
    load: () => import('./extensions/images.mjs'),
  },
  {
    id: 'suggestions', core: true, title: '会话建议', defaultOn: true,
    note: '匹配不明确时，推荐相关任务。点选后发送。',
    load: () => import('./extensions/suggestions.mjs'),
  },
  {
    id: 'route-learning', title: '记住候选偏好', apiVersion: 1, defaultOn: false,
    note: '同一话题再次出现相同候选时，标出上次选中并成功发送的会话。只在本页记住 15 分钟，仍需点选。',
    load: () => import('./extensions/route-learning.mjs'),
  },
  {
    id: 'code', core: true, title: '代码块工具', defaultOn: true,
    note: '复制、换行或折叠长代码。',
    load: () => import('./extensions/code.mjs'),
  },
  {
    id: 'shared-context', title: '汇总对话引用', apiVersion: 1, workspace: true, defaultOn: false,
    note: '点「引用」，或把侧栏会话、问答下的「引用」拖到输入框。预览后发给同目录的另一条 Codex 会话，仅限最近 30 分钟已展示的问答。',
    load: () => import('./extensions/shared-context.mjs'),
  },
  {
    id: 'text-import', title: '拖入文字摘录', apiVersion: 1, defaultOn: false,
    note: '在会话中拖入选文或小型纯文本文件。先预览，再插入草稿，发送前仍可修改。',
    load: () => import('./extensions/text-import.mjs'),
  },
  {
    id: 'native-templates', title: '任务模板', apiVersion: 1, defaultOn: false,
    note: '选模板、填参数，预览后插入主输入框。不会自动发送或启动任务。',
    load: () => import('./extensions/native-templates.mjs'),
  },
  {
    id: 'quote', core: true, title: '选文引用', defaultOn: true,
    note: '选中回复中的文字，引用到同一栏的输入框。',
    load: () => import('./extensions/quote.mjs'),
  },
];

export const suggestions = { render: null };
const decorators = new Set();
export function decorateMarkdown(body) {
  for (const decorate of decorators) decorate(body);
}

export function lifecycle({ load, apiVersion, context, error, activity }) {
  let current;
  return async enabled => {
    if (Boolean(current) === enabled) return;
    current?.abort();
    current = undefined;
    if (!enabled) { activity?.('off'); return; }
    const controller = current = new AbortController();
    const { signal } = controller;
    function fail(reason) {
      if (current !== controller || signal.aborted) return;
      current = undefined;
      controller.abort();
      activity?.('paused');
      error(reason);
    }
    // Host callbacks run long after activation. Leave synchronous render
    // results synchronous and contain late failures in their own activation.
    function guard(fn, fallback) {
      if (typeof fn !== 'function') throw new IncompatibleExtension('缺少扩展接口');
      return (...args) => {
        if (!signal.aborted) {
          try {
            const value = fn(...args);
            return value?.then ? Promise.resolve(value).catch(fail) : value;
          } catch (reason) { fail(reason); }
        }
        return fallback?.();
      };
    }
    try {
      checkVersion(apiVersion);
      activity?.('loading');
      const plugin = await load();
      if (signal.aborted) return;
      checkVersion(plugin?.apiVersion);
      if (typeof plugin?.activate !== 'function') throw new IncompatibleExtension('缺少扩展入口');
      const hooks = typeof context === 'function' ? context({ signal, guard }) : context;
      await plugin.activate({ ...hooks, apiVersion: EXTENSION_API_VERSION, signal });
      if (!signal.aborted) activity?.('active');
    } catch (reason) {
      fail(reason);
    }
  };
}

// Static impact descriptions describe where a hook runs, not benchmark estimates.
export const chatImpact = Object.freeze({
  paired: ['按需', '只同步固定的会话。收起后断开它的终端连接，任务继续运行。'],
  compare: ['按需', '使用已显示的答复，不会再调用模型。'],
  related: ['按需', '只在打开时匹配标题，不读取聊天记录，不调用模型。'],
  temporary: ['新建会话', '仅在创建时标记会话，后续消息直发。'],
  'delivery-review': ['发送前', '只在当前页比对未确认的消息，不读取历史或请求模型。'],
  'new-reply': ['消息渲染', '比较已有的回复状态，不增加轮询或模型请求。'],
  'turn-links': ['会话切换', '只定位已经显示的问答，不额外读取会话。'],
  'route-flight': ['会话切换', '仅自动切换时播放，不等待动画结束再投递。'],
  'codex-http': ['新建会话', '启动前检查 Codex 配置，跳过 WebSocket 重试。'],
  retrieval: ['发送前', '本机检索，命中时跳过路由模型。'],
  'workspace-routing': ['发送前', '本机比对项目名，唯一命中时跳过路由模型。'],
  subtasks: ['会话刷新', '会话列表包含子任务，并订阅任务变化。'],
  'subtask-lifecycle': ['会话刷新', '按已有状态整理子任务，不增加请求。'],
  'available-terminals': ['按需', '打开时读取列表，选择后连接，不参与路由。'],
  'run-preview': ['按需', '只在当前终端有输出时检查可见行，不扫描端口。'],
  deliverables: ['按需', '仅在打开时整理当前答复，不访问链接或读取文件。'],
  services: ['按需', '与运行预览共用终端输出检测，不探测服务状态。'],
  devices: ['按需', '打开时只读本机设备列表，不自动连接。'],
  'handoff-scope': ['按需', '仅切换工具和调整范围时更新预览。'],
  'extension-filter': ['按需', '打开扩展设置后才加载。'],
  'quick-draft': ['按需', '开启后注册系统快捷键，仅在带回时编辑草稿。'],
  'task-status': ['会话状态', '复用已有会话更新，只同步数量。'],
  'selection-service': ['按需', '仅在点击菜单时读取剪贴板中的文字。'],
  'extension-timing': ['按需', '仅记录本页扩展激活，关闭即清空。'],
  'session-window': ['按需', '只在打开或手动刷新时复制当前问答。'],
  shortcuts: ['按需', '仅在打开时整理快捷键。'],
  'focus-mode': ['按需', '仅调整当前会话布局，保留两侧的连接。'],
  resources: ['按需', '仅在打开或手动刷新时读取，不扫描进程。'],
  'resume-native': ['按需', '点开时核对会话，不自动启动进程。'],
  attention: ['按需', '复用会话状态，不额外轮询。'],
  'phone-approvals': ['等待批准', '只调整已有卡片，不改变批准权限。'],
  worktrees: ['按需', '只在查看和选择时读取 Git，不切换分支。'],
  'project-files': ['按需', '点击目录或文件才读取，不参与聊天和路由。'],
  desks: ['按需', '仅在恢复时核对原会话，不启动终端或发送消息。'],
  'session-message': ['按需', '只在预览和发送时核对两个会话，不自动共享记录。'],
  collaboration: ['按需', '只在打开概览时整理已有任务和页面上的消息标记。'],
  'relay-notes': ['消息收发', '处理跨会话消息来源和回执。'],
  relay: ['消息渲染', '识别并绘制跨会话卡片。'],
  compact: ['消息渲染', '精简汇总内容，减少主栏渲染。'],
  permissions: ['会话切换', '为当前会话加载权限选项。'],
  approvals: ['等待批准', '仅在检测到待确认请求时读取终端。'],
  drafts: ['刷新时', '仅在本标签页保存草稿，恢复时不会发送。'],
  images: ['拖放图片', '仅处理拖入的图片和预览。'],
  suggestions: ['路由结果', '仅在不确定时显示候选，不增加模型请求。'],
  'route-learning': ['路由结果', '仅影响候选顺序，最多记住 16 组，不保存消息。关闭或刷新即清空。'],
  code: ['消息渲染', '检查 Markdown 代码块并添加工具栏。'],
  quote: ['选择文字', '监听选区和滚动以定位引用按钮。'],
  'text-import': ['按需', '仅在拖入时在本机读取和检查文字。'],
  'native-templates': ['按需', '仅在选择模板时处理文字。导入 Markdown 时忽略启动配置。'],
  'shared-context': ['发送前', '只用已显示的问答，不调用额外模型。'],
});

const builtinKey = id => 'supera.builtin.' + id;
function readPreference(key) {
  try { return localStorage.getItem(key); } catch { return null; }
}

// The boot plan is made before constructing the preferences UI. Only allowlisted
// entries can join it. Shared hooks always wait for server-side authorization.
export function bootPlan(read = readPreference) {
  const builtin = [], optional = [];
  for (const entry of catalog) {
    const pinned = !entry.core && read(builtinKey(entry.id)) === 'on';
    (pinned ? builtin : optional).push({ entry, pinned });
  }
  return builtin.concat(optional);
}

function pendingSignal(lifetime, call) {
  const signal = call && call !== lifetime ? AbortSignal.any([lifetime, call]) : lifetime;
  signal.throwIfAborted();
  return signal;
}

// Preferences and actions are separate. Only the bundled consumers receive
// these hooks. The workspace server still authorizes every session operation.
export function moduleHooks(entry, { request, activeSession, guard, signal }) {
  return {
    ...(entry.workspace && entry.readsSession && { activeSession: guard(activeSession) }),
    ...(entry.workspace && entry.operation && {
      async invoke(session, body, call) {
        const pending = pendingSignal(signal, call);
        const result = await request('/api/sessions/' + encodeURIComponent(session.id) + '/extensions/' + entry.id, {
          method: 'POST', signal: pending, headers: { 'Content-Type': 'application/json',
            ...(entry.local && { 'X-SuperA-Local': '1' }) }, body: JSON.stringify(body),
        }, entry.timeout ?? 16000);
        pending.throwIfAborted();
        return result;
      },
    }),
    ...(entry.id === 'suggestions' && { onSuggestions(render) {
      if (signal.aborted) return;
      let cleanup;
      const clear = () => {
        const remove = cleanup;
        cleanup = null;
        remove?.();
      };
      suggestions.render = guard(options => {
        clear();
        cleanup = render(options);
        return guard(clear);
      });
      signal.addEventListener('abort', () => {
        suggestions.render = null;
        try { clear(); } catch { /* The extension has already stopped. */ }
      }, { once: true });
    } }),
    ...(entry.id === 'code' && { onMarkdown(decorate) {
      if (signal.aborted) return;
      const visit = guard(decorate);
      decorators.add(visit);
      signal.addEventListener('abort', () => decorators.delete(visit), { once: true });
      document.querySelectorAll('.chat-message-body.markdown').forEach(visit);
    } }),
  };
}

export function mountExtensions(container, { request, activeSession, draftState, imageInput, subtaskHost, collaborationHost, pairedHost,
  categoryHost, temporaryHost, messageHost, referenceRows, currentEditor, templateEditor, inspectDelivery,
  runPreviewHost, servicesHost, deskHost, worktreeHost, attentionHost, resumeSession }) {
  const shared = new Map();
  const controls = new Map();
  const legacy = new Set();
  const restore = document.getElementById('restore-interactions');
  restore.addEventListener('click', () => {
    for (const key of [...legacy]) {
      try { localStorage.removeItem(key); } catch { continue; }
      controls.get(key)?.(null);
    }
  });
  const builtins = document.getElementById('builtins');
  const list = document.getElementById('builtin-list');
  function updateCount() {
    const count = list.querySelectorAll('.setting-block:not([hidden])').length;
    builtins.hidden = !count;
    document.getElementById('builtin-count').textContent = count || '';
  }
  function placement(entry, block, toggle, pinned) {
    const group = entry.workspace ? '#workspace-extensions' : '#browser-extensions';
    const key = builtinKey(entry.id);
    const head = document.createElement('div');
    head.className = 'feature-head';
    const label = block.querySelector('label');
    label.before(head);
    head.append(label);
    const [stage, description] = chatImpact[entry.id] || ['按需', '仅在使用时工作。'];
    const impact = document.createElement('span');
    impact.className = 'feature-impact';
    ui(impact, stage);
    ui(impact, description, 'title');
    const move = document.createElement('button');
    move.type = 'button';
    move.className = 'feature-move';
    head.append(impact, move);
    function place(value) {
      pinned = value === 'on';
      ui(move, pinned ? '移回扩展' : '内置');
      ui(move, original(move) + '「' + entry.title + '」', 'aria-label');
      ui(move, pinned ? '恢复为可选扩展，保留当前开关' : '随应用优先加载，可在外观与偏好中管理', 'title');
      (pinned ? list : container.querySelector(group)).append(block);
      block.dataset.scope = entry.workspace ? 'workspace' : 'browser';
      updateCount();
    }
    place(pinned ? 'on' : null);
    controls.set(key, place);
    move.addEventListener('click', () => {
      if (!pinned && (toggle.disabled || !toggle.checked)) return;
      const value = pinned ? null : 'on';
      try {
        if (value) localStorage.setItem(key, value);
        else localStorage.removeItem(key);
      } catch {
        ui(block.querySelector('.archive-description'), '无法保存偏好，请检查此页面的存储权限。');
        return;
      }
      const next = block.nextElementSibling?.querySelector('input') ||
        block.previousElementSibling?.querySelector('input') || document.querySelector('.settings-tabs [aria-selected=true]');
      place(value);
      next?.focus({ preventScroll: true });
    });
  }
  const handoff = container.querySelector('#toggle-handoff');
  if (handoff) placement({ id: 'handoff', title: '跨工具接续', workspace: true },
    handoff.closest('.setting-block'), handoff, readPreference(builtinKey('handoff')) === 'on');
  const local = ['127.0.0.1', 'localhost'].includes(location.hostname) &&
    !document.querySelector('script[src="/_phone.mjs"], script[data-supera-ssh]');
  // Keep just the last lifecycle state for modules tried on this page. Only an
  // explicit opt-in starts the clock, including on a subsequent page load.
  const states = new Map();
  const newMeter = () => ({ samples: new Map() });
  let meter = local && readPreference('supera.extension.extension-timing') === 'on' ? newMeter() : null;
  function activity(entry, state) {
    states.set(entry, state);
    if (entry.id === 'extension-timing') {
      if (state === 'loading') meter ??= newMeter();
      if (state === 'off' || state === 'paused') meter = null;
    }
    if (!meter) return;
    const sample = meter.samples.get(entry);
    if (state === 'loading') meter.samples.set(entry, { start: performance.now() });
    else if (sample?.start != null) {
      if (state === 'active') meter.samples.set(entry, { ms: performance.now() - sample.start });
      else meter.samples.delete(entry);
    }
    meter.changed?.();
  }
  for (const { entry, pinned } of bootPlan()) {
    if (entry.phone && (!document.querySelector('script[src="/_phone.mjs"]:not([data-supera-ssh])') ||
        document.querySelector('script[data-supera-ssh]'))) continue;
    if (entry.local && !local) continue;
    // iPadOS may advertise MacIntel in desktop mode. Only a local Mac
    // browser should ever see a launcher for a process on this computer.
    if (entry.id === 'desktop' && (document.querySelector('script[data-supera-ssh]') ||
        !['127.0.0.1', 'localhost'].includes(location.hostname) ||
        !navigator.platform?.startsWith('Mac') || navigator.maxTouchPoints > 1)) continue;
    const key = 'supera.extension.' + entry.id;
    let block, note;
    const set = lifecycle({
      load: entry.load,
      apiVersion: entry.apiVersion,
      activity: state => activity(entry, state),
      context: ({ signal, guard }) => ({
        ...(entry.id === 'extension-timing' && {
          block,
          snapshot: () => Array.from(states, ([item, state]) => ({
            id: item.id, title: item.title, state, ms: meter?.samples.get(item)?.ms,
          })),
          watch: changed => { meter.changed = guard(changed); },
        }),
        ...(entry.id === 'delivery-review' && {
          inspect: inspectDelivery,
          register: api => install('deliveryReview', {
            remember: guard(api.remember), blocked: guard(api.blocked, () => true),
          }, signal),
        }),
        ...(entry.id === 'new-reply' && {
          register: api => install('replies', {
            completedReply: guard(api.completedReply), mark: guard(api.mark), clear: guard(api.clear),
          }, signal),
        }),
        ...(entry.id === 'turn-links' && {
          register: api => install('turnLinks', { locate: guard(api.locate), sync: guard(api.sync) }, signal),
        }),
        ...(entry.id === 'route-learning' && {
          block,
          register: api => install('routeLearning', {
            prepare: guard(api.prepare), remember: guard(api.remember), mark: guard(api.mark),
          }, signal),
        }),
        ...(entry.id === 'route-flight' && {
          register: api => install('flight', { play: guard(api.play), cancel: guard(api.cancel) }, signal),
        }),
        ...(entry.id === 'desktop' && {
          block,
          openDesktop: () => request('/api/desktop/open', {
            method: 'POST', signal, headers: { 'Content-Type': 'application/json' }, body: '{}',
          }),
        }),
        ...(entry.id === 'category-review' && { host: categoryHost }),
        ...(entry.id === 'related' && { refresh: categoryHost.refresh }),
        ...(entry.id === 'paired' && {
          host: pairedHost,
          register: api => install('paired', {
            row: guard(api.row), update: guard(api.update), terminal: guard(api.terminal),
          }, signal),
        }),
        ...(entry.id === 'temporary' && { host: temporaryHost }),
        ...(entry.id === 'shared-context' && {
          referenceRows,
          register: api => install('shared', {
            attach: guard(api.attach), review: guard(api.review, () => false), clear: guard(api.clear),
          }, signal),
        }),
        ...(entry.id === 'available-terminals' && { host: subtaskHost }),
        ...(entry.id === 'worktrees' && { host: worktreeHost }),
        ...(['quick-draft', 'selection-service'].includes(entry.id) && { editor: templateEditor }),
        ...(entry.id === 'task-status' && {
          current: () => document.querySelector('.engine')?.dataset.ready === 'true' ? attentionHost.sessions() : null,
          register: render => install('taskStatus', guard(render), signal),
        }),
        ...(entry.id === 'resources' && {
          list: async call => request('/api/resources', { signal: pendingSignal(signal, call), headers: { 'X-SuperA-Local': '1' } }),
        }),
        ...(entry.id === 'devices' && {
          list: async call => request('/api/devices', { signal: pendingSignal(signal, call), headers: { 'X-SuperA-Local': '1' } }),
        }),
        ...(entry.id === 'handoff-scope' && {
          register: render => install('handoffScope', guard(render), signal),
        }),
        ...(['deliverables', 'session-window'].includes(entry.id) && { current: messageHost.current }),
        ...(entry.id === 'desks' && { host: deskHost }),
        ...(entry.id === 'services' && {
          host: { ...servicesHost, current: runPreviewHost.current },
          register: api => install('services', { update: guard(api.update) }, signal),
        }),
        ...(entry.id === 'resume-native' && {
          activeSession: resumeSession, current: messageHost.current,
          register: render => install('resumeNative', guard(render), signal),
        }),
        ...(entry.id === 'attention' && {
          host: attentionHost,
          register: render => install('attention', guard(render), signal),
        }),
        ...(['desks', 'services', 'resume-native'].includes(entry.id) && {
          inventory: async call => request('/api/sessions?view=desks', { signal: pendingSignal(signal, call), headers: { 'X-SuperA-Local': '1' } }),
        }),
        ...(entry.id === 'run-preview' && {
          host: runPreviewHost,
          register: api => install('runPreview', { update: guard(api.update) }, signal),
        }),
        ...(entry.id === 'compare' && {
          host: { current: messageHost.current, paired: messageHost.paired },
          register: render => install('compare', guard(render), signal),
        }),
        ...(entry.id === 'session-message' && {
          host: messageHost,
          register: render => install('sessionMessage', guard(render), signal),
        }),
        ...(entry.id === 'collaboration' && {
          host: collaborationHost,
          register: api => install('collaboration', { update: guard(api.update) }, signal),
        }),
        ...(entry.id === 'subtask-lifecycle' && {
          register: plan => install('subtaskLifecycle', guard(plan), signal),
        }),
        ...(entry.id === 'subtasks' && {
          host: subtaskHost,
          organize: tasks => conversation.subtaskLifecycle?.(tasks),
          register: api => install('subtasks', {
            update: guard(api.update), hide: guard(api.hide), link: guard(api.link), open: guard(api.open),
            group: guard(api.group, () => document.createDocumentFragment()),
          }, signal),
        }),
        ...(entry.id === 'permissions' && {
          register: api => install('permissions', { main: guard(api.main), detail: guard(api.detail) }, signal),
        }),
        ...(entry.id === 'relay' && { register: render => install('relay', guard(render), signal) }),
        ...(entry.id === 'approvals' && { register: render => install('approval', guard(render), signal) }),
        ...(entry.id === 'folders' && { register: api => install('folders', api, signal) }),
        ...(entry.id === 'images' && { imageInput }),
        ...(entry.id === 'text-import' && { draftState, currentEditor }),
        ...(entry.id === 'native-templates' && { editor: templateEditor }),
        ...(entry.id === 'drafts' && { draftState }),
        ...moduleHooks(entry, { request, activeSession, guard, signal }),
      }),
      error(reason) {
        // Keep the saved preference. Otherwise each workspace refresh would
        // see a different switch value and repeatedly load a broken module.
        if (entry.core) { console.warn('SuperA component paused', entry.id); return; }
        ui(note, reason instanceof IncompatibleExtension
          ? '此扩展与当前版本不兼容，已暂停。请更新 SuperA 后刷新页面。'
          : '此扩展在本页已暂停。关闭后重新开启可重试。');
      },
    });
    if (entry.id === 'extension-filter') {
      // Load on the first visit, never on the chat path.
      const dialog = container.closest('dialog');
      const observer = new MutationObserver(loadFilter);
      function loadFilter() {
        if (container.hidden || !dialog.open) return;
        observer.disconnect();
        void set(true);
      }
      observer.observe(container, { attributes: true, attributeFilter: ['hidden'] });
      observer.observe(dialog, { attributes: true, attributeFilter: ['open'] });
      loadFilter();
      continue;
    }
    if (entry.core) {
      // Preserve explicit preferences from older versions. Core modules
      // never create settings, including previously promoted modules.
      const applyCore = value => {
        if (value === 'off') legacy.add(key);
        else legacy.delete(key);
        restore.hidden = !legacy.size;
        void set(value !== 'off');
      };
      controls.set(key, applyCore);
      applyCore(readPreference(key));
      continue;
    }
    block = document.createElement('div');
    block.className = 'setting-block';
    block.hidden = entry.id === 'desktop' || entry.id === 'first-use';
    const label = document.createElement('label');
    label.className = 'settings-option';
    const title = document.createElement('span');
    ui(title, entry.title);
    const toggle = document.createElement('input');
    toggle.type = 'checkbox';
    toggle.setAttribute('role', 'switch');
    toggle.id = 'extension-' + entry.id;
    note = document.createElement('p');
    note.className = 'archive-description';
    note.id = toggle.id + '-note';
    note.setAttribute('role', 'status');
    toggle.setAttribute('aria-describedby', note.id);
    label.append(title, toggle);
    block.append(label, note);
    placement(entry, block, toggle, pinned);

    function apply(value) {
      toggle.checked = value === null ? entry.defaultOn : value === 'on';
      ui(note, entry.note);
      if (entry.id === 'workspace-routing') document.dispatchEvent(new Event('workspace-routing-change'));
      if (!entry.settingOnly) void set(!block.hidden && toggle.checked);
    }
    if (entry.id === 'session-window') {
      const root = document.documentElement;
      const sync = () => {
        block.hidden = root.dataset.sessionWindow !== 'true';
        toggle.disabled = block.hidden;
        apply(readPreference(key));
        updateCount();
      };
      new MutationObserver(sync).observe(root, { attributes: true, attributeFilter: ['data-session-window'] });
      sync();
    }
    if (entry.mac != null) {
      // Only the primary Mac window reports a preference after a trusted
      // gesture. A failed key binding or a cancelled disable returns the
      // previous value. The browser never writes native preferences.
      const root = document.documentElement;
      const sync = () => {
        const value = root.dataset.macTools;
        block.hidden = !/^[01]{2,3}$/.test(value || '') || entry.mac >= value.length;
        toggle.disabled = block.hidden;
        apply(!block.hidden && value[entry.mac] === '1' ? 'on' : 'off');
        updateCount();
      };
      new MutationObserver(sync).observe(root, { attributes: true, attributeFilter: ['data-mac-tools'] });
      sync();
      continue;
    }
    if (entry.workspace) {
      toggle.disabled = true;
      ui(note, entry.note);
      let saving = false;
      const sync = data => {
        if (saving) return;
        // A page left open across an upgrade may have a newer catalog than
        // its server. Stop the local integration without writing preferences.
        if (typeof data?.[entry.id] !== 'boolean') {
          if (toggle.checked) apply('off');
          toggle.disabled = true;
          ui(note, '当前服务不支持此扩展。请检查版本并刷新页面。');
          return;
        }
        if (toggle.disabled) ui(note, entry.note);
        toggle.disabled = false;
        if (toggle.checked !== data[entry.id]) apply(data[entry.id] ? 'on' : 'off');
      };
      shared.set(entry.id, sync);
      toggle.addEventListener('change', async () => {
        const enabled = toggle.checked;
        saving = toggle.disabled = true;
        try {
          const data = await request('/api/settings/extensions/' + entry.id, {
            method: 'PATCH', body: JSON.stringify({ enabled }),
            headers: { 'Content-Type': 'application/json',
              ...(entry.local && { 'X-SuperA-Local': '1' }) },
          });
          apply(data[entry.id] ? 'on' : 'off');
        } catch (error) {
          toggle.checked = !enabled;
          ui(note, error.message);
        } finally { saving = toggle.disabled = false; }
      });
      continue;
    }
    if (entry.id === 'first-use') {
      shared.set(entry.id, (_, desktopWindow, show) => {
        if (block.hidden === !show) return;
        block.hidden = !show;
        updateCount();
        void set(show && toggle.checked);
      });
    }
    if (entry.id === 'desktop') {
      // WebKit can set its host marker after the first session response.
      // Capability changes must not overwrite this browser's preference.
      let supported = false;
      const update = () => {
        const hidden = !supported || document.documentElement.dataset.superaMac === 'true';
        if (block.hidden === hidden) return;
        block.hidden = hidden;
        updateCount();
        ui(note, entry.note);
        void set(!hidden && toggle.checked);
      };
      const observer = new MutationObserver(update);
      shared.set(entry.id, (_, desktopWindow) => {
        if (supported === (desktopWindow === true)) return;
        supported = desktopWindow === true;
        if (supported) observer.observe(document.documentElement, { attributeFilter: ['data-supera-mac'] });
        else observer.disconnect();
        update();
      });
    }
    toggle.addEventListener('change', () => {
      const value = toggle.checked ? 'on' : 'off';
      apply(value);
      try { localStorage.setItem(key, value); }
      catch { ui(note, '仅在当前页面生效。'); }
    });
    let value = null;
    try { value = localStorage.getItem(key); } catch { /* Current tab only. */ }
    apply(value);
    controls.set(key, apply);
  }
  window.addEventListener('storage', event => {
    if (event.key === null) for (const apply of controls.values()) apply(null);
    else controls.get(event.key)?.(event.newValue);
  });
  return (data, desktopWindow, showSetup) => { for (const sync of shared.values()) sync(data, desktopWindow, showSetup); };
}
