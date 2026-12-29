import { codexRows } from './codex-flow.mjs';
import { renderDiffBody, renderDiffStats, parseMultiFileDiff } from './codex-diff.mjs';
import { decorateCodeBlocks } from './codex-highlight.mjs';

const ICONS = {
  chevron: '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m9 18 6-6-6-6"/></svg>',
  book: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 5.5A2.5 2.5 0 0 1 4.5 3H10a2 2 0 0 1 2 2v16a1.5 1.5 0 0 0-1.5-1.5H4.5A2.5 2.5 0 0 1 2 17V5.5Z"/><path d="M22 5.5A2.5 2.5 0 0 0 19.5 3H14a2 2 0 0 0-2 2v16a1.5 1.5 0 0 1 1.5-1.5h6A2.5 2.5 0 0 0 22 17V5.5Z"/></svg>',
  terminal: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="4 17 10 11 4 5"/><line x1="12" y1="19" x2="20" y2="19"/></svg>',
  file: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/></svg>',
  search: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>',
  plan: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 11l3 3L22 4"/><path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11"/></svg>',
  agent: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="8" r="4"/><path d="M4 20a8 8 0 0 1 16 0"/></svg>',
  thought: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3v3M12 18v3M3 12h3M18 12h3M5.6 5.6l2.1 2.1M16.3 16.3l2.1 2.1M5.6 18.4l2.1-2.1M16.3 7.7l2.1-2.1"/></svg>',
  tool: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z"/></svg>',
  copy: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>',
  check: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 6 9 17l-5-5"/></svg>',
  checkCircle: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="m9 12 2 2 4-4"/></svg>',
  circle: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><circle cx="12" cy="12" r="9"/></svg>',
  pause: '<svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><rect x="6" y="4" width="4" height="16" rx="1"/><rect x="14" y="4" width="4" height="16" rx="1"/></svg>',
  errorCircle: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 8v5"/><circle cx="12" cy="16.5" r=".75" fill="currentColor" stroke="none"/></svg>',
  dashedCircle: '<svg width="14" height="14" viewBox="0 0 14 14" fill="none" aria-hidden="true"><circle cx="7" cy="7" r="5.83" stroke="currentColor" stroke-width="1.35" stroke-dasharray="3.35 2.75" stroke-dashoffset="1.68"/></svg>',
};

const EXPLORE_VERBS = {
  read: '读取', list: '列出', grep: '搜索', search: '网页搜索', open: '打开网页', find: '页内查找',
};
const CHANGE_VERBS = {
  add: '新增', update: '修改', delete: '删除', move: '重命名',
};

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function svgIcon(name, className = 'cx-icon') {
  const span = el('span', className);
  span.innerHTML = ICONS[name] || '';
  return span;
}

export function formatElapsed(ms) {
  if (!Number.isFinite(ms) || ms < 0) return '';
  if (ms < 1000) return '<1s';
  const secs = Math.round(ms / 1000);
  if (secs < 60) return `${secs}s`;
  const mins = Math.floor(secs / 60);
  const rem = secs % 60;
  return rem ? `${mins}m ${rem}s` : `${mins}m`;
}

export function formatElapsedZh(ms) {
  if (!Number.isFinite(ms) || ms < 0) return '';
  if (ms < 1000) return '不到 1 秒';
  const secs = Math.round(ms / 1000);
  if (secs < 60) return `${secs}秒`;
  const mins = Math.floor(secs / 60);
  const rem = secs % 60;
  return rem ? `${mins}分钟 ${rem}秒` : `${mins}分钟`;
}

