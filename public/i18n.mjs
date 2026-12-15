import { english } from './english.mjs';

const key = 'supera.language';
const bindings = new WeakMap();
let language = 'zh-CN';

export function interfaceLanguage(value) {
  return value === 'en' ? 'en' : 'zh-CN';
}

// Source strings are UI labels. Never call this on chat, terminal output,
// session names, model IDs, paths, copied text or anything sent to a tool.
const word = value => Object.hasOwn(english, value) ? english[value] : value;
const plural = (count, name) => count + ' ' + name + (count === '1' ? '' : 's');
const durations = { '年': 'y', '个月': 'mo', '天': 'd', '小时': 'h', '分钟': 'm', '分': 'm', '秒': 's' };
const units = { '轮': 'turn', '步': 'step', '项操作': 'action', '行': 'line', '张图片': 'image' };
const templates = [
  [/^(\d+(?:\.\d+)?) ?(年|个月|天|小时|分钟|分|秒)$/, (_, n, unit) => n + durations[unit]],
  [/^(\d+) 分 (\d+) 秒$/, '$1m $2s'],
  [/^(\d+) 小时(?: (\d+) 分)?(?: (\d+) 秒)?$/, (_, h, m, s) =>
    [h + 'h', m && m + 'm', s && s + 's'].filter(Boolean).join(' ')],
  [/^(\d+) (步|轮|项操作|张图片|行)$/, (_, n, unit) => plural(n, units[unit])],
  [/^(\d+) 轮 (\d+) 步$/, (_, n, k) => plural(n, 'turn') + ' · ' + plural(k, 'step')],
  [/^(\d+) 个分类 · (\d+) 个任务$/, (_, n, k) => n + (n === '1' ? ' category' : ' categories') + ' · ' + plural(k, 'task')],
  [/^(\d+) 个(子?)任务(处理中|运行中)$/, (_, n, sub) => plural(n, sub ? 'subtask' : 'task') + ' running'],
  [/^(\d+) 待处理$/, '$1 pending'],
  [/^(\d+) 个失败$/, '$1 failed'],
  [/^显示前 (\d+) 步$/, (_, n) => 'Show first ' + plural(n, 'step')],
  [/^搜索 (\d+) 个模型$/, (_, n) => 'Search ' + plural(n, 'model')],
  [/^用时 (.*)$/, (_, time) => 'took ' + translateLabel(time)],
  [/^(已完成|已中断|失败|已拒绝)，用时 (.*)$/, (_, state, time) => word(state) + ' in ' + translateLabel(time)],
  [/^ 等 (\d+) 个任务$/, (_, n) => ' and ' + (n - 1) + ' more'],
  [/^(.+)，共 (\d+) 个$/, (_, status, count) => translateLabel(status) + ', ' + count + ' total'],
  [/^(重命名子任务|恢复子任务|归档子任务，保留原生进程|恢复) ([\s\S]+)$/, (_, action, title) => word(action) + ' ' + title],
  [/^未发送 · (.+) · ([^·]+)$/, (_, name, status) => 'Not sent · ' + name + ' · ' + word(status)],
  [/^EdgeJev (未参与|未就绪|已关闭|忙碌|不可用)$/, (_, state) => 'EdgeJev ' + word(state)],
  [/^EdgeJev ([^→]+) → (.+) 兜底 ([^·]+)$/, (_, time, name, fallback) =>
    'EdgeJev ' + translateLabel(time) + ' → ' + name + ' fallback ' + translateLabel(fallback)],
  [/^DeepSeek 归线失败，(.+?)。$/, (_, reason) => 'DeepSeek routing failed. ' + word(reason) + '.'],
  [/^查找失败：(.+)$/, (_, reason) => 'Search failed: ' + word(reason)],
  [/^正在启动 (.+)…$/, 'Starting $1…'],
  [/^正在连接 (.+)…$/, 'Connecting to $1…'],
  [/^用 (.+) 接续$/, 'Continue with $1'],
  [/^交给 (.+) 继续…$/, 'Continue with $1…'],
  [/^(将带入|已接续) (\d+) 轮(节选)?$/, (_, k, n, excerpt) => word(k) + ' ' + plural(n, 'turn') + (excerpt ? ' (excerpt)' : '')],
  [/^工作区 (.+)，点击更换$/, 'Workspace $1. Click to change'],
  [/^(待发送|移除|预览待发送)?图片 (\d+.*)$/, (_, op, n) => (op === '移除' ? 'Remove ' : op === '预览待发送' ? 'Preview ' : '') + 'Image ' + n],
  [/^(仅本条追问|查看对话详情|查看子任务|仅此会话|打开终端|打开独立会话|正在匹配|正在投递|新建|已归档|已恢复|上次草稿) · ([\s\S]+)$/, (_, k, raw) => word(k) + ' · ' + raw],
  [/^(恢复|重命名|归档)：([\s\S]+)$/, (_, k, raw) => word(k + '：') + raw],
  [/^(重命名分类|取消收藏|收藏|跳到提问|已发送到|工作目录|进入|选择|跳过归线，直接发送到|终端最近使用的模型|当前会话模型|退出码|上次调用|上下文) ([\s\S]+)$/, (_, k, raw) => word(k) + ' ' + raw],
  [/^(回复|返回|发送到|将刚才的消息发给|只将下一条消息发到)「([\s\S]+)」(.*)$/, (_, k, raw, tail) => word(k + '「') + raw + '”' + tail],
  [/^「(.+)」可在工作目录外读写文件、运行命令和访问网络，无需再次询问你。$/, '“$1” can read and write outside the working folder, run commands and use the network without further approval.'],
  [/^切回请求批准或自动审核，将恢复(.+)$/, (_, scope) => 'Switch back to restore ' + word(scope).toLowerCase()],
  [/^已提交到 (.+) · 等待 Claude 处理。$/, 'Sent to $1 · Waiting for Claude.'],
  [/^已提交到终端 · (.+)$/, 'Submitted to terminal · $1'],
  [/^明确的追问在本机接回。无法确定时，(.+) 根据消息、候选标题和摘要决定续聊或新建。$/, (_, name) => 'Clear follow-ups stay local. When needed, ' + word(name) + ' uses your message, candidate titles and summaries to choose an existing or new session.'],
  [/^未分类的会话会将消息节选和已有分类名发给 (.+)，在后台归类。$/, (_, name) => 'For unfiled sessions, message excerpts and category names go to ' + word(name) + ' for background categorization.'],
  [/^读取列表时，本机服务 (.+) 会参考标题、任务摘要和项目简介.*$/, 'On refresh, $1 uses titles, task summaries and project descriptions to file sessions. New sessions handled by a separate category model are skipped.'],
  [/^本机找到 (\d+) 个选项，选中后可测试$/, (_, n) => 'Found ' + plural(n, 'option') + '. Choose one to test.'],
  [/^请登录 (.*)$/, (_, names) => 'Sign in to ' + names.replaceAll('、', ', ')],
  [/^匹配到 (\d+) 个相关会话$/, (_, n) => 'Matched ' + plural(n, 'related session')],
  [/^(准备候选|上次路由用时|共) (.*)$/, (_, k, time) => word(k) + ' ' + translateLabel(time)],
  [/^(内置|移回扩展)「(.+)」$/, (_, k, feature) => word(k) + ' “' + word(feature) + '”'],
  [/^预览时，(.+) 会逐个读取所选会话的标题.*$/, 'For this preview, $1 will read selected titles, summaries and category names. Nothing moves until you confirm.'],
  [/^将更新此分类下的 (\d+) 个会话，保留原有会话标题。$/, (_, n) => 'Update ' + plural(n, 'session') + ' and keep existing titles.'],
  [/^(分类名|会话标题|会话名称)最多 ?(\d+) 个字符。$/, (_, label, n) => (label === '分类名' ? 'Category names' : 'Session titles') + ' can have up to ' + n + ' characters.'],
  [/^请输入(分类名|会话标题)。$/, (_, name) => 'Enter a ' + word(name).toLowerCase() + '.'],
  [/^已选 (.+) 个会话$/, 'Selected $1 sessions'],
  [/^已移动 (\d+) 个$/, 'Moved $1'],
  [/^(正在分类|正在移动) (.+)$/, (_, k, count) => word(k) + ' ' + count],
  [/^另有 (\d+) 项未显示。$/, '$1 more hidden.'],
  [/^(消息未发送。)?暂时无法为 (.+) 启动终端，请稍后再试。$/, (_, prefix, name) => (prefix ? 'Message not sent. ' : '') + 'Couldn’t start a terminal for ' + name + '. Try again later.'],
  [/^无法启动 (.+)，请检查工具安装和工作目录。$/, 'Couldn’t start $1. Check its installation and working folder.'],
  [/^未能确认 (.+) 会话是否已创建，请先查看会话列表。$/, 'Couldn’t confirm creation of a $1 session. Check the session list first.'],
];
const hasHan = /\p{Script=Han}/u;

