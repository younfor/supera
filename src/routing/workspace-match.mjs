import { posix } from 'node:path';

// A tool, common folder or conversational term is only a destination when
// the user qualifies it with a path. Titles and transcripts are never aliases.
const generic = new Set((
  'app apps api web test tests home user users work workspace workspaces project projects repo repos code src ' +
  'main master git github desktop documents downloads tmp temp docs demo example examples dev local server client ' +
  'frontend backend android ios mac mobile ui shell terminal codex claude gemini antigravity agy deepseek trae chat model agent ' +
  'node node_modules build dist lib config settings data login auth debug release fix bug issue readme tools hello thanks yes ' +
  '工作区 项目 仓库 代码 目录 文件 文件夹 工作 测试 开发 桌面 文档 下载 用户 登录 应用 软件 网页 工具 终端 ' +
  '聊天 会话 助手 模型 设置 界面 功能 问题 修复 修改 检查 帮我 看看 继续 这个 那个 今天 之前 你好 谢谢 好的 收到'
).split(' '));
const noise = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}{}\x60<>=|\\@;]|:\/\/|(?:^|\s)(?:www\.|\$|#|[\w.-]+\.[a-z]{2,}\/)|\w+\s*\(/iu;
const logOrCommand = /^(?:\d{4}[-/]\d\d[-/]\d\d|\d\d:\d\d:|(?:error|warn|debug|info|fatal|traceback)\b|(?:npm|git|cd|sudo|node|rm|ls|cat|python3?)\s)|\b(?:error|warn|debug|info|fatal)[:\]]/iu;
const competing = /比较(?!好|合适)|对比|同时|分别|另一个项目|两个项目|不[要用在是管改想]|[别勿][动改看碰提管]|先别|先不|忽略|除了|搁置|无关|\b(?:compare|versus|vs|both|not|don't|except|ignore|skip|without|instead)\b/iu;
const intent = /项目|工作区|仓库|目录|文件夹|工程|切到|切换|回到|进入|打开|继续|检查|分析|排查|修复|[改修]一?下|修改|优化|升级|启动|运行|部署|构建|编译|打包|重构|调试|测试|开发|代码|源码|登录|报错|界面|页面|卡顿|崩溃|闪退|前端|后端|接口|配置|功能|分支|\b(?:project|repo|repository|workspace|folder|directory|switch to|back to|open|continue|fix|check|review|inspect|run|build|deploy|debug|update|implement|refactor|test|login|bug|api|ui|readme)\b/iu;
const inspect = /^(?:请|帮我|麻烦|再|先|继续|去)*(?:看看|查看|看一?下)(?:我的)?(?:吧|呢)?[。！？]?$/u;

// Match a project-level question after removing the bounded directory name.
// A feature name or a second request in the remainder needs normal routing.
const progress = /^(?:进度|进展)(?:怎么样|如何|到哪了)?$|^下一步(?:做什么|做啥|怎么做)?$/u;
const remaining = /^(?:还有|还剩)(?:哪些|什么|啥|多少)(?:(?:需要|要|没|待)(?:做完?|完成|处理|跟进)的?|待办(?:事项)?|任务|工作)$/u;
const englishProgress = /^(?:what(?:'s| is) (?:left(?: to do)?|next)(?: (?:on|for|in))?|(?:project )?(?:status|progress|backlog)(?: (?:of|for))?)$/u;

function asksProgress(rest) {
  const words = rest.trim().replace(/[。.!！?？]+$/u, '').trimEnd().replace(/\s+/gu, ' ');
  const topic = words.replaceAll(' ', '').replace(/^的?(?:现在|目前|接下来)?/u, '');
  return progress.test(topic) || remaining.test(topic) || englishProgress.test(words);
}

function fold(value) {
  return value.normalize('NFC').toLowerCase();
}

function bounded(left, right, token) {
  // Exclude longer identifiers and file extensions, but allow sentence stops.
  if (/[\p{Script=Latin}\p{N}._+~/-]$/u.test(left) ||
      /^(?:[\p{Script=Latin}\p{N}_+/-]|\.[\p{L}\p{N}]|:\d|\?\w)/u.test(right)) return false;
  // Han has no word separators. Avoid matching e.g. 青舟 inside 小青舟商城.
  if (/^\p{Script=Han}/u.test(token) && /\p{Script=Han}$/u.test(left) &&
      !/(?:[在到回把给下看查改进和跟与或]|以及|打开|进入|切换|继续|处理|修复|优化|升级|启动|运行|调试|测试|部署|编译|项目|仓库|目录|工作区)$/u.test(left)) return false;
  return !/\p{Script=Han}$/u.test(token) || !/^\p{Script=Han}/u.test(right) ||
    /^(?:[的里中和跟与或]|以及|项目|仓库|目录|工作区|工程|这个|相关|登录|报错|界面|代码|功能)/u.test(right) || asksProgress(right);
}

function mention(text, token) {
  for (let i = text.indexOf(token); i >= 0; i = text.indexOf(token, i + 1)) {
    const left = text.slice(0, i), right = text.slice(i + token.length);
    if (bounded(left, right, token)) return left + ' ' + right;
  }
  return null;
}

// Match exactly as many path separators as the user supplied. In particular,
// an unknown /other/foo must never fall back to a known /work/foo.
function qualified(cwd, depth) {
  const parts = cwd.split('/');
  if (depth >= parts.length) return [];
  const names = [parts.slice(-depth - 1).join('/')];
  if (parts.length === depth + 3 && ['users', 'home'].includes(parts[1])) {
    names.push('~/' + parts.slice(3).join('/'));
  }
  return names;
}

export function matchWorkspace(text, sessions) {
  if (typeof text !== 'string' || text.length > 512 || !Array.isArray(sessions)) return null;
  const message = fold(text.trim()).replace(/\/(?=$|[\s，。！？])/gu, '');
  if (!message || noise.test(message) || logOrCommand.test(message) || competing.test(message)) return null;
  const depth = message.split('/').length - 1;
  const names = new Map(), paths = new Set(), seen = new Set();
  let name, remainder = message;
  for (const session of sessions) {
    const cwd = session?.cwd;
    if (typeof cwd !== 'string' || seen.has(cwd) || !posix.isAbsolute(cwd) || cwd === '/') continue;
    seen.add(cwd);
    const base = posix.basename(cwd), key = fold(base);
    if (!message.includes(key) || /[\p{Cc}\p{Cf}]/u.test(cwd) || posix.normalize(cwd) !== cwd) continue;
    const path = fold(cwd).replace(/\/$/, '');
    if (depth) {
      for (const alias of qualified(path, depth)) {
        const rest = mention(message, alias);
        if (rest === null) continue;
        if (paths.size && rest !== remainder) return null;
        paths.add(cwd);
        name ??= base;
        remainder = rest;
      }
    }
    if (generic.has(key) || /^(?:\/(?:home|users)\/[^/]+)$/u.test(path) ||
        !/^(?:[\p{L}\p{N}][\p{L}\p{N}._+ -]{2,}|\p{Script=Han}{2})$/u.test(key) || !/\p{L}/u.test(key)) continue;
    if (!names.has(key)) names.set(key, new Set());
    names.get(key).add(cwd);
  }
  if (depth && !paths.size) return null;
  for (const [key, candidates] of names) {
    const rest = mention(remainder, key);
    if (rest === null) continue;
    if (name && fold(name) !== key) return null;
    if (depth) continue;
    if (rest.trim() && !intent.test(rest) && !inspect.test(rest.trim()) && !asksProgress(rest)) return null;
    name = posix.basename(candidates.values().next().value);
    for (const path of candidates) paths.add(path);
  }
  return name ? { name, paths: [...paths] } : null;
}

// Only use task metadata inside an already identified directory. When several
// agents share it, require a unique agreement between the folder and title.
export function workspaceTarget(text, workspace, sessions) {
  if (workspace?.paths.length !== 1) return;
  const tasks = sessions.filter(s => s.cwd === workspace.paths[0]);
  if (tasks.length === 1) return tasks[0];
  const name = fold(workspace.name);
  const rest = mention(fold(text), name);
  if (rest === null || !asksProgress(rest)) return;
  const matches = tasks.filter(s => fold(s.category || '') === name && mention(fold(s.title || ''), name) !== null);
  if (matches.length === 1) return matches[0];
}