export function normalizePendingPromptText(text) {
  return String(text || '')
    .replace(/^\s*[\[［]图片\s*[×xX]\s*\d+[\]］]\s*/gu, '')
    .replace(/[\[［]图片\s*[1-9]\d*[\]］]\s*/gu, '')
    .replace(/\[Image\s*#\d+\]\s*/giu, '')
    .replace(/\s+/gu, ' ')
    .trim();
}

function userMessageImageCount(msg) {
  if (Array.isArray(msg?.images) && msg.images.length) return msg.images.length;
  const m = /^\s*[\[［]图片\s*[×xX]\s*(\d+)[\]］]/u.exec(msg?.text || '');
  return m ? Number(m[1]) || 0 : 0;
}

export function reconcilePendingPrompts(richTurns, queue) {
  const counts = new Map();
  const imageCounts = new Map();
  for (const turn of richTurns || []) {
    for (const msg of turn.userMessages || []) {
      const key = normalizePendingPromptText(msg.text);
      if (key) counts.set(key, (counts.get(key) || 0) + 1);
      const ic = userMessageImageCount(msg);
      if (ic > 0) imageCounts.set(ic, (imageCounts.get(ic) || 0) + 1);
    }
  }
  const echoed = [];
  const pending = [];
  for (const item of queue || []) {
    if (!item || item.echoed) continue;
    const text = normalizePendingPromptText(item.text);
    if (text) {
      const seenCount = counts.get(text) || 0;
      const targetCount = Number.isInteger(item.baselineCount) ? item.baselineCount + 1 : 1;
      if (seenCount >= targetCount) {
        echoed.push(item);
        continue;
      }
    } else if (item.imageCount > 0) {
      const seenImages = imageCounts.get(item.imageCount) || 0;
      const targetImages = Number.isInteger(item.baselineImageCount) ? item.baselineImageCount + 1 : 1;
      if (seenImages >= targetImages) {
        echoed.push(item);
        continue;
      }
    }
    if (text || item.imageCount) pending.push(item);
  }
  return { echoed, pending };
}

export function groupTimelineItems(items) {
  const blocks = [];
  let exploreRun = null;
  for (const item of items || []) {
    if (item.type === 'explore') {
      if (!exploreRun) {
        exploreRun = { type: 'exploreGroup', id: item.id, entries: [item] };
        blocks.push(exploreRun);
      } else {
        exploreRun.entries.push(item);
      }
    } else {
      exploreRun = null;
      blocks.push(item);
    }
  }
  return blocks;
}

export function formatExploreSummary(entries) {
  let reads = 0;
  let searches = 0;
  let lists = 0;
  let webs = 0;
  for (const e of entries) {
    if (e.action === 'read') reads++;
    else if (e.action === 'list') lists++;
    else if (e.action === 'grep' || e.action === 'find') searches++;
    else webs++;
  }
  const parts = [];
  if (reads) parts.push(`${reads} 个文件`);
  if (lists) parts.push(`${lists} 个目录`);
  if (searches) parts.push(`${searches} 次检索`);
  if (webs) parts.push(`${webs} 次网页`);
  return parts.length ? `已探索 ${parts.join('、')}` : `已探索 ${entries.length} 项`;
}

// Claude Desktop groups consecutive tool/command/explore/edit steps into ONE shared accordion box.
// Claude Code JSONL emits a `thinking` (reasoning) block before almost every tool call;
// never let intermediate reasoning fragment a single tool sequence into N separate "Ran 1 command" cards.
const CLAUDE_GROUPABLE = new Set(['command', 'explore', 'fileChange', 'subAgent', 'tool', 'image']);

export function groupClaudeBlocks(items) {
  const list = items || [];
  const blocks = [];
  let run = null;
  let pendingReasoning = [];
  const flushPendingReasoning = () => {
    for (const r of pendingReasoning) blocks.push(r);
    pendingReasoning = [];
  };
  for (const item of list) {
    if (CLAUDE_GROUPABLE.has(item.type)) {
      if (!run) {
        // Leading reasoning right before tool calls is absorbed so the accordion matches Claude Desktop.
        pendingReasoning = [];
        run = { type: 'claudeGroup', id: item.id, entries: [item] };
        blocks.push(run);
      } else {
        // Intermediate reasoning between tool calls is absorbed into the same accordion run.
        pendingReasoning = [];
        run.entries.push(item);
      }
    } else if (item.type === 'reasoning') {
      // Hold reasoning tentatively: if more tool calls follow, absorb it so the accordion stays unified;
      // if no tool calls exist in this segment (pure-thinking turn or live thinking before any tool), keep it.
      if (!run) pendingReasoning.push(item);
    } else {
      flushPendingReasoning();
      run = null;
      blocks.push(item);
    }
  }
  flushPendingReasoning();
  return blocks;
}

export function formatClaudeGroupSummary(entries) {
  let cmds = 0;
  let reads = 0;
  let edits = 0;
  let agents = 0;
  let tools = 0;
  let failed = 0;
  for (const e of entries) {
    const isFail = e.status === 'failed' || (e.type === 'command' && Number.isInteger(e.exitCode) && e.exitCode !== 0);
    if (isFail) failed++;
    if (e.type === 'command') cmds++;
    else if (e.type === 'explore') reads++;
    else if (e.type === 'fileChange') edits += (e.changes?.length || 1);
    else if (e.type === 'subAgent') agents++;
    else tools++;
  }
  const parts = [];
  if (cmds) parts.push(cmds === 1 ? 'Ran 1 command' : `Ran ${cmds} commands`);
  if (reads) parts.push(reads === 1 ? 'read 1 file' : `read ${reads} files`);
  if (edits) parts.push(edits === 1 ? 'edited 1 file' : `edited ${edits} files`);
  if (agents) parts.push(agents === 1 ? 'ran 1 agent' : `ran ${agents} agents`);
  if (tools) parts.push(tools === 1 ? 'used 1 tool' : `used ${tools} tools`);
  if (failed) parts.push(`${failed} failed`);
  return parts.join(', ') || `Ran ${entries.length} steps`;
}

function claudeRowTitle(item) {
  if (item.type === 'command') return item.label || item.description || item.command || 'Ran a command';
  if (item.type === 'explore') {
    const verb = item.action === 'read' ? 'Read' : item.action === 'list' ? 'Listed' : item.action === 'grep' ? 'Searched' : item.action === 'open' ? 'Opened' : 'Searched';
    return item.target ? `${verb} ${item.target}` : verb;
  }
  if (item.type === 'fileChange') {
    const names = (item.changes || []).map(c => c.path).join(', ');
    return names ? `Edited ${names}` : 'Edited files';
  }
  if (item.type === 'subAgent') return item.title || item.prompt?.slice(0, 100) || `Ran ${item.tool || 'agent'}`;
  if (item.type === 'tool') return item.server ? `${item.server} · ${item.tool}` : (item.tool || 'Used tool');
  if (item.type === 'image') return item.path ? `Viewed ${item.path}` : 'Viewed image';
  return 'Step';
}

// Antigravity folds a turn's work into one collapsed "Worked for …" group per segment.
// Reasoning next to a tool step belongs to that group and is listed inside it, so a turn
// that thinks before every command shows one row instead of an alternating Thought/command list.
// Only reasoning with no step before or after it stays a standalone Thought row.
export function groupAntigravityBlocks(items) {
  const list = [];
  let planIdx = -1;
  for (const item of items || []) {
    if (item?.type === 'plan') {
      if (planIdx >= 0) {
        list[planIdx] = { ...item, id: list[planIdx].id };
      } else {
        planIdx = list.length;
        list.push(item);
      }
    } else {
      list.push(item);
    }
  }
  const blocks = [];
  let run = null;
  let held = [];
  const addToRun = entry => {
    if (!run) {
      run = { type: 'agGroup', id: entry.id, entries: [] };
      blocks.push(run);
    }
    run.entries.push(entry);
  };
  const releaseHeld = () => {
    for (const item of held) blocks.push(item);
    held = [];
  };
  for (const block of groupTimelineItems(list)) {
    if (block.type === 'reasoning') {
      // Hold it until it is known whether a step follows; until then it streams as a live Thought.
      if (run) run.entries.push(block);
      else held.push(block);
    } else if (block.type === 'commentary' || block.type === 'plan' || block.type === 'divider') {
      releaseHeld();
      run = null;
      blocks.push(block);
    } else {
      for (const item of held) addToRun(item);
      held = [];
      addToRun(block);
    }
  }
  releaseHeld();
  return blocks;
}

function agShortPath(raw) {
  const value = String(raw || '').trim();
  if (!value) return '';
  const parts = value.replace(/\/+$/, '').split('/');
  if (parts.length <= 2) return value;
  return parts.at(-1) || value;
}

function agStepTitle(item) {
  if (item.type === 'command') {
    const raw = item.label || item.description || (item.command || '').replace(/\s+/g, ' ').trim();
    return raw ? `Ran ${raw}` : 'Ran command';
  }
  if (item.type === 'explore') {
    const verb = item.action === 'read' ? 'Read'
      : item.action === 'list' ? 'Listed'
      : item.action === 'open' ? 'Opened'
      : 'Searched';
    const target = agShortPath(item.target);
    return target ? `${verb} ${target}` : verb;
  }
  if (item.type === 'fileChange') {
    const names = (item.changes || []).map(c => agShortPath(c.path)).filter(Boolean);
    if (!names.length) return 'Edited files';
    const kind = item.changes?.[0]?.kind;
    const verb = kind === 'add' ? 'Created' : kind === 'delete' ? 'Deleted' : 'Edited';
    return `${verb} ${names.join(', ')}`;
  }
  if (item.type === 'subAgent') return item.title || item.tool || 'Ran agent';
  if (item.type === 'image') return item.path ? `Viewed ${agShortPath(item.path)}` : 'Viewed image';
  return item.server ? `${item.server} · ${item.tool}` : (item.tool || 'Used tool');
}

export function formatAntigravityGroupSummary(entries, { running = false, workedMs = 0 } = {}) {
  let steps = 0;
  let cmds = 0;
  let explores = 0;
  let edits = 0;
  let tools = 0;
  let active = null;
  for (const e of entries || []) {
    if (e.type === 'reasoning') continue;
    if (e.type === 'exploreGroup') {
      const list = e.entries || [];
      steps += list.length || 1;
      explores += list.length || 1;
      if (running) {
        const runningEntry = list.findLast(x => x.status === 'inProgress');
        if (runningEntry) active = runningEntry;
      }
      continue;
    }
    steps += 1;
    if (running && e.status === 'inProgress') active = e;
    if (e.type === 'command') cmds++;
    else if (e.type === 'explore') explores++;
    else if (e.type === 'fileChange') edits += (e.changes?.length || 1);
    else tools++;
  }
  if (running) {
    if (active) {
      if (active.type === 'command') {
        const raw = active.label || active.description || (active.command || '').replace(/\s+/g, ' ').trim();
        return raw ? `Running ${raw}` : 'Running command';
      }
      if (active.type === 'fileChange') {
        const name = agShortPath(active.changes?.[0]?.path);
        return name ? `Editing ${name}` : 'Editing files';
      }
      if (active.type === 'explore') {
        const name = agShortPath(active.target);
        if (active.action === 'read') return name ? `Reading ${name}` : 'Reading files';
        if (active.action === 'list') return name ? `Listing ${name}` : 'Listing files';
        return name ? `Searching ${name}` : 'Exploring files';
      }
      return active.title || active.tool || 'Working';
    }
    if (cmds) return 'Running commands';
    if (edits) return 'Editing files';
    if (explores) return 'Exploring files';
    return 'Working';
  }
  // A finished turn reads as one line, as in Antigravity; the verb list is only the fallback
  // for a turn whose duration is unknown or whose work is split by interim replies.
  if (!running && workedMs > 0) return `Worked for ${formatElapsed(workedMs)}`;
  const phrases = [];
  if (explores) phrases.push(explores === 1 ? 'explored file' : 'explored files');
  if (cmds) phrases.push(cmds === 1 ? 'ran command' : 'ran commands');
  if (edits) phrases.push(edits === 1 ? 'edited file' : 'edited files');
  if (tools) phrases.push(tools === 1 ? 'used tool' : 'used tools');
  if (!phrases.length) return steps === 1 ? 'Completed 1 step' : `Completed ${steps} steps`;
  phrases[0] = phrases[0][0].toUpperCase() + phrases[0].slice(1);
  return phrases.join(', ');
}

function makeCopyAction(getText, title = '复制') {
  const btn = el('button', 'cx-action-btn');
  btn.type = 'button';
  btn.title = title;
  btn.setAttribute('aria-label', title);
  const ic = svgIcon('copy', 'cx-icon');
  btn.append(ic);
  let timer;
  btn.addEventListener('click', async event => {
    event.stopPropagation();
    try {
      await navigator.clipboard.writeText(getText());
      ic.innerHTML = ICONS.check;
      btn.dataset.copied = 'true';
    } catch {}
    clearTimeout(timer);
    timer = setTimeout(() => {
      ic.innerHTML = ICONS.copy;
      delete btn.dataset.copied;
    }, 1500);
  });
  return btn;
}

export function formatRelativeAge(ts, now = Date.now()) {
  if (!Number.isFinite(ts) || ts <= 0) return '';
  const diffSec = Math.max(0, Math.floor((now - ts) / 1000));
  if (diffSec < 60) return 'just now';
  const mins = Math.floor(diffSec / 60);
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days < 7) return `${days}d ago`;
  const weeks = Math.floor(days / 7);
  if (days < 30) return `${weeks}w ago`;
  const months = Math.floor(days / 30);
  if (months < 12) return `${months}mo ago`;
  return `${Math.floor(days / 365)}y ago`;
}

export function resolveTurnReplyTime(turn) {
  if (Number.isFinite(turn?.completedAt) && turn.completedAt > 0) return turn.completedAt;
  if (Number.isFinite(turn?.startedAt) && turn.startedAt > 0 && Number.isSafeInteger(turn?.durationMs) && turn.durationMs >= 0) {
    return turn.startedAt + turn.durationMs;
  }
  return Number.isFinite(turn?.startedAt) && turn.startedAt > 0 ? turn.startedAt : null;
}

export function createCodexThreadRenderer({ markdown, chatMessageBody }) {
  const openKeys = new Set();
  const timeFmt = new Intl.DateTimeFormat('zh-CN', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
  const clockFmt = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
  const fullTimeFmt = new Intl.DateTimeFormat('zh-CN', { dateStyle: 'long', timeStyle: 'short', hourCycle: 'h23' });
  let cachedTurnEntries = new Map();
  let lastSessionKey = '';
  let lastStyle = '';

  function buildAssistantTimeNode(turn, { style, running }) {
    if (running || turn?.status === 'inProgress') return null;
    const end = resolveTurnReplyTime(turn);
    const hasDur = Number.isSafeInteger(turn?.durationMs) && turn.durationMs >= 0;
    if (!end && !hasDur) return null;
    const node = el(end ? 'time' : 'span', 'cx-reply-time');
    if (end) {
      const date = new Date(end);
      node.dateTime = date.toISOString();
      node.dataset.ts = String(end);
      node.title = fullTimeFmt.format(date);
    }
    if (style === 'antigravity') {
      if (!end) return null;
      node.dataset.relative = 'true';
      node.textContent = formatRelativeAge(end);
      return node;
    }
    const parts = [];
    if (end) parts.push(clockFmt.format(end));
    if (hasDur && turn.durationMs >= 1000) parts.push(formatElapsedZh(turn.durationMs));
    else if (hasDur && !end) parts.push(formatElapsedZh(turn.durationMs));
    if (!parts.length) return null;
    node.textContent = parts.join(' · ');
    return node;
  }

  function refreshRelativeTimes(container) {
    if (!container?.querySelectorAll) return;
    const now = Date.now();
    for (const node of container.querySelectorAll('time.cx-reply-time[data-relative="true"]')) {
      const ts = Number(node.dataset.ts);
      if (!Number.isFinite(ts) || ts <= 0) continue;
      const next = formatRelativeAge(ts, now);
      if (node.textContent !== next) node.textContent = next;
    }
  }

  function turnFingerprint(turn, { live, isLast, style, hasPendingBelow }) {
    const running = isLast && turn.status === 'inProgress';
    // Completed turns only depend on their own immutable payload & style.
    // Note: hasPendingBelow only affects running turns (hiding the duplicate live indicator),
    // so completed turns can always be reused verbatim when appending a pending prompt below!
    if (!running && !live) {
      const items = turn.items || [];
      const lastItem = items.at(-1);
      const userCount = turn.userMessages?.length || 0;
      const positions = style === 'codex' ? turn.userMessages?.map(m => m.itemIndex).join(',') : '';
      const lastUser = turn.userMessages?.at(-1);
      const finalLen = turn.finalMessage?.text?.length || 0;
      const finalId = turn.finalMessage?.id || '';
      const diffFiles = turn.diffSummary?.files?.length || 0;
      const diffAdd = turn.diffSummary?.totalAdded || 0;
      const diffDel = turn.diffSummary?.totalRemoved || 0;
      return `${style}|${turn.id}|${turn.status}|${turn.startedAt || 0}|${turn.completedAt || 0}|${turn.durationMs || 0}|u:${userCount}:${positions}:${lastUser?.id || ''}:${lastUser?.text?.length || 0}:${lastUser?.images?.length || 0}|i:${items.length}:${lastItem?.id || ''}:${lastItem?.status || ''}|f:${finalId}:${finalLen}|d:${diffFiles}:${diffAdd}:${diffDel}|last:${isLast ? 1 : 0}`;
    }
    return '';
  }

  function bindDisclosure(details, key, defaultOpen = false) {
    details.open = openKeys.has(key) || (defaultOpen && !openKeys.has('!' + key));
    details.addEventListener('toggle', () => {
      if (details.open) {
        openKeys.add(key);
        openKeys.delete('!' + key);
      } else {
        openKeys.delete(key);
        if (defaultOpen) openKeys.add('!' + key);
      }
    });
    return details;
  }

  function bindLazyDisclosure(details, key, defaultOpen, buildBody) {
    bindDisclosure(details, key, defaultOpen);
    let built = false;
    const ensure = () => {
      if (built) return;
      built = true;
      const builtNode = buildBody();
      if (builtNode) details.append(builtNode);
    };
    if (details.open) ensure();
    details.addEventListener('toggle', () => {
      if (details.open) ensure();
    });
    return details;
  }

  function renderMarkdownNode(text, className = 'cx-md') {
    const body = el('div', className);
    markdown(body, text || '');
    decorateCodeBlocks(body);
    return body;
  }

  function renderCommandDetailBody(item, liveOutputMap) {
    const running = item.status === 'inProgress';
    const body = el('div', 'cx-cmd-body');
    const topBar = el('div', 'cx-cmd-bar');
    topBar.append(
      el('span', 'cx-cmd-cwd', item.cwd || ''),
      makeCopyAction(() => item.command || '', '复制命令'),
    );
    const cmdFull = el('pre', 'cx-cmd-full', '$ ' + (item.command || ''));
    body.append(topBar, cmdFull);
    const liveOut = liveOutputMap?.get(item.id);
    const outputText = liveOut ?? item.output ?? '';
    if (outputText || running) {
      const outPre = el('pre', 'cx-cmd-out', outputText || (running ? '等待输出…' : ''));
      outPre.dataset.cmdOutId = item.id;
      body.append(outPre);
    }
    if (item.truncated) body.append(el('div', 'cx-diff-truncated', '输出较长，已截断预览'));
    return body;
  }

  function renderPlan(item) {
    const card = el('section', 'cx-plan-card');
    const head = el('div', 'cx-plan-head');
    head.append(svgIcon('plan', 'cx-row-icon'), el('strong', '', '执行计划'));
    card.append(head);
    if (item.steps?.length) {
      const ul = el('ul', 'cx-plan-steps');
      for (const step of item.steps) {
        const li = el('li', 'cx-plan-step');
        li.dataset.status = step.status;
        const dot = el('span', 'cx-plan-dot');
        if (step.status === 'completed') dot.innerHTML = ICONS.check;
        li.append(dot, el('span', '', step.label));
        ul.append(li);
      }
      card.append(ul);
    } else if (item.text) {
      card.append(renderMarkdownNode(item.text, 'cx-plan-md'));
    }
    return card;
  }

  // ==================== CODEX NATIVE RENDERER (matches webview.asar) ====================

  function renderCodexExploreGroup(group, keyPrefix) {
    const det = bindDisclosure(el('details', 'cx-act-row'), `${keyPrefix}:exp:${group.id}`, false);
    const sum = el('summary', 'cx-act-summary');
    const inProgress = group.entries.some(e => e.status === 'inProgress');
    sum.append(
      svgIcon('book', 'cx-row-icon'),
      el('span', inProgress ? 'cx-shimmer' : 'cx-act-label', inProgress ? '正在检索工作区…' : formatExploreSummary(group.entries)),
      svgIcon('chevron', 'cx-chevron cx-hover-chevron'),
    );
    const list = el('ul', 'cx-explored-list');
    for (const e of group.entries) {
      const li = el('li', 'cx-explored-item');
      li.append(el('span', 'cx-explored-verb', EXPLORE_VERBS[e.action] || '查看'));
      if (e.target) li.append(el('code', 'cx-explored-target', e.target));
      if (e.detail) li.append(el('span', 'cx-explored-detail', e.detail));
      list.append(li);
    }
    det.append(sum, list);
    return det;
  }

  function renderCodexReasoning(item, keyPrefix) {
    const sum = el('summary', 'cx-act-summary');
    const running = item.status === 'inProgress';
    const label = running ? '正在思考…' : (item.durationMs ? `已思考 ${formatElapsedZh(item.durationMs)}` : '已思考');
    sum.append(
      el('span', running ? 'cx-shimmer' : 'cx-act-label', label),
      svgIcon('chevron', 'cx-chevron cx-hover-chevron'),
    );
    const det = el('details', 'cx-act-row');
    det.append(sum);
    bindLazyDisclosure(det, `${keyPrefix}:th:${item.id}`, false, () =>
      renderMarkdownNode(item.summary || item.text || '', 'cx-thought-body'),
    );
    return det;
  }

  function renderCodexCommand(item, keyPrefix, liveOutputMap) {
    const running = item.status === 'inProgress';
    const failed = item.status === 'failed' || (Number.isInteger(item.exitCode) && item.exitCode !== 0);
    const det = el('details', 'cx-act-row');
    if (failed) det.dataset.failed = 'true';
    const sum = el('summary', 'cx-act-summary');
    const title = item.label || item.description || (item.command || '').replace(/\s+/g, ' ').trim() || '执行命令';
    sum.append(
      svgIcon('terminal', 'cx-row-icon'),
      el('span', running ? 'cx-shimmer' : 'cx-act-label', title),
    );
    if (running) sum.append(el('span', 'cx-spinner'));
    else if (failed) sum.append(el('span', 'cx-fail-text', '失败'));
    sum.append(svgIcon('chevron', 'cx-chevron cx-hover-chevron'));
    det.append(sum);
    bindLazyDisclosure(det, `${keyPrefix}:cmd:${item.id}`, false, () => {
      const bodyWrap = el('div', 'cx-act-panel');
      bodyWrap.append(renderCommandDetailBody(item, liveOutputMap));
      return bodyWrap;
    });
    return det;
  }

  function renderCodexFileChange(item, keyPrefix) {
    const frag = document.createDocumentFragment();
    for (const [idx, change] of (item.changes || []).entries()) {
      const det = el('details', 'cx-act-row');
      const sum = el('summary', 'cx-act-summary');
      sum.append(
        svgIcon('file', 'cx-row-icon'),
        el('span', 'cx-act-label', `${CHANGE_VERBS[change.kind] || '修改'} ${change.path}`),
        renderDiffStats(change.added, change.removed),
        svgIcon('chevron', 'cx-chevron cx-hover-chevron'),
      );
      det.append(sum);
      bindLazyDisclosure(det, `${keyPrefix}:fc:${item.id}:${idx}`, false, () => {
        const bodyWrap = el('div', 'cx-act-panel');
        bodyWrap.append(renderDiffBody(change));
        return bodyWrap;
      });
      frag.append(det);
    }
    return frag;
  }

  function renderCodexSubAgentOrTool(item, keyPrefix) {
    const isAgent = item.type === 'subAgent';
    const det = el('details', 'cx-act-row');
    const sum = el('summary', 'cx-act-summary');
    const label = isAgent
      ? (item.title || item.prompt?.slice(0, 80) || item.tool || '子任务')
      : (item.server ? `${item.server} · ${item.tool}` : (item.tool || '调用工具'));
    sum.append(
      svgIcon(isAgent ? 'agent' : 'tool', 'cx-row-icon'),
      el('span', 'cx-act-label', label),
      svgIcon('chevron', 'cx-chevron cx-hover-chevron'),
    );
    det.append(sum);
    bindLazyDisclosure(det, `${keyPrefix}:${item.type}:${item.id}`, false, () => {
      const body = el('div', 'cx-act-panel cx-tool-body');
      if (item.prompt) body.append(el('div', 'cx-tool-label', '任务指令'), el('pre', 'cx-tool-pre', item.prompt));
      if (item.args) body.append(el('div', 'cx-tool-label', '参数'), el('pre', 'cx-tool-pre', item.args));
      if (item.output) body.append(el('div', 'cx-tool-label', '输出'), el('pre', 'cx-tool-pre', item.output));
      if (item.error) body.append(el('div', 'cx-tool-label cx-err', '错误'), el('pre', 'cx-tool-pre cx-err', item.error));
      return body;
    });
    return det;
  }

  function renderCodexBlock(block, keyPrefix, liveOutputMap) {
    switch (block.type) {
      case 'exploreGroup': return renderCodexExploreGroup(block, keyPrefix);
      case 'reasoning': return renderCodexReasoning(block, keyPrefix);
      case 'command': return renderCodexCommand(block, keyPrefix, liveOutputMap);
      case 'fileChange': return renderCodexFileChange(block, keyPrefix);
      case 'plan': return renderPlan(block);
      case 'subAgent':
      case 'tool': return renderCodexSubAgentOrTool(block, keyPrefix);
      case 'image': {
        const row = el('div', 'cx-act-summary');
        row.append(svgIcon('file', 'cx-row-icon'), el('span', 'cx-act-label', (block.kind === 'generate' ? '生成图片 ' : '查看图片 ') + (block.path || block.prompt || '')));
        return row;
      }
      case 'divider': {
        const div = el('div', 'cx-divider');
        div.append(el('span', '', block.label));
        return div;
      }
    }
  }

  // ==================== CLAUDE NATIVE RENDERER (matches ion-dist.asar cds) ====================

  function renderClaudeStepRow(item, keyPrefix, liveOutputMap) {
    const failed = item.status === 'failed' || (item.type === 'command' && Number.isInteger(item.exitCode) && item.exitCode !== 0);
    const running = item.status === 'inProgress';
    const det = el('details', 'cl-step-row');
    if (failed) det.dataset.failed = 'true';

    const sum = el('summary', 'cl-step-summary');
    sum.append(el('span', 'cl-step-title', claudeRowTitle(item)));
    const right = el('span', 'cl-step-right');
    if (item.type === 'fileChange' && item.changes?.length) {
      const add = item.changes.reduce((s, c) => s + (c.added || 0), 0);
      const del = item.changes.reduce((s, c) => s + (c.removed || 0), 0);
      right.append(renderDiffStats(add, del));
    }
    if (running) right.append(el('span', 'cx-spinner'));
    else if (failed) right.append(el('span', 'cl-failed', 'Failed'));
    right.append(svgIcon('chevron', 'cx-chevron'));
    sum.append(right);
    det.append(sum);
    bindLazyDisclosure(det, `${keyPrefix}:cl:${item.id}`, false, () => {
      const detail = el('div', 'cl-step-detail');
      if (item.type === 'command') {
        detail.append(renderCommandDetailBody(item, liveOutputMap));
      } else if (item.type === 'fileChange') {
        for (const ch of item.changes || []) detail.append(renderDiffBody(ch));
      } else if (item.type === 'explore') {
        detail.append(el('div', 'cl-step-meta', [EXPLORE_VERBS[item.action] || '', item.target, item.detail].filter(Boolean).join(' · ')));
      } else {
        if (item.prompt) detail.append(el('pre', 'cx-tool-pre', item.prompt));
        if (item.args) detail.append(el('pre', 'cx-tool-pre', item.args));
        if (item.output) detail.append(el('pre', 'cx-tool-pre', item.output));
        if (item.error) detail.append(el('pre', 'cx-tool-pre cx-err', item.error));
      }
      return detail;
    });
    return det;
  }

  function renderClaudeTimeline(items, keyPrefix, liveOutputMap, isRunning) {
    const wrap = el('div', 'cx-timeline cx-timeline-claude');
    for (const block of groupClaudeBlocks(items)) {
      if (block.type === 'claudeGroup') {
        const sum = el('summary', 'cl-group-summary');
        const active = block.entries.some(e => e.status === 'inProgress');
        sum.append(
          el('span', active ? 'cx-shimmer' : 'cl-group-label', formatClaudeGroupSummary(block.entries)),
          svgIcon('chevron', 'cx-chevron'),
        );
        const det = el('details', 'cl-group');
        det.append(sum);
        bindLazyDisclosure(det, `${keyPrefix}:clg:${block.id}`, isRunning || block.entries.length <= 12, () => {
          const box = el('div', 'cl-group-box');
          for (const entry of block.entries) {
            box.append(renderClaudeStepRow(entry, keyPrefix, liveOutputMap));
          }
          return box;
        });
        wrap.append(det);
      } else if (block.type === 'reasoning') {
        wrap.append(renderCodexReasoning(block, keyPrefix));
      } else if (block.type === 'commentary') {
        wrap.append(renderMarkdownNode(block.text, 'cx-commentary cl-prose'));
      } else if (block.type === 'plan') {
        wrap.append(renderPlan(block));
      } else if (block.type === 'divider') {
        const div = el('div', 'cx-divider');
        div.append(el('span', '', block.label));
        wrap.append(div);
      }
    }
    return wrap;
  }

  // ==================== ANTIGRAVITY (AGW) NATIVE RENDERER ====================

  function agStepIcon(item) {
    if (item.type === 'command') return 'terminal';
    if (item.type === 'fileChange') return 'file';
    if (item.type === 'explore' || item.type === 'exploreGroup') return 'search';
    if (item.type === 'subAgent') return 'agent';
    return 'tool';
  }

  // Antigravity source-level shimmer wrapper (`jJ` from main.js) + animation phase-lock (`Pld`/`Qld`)
  const AG_SYNCED_ANIMATIONS = new Set([
    'ag-shimmer-mask', 'ag-shimmer-content', 'ag-state-dot',
    'ag-state-dot-tick', 'ag-state-dot-tick-q1', 'ag-state-dot-tick-q2', 'ag-state-dot-tick-q3',
  ]);
  let agAnimSyncInstalled = false;
  function ensureAgAnimationPhaseLock() {
    if (agAnimSyncInstalled || typeof document === 'undefined' || !document.addEventListener) return;
    agAnimSyncInstalled = true;
    const lockAnim = anim => {
      try {
        const timing = anim?.effect?.getComputedTiming?.();
        if (anim.startTime !== 0 && timing?.iterations === Infinity && (Number(timing.delay) || 0) <= 0) {
          anim.startTime = 0;
        }
      } catch { /* ignore unsupported Web Animations environments */ }
    };
    const pending = new Set();
    let frame = 0;
    const flush = () => {
      frame = 0;
      const anims = [];
      for (const node of pending) {
        if (node.isConnected) {
          for (const anim of node.getAnimations?.() ?? []) anims.push(anim);
        }
      }
      pending.clear();
      for (const anim of anims) lockAnim(anim);
    };
    document.addEventListener('animationstart', event => {
      if (event.target && AG_SYNCED_ANIMATIONS.has(event.animationName)) {
        pending.add(event.target);
        if (!frame && typeof requestAnimationFrame === 'function') {
          frame = requestAnimationFrame(flush);
        }
      }
    }, { capture: true, passive: true });
  }

  function makeAgShimmer(text, active = true, extraClass = '') {
    ensureAgAnimationPhaseLock();
    const wrap = el('span', [active ? 'ag-shimmer-wrap' : '', extraClass].filter(Boolean).join(' '));
    const mask = el('span', 'ag-shimmer-mask');
    const track = el('span', 'ag-shimmer-track');
    const content = el('span', 'ag-shimmer-content', text);
    track.append(content);
    mask.append(track);
    wrap.append(mask);
    wrap._shimmerContent = content;
    return wrap;
  }

  function setAgShimmer(wrap, text, active) {
    if (!wrap) return;
    wrap.classList.toggle('ag-shimmer-wrap', Boolean(active));
    const content = wrap._shimmerContent || wrap.querySelector('.ag-shimmer-content');
    if (content) {
      if (content.textContent !== text) content.textContent = text;
    } else if (wrap.textContent !== text) {
      wrap.textContent = text;
    }
  }

  function updateAgThoughtScrollMask(viewport) {
    if (!viewport) return;
    const max = viewport.scrollHeight - viewport.clientHeight;
    const top = viewport.scrollTop > 2;
    const bottom = max - viewport.scrollTop > 2;
    viewport.dataset.overflowTop = top ? '1' : '0';
    viewport.dataset.overflowBottom = bottom ? '1' : '0';
  }

  // Exact Antigravity `gqd` + `J0` CoT collapsible:
  // - Uses button + controlled viewport (max-height: 200px, overflow-y: auto, top/bottom fade mask)
  // - Auto-expands & auto-scrolls smoothly to bottom while actively thinking (`isActive`)
  // - Auto-collapses cleanly when thinking finishes unless user explicitly pinned it open
  // - Supports in-place patching across polls with zero DOM teardown or shimmer restart
  function renderAntigravityThought(block, keyPrefix, isTurnRunning, isLastItem) {
    const key = `${keyPrefix}:agth:${block.id}`;
    const isActive = Boolean(isTurnRunning && (block.status === 'inProgress' || (isLastItem && !block.durationMs)));
    const text = block.summary || block.text || '';
    const label = isActive
      ? 'Thinking'
      : (block.durationMs ? `Thought for ${formatElapsed(block.durationMs)}` : 'Thought');

    const root = el('div', 'ag-thought');
    root.dataset.agBlockKey = key;
    root.dataset.active = isActive ? 'true' : 'false';

    const btn = el('button', 'ag-thought-head');
    btn.type = 'button';
    const shimmer = makeAgShimmer(label, isActive, 'ag-thought-label');
    const chevron = svgIcon('chevron', 'cx-chevron');
    btn.append(shimmer, chevron);

    const viewport = el('div', 'ag-thought-viewport');
    const contentWrap = el('div', 'ag-thought-content');
    viewport.append(contentWrap);

    const userPinnedOpen = openKeys.has(key);
    const userPinnedClosed = openKeys.has('!' + key);
    let expanded = userPinnedOpen ? true : userPinnedClosed ? false : isActive;
    let userScrolledUp = false;
    let builtText = null;

    const ensureThoughtBody = () => {
      const currentText = root._agThoughtText ?? text;
      if (builtText === currentText) return;
      builtText = currentText;
      contentWrap.replaceChildren(renderMarkdownNode(currentText, 'cx-thought-body ag-thought-body'));
    };

    const applyExpanded = (next, animate = false) => {
      expanded = next;
      root.dataset.expanded = expanded ? 'true' : 'false';
      btn.setAttribute('aria-expanded', String(expanded));
      viewport.hidden = !expanded;
      if (expanded) {
        ensureThoughtBody();
        if (animate) {
          viewport.classList.remove('ag-thought-enter');
          if (typeof requestAnimationFrame === 'function') {
            requestAnimationFrame(() => viewport.classList.add('ag-thought-enter'));
          } else {
            viewport.classList.add('ag-thought-enter');
          }
        } else {
          viewport.classList.add('ag-thought-enter');
        }
        updateAgThoughtScrollMask(viewport);
      } else {
        viewport.classList.remove('ag-thought-enter');
      }
    };

    viewport.addEventListener('scroll', () => {
      const gap = viewport.scrollHeight - viewport.clientHeight - viewport.scrollTop;
      userScrolledUp = gap > 24;
      updateAgThoughtScrollMask(viewport);
    }, { passive: true });

    btn.addEventListener('click', () => {
      const next = !expanded;
      if (next) {
        openKeys.add(key);
        openKeys.delete('!' + key);
      } else {
        openKeys.delete(key);
        openKeys.add('!' + key);
      }
      applyExpanded(next, true);
    });

    root._agThoughtText = text;
    root.append(btn, viewport);
    applyExpanded(expanded, false);
    if (expanded && isActive) {
      viewport.scrollTop = viewport.scrollHeight;
      updateAgThoughtScrollMask(viewport);
    }

    root._agPatchThought = (nextBlock, nextTurnRunning, nextIsLast) => {
      const nextActive = Boolean(nextTurnRunning && (nextBlock.status === 'inProgress' || (nextIsLast && !nextBlock.durationMs)));
      const nextText = nextBlock.summary || nextBlock.text || '';
      const nextLabel = nextActive
        ? 'Thinking'
        : (nextBlock.durationMs ? `Thought for ${formatElapsed(nextBlock.durationMs)}` : 'Thought');
      const prevActive = root.dataset.active === 'true';
      root.dataset.active = nextActive ? 'true' : 'false';
      setAgShimmer(shimmer, nextLabel, nextActive);
      if (nextText !== root._agThoughtText) {
        root._agThoughtText = nextText;
        if (expanded) {
          ensureThoughtBody();
          if (nextActive && !userScrolledUp) {
            viewport.scrollTop = viewport.scrollHeight;
          }
          updateAgThoughtScrollMask(viewport);
        }
      }
      // Match Antigravity J0: follow active state transitions unless user manually overrode
      if (nextActive !== prevActive && !openKeys.has(key) && !openKeys.has('!' + key)) {
        applyExpanded(nextActive, true);
        if (nextActive) {
          viewport.scrollTop = viewport.scrollHeight;
          updateAgThoughtScrollMask(viewport);
        }
      }
    };
    return root;
  }

  function agPlanStatusIcon(status, isRunning) {
    if (status === 'completed') return svgIcon('checkCircle', 'ag-plan-icon ag-plan-icon-done');
    if (status === 'in_progress') {
      if (isRunning) {
        ensureAgAnimationPhaseLock();
        const dots = el('span', 'ag-thinking-dots ag-plan-icon-running');
        dots.setAttribute('aria-hidden', 'true');
        for (let i = 0; i < 4; i++) {
          const dot = el('span', 'ag-dot');
          dot.dataset.agentStateDot = '';
          dots.append(dot);
        }
        return dots;
      }
      return svgIcon('pause', 'ag-plan-icon ag-plan-icon-paused');
    }
    if (status === 'failed') return svgIcon('errorCircle', 'ag-plan-icon ag-plan-icon-failed');
    if (status === 'skipped') return svgIcon('dashedCircle', 'ag-plan-icon ag-plan-icon-skipped');
    return svgIcon('circle', 'ag-plan-icon ag-plan-icon-pending');
  }

  function agPlanCounts(steps) {
    let done = 0;
    let skipped = 0;
    let failed = 0;
    for (const s of steps || []) {
      if (s.status === 'completed') done++;
      else if (s.status === 'skipped') skipped++;
      else if (s.status === 'failed') failed++;
    }
    return { done, total: (steps?.length || 0) - skipped, skipped, failed };
  }

  function agPlanProgressRing(done, total) {
    const c = 2 * Math.PI * 4.5;
    const ratio = total > 0 ? Math.max(0, Math.min(1, done / total)) : 0;
    const span = el('span', 'ag-plan-ring');
    span.setAttribute('aria-hidden', 'true');
    span.innerHTML = `<svg width="12" height="12" viewBox="0 0 14 14" aria-hidden="true"><circle cx="7" cy="7" r="4.5" fill="none" stroke="currentColor" stroke-opacity="0.25" stroke-width="2"/><circle cx="7" cy="7" r="4.5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-dasharray="${(ratio * c).toFixed(2)} ${c.toFixed(2)}" transform="rotate(-90 7 7)"/></svg>`;
    return span;
  }

  // Exact Antigravity `qqd` + `oqd` + `nqd` step-plan card:
  // Clean bordered rounded-xl container, NO header title, `<ol>` with 16px status glyphs,
  // completed items muted WITHOUT strikethrough, only skipped items struck through.
  function renderAntigravityPlanCard(item, isRunning = false) {
    const card = el('section', 'ag-plan-card');
    card.dataset.testid = 'step-plan';
    if (item.steps?.length) {
      const ol = el('ol', 'ag-plan-steps');
      for (const step of item.steps) {
        const li = el('li', 'ag-plan-step');
        li.dataset.status = step.status;
        const label = el('span', 'ag-plan-label', step.label);
        li.append(agPlanStatusIcon(step.status, isRunning), label);
        ol.append(li);
      }
      card.append(ol);
    } else if (item.text) {
      card.append(renderMarkdownNode(item.text, 'cx-plan-md'));
    }
    return card;
  }

  // Completed Antigravity turns collapse step plans behind the exact `sqd` progress-ring chip
  // (`4/4 steps`), expanding the `qqd` card on click; active/running turns keep `qqd` expanded.
  function renderAntigravityPlan(item, keyPrefix, { isRunning = false, collapsedByDefault = false } = {}) {
    if (!collapsedByDefault || !item.steps?.length) {
      return renderAntigravityPlanCard(item, isRunning);
    }
    const key = `${keyPrefix}:agplan:${item.id || 'plan'}`;
    const { done, total, skipped, failed } = agPlanCounts(item.steps);
    const summaryText = [
      total > 0 ? `${done}/${total} steps` : '',
      failed > 0 ? `${failed} failed` : '',
      skipped > 0 ? `${skipped} skipped` : '',
    ].filter(Boolean).join(' · ') || `${item.steps.length} steps`;

    const wrap = el('div', 'ag-plan-collapsible');
    const chip = el('button', 'ag-plan-chip');
    chip.type = 'button';
    chip.dataset.testid = 'step-plan-chip';
    chip.append(agPlanProgressRing(done, total), el('span', 'ag-plan-chip-text', summaryText));

    let expanded = openKeys.has(key);
    let cardNode = null;
    const sync = () => {
      chip.setAttribute('aria-expanded', String(expanded));
      if (expanded) {
        if (!cardNode) cardNode = renderAntigravityPlanCard(item, false);
        if (cardNode.parentNode !== wrap) wrap.append(cardNode);
      } else if (cardNode && cardNode.parentNode === wrap) {
        cardNode.remove();
      }
    };
    chip.addEventListener('click', () => {
      expanded = !expanded;
      if (expanded) openKeys.add(key);
      else openKeys.delete(key);
      sync();
    });
    wrap.append(chip);
    sync();
    return wrap;
  }

  function renderAntigravityStepRow(item, keyPrefix, liveOutputMap) {
    if (item.type === 'reasoning') {
      const live = item.status === 'inProgress';
      const det = bindDisclosure(el('details', 'ag-step-row'), `${keyPrefix}:agth:${item.id}`, live);
      det.dataset.agStepKey = `reasoning:${item.id}`;
      const sum = el('summary', 'ag-step-head');
      const title = live ? 'Thinking' : (item.durationMs ? `Thought for ${formatElapsed(item.durationMs)}` : 'Thought');
      sum.append(svgIcon('thought', 'ag-step-icon'), makeAgShimmer(title, live, 'ag-step-title'),
        svgIcon('chevron', 'cx-chevron ag-hover-chevron'));
      det.append(sum);
      let built = false;
      const buildBody = () => {
        if (built) return;
        built = true;
        const body = el('div', 'ag-step-body');
        body.append(renderMarkdownNode(item.summary || item.text || '', 'cx-thought-body'));
        det.append(body);
      };
      if (det.open) buildBody();
      det.addEventListener('toggle', () => { if (det.open) buildBody(); });
      return det;
    }
    if (item.type === 'exploreGroup') {
      const running = item.entries.some(e => e.status === 'inProgress');
      const det = bindDisclosure(el('details', 'ag-step-row'), `${keyPrefix}:agexp:${item.id}`, false);
      det.dataset.agStepKey = `exp:${item.id}`;
      const sum = el('summary', 'ag-step-head');
      const count = item.entries.length;
      const summaryText = count === 1
        ? agStepTitle(item.entries[0])
        : `Explored ${count} files`;
      sum.append(
        svgIcon('search', 'ag-step-icon'),
        makeAgShimmer(summaryText, running, 'ag-step-title'),
        svgIcon('chevron', 'cx-chevron ag-hover-chevron'),
      );
      const list = el('ul', 'cx-explored-list ag-explored-list');
      for (const e of item.entries) {
        const li = el('li', 'cx-explored-item');
        li.append(el('span', 'cx-explored-verb', agStepTitle(e)));
        if (e.detail) li.append(el('span', 'cx-explored-detail', e.detail));
        list.append(li);
      }
      det.append(sum, list);
      return det;
    }
    const failed = item.status === 'failed' || (item.type === 'command' && Number.isInteger(item.exitCode) && item.exitCode !== 0);
    const running = item.status === 'inProgress';
    const det = bindDisclosure(el('details', 'ag-step-row'), `${keyPrefix}:ag:${item.id}`, running);
    det.dataset.agStepKey = `${item.type}:${item.id}`;
    if (failed) det.dataset.failed = 'true';
    const sum = el('summary', 'ag-step-head');
    const title = agStepTitle(item);
    sum.append(
      svgIcon(agStepIcon(item), 'ag-step-icon'),
      makeAgShimmer(title, running, 'ag-step-title'),
    );
    if (item.type === 'fileChange' && item.changes?.length) {
      const add = item.changes.reduce((s, c) => s + (c.added || 0), 0);
      const del = item.changes.reduce((s, c) => s + (c.removed || 0), 0);
      sum.append(renderDiffStats(add, del));
    }
    if (running) sum.append(el('span', 'cx-spinner'));
    else if (failed) sum.append(el('span', 'ag-step-err', 'Failed'));
    sum.append(svgIcon('chevron', 'cx-chevron ag-hover-chevron'));
    det.append(sum);
    let built = false;
    const buildBody = () => {
      if (built) return;
      built = true;
      const body = el('div', 'ag-step-body');
      if (item.type === 'command') {
        body.append(renderCommandDetailBody(item, liveOutputMap));
      } else if (item.type === 'fileChange') {
        for (const ch of item.changes || []) body.append(renderDiffBody(ch));
      } else if (item.type === 'explore') {
        body.append(el('div', 'cl-step-meta', [agStepTitle(item), item.target, item.detail].filter(Boolean).join(' · ')));
      } else {
        if (item.prompt) body.append(el('pre', 'cx-tool-pre', item.prompt));
        if (item.args) body.append(el('pre', 'cx-tool-pre', item.args));
        if (item.output) body.append(el('pre', 'cx-tool-pre', item.output));
        if (item.error) body.append(el('pre', 'cx-tool-pre cx-err', item.error));
      }
      det.append(body);
    };
    if (det.open) buildBody();
    det.addEventListener('toggle', () => { if (det.open) buildBody(); });
    return det;
  }

  function agStepFingerprint(item, liveOutputMap) {
    if (item.type === 'reasoning') {
      return `reasoning:${item.id}:${item.status}:${item.durationMs ?? ''}:${(item.summary || item.text || '').length}`;
    }
    if (item.type === 'exploreGroup') {
      return `exp:${item.id}:${item.entries.length}:${item.entries.map(e => `${e.id}:${e.status}`).join(',')}`;
    }
    const outLen = (liveOutputMap?.get(item.id) ?? item.output ?? '').length;
    const chLen = item.changes?.length || 0;
    return `${item.type}:${item.id}:${item.status}:${item.exitCode ?? ''}:${outLen}:${chLen}`;
  }

  // Exact Antigravity `gtd` + `ctd` + `J0` tool-group collapsible:
  // Clean muted label + chevron (NO colored status dot, NO vertical left border rail).
  function renderAntigravityGroup(block, keyPrefix, liveOutputMap, isRunning, hasFinal, workedMs = 0) {
    const running = block.entries.some(e =>
      e.type === 'exploreGroup' ? e.entries.some(x => x.status === 'inProgress') : e.status === 'inProgress',
    );
    const active = Boolean(running || (isRunning && !hasFinal));
    const defaultOpen = active;
    const sum = el('summary', 'ag-progress-summary');
    const shimmerLabel = makeAgShimmer(
      formatAntigravityGroupSummary(block.entries, { running: active, workedMs }), active, 'ag-progress-label');
    sum.append(shimmerLabel, svgIcon('chevron', 'cx-chevron'));
    const det = el('details', 'ag-progress-group');
    det.dataset.agBlockKey = `${keyPrefix}:agg:${block.id}`;
    det.append(sum);

    let listNode = null;
    const stepCache = new Map();
    const syncList = entries => {
      if (!listNode) listNode = el('div', 'ag-progress-list');
      const nextStepCache = new Map();
      const desired = [];
      for (const e of entries) {
        const sk = e.type === 'exploreGroup' ? `exp:${e.id}` : `${e.type}:${e.id}`;
        const fp = agStepFingerprint(e, liveOutputMap);
        const prev = stepCache.get(sk);
        let rowNode;
        if (prev && prev.fp === fp) {
          rowNode = prev.node;
        } else {
          rowNode = renderAntigravityStepRow(e, keyPrefix, liveOutputMap);
        }
        nextStepCache.set(sk, { fp, node: rowNode });
        desired.push(rowNode);
      }
      stepCache.clear();
      for (const [k, v] of nextStepCache) stepCache.set(k, v);
      let cursor = listNode.firstChild;
      for (const target of desired) {
        if (cursor === target) { cursor = cursor.nextSibling; continue; }
        listNode.insertBefore(target, cursor);
      }
      while (cursor) {
        const next = cursor.nextSibling;
        cursor.remove();
        cursor = next;
      }
      return listNode;
    };

    bindLazyDisclosure(det, `${keyPrefix}:agg:${block.id}`, defaultOpen, () => syncList(block.entries));

    det._agPatchGroup = (nextBlock, nextLiveOutputMap, nextIsRunning, nextHasFinal, nextWorkedMs = 0) => {
      liveOutputMap = nextLiveOutputMap;
      const nextRunning = nextBlock.entries.some(e =>
        e.type === 'exploreGroup' ? e.entries.some(x => x.status === 'inProgress') : e.status === 'inProgress',
      );
      const nextActive = Boolean(nextRunning || (nextIsRunning && !nextHasFinal));
      setAgShimmer(shimmerLabel,
        formatAntigravityGroupSummary(nextBlock.entries, { running: nextActive, workedMs: nextWorkedMs }), nextActive);
      if (listNode) syncList(nextBlock.entries);
    };
    return det;
  }

  function renderAntigravityTimeline(items, keyPrefix, liveOutputMap, isRunning = false, hasFinal = false, turnMs = 0) {
    const wrap = el('div', 'cx-timeline cx-timeline-ag');
    const blockNodes = new Map();

    const syncTimeline = (nextItems, nextLiveOutputMap, nextRunning, nextHasFinal, nextTurnMs = 0) => {
      const blocks = groupAntigravityBlocks(nextItems);
      // Only a turn with a single group can honestly carry the whole turn's duration.
      const workedMs = blocks.filter(block => block.type === 'agGroup').length === 1 ? nextTurnMs : 0;
      const nextMap = new Map();
      const desired = [];
      for (let i = 0; i < blocks.length; i++) {
        const block = blocks[i];
        const isLastBlock = i === blocks.length - 1 && !nextHasFinal;
        const bKey = `${block.type}:${block.id || i}`;
        const prev = blockNodes.get(bKey);
        let node = null;
        if (block.type === 'reasoning') {
          if (prev && prev._agPatchThought) {
            prev._agPatchThought(block, nextRunning, isLastBlock);
            node = prev;
          } else {
            node = renderAntigravityThought(block, keyPrefix, nextRunning, isLastBlock);
          }
        } else if (block.type === 'agGroup') {
          if (prev && prev._agPatchGroup) {
            prev._agPatchGroup(block, nextLiveOutputMap, nextRunning, nextHasFinal, workedMs);
            node = prev;
          } else {
            node = renderAntigravityGroup(block, keyPrefix, nextLiveOutputMap, nextRunning, nextHasFinal, workedMs);
          }
        } else if (block.type === 'commentary') {
          if (prev && prev._agText === block.text) {
            node = prev;
          } else {
            node = renderMarkdownNode(block.text, 'cx-commentary');
            node._agText = block.text;
          }
        } else if (block.type === 'plan') {
          const collapsedByDefault = !nextRunning && nextHasFinal;
          const planFp = `${nextRunning ? 1 : 0}:${collapsedByDefault ? 1 : 0}:${JSON.stringify(block.steps || block.text || '')}`;
          if (prev && prev._agPlanFp === planFp) {
            node = prev;
          } else {
            node = renderAntigravityPlan(block, keyPrefix, { isRunning: nextRunning, collapsedByDefault });
            node._agPlanFp = planFp;
          }
        } else if (block.type === 'divider') {
          if (prev && prev.textContent === block.label) {
            node = prev;
          } else {
            node = el('div', 'cx-divider');
            node.append(el('span', '', block.label));
          }
        }
        if (node) {
          nextMap.set(bKey, node);
          desired.push(node);
        }
      }
      blockNodes.clear();
      for (const [k, v] of nextMap) blockNodes.set(k, v);
      let cursor = wrap.firstChild;
      for (const target of desired) {
        if (cursor === target) { cursor = cursor.nextSibling; continue; }
        wrap.insertBefore(target, cursor);
      }
      while (cursor) {
        const next = cursor.nextSibling;
        cursor.remove();
        cursor = next;
      }
    };

    syncTimeline(items, liveOutputMap, isRunning, hasFinal, turnMs);
    wrap._agSyncTimeline = syncTimeline;
    return wrap;
  }

  // Exact per-app live thinking indicator:
  // - Claude: 3 terracotta clay dots (`• ● •  8s`) matching ion-dist.asar + Screenshot 1
  // - Antigravity: 2x2 agentStateDot grid (`Rld`) + exact shimmer-text-mask (`jJ`) + elapsed seconds
  // - Codex: breathing shimmer text + subtle dot + elapsed Chinese duration
  function renderLiveIndicator(style, statusText, startedAt) {
    const row = el('span', 'cx-live-indicator');
    row.dataset.style = style;
    const since = startedAt || Date.now();
    const elapsedMs = Math.max(0, Date.now() - since);
    if (style === 'claude') {
      const dots = el('span', 'cl-thinking-dots');
      dots.setAttribute('aria-hidden', 'true');
      dots.append(el('span', 'cl-dot'), el('span', 'cl-dot'), el('span', 'cl-dot'));
      const clock = el('span', 'cx-live-elapsed', formatElapsed(Math.max(1000, elapsedMs)));
      clock.dataset.liveSince = String(since);
      clock.dataset.liveFmt = 'short';
      row.append(dots, clock);
      return row;
    }
    if (style === 'antigravity') {
      ensureAgAnimationPhaseLock();
      const dots = el('span', 'ag-thinking-dots');
      dots.setAttribute('aria-hidden', 'true');
      for (let i = 0; i < 4; i++) {
        const dot = el('span', 'ag-dot');
        dot.dataset.agentStateDot = '';
        dots.append(dot);
      }
      const label = makeAgShimmer(statusText || 'Working', true, 'ag-live-label');
      const clock = el('span', 'cx-live-elapsed', formatElapsed(Math.max(1000, elapsedMs)));
      clock.dataset.liveSince = String(since);
      clock.dataset.liveFmt = 'short';
      row.append(dots, label, clock);
      row._agLabel = label;
      return row;
    }
    row.append(el('span', 'cx-live-dot'), el('span', 'cx-shimmer', statusText || '正在思考…'));
    const clock = el('span', 'cx-live-elapsed', formatElapsedZh(Math.max(1000, elapsedMs)));
    clock.dataset.liveSince = String(since);
    clock.dataset.liveFmt = 'zh';
    row.append(clock);
    return row;
  }

  function renderTurnDiffBar(diffSummary, turnId, style) {
    if (!diffSummary?.files?.length) return null;
    const isClaude = style === 'claude';
    const sum = el('summary', isClaude ? 'cl-changes-summary' : 'cx-turn-diff-head');
    if (isClaude) {
      sum.append(
        el('span', 'cl-changes-title', 'View changes'),
        el('span', 'cl-changes-sub', `${diffSummary.files.length} file${diffSummary.files.length === 1 ? '' : 's'} changed`),
        renderDiffStats(diffSummary.totalAdded, diffSummary.totalRemoved),
        svgIcon('chevron', 'cx-chevron'),
      );
    } else {
      const swap = el('span', 'cx-diff-hover-swap');
      const statsWrap = renderDiffStats(diffSummary.totalAdded, diffSummary.totalRemoved);
      statsWrap.classList.add('cx-swap-rest');
      const hoverPrompt = el('span', 'cx-swap-hover');
      hoverPrompt.append(el('span', '', '查看变更'), svgIcon('chevron', 'cx-chevron'));
      swap.append(statsWrap, hoverPrompt);
      sum.append(
        svgIcon('file', 'cx-row-icon'),
        el('span', 'cx-turn-diff-title', `${diffSummary.files.length} 个文件已变更`),
        swap,
      );
    }
    const det = el('details', isClaude ? 'cl-changes-bar' : 'cx-turn-diff');
    det.append(sum);
    bindLazyDisclosure(det, `turn-diff:${turnId}`, false, () => {
      const list = el('div', 'cx-turn-diff-list');
      for (const [i, file] of diffSummary.files.entries()) {
        const itemSum = el('summary', 'cl-step-summary');
        itemSum.append(
          el('span', 'cl-step-title', file.path),
          (() => {
            const right = el('span', 'cl-step-right');
            right.append(renderDiffStats(file.added, file.removed), svgIcon('chevron', 'cx-chevron'));
            return right;
          })(),
        );
        const itemDet = el('details', 'cl-step-row');
        itemDet.append(itemSum);
        bindLazyDisclosure(itemDet, `turn-diff-file:${turnId}:${i}`, diffSummary.files.length === 1, () => {
          const body = el('div', 'cl-step-detail');
          body.append(renderDiffBody(file));
          return body;
        });
        list.append(itemDet);
      }
      return list;
    });
    return det;
  }

  function collectTurnItems(turn, live, running) {
    const items = [...(turn.items || [])];
    if (running && live) {
      for (const extra of live.items || []) {
        const idx = items.findIndex(i => i.id === extra.id);
        if (idx >= 0) items[idx] = extra;
        else items.push(extra);
      }
      if (live.summary) {
        const lastReason = items.findLast(i => i.type === 'reasoning');
        if (lastReason) lastReason.summary = live.summary;
        else items.push({ id: 'live-reasoning', type: 'reasoning', summary: live.summary, status: 'inProgress' });
      }
      if (live.commentary?.text && !items.some(i => i.id === live.commentary.id)) {
        items.push({ id: live.commentary.id || 'live-commentary', type: 'commentary', text: live.commentary.text });
      }
      if (live.plan?.steps?.length) {
        items.push({ id: 'live-plan', type: 'plan', steps: live.plan.steps, status: 'inProgress' });
      }
    }
    return items;
  }

  function resolveLiveStatusText(items, live, isAntigravity) {
    const lastItem = items.at(-1);
    return live?.finalText ? (isAntigravity ? 'Working' : '正在回复…')
      : lastItem?.type === 'command' && lastItem.status === 'inProgress' ? (isAntigravity ? 'Working' : '正在执行命令…')
      : lastItem?.type === 'fileChange' ? (isAntigravity ? 'Working' : '正在修改文件…')
      : lastItem?.type === 'explore' ? (isAntigravity ? 'Working' : '正在检索工作区…')
      : (isAntigravity ? 'Working' : '正在思考…');
  }

  function resolveTurnDiffSummary(turn, live, running) {
    let diffSummary = turn.diffSummary;
    if (running && live?.turnDiff && !diffSummary) {
      const parsed = parseMultiFileDiff(live.turnDiff);
      if (parsed.length) {
        diffSummary = {
          files: parsed,
          totalAdded: parsed.reduce((s, f) => s + f.added, 0),
          totalRemoved: parsed.reduce((s, f) => s + f.removed, 0),
        };
      }
    }
    return diffSummary;
  }

  // Time from the prompt to the reply; older records without a duration keep the verb summary.
  function turnWorkedMs(turn) {
    return Number.isSafeInteger(turn?.durationMs) && turn.durationMs > 0 ? turn.durationMs : 0;
  }

  function patchAntigravityTurn(section, turn, { session, live, isLast, style, hasPendingBelow = false }) {
    const running = isLast && turn.status === 'inProgress';
    const items = collectTurnItems(turn, live, running);
    const finalText = (running && live?.finalText) ? live.finalText : (turn.finalMessage?.text || '');
    const userCount = turn.userMessages?.length || 0;
    if (section._agUserCount !== userCount) return null;

    section.dataset.status = turn.status;

    // 1. Timeline (CoT + step groups) patched in-place — preserves open/scroll/shimmer state
    let timeline = section._agTimeline || null;
    if (items.length > 0) {
      if (timeline && timeline._agSyncTimeline) {
        timeline._agSyncTimeline(items, live?.commandOutputs, running, Boolean(finalText), turnWorkedMs(turn));
      } else {
        timeline = renderAntigravityTimeline(items, turn.id, live?.commandOutputs, running, Boolean(finalText), turnWorkedMs(turn));
        section._agTimeline = timeline;
      }
    } else if (timeline) {
      timeline.remove();
      timeline = section._agTimeline = null;
    }

    // 2. Live indicator patched in-place — dot grid & shimmer NEVER restart!
    let liveNode = section._agLiveNode || null;
    if (running && !hasPendingBelow) {
      const statusText = resolveLiveStatusText(items, live, true);
      if (liveNode && liveNode._agLabel) {
        setAgShimmer(liveNode._agLabel, statusText, true);
      } else {
        liveNode = renderLiveIndicator(style, statusText, turn.startedAt);
        section._agLiveNode = liveNode;
      }
    } else if (liveNode) {
      liveNode.remove();
      liveNode = section._agLiveNode = null;
    }

    // 3. Final assistant message patched only when text/status actually changed
    let assistantRow = section._agAssistantRow || null;
    const replyTs = resolveTurnReplyTime(turn) || 0;
    const finalFp = finalText ? `${turn.finalMessage?.id || ''}:${running ? 1 : 0}:${turn.status}:${replyTs}:${finalText}` : '';
    if (finalText) {
      if (!assistantRow || section._agFinalFp !== finalFp) {
        const nextRow = el('article', 'cx-assistant-row');
        if (turn.finalMessage?.id) nextRow.dataset.msgId = turn.finalMessage.id;
        const body = renderMarkdownNode(finalText, 'cx-assistant-body chat-message-body');
        const actions = el('div', 'cx-msg-actions');
        actions.append(makeCopyAction(() => finalText, '复制回复'));
        const timeNode = buildAssistantTimeNode(turn, { style, running });
        if (timeNode) actions.append(timeNode);
        if (!running && turn.status === 'interrupted') actions.append(el('span', 'cx-state-pill', '已中断'));
        else if (!running && turn.status === 'failed') actions.append(el('span', 'cx-state-pill cx-err', '执行失败'));
        nextRow.append(body, actions);
        if (assistantRow && assistantRow.parentNode === section) assistantRow.replaceWith(nextRow);
        assistantRow = section._agAssistantRow = nextRow;
        section._agFinalFp = finalFp;
      }
    } else if (assistantRow) {
      assistantRow.remove();
      assistantRow = section._agAssistantRow = null;
      section._agFinalFp = '';
    }

    // 4. Diff summary bar patched only when changed
    const diffSummary = resolveTurnDiffSummary(turn, live, running);
    const diffFp = diffSummary?.files?.length
      ? `${diffSummary.files.length}:${diffSummary.totalAdded}:${diffSummary.totalRemoved}`
      : '';
    let diffNode = section._agDiffNode || null;
    if (diffFp) {
      if (!diffNode || section._agDiffFp !== diffFp) {
        const nextDiff = renderTurnDiffBar(diffSummary, turn.id, style);
        if (diffNode && diffNode.parentNode === section && nextDiff) diffNode.replaceWith(nextDiff);
        diffNode = section._agDiffNode = nextDiff;
        section._agDiffFp = diffFp;
      }
    } else if (diffNode) {
      diffNode.remove();
      diffNode = section._agDiffNode = null;
      section._agDiffFp = '';
    }

    // Ensure child order: user rows -> timeline -> live indicator -> assistant row -> diff bar
    const tail = [timeline, liveNode, assistantRow, diffNode].filter(Boolean);
    let anchor = section.children[userCount] || null;
    for (const child of tail) {
      if (anchor === child) {
        anchor = anchor.nextSibling;
      } else {
        section.insertBefore(child, anchor);
      }
    }
    return section;
  }

  function renderUserRow(userMsg, turn, session) {
    const row = el('article', 'cx-user-row');
    row.dataset.msgId = userMsg.id;
    const bubble = el('div', 'cx-user-bubble');
    const body = chatMessageBody(userMsg.text, true, session, userMsg);
    bubble.append(...body.childNodes);
    if (userMsg.referenced) bubble.append(el('small', 'cx-ref-tag', '已附问答摘录'));
    const actions = el('div', 'cx-msg-actions cx-user-actions');
    const ts = userMsg.startedAt ?? turn.startedAt;
    if (ts) actions.append(el('time', 'cx-time', timeFmt.format(ts)));
    actions.append(makeCopyAction(() => userMsg.text || '', '复制消息'));
    row.append(bubble, actions);
    return row;
  }

  function reconcileChildren(parent, nodes) {
    let cursor = parent.firstChild;
    for (const target of nodes) {
      if (cursor === target) cursor = cursor.nextSibling;
      else parent.insertBefore(target, cursor);
    }
    while (cursor) {
      const next = cursor.nextSibling;
      cursor.remove();
      cursor = next;
    }
  }

  // Never rebuild a disclosure on a text delta. Details are materialized only
  // on demand; an open timeline retains all unchanged command and tool nodes.
  function patchWork(work, key, items, outputs, summary) {
    if (!work) {
      work = bindDisclosure(el('details', 'cx-worked'), key);
      const head = el('summary', 'cx-worked-summary');
      head.append(svgIcon('chevron', 'cx-chevron'));
      work.append(head);
      work._sync = () => {
        if (!work.open) return;
        const timeline = work._timeline ??= el('div', 'cx-timeline cx-timeline-codex');
        const next = new Map();
        const children = [];
        for (const block of groupTimelineItems(work._items)) {
          const id = block.type + ':' + block.id;
          let entry = work._blocks?.get(id);
          // Snapshot and stream entries are immutable. Commands can also
          // receive output in place while their enclosing group stays open.
          if (entry?.block !== block || entry.output !== block.output || entry.status !== block.status) {
            const fp = JSON.stringify(block);
            if (entry?.fp !== fp) {
              const node = renderCodexBlock(block, key, work._outputs);
              if (!node) continue;
              entry = { fp, nodes: block.type === 'fileChange' ? [...node.children] : [node] };
            }
            Object.assign(entry, { block, output: block.output, status: block.status });
          }
          next.set(id, entry);
          children.push(...entry.nodes);
        }
        work._blocks = next;
        reconcileChildren(timeline, children);
        if (!timeline.parentNode) work.append(timeline);
      };
      work.addEventListener('toggle', work._sync);
    }
    work._items = items;
    work._outputs = outputs;
    const head = work.firstChild;
    const chevron = head.children[head.children.length - 1];
    reconcileChildren(head, [...summary, chevron]);
    work._sync();
    return work;
  }

  function patchCodexTurn(section, turn, { session, live, isLast, hasPendingBelow }) {
    const running = isLast && turn.status === 'inProgress';
    if (!running || (live?.turnId && live.turnId !== turn.id)) live = null;
    section.dataset.status = turn.status;
    const rows = codexRows(turn, live, hasPendingBelow);
    const answer = rows.at(-1)?.type === 'answer' ? rows.at(-1) : null;
    const tailRow = rows.at(answer ? -2 : -1);
    const active = running && !hasPendingBelow;
    const failed = turn.status === 'failed' || turn.status === 'interrupted';
    const badge = () => el('span', 'cx-state-pill', turn.status === 'failed' ? '执行失败' : '已中断');
    const nodes = [];
    const next = new Map();
    const previous = section._rows || new Map();
    const users = new Map();
    let indicator = section._indicator;
    if (active) {
      const label = answer ? '正在回复…' : resolveLiveStatusText(tailRow?.items || [], null, false);
      indicator ??= renderLiveIndicator('codex', label, turn.startedAt);
      if (indicator.children[1].textContent !== label) indicator.children[1].textContent = label;
    }
    section._indicator = active ? indicator : null;

    for (const row of rows) {
      const key = row.type + ':' + row.id;
      const old = previous.get(key);
      let node = old;
      if (row.type === 'user') {
        const fp = JSON.stringify([row.user, turn.startedAt]);
        if (old?._fp !== fp) {
          node = renderUserRow(row.user, turn, session);
          node._fp = fp;
        }
        users.set(row.id, { title: row.user.text, node });
      } else if (row.type === 'work') {
        const tail = row === tailRow;
        const label = tail && !running && turn.durationMs ? '用时 ' + formatElapsedZh(turn.durationMs) : '查看过程';
        const previousLabel = old?.firstChild.firstChild;
        const summary = [tail && active ? indicator
          : previousLabel?.textContent === label ? previousLabel : el('span', 'cx-worked-label', label)];
        if (tail && !answer && failed) summary.push(badge());
        node = patchWork(old, 'worked:' + turn.id + ':' + row.id, row.items, live?.commandOutputs, summary);
      } else {
        const final = row === answer;
        if (!node) {
          node = el(final ? 'article' : 'div', final ? 'cx-assistant-row' : 'cx-commentary');
          node.dataset.msgId = row.id;
          if (final) node.append(el('div', 'cx-assistant-body chat-message-body'), el('div', 'cx-msg-actions'));
        }
        const body = final ? node.firstChild : node;
        const streaming = running && (row.streaming ?? row === rows.at(-1));
        if (node._textValue !== row.text || node._streaming !== streaming) {
          node._textValue = row.text;
          node._streaming = streaming;
          markdown(body, row.text, { streaming });
          if (!streaming) decorateCodeBlocks(body);
        }
        if (final) {
          const actions = node.children[1];
          if (!actions.firstChild) actions.append(makeCopyAction(() => node._textValue, '复制回复'));
          if (!running) {
            const time = buildAssistantTimeNode(turn, { style: 'codex', running });
            actions.replaceChildren(actions.firstChild, ...[time, failed && badge()].filter(Boolean));
          }
        }
      }
      next.set(key, node);
      nodes.push(node);
    }
    if (tailRow?.type !== 'work') {
      if (active) nodes.splice(nodes.length - Number(Boolean(answer)), 0, indicator);
      else if (!answer && failed) nodes.push(badge());
    }
    const diff = resolveTurnDiffSummary(turn, live, running);
    if (diff?.files?.length) {
      const fp = JSON.stringify(diff);
      if (section._diffFp !== fp) {
        section._diff = renderTurnDiffBar(diff, turn.id, 'codex');
        section._diffFp = fp;
      }
      if (section._diff) nodes.push(section._diff);
    }
    section._rows = next;
    section._users = users;
    reconcileChildren(section, nodes);
    return section;
  }

  function renderTurn(turn, { session, live, isLast, style, hasPendingBelow = false }) {
    const isAntigravity = style === 'antigravity';
    const section = el('section', 'cx-turn');
    section.dataset.turnId = turn.id;
    section.dataset.status = turn.status;
    section.dataset.style = style;

    if (style === 'codex') return patchCodexTurn(section, turn, { session, live, isLast, hasPendingBelow });
    for (const userMsg of turn.userMessages || []) section.append(renderUserRow(userMsg, turn, session));

    if (isAntigravity) {
      section._agUserCount = turn.userMessages?.length || 0;
      return patchAntigravityTurn(section, turn, { session, live, isLast, style, hasPendingBelow });
    }

    const running = isLast && turn.status === 'inProgress';
    const items = collectTurnItems(turn, live, running);

    const finalText = (running && live?.finalText) ? live.finalText : (turn.finalMessage?.text || '');

    if (items.length) section.append(renderClaudeTimeline(items, turn.id, live?.commandOutputs, running));
    if (running && !hasPendingBelow) {
      section.append(renderLiveIndicator(style, resolveLiveStatusText(items, live, false), turn.startedAt));
    }

    if (finalText) {
      const row = el('article', 'cx-assistant-row');
      if (turn.finalMessage?.id) row.dataset.msgId = turn.finalMessage.id;
      const body = renderMarkdownNode(finalText, 'cx-assistant-body chat-message-body');
      const actions = el('div', 'cx-msg-actions');
      actions.append(makeCopyAction(() => finalText, '复制回复'));
      const timeNode = buildAssistantTimeNode(turn, { style, running });
      if (timeNode) actions.append(timeNode);
      if (!running && turn.status === 'interrupted') {
        actions.append(el('span', 'cx-state-pill', '已中断'));
      } else if (!running && turn.status === 'failed') {
        actions.append(el('span', 'cx-state-pill cx-err', '执行失败'));
      }
      row.append(body, actions);
      section.append(row);
    }

    const diffSummary = resolveTurnDiffSummary(turn, live, running);
    const diffBar = renderTurnDiffBar(diffSummary, turn.id, style);
    if (diffBar) section.append(diffBar);

    return section;
  }

  function render({ container, turns, session, live, pendingPrompt, pendingPrompts, style = 'codex' }) {
    const prompts = new Map();
    const list = turns || [];
    const queue = Array.isArray(pendingPrompts)
      ? pendingPrompts.filter(p => p && !p.echoed && (p.text || p.imageCount))
      : (pendingPrompt && !pendingPrompt.echoed && (pendingPrompt.text || pendingPrompt.imageCount) ? [pendingPrompt] : []);

    const sessionKey = `${session?.id || ''}:${session?.createdAt || ''}:${session?.revision || ''}`;
    if (sessionKey !== lastSessionKey || style !== lastStyle) {
      cachedTurnEntries = new Map();
      lastSessionKey = sessionKey;
      lastStyle = style;
    }

    const nextCache = new Map();
    const desiredNodes = [];
    for (let i = 0; i < list.length; i++) {
      const turn = list[i];
      const isLast = i === list.length - 1;
      const opts = {
        session,
        live: isLast ? live : null,
        isLast,
        style,
        hasPendingBelow: isLast && queue.length > 0,
      };
      const fp = turnFingerprint(turn, opts);
      const cached = cachedTurnEntries.get(turn.id);
      let node;
      if (fp && cached && cached.fp === fp) {
        node = cached.node;
      } else if (style === 'codex' && cached?.node) {
        node = patchCodexTurn(cached.node, turn, opts);
      } else if (style === 'antigravity' && cached?.node) {
        node = patchAntigravityTurn(cached.node, turn, opts) || renderTurn(turn, opts);
      } else {
        node = renderTurn(turn, opts);
      }
      nextCache.set(turn.id, { fp, node });
      const firstUser = turn.userMessages?.[0];
      if (node._users) {
        for (const [id, info] of node._users) prompts.set(id, info);
      } else if (firstUser) prompts.set(firstUser.id, { title: firstUser.text, node });
      desiredNodes.push(node);
    }
    cachedTurnEntries = nextCache;

    for (let i = 0; i < queue.length; i++) {
      const item = queue[i];
      const isTail = i === queue.length - 1;
      const label = item.creating ? '正在新建任务…' : (style === 'antigravity' ? 'Working' : '正在思考…');
      if (item._richNode && item._richStyle === style && item._richTail === isTail && item._richLabel === label) {
        desiredNodes.push(item._richNode);
        continue;
      }
      const section = el('section', 'cx-turn cx-turn-pending');
      if (!item._animated) {
        item._animated = true;
        section.classList.add('cx-turn-pending-new');
      }
      section.dataset.style = style;
      const row = el('article', 'cx-user-row');
      const bubble = el('div', 'cx-user-bubble');
      const body = chatMessageBody(item.text || '', true, session, { localImages: item.images });
      bubble.append(...body.childNodes);
      // Match the exact `.cx-msg-actions.cx-user-actions` row height of echoed turns
      // so the live Working indicator never shifts down when the prompt echoes into transcript.
      const actions = el('div', 'cx-msg-actions cx-user-actions');
      if (item.startedAt) actions.append(el('time', 'cx-time', timeFmt.format(item.startedAt)));
      actions.append(makeCopyAction(() => item.text || '', '复制消息'));
      row.append(bubble, actions);
      section.append(row);
      if (isTail) {
        section.append(renderLiveIndicator(style, label, item.startedAt));
      }
      item._richNode = section;
      item._richStyle = style;
      item._richTail = isTail;
      item._richLabel = label;
      desiredNodes.push(section);
    }

    // Reconcile container children in-place so unchanged historical turn nodes
    // stay mounted without reflowing or repainting the whole thread.
    reconcileChildren(container, desiredNodes);
    if (style === 'antigravity') refreshRelativeTimes(container);
    return prompts;
  }

  return { render };
}