export function translateLabel(source) {
  if (!source || source.length > 2048 || !hasHan.test(source)) return source;
  if (Object.hasOwn(english, source)) return english[source];
  if (source.startsWith(' · ')) return ' · ' + translateLabel(source.slice(3));
  for (const [pattern, format] of templates) {
    if (pattern.test(source)) return source.replace(pattern, format);
  }
  if (source.includes('\n')) return source.split('\n').map(translateLabel).join('\n');
  if (source.includes(' · ')) return source.split(/( +· +)/).map((part, i) => i % 2 ? part : translateLabel(part)).join('');
  const modelTime = /^(.+) (\d+(?:\.\d+)?) 秒$/.exec(source);
  if (modelTime) return modelTime[1] + ' ' + modelTime[2] + 's';
  return source;
}

export function t(source) {
  return language === 'en' ? translateLabel(source) : source;
}

// Bind only the individual text node or attribute we own. Losing an element
// releases its bindings. Streaming output doesn't require a DOM observer.
function remember(node, name, entry) {
  let fields = bindings.get(node);
  if (!fields) {
    fields = new Map();
    bindings.set(node, fields);
    node.setAttribute('data-ui', '');
  }
  fields.set(name, entry);
}

function translated(entry) {
  return language === 'en' ? entry.en ?? translateLabel(entry.source) : entry.source;
}

export function original(node, attr = '') {
  const entry = bindings.get(node)?.get(attr);
  if (entry && (!entry.text || entry.text.parentNode === node)) return entry.source;
  return attr ? node.getAttribute(attr) : node.textContent;
}

export function ui(node, value, attr = '', en) {
  const source = String(value ?? '');
  const entry = { source, en };
  const text = translated(entry);
  if (attr) {
    if (node.getAttribute?.(attr) !== text) node.setAttribute(attr, text);
  } else {
    if (node.childElementCount || node.textContent !== text) node.textContent = text;
    entry.text = node.firstChild;
  }
  if (node.ownerDocument) {
    if (hasHan.test(source) || (en != null && en !== source)) remember(node, attr, entry);
    else bindings.get(node)?.delete(attr);
  }
  return node;
}

function applyLanguage(locale) {
  language = interfaceLanguage(locale);
  document.documentElement.lang = language;
  for (const input of document.querySelectorAll('input[name="interface-language"]')) {
    input.checked = input.value === language;
  }
  for (const node of document.querySelectorAll('[data-ui]')) {
    for (const [name, entry] of bindings.get(node) || []) {
      if (entry.text) {
        const text = translated(entry);
        if (entry.text.parentNode === node && entry.text.data !== text) entry.text.data = text;
      } else if (name && node.hasAttribute(name)) node.setAttribute(name, translated(entry));
    }
  }
}

export function installLanguage() {
  // Only the initial, trusted document is traversed. Runtime labels are
  // registered explicitly, so a user title identical to a label stays intact.
  const walker = document.createTreeWalker(document, NodeFilter.SHOW_TEXT);
  while (walker.nextNode()) {
    const text = walker.currentNode;
    const source = text.data.trim();
    if (!hasHan.test(source) || ['OPTION', 'SCRIPT', 'STYLE'].includes(text.parentElement?.tagName)) continue;
    remember(text.parentElement, '', { source, text });
  }
  for (const name of ['title', 'placeholder', 'aria-label', 'content']) {
    for (const node of document.querySelectorAll('[' + name + ']')) {
      const source = node.getAttribute(name);
      if (hasHan.test(source)) remember(node, name, { source });
    }
  }
  let saved;
  try { saved = localStorage.getItem(key); } catch { /* No persistence. */ }
  applyLanguage(saved);
  document.getElementById('interface-language').addEventListener('change', event => {
    applyLanguage(event.target.value);
    try { localStorage.setItem(key, language); } catch { /* Keep this window's choice. */ }
  });
  window.addEventListener('storage', event => {
    if (event.key === key || event.key === null) applyLanguage(event.newValue);
  });
}
