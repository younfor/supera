import { ui, original, translateLabel } from './i18n.mjs';
import { conversation } from './extensions.mjs';
import { handoffDivider } from './handoff-ui.mjs';
import { atChatEnd, cancelLatestJump, compactWorkspaceQuery, jumpToLatest } from './workspace.mjs';
import { choiceControl, restoreRowOffset, taskDirectory, turnAnchor } from './controls.mjs';
import { processLabel, sameTrace, stepCountLabel, turnSummary } from './activity-view.mjs';

// Never append raw network or older server errors to the user's draft.
export function deliveryNotice(error) {
  if (['not_sent', 'unknown'].includes(error?.delivery) && error.message) return error.message;
  return '投递未确认。原文已保留，请先查看目标会话再决定是否重发。';
}

const historyPending = (receipt, now) => now - (receipt.lastActivityAt ?? receipt.startedAt) < 60000;

function modelName({ model, provider, displayName }) {
  if (displayName) return displayName;
  if (provider?.split(':')[0] === 'deepseek') return 'DeepSeek Flash · API';
  if (provider?.split(':')[0] === 'dsh') return model === 'deepseek-flash' ? 'DeepSeek Flash' : model;
  return model?.replace(/^gpt-(\d+(?:\.\d+)?)-(astra|sol|luna|terra)$/i, (_, version, family) =>
    'GPT-' + version + ' ' + family[0].toUpperCase() + family.slice(1));
}

function routeTime(ms) {
  if (ms < 1) return '<1 ms';
  return ms < 1000 ? ms + ' ms' : (ms / 1000).toFixed(1) + ' 秒';
}
const shortcuts = { retrieval: '近期检索', title: '本机匹配', context: '本机续聊', jev: 'EdgeJev', workspace: '工作区匹配' };

export function explainRoute({ timing, source, reason, durationMs }) {
  if (!timing || !Number.isFinite(durationMs)) return reason;
  const { jevSkipped, jevMs, modelMs } = timing;
  const steps = [];
  if (timing.retrieved > 0 && source !== 'context') steps.push('匹配到 ' + timing.retrieved + ' 个相关会话');
  if (Number.isFinite(modelMs)) {
    const prep = durationMs - modelMs - (jevMs || 0);
    if (prep >= 100) steps.push('准备候选 ' + routeTime(prep));
    const skipped = { off: '已关闭', busy: '忙碌', error: '不可用' };
    const model = modelName(timing) || '路由模型';
    if (Number.isFinite(jevMs)) {
      steps.push('EdgeJev ' + routeTime(jevMs) + ' → ' + model + ' 兜底 ' + routeTime(modelMs));
    } else {
      steps.push('EdgeJev ' + (jevSkipped ? skipped[jevSkipped] || '未就绪' : '未参与'), model + ' ' + routeTime(modelMs));
    }
  } else if (shortcuts[source]) steps.push(shortcuts[source]);
  if (!Number.isFinite(modelMs) || Number.isFinite(jevMs) || routeTime(durationMs) !== routeTime(modelMs)) {
    steps.push('共 ' + routeTime(durationMs));
  }
  return [reason, steps.join(' · ')].filter(Boolean).join('\n');
}

// Use native turn IDs, never a text comparison, to reconcile pending sends
// against the history reported asynchronously by several Codex processes.
export function inboxRows(sessions, snapshots, receipts, pending, now = Date.now()) {
  const rows = new Map();
  for (const session of sessions) {
    if (session.temporary || session.archived || session.state === 'finished') continue;
    const snapshot = snapshots.get(session.id);
    for (const turn of snapshot?.timeline || []) {
      const key = session.id + '/' + turn.id;
      rows.set(key, { key, session, ...turn, startedAt: turn.startedAt ?? session.updatedAt ?? 0 });
    }
    for (const receipt of receipts.values()) {
      if (!sameRecipient(receipt.session, session)) continue;
      const row = rows.get(receipt.key);
      if (row) {
        row.reason = receipt.reason;
        row.startedAt = receipt.startedAt;
        if (!row.messages.some(m => m.role === 'user')) row.messages = [...receipt.messages, ...row.messages];
      } else if (!receipt.seen) {
        const unconfirmed = session.chat && !historyPending(receipt, now) &&
          snapshot?.status !== 'busy' && snapshot?.status !== 'approval';
        rows.set(receipt.key, { ...receipt, session, status: unconfirmed ? 'unconfirmed' : receipt.status });
      }
    }
  }
  // Native turn IDs can be UUIDs. A stable tie keeps the actual order
  // within a thread, including snapshots without per-turn timestamps.
  const result = [...rows.values()].sort((a, b) => a.startedAt - b.startedAt || a.session.id.localeCompare(b.session.id));
  if (pending && !pending.session?.temporary && !rows.has(pending.key)) result.push(pending);
  return result.slice(-80);
}

const folderPalette = ['blue', 'green', 'violet', 'orange', 'rose', 'cyan'].map(name => 'var(--category-' + name + ')');
export function categoryColor(label = '') {
  let hash = 0;
  for (const ch of label) hash = (hash * 31 + ch.codePointAt(0)) >>> 0;
  return folderPalette[((hash ^ (hash >>> 20)) >>> 0) % folderPalette.length];
}

const formatTime = new Intl.DateTimeFormat('zh-CN', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
const statusNames = { inProgress: '正在回复', unconfirmed: '状态待同步', interrupted: '已中断', failed: '执行失败', declined: '未批准', native: '已送到终端' };
const fileNames = { add: '新增', update: '修改', delete: '删除' };
const category = session => session?.category || '未分类';
// A handoff can keep the sidebar ID while changing the native destination.
export const sessionKey = session => session?.id &&
  JSON.stringify([session.id, session.cwd, session.harness, session.revision]);

// A restarted terminal service can reuse the same sidebar ID.
export const draftKeyFor = session => session?.id && JSON.stringify([sessionKey(session), session.createdAt]);

export function sameSession(target, current) {
  return Boolean(target?.id && target.id === current?.id && target.revision === current.revision &&
    target.harness === current.harness && target.cwd === current.cwd && !!target.temporary === !!current.temporary);
}

// A draft belongs to one incarnation of a session. A label, an ID, or
// even a matching folder alone can't identify a restarted terminal.
export function sameRecipient(a, b) {
  return (!a && !b) || (sameSession(a, b) && a.createdAt === b.createdAt);
}

export function draftRecipient(session) {
  if (!session) return null;
  const { id, harness, cwd, revision, createdAt, title, category, stale } = session;
  return { id, harness, cwd, revision, createdAt, title, category, stale, ...(session.temporary && { temporary: true }) };
}

// First native threads have no revision. A new workspace can reuse the
// same address and folder, so bind the observed terminal generation too.
export function routeIdentity(session) {
  return { currentSessionId: session.id, currentRevision: session.revision || '',
    currentCreatedAt: session.createdAt, currentHarness: session.harness };
}

export function directRoute(session) {
  return { ...routeIdentity(session), currentOnly: true, cwd: session.cwd };
}

export function latestDelivery(previous, session, order) {
  if (previous && previous.order >= order) return previous;
  const { id, harness, cwd, revision, createdAt } = session;
  return { id, harness, cwd, revision, createdAt, order };
}

// A manual selection displaces only the current preview. The send remains
// visible in the main feed and the next send follows its own destination.
export function detailSelection(current, request, inspectedOrder) {
  const pending = request && request.order !== inspectedOrder ? request : null;
  return { session: pending ? pending.session : current, pending };
}

// "live" also describes idle PTYs. Only explicit task states bypass the
// history window, including one final read when a task exits such a state.
const waitingStates = new Set(['waiting', 'blocked', 'failed']);
const workingStates = new Set(['working', 'running']);
const needsAttention = state => waitingStates.has(state) || workingStates.has(state);
export function includesHistory(session, index, focus, before) {
  return session.chat && (index < 24 || session.id === focus ||
    needsAttention(session.state) || needsAttention(before?.state));
}

// A short tab switch shouldn't reopen every native thread. Recheck skipped
// snapshots once on a later list update, even if an external edit didn't
// change the terminal timestamp. Repeated switches never extend the deadline.
export function historyChecks() {
  const checks = new WeakMap();
  const stale = (check, now) => !check || now < check.at || now - check.at >= 60_000;
  return {
    read(snapshot, now = Date.now()) {
      checks.set(snapshot, { at: now, deferred: false });
    },
    restore(session, snapshot, detailId, now = Date.now()) {
      if (session.id === detailId || needsAttention(session.state) || snapshot?.status !== 'ready') return true;
      const check = checks.get(snapshot);
      if (stale(check, now)) return true;
      check.deferred = true;
      return false;
    },
    due(snapshot, now = Date.now()) {
      const check = checks.get(snapshot);
      return Boolean(check?.deferred && stale(check, now));
    },
  };
}

export function nextHistoryReads(queue, sessions, inflight, focus) {
  const free = 3 - inflight.size;
  if (free <= 0 || !queue.size) return [];
  const groups = [[], [], [], []];
  for (const id of queue) {
    if (inflight.has(id)) continue;
    const session = sessions.get(id);
    if (!session?.chat) continue;
    const rank = id === focus ? 0 : waitingStates.has(session.state) ? 1 : workingStates.has(session.state) ? 2 : 3;
    groups[rank].push(id);
  }
  return groups.flat().slice(0, free);
}

// Records from a cached snapshot share their message arrays. Compare only
// displayed text on a fresh read, without serializing entire chat histories.
export function sameTurnMessages(before, after, hideReply) {
  if (before === after) return true;
  if (hideReply) {
    before = before.filter(m => m.role === 'user');
    after = after.filter(m => m.role === 'user');
  }
  return before.length === after.length &&
    before.every((m, i) => m.role === after[i].role && m.text === after[i].text && m.referenced === after[i].referenced);
}

export function turnPresentation(row, brief, approvalInSide) {
  const running = row.status === 'inProgress' && !row.approval && !row.note;
  const hideReply = brief && row.status === 'inProgress';
  // Completed turns can hold hundreds of command details. Keep their
  // immutable snapshot references instead of serializing them each frame.
  const trace = !brief && !running ? { steps: row.steps, progress: row.progress, summary: row.summary } : null;
  const signature = JSON.stringify([brief, Boolean(conversation.shared), row.status, row.syncing, row.handoff?.stamp, row.approval, approvalInSide, row.session?.revision, row.session?.createdAt,
    row.approval && Boolean(conversation.approval), row.note, row.session?.harness, row.session?.category,
    row.session?.title, row.session?.cwd, !hideReply && row.durationMs, row.reason, row.startedAt]);
  return { running, hideReply, signature, trace };
}

const byId = id => document.getElementById(id);
function action(label, className, onClick) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = className;
  if (['hub-expand', 'hub-target', 'hub-notice'].includes(className)) button.textContent = label;
  else ui(button, label);
  button.addEventListener('click', onClick);
  return button;
}

export function createInbox({ request, element, chatMessageBody, messageActions, durationLabel, activityView, markdown, open, home, renderDraft, renderRouter, renderSelection, showDetailTerminal, routeRequest, submitted, hasDraft }) {
  const root = document.querySelector('.workspace');
  const scroll = byId('hub-scroll');
  const log = byId('hub-log');
  const side = byId('hub-side');
  const toggle = byId('hub-panel-toggle');
  const compact = matchMedia(compactWorkspaceQuery);
  const detail = byId('hub-detail');
  const thread = byId('hub-thread');
  const detailViews = new Map();
  let detailId;
  let childPanel = false;
  let terminalMode = false;
  let draftId;
  const drafts = new Map();
  const compose = byId('hub-compose');
  const draft = byId('hub-draft');
  const send = byId('hub-send');
  const composeStatus = byId('hub-compose-status');
  let displayedNotice;
  const terminalTab = byId('hub-terminal-tab');
  const chatTab = byId('hub-detail-tab');
  const terminalSlot = byId('hub-terminal');
  let scrollToLatest = true;
  let requestedTurn;
  let detailKey, returningTo;
  const detailPositions = new Map();
  const selector = byId('hub-provider');
  const replyChip = byId('hub-reply');
  const composer = byId('route-draft');
  let replyTo;
  function reply(session) {
    replyTo = draftRecipient(session);
    replyChip.hidden = !session;
    if (session) {
      const current = allowed.get(session.id);
      replyTo.stale = Boolean(session.stale || !sameRecipient(session, current));
      ui(replyChip.querySelector('span'), replyTo.stale ? '会话已变化 · 请重新选择追问' : '仅本条追问 · ' + current.title);
      replyChip.style.setProperty('--task-hue', categoryColor(category(replyTo.stale ? null : current)));
    }
    composer.dispatchEvent(new Event('draft-context'));
  }
  replyChip.querySelector('button').addEventListener('click', () => {
    reply();
    composer.focus({ preventScroll: true });
  });
  composer.addEventListener('keydown', event => {
    if (event.key === 'Escape' && replyTo && !event.isComposing && !event.defaultPrevented) {
      event.preventDefault();
      reply();
    }
  });
  const recentNative = new Map();
  const receipts = new Map();
  const snapshots = new Map();
  const streams = new Map();
  const views = new Map();
  const arrivals = new Set();
  const queue = new Set();
  const inflight = new Map();
  const syncing = new Set();
  let allowed = new Map();
  let sessions = [];
  let active = false;
  let combined = false;
  let panel = false;
  // "active" belongs exclusively to the merged feed. A pinned task in
  // follow mode must never start history reads or rendering for other tasks.
  let paired;
  let pairedCheck;
  const visible = () => active || Boolean(paired);
  const watching = id => active || Boolean(paired && paired.id === id);
  let pending = null;
  let inspectedOrder;
  let last;
  let router = {};
  let panelSignature = '';
  let sequence = 0;
  let timer;
  let frame;
  let previousPosition;

  function detailTerminal(session, focus = false) {
    showDetailTerminal(paired ? null : session, focus);
    if (paired) conversation.paired?.terminal(session, focus);
  }

  function stopReading() {
    queue.clear();
    syncing.clear();
    clearTimeout(timer);
    timer = null;
    for (const read of inflight.values()) read.abort();
    for (const stream of streams.values()) stream.abort();
  }

  function unpair() {
    if (!paired) return;
    saveDetailPosition();
    conversation.paired?.terminal(null);
    terminalMode = false;
    delete side.dataset.paired;
    syncDraft(null);
    if (!active) {
      stopReading();
      arrivals.clear();
      snapshots.delete(paired.id);
      thread.replaceChildren();
      detailViews.clear();
      detailKey = undefined;
    }
    paired = undefined;
    pairedCheck = undefined;
    conversation.compare?.();
  }

  function panelState(opened) {
    if (!opened) {
      cancelLatestJump(thread);
      saveDetailPosition();
      conversation.replies?.clear(thread);
    }
    panel = (visible() || childPanel) && opened;
    let parent = root;
    if (compact.matches) {
      // Keep each composer with its own conversation on stacked screens.
      parent = paired ? byId('route-panel').parentElement : byId(!active && childPanel ? 'active-workspace' : 'empty');
    }
    if (side.parentNode !== parent) parent.append(side);
    const separator = root.querySelector('.pane-split.bottom');
    if (compact.matches && separator && separator.parentNode !== parent) parent.append(separator);
    side.hidden = !panel;
    toggle.setAttribute('aria-expanded', String(panel));
    root.dataset.panel = String(panel && !compact.matches);
    root.dataset.inline = String(panel && compact.matches);
    if (!panel) detailTerminal(null);
    schedule();
  }

  function showDetails(visible, terminal = false) {
    if (!visible || terminal) cancelLatestJump(thread);
    if (childPanel) {
      childPanel = false;
      delete side.dataset.childrenOnly;
      conversation.subtasks?.hide();
    }
    terminalMode = terminal;
    if (!visible || !terminal) detailTerminal(null);
    detail.hidden = !visible;
    byId('hub-activity').hidden = visible;
    chatTab.setAttribute('aria-pressed', String(visible && !terminal));
    terminalTab.setAttribute('aria-pressed', String(visible && terminal));
    byId('hub-activity-tab').setAttribute('aria-pressed', String(!visible));
    if (paired && (!visible || terminal)) conversation.compare?.();
    schedule();
  }

  function selectedDetail() {
    return detailSelection(allowed.get(detailId), paired ? null : pending, inspectedOrder);
  }

  // Keep geometry only. A recycled session ID, workspace change or handoff
  // must never carry an old position over to the replacement thread.
  function saveDetailPosition() {
    if (!detailKey || !thread.clientHeight) return;
    detailPositions.delete(detailKey);
    if (atChatEnd(thread, 48)) return;
    const anchor = detailPosition.capture();
    if (anchor) detailPositions.set(detailKey, anchor);
    if (detailPositions.size > 24) detailPositions.delete(detailPositions.keys().next().value);
  }

  function inspect(id, manual = true, turnKey) {
    if (!watching(id)) return;
    if (paired && paired.id !== id) unpair();
    cancelLatestJump(thread);
    saveDetailPosition();
    conversation.replies?.clear(thread);
    detailId = id;
    // The editor can receive keystrokes before the next animation frame.
    const target = allowed.get(id);
    returningTo = !turnKey && target?.id;
    requestedTurn = turnKey && target && conversation.turnLinks && {
      key: turnKey, session: target, thread: snapshots.get(id)?.threadId,
    };
    if (manual && pending && target) inspectedOrder = pending.order;
    syncDraft(!selectedDetail().pending && target?.chat ? target : null);
    scrollToLatest = true;
    showDetails(true);
    panelState(true);
    if (target?.chat) { queue.add(id); drain(); }
    renderSelection();
  }

  function closePanel() {
    const wasPaired = paired;
    unpair();
    if (childPanel) showDetails(true);
    panelState(false);
    renderSelection();
    if (!wasPaired || active) toggle.focus({ preventScroll: true });
    else byId('session-menu').querySelector('summary').focus({ preventScroll: true });
  }
  compact.addEventListener('change', () => panelState(panel));
  toggle.addEventListener('keydown', event => { if (panel && event.key === 'Escape') closePanel(); });
  toggle.addEventListener('click', () => panel ? closePanel() : inspect(detailId, false));
  byId('hub-detail-tab').addEventListener('click', () => showDetails(true));
  function viewTerminal(id) {
    if (!allowed.has(id)) return;
    if (id !== detailId || selectedDetail().pending) inspect(id);
    showDetails(true, true);
    taskProgress(true);
  }
  terminalTab.addEventListener('click', () => viewTerminal(selectedDetail().session?.id));
  byId('hub-activity-tab').addEventListener('click', () => showDetails(false));
  byId('hub-side-close').addEventListener('click', closePanel);
  side.addEventListener('keydown', event => {
    if (event.key === 'Escape' && !event.isComposing && !terminalSlot.contains(event.target)) closePanel();
  });
  byId('hub-home').addEventListener('click', home);
  byId('hub-return').addEventListener('click', home);
  for (const button of document.querySelectorAll('.hub-examples button')) button.addEventListener('click', () => {
    const input = byId('route-draft');
    input.setRangeText(button.textContent, input.selectionStart, input.selectionEnd, 'end');
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.focus({ preventScroll: true });
  });

  const follow = () => atChatEnd(scroll, 55);
  const motion = () => matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth';
  const latest = byId('hub-jump');
  function syncJump() {
    const hide = !active || log.hidden || follow();
    if (latest.hidden !== hide) latest.hidden = hide;
  }
  // Resize the panes independently. Keep the latest reply visible only if the
  // reader was already at the bottom before the divider moved.
  function trackPosition(pane, container, cache) {
    let pinned = true;
    let width, height, saved;
    function capture() {
      const current = pane.clientWidth;
      if (saved && current !== width) return saved;
      const anchor = turnAnchor(pane, container.children);
      return anchor && { ...anchor, width: current };
    }
    function restore(anchor) {
      const row = anchor && cache.get(anchor.id)?.node;
      if (row) restoreRowOffset(pane, row, anchor, anchor.width !== pane.clientWidth);
    }
    const remember = () => {
      // Browser scroll anchoring can emit scroll before the resize callback.
      if (!visible() || !pane.clientHeight || pane.clientHeight !== height || pane.clientWidth !== width ||
          (pane === scroll && log.hidden)) return;
      pinned = atChatEnd(pane, 2);
      saved = pinned ? undefined : capture();
      if (pane === scroll) syncJump();
      else conversation.turnLinks?.sync(pinned);
    };
    // A link can open a hidden panel and scroll it in one frame. Remember
    // the new geometry before ResizeObserver can pin it to the previous end.
    const measure = () => {
      width = pane.clientWidth;
      height = pane.clientHeight;
      remember();
    };
    pane.addEventListener('scroll', remember, { passive: true });
    new ResizeObserver(() => {
      if (!pane.clientHeight) return;
      if (pinned) pane.scrollTop = pane.scrollHeight;
      else if (pane.clientWidth !== width) restore(saved);
      measure();
    }).observe(pane);
    return { capture, restore, measure };
  }
  const overviewPosition = trackPosition(scroll, log, views);
  const detailPosition = trackPosition(thread, thread, detailViews);
  latest.addEventListener('click', () => {
    jumpToLatest(scroll, motion() !== 'smooth');
  });
  function jump(key, id) {
    cancelLatestJump(scroll);
    inspect(id, true, key);
    const row = views.get(key)?.node;
    row?.scrollIntoView({ block: 'center', behavior: motion() });
    if (row && motion() === 'smooth') row.animate([{ opacity: .55 }, { opacity: 1 }], { duration: 460 });
  }

  function stamp(session) {
    const tag = element('span', 'hub-tag', category(session));
    if (!session.category) ui(tag, '未分类');
    tag.style.setProperty('--task-hue', categoryColor(category(session)));
    return tag;
  }

  document.addEventListener('conversation-settings', schedule);

  function turnNode(row, inDetail, previous, brief, approvalInSide) {
    const { session, messages, status, reason } = row;
    const node = element('article', 'hub-turn');
    node.dataset.key = row.key;
    if (row.handoff) node.append(handoffDivider(row.handoff));
    for (const message of messages.filter(item => item.role === 'user')) {
      const bubble = element('div', 'chat-message user');
      bubble.append(chatMessageBody(message.text, true, session));
      if (message.referenced) bubble.append(ui(element('small', 'hub-reference-label'), '已附问答摘录'));
      node.append(bubble);
    }
    if (session && !inDetail) {
      const meta = element('div', 'hub-meta');
      const title = session.id ? action(session.title, 'hub-target', () => inspect(session.id, true, row.key))
        : element('span', 'hub-target', session.title);
      ui(title, '查看对话详情 · ' + session.title, 'title');
      meta.append(stamp(session), title);
      if (session.cwd) meta.append(taskDirectory(session.cwd));
      if (reason) {
        const tip = element('details', 'hub-why');
        const summary = ui(element('summary', ''), '归线依据');
        ui(summary, reason, 'title');
        const explanation = ui(element('p', ''), reason);
        explanation.style.whiteSpace = 'pre-line';
        tip.open = Boolean(previous?.querySelector('.hub-why[open]'));
        tip.append(summary, explanation);
        meta.append(tip);
      }
      if (row.startedAt) meta.append(element('time', '', formatTime.format(row.startedAt)));
      node.append(meta);
    }
    const running = status === 'inProgress' && !row.approval;
    const prior = previous?.querySelector('.live-process[open]');
    if (!brief && !running && row.summary) node.append(activityView.summary(row.summary, Boolean(prior) || previous?.querySelector('.thinking-summary')?.open));
    if (!brief && !running && (row.steps?.length || row.progress?.length)) {
      const history = prior || previous?.querySelector('.turn-details');
      node.append(activityView.history(row.steps, row.progress?.length ? turnSummary(row) : '执行过程' + stepCountLabel(row.steps),
        history?.open, history, row.progress));
    }
    const answers = brief && status === 'inProgress' ? [] : messages.filter(item => item.role === 'assistant');
    for (const message of answers) {
      const body = chatMessageBody(message.text, false);
      body.dataset.source = message.text;
      body.classList.add('hub-answer');
      node.append(body);
    }
    if (row.approval) {
      const terminal = () => viewTerminal(session.id);
      if (approvalInSide) {
        node.append(action('等待确认  ›', 'hub-check status-waiting', () => {
          inspect(session.id);
          requestAnimationFrame(() => thread.querySelector('.command-card, .hub-approval')?.scrollIntoView({ block: 'nearest' }));
        }));
      } else if (session.harness === 'codex' && conversation.approval) {
        const slot = element('div', 'approval-slot');
        node.append(slot);
        conversation.approval(slot, session, terminal, () => { queue.add(session.id); drain(); });
      } else node.append(action('等待确认 · 查看终端', 'hub-approval', terminal));
    } else if (status === 'unconfirmed') {
      const refresh = action(row.syncing ? '正在同步…' : '状态待同步 · 重新读取', 'hub-check', () => {
        if (!sameSession(session, allowed.get(session.id)) || syncing.has(session.id)) return;
        syncing.add(session.id);
        if (!inflight.has(session.id)) queue.add(session.id);
        schedule();
        drain();
      });
      refresh.disabled = row.syncing;
      ui(refresh, '只读取最新状态，不会重新发送消息', 'title');
      node.append(refresh);
    } else if (brief && running && !row.note) {
      node.append(action('子任务运行中  ›', 'hub-check status-active', () => inspect(session.id)));
    } else if (running && !row.note) {
      const live = element('details', 'live-process hub-progress');
      live.append(element('summary'), element('div', 'live-content'));
      live.open = Boolean(prior);
      node.append(live);
    } else if (row.note || statusNames[status]) {
      const state = ui(element('div', 'hub-progress'), row.note || statusNames[status]);
      if (row.note || status === 'inProgress') state.classList.add('loading');
      node.append(state);
    }
    if (answers.length) {
      const actions = messageActions({ dataset: { source: answers.map(m => m.text).join('\n\n') } });
      const duration = durationLabel(row.durationMs);
      if (duration) actions.prepend(ui(element('span', ''), duration));
      const ask = action('追问', 'hub-ask', () => {
        if (inDetail) draft.focus({ preventScroll: true });
        else {
          reply(session);
          inspect(session.id, true, row.key);
          composer.focus({ preventScroll: true });
        }
      });
      ui(ask, inDetail ? '在本栏继续对话' : '只将下一条消息发到「' + session.title + '」', 'title');
      actions.append(ask);
      if (!inDetail && conversation.shared) {
        // Only native timestamps qualify. A session refresh can make undated
        // turns appear recent in the sorted feed.
        const snapshot = snapshots.get(session.id);
        const native = snapshot?.timeline?.find(turn => turn.id === row.id);
        if (snapshot?.threadId && native?.startedAt) conversation.shared.attach({
          ...native, session, key: row.key, sourceThreadId: snapshot.threadId,
        }, actions);
      }
      node.append(actions);
    }
    return node;
  }

  function sideContent(rows) {
    const notices = sessions.filter(s => waitingStates.has(s.state) ||
      ['approval', 'starting', 'unavailable'].includes(snapshots.get(s.id)?.status));
    const recent = [...rows].reverse().filter(row => row.session);
    const signature = JSON.stringify([recent.map(row => [row.key, row.status, row.session.title, row.session.category,
      row.messages[0]?.text?.slice(0, 120), row.messages.at(-1)?.text?.slice(0, 120), row.files]), notices.map(s => [s.id, s.title])]);
    if (signature === panelSignature) return;
    panelSignature = signature;
    const alerts = byId('hub-alerts');
    alerts.hidden = !notices.length;
    alerts.querySelector('div').replaceChildren(...notices.map(s => action(s.title + ' ↗', 'hub-notice', () => open(s.id, true))));
    const trail = recent.slice(0, 6).map((row, index) => {
      const item = action('', 'hub-route-item', () => jump(row.key, row.session.id));
      const tag = stamp(row.session);
      item.style.setProperty('--task-hue', categoryColor(category(row.session)));
      const continued = recent.slice(index + 1).some(older => older.session.id === row.session.id);
      const prompt = row.messages.find(m => m.role === 'user')?.text;
      const line = element('span', 'hub-route-label');
      line.append(tag);
      if (continued) line.append(ui(element('span', 'hub-returning'), '追问'));
      item.append(line, element('time', '', row.startedAt ? formatTime.format(row.startedAt) : ''),
        element('span', 'hub-route-title', continued && prompt ? prompt.slice(0, 120) : row.session.title));
      if (row.reason) ui(item, row.reason, 'title');
      else item.title = row.session.title;
      return item;
    });
    byId('hub-routes').replaceChildren(...(trail.length ? trail : [ui(element('p', 'hub-muted'), '发送后，这里会显示消息归到了哪个任务。')]));
    const outputs = [];
    const done = new Set();
    for (const row of recent) {
      if (outputs.length >= 6) break;
      for (const file of row.files || []) {
        if (outputs.length >= 6 || done.has(row.session.id + '/' + file.name)) continue;
        done.add(row.session.id + '/' + file.name);
        const item = action('', 'hub-output', () => jump(row.key, row.session.id));
        item.append(element('strong', '', file.name), ui(element('span', ''), fileNames[file.kind] + ' · ' + row.session.title, '', translateLabel(fileNames[file.kind]) + ' · ' + row.session.title));
        outputs.push(item);
      }
      const answer = row.messages.findLast(m => m.role === 'assistant');
      if (row.status !== 'completed' || !answer || done.has(row.session.id) || outputs.length >= 6) continue;
      done.add(row.session.id);
      const item = action('', 'hub-output', () => jump(row.key, row.session.id));
      item.append(element('strong', '', row.session.title), element('span', '', answer.text.slice(0, 120)));
      outputs.push(item);
    }
    byId('hub-outputs').replaceChildren(...(outputs.length ? outputs : [ui(element('p', 'hub-muted'), '完成后，回复和文件变更会汇总在这里。')]));
  }

  function renderTurns(rows, container, cache, inDetail = false) {
    const keys = new Set(rows.map(row => row.key));
    for (const [key, view] of cache) if (!keys.has(key)) { view.node.remove(); cache.delete(key); }
    const brief = !inDetail && conversation.compact;
    const relay = Boolean(conversation.relay);
    for (const [index, row] of rows.entries()) {
      row.approval = row.status === 'inProgress' && snapshots.get(row.session?.id)?.status === 'approval';
      row.syncing = row.status === 'unconfirmed' && syncing.has(row.session.id);
      const approvalInSide = row.approval && !inDetail && panel && detailId === row.session?.id && !detail.hidden && !terminalMode;
      const { running, hideReply, signature, trace } = turnPresentation(row, brief, approvalInSide);
      let view = cache.get(row.key);
      let previousSteps;
      if (view?.signature !== signature || !sameTrace(view.trace, trace) || !sameTurnMessages(view.messages, row.messages, hideReply)) {
        if (running) previousSteps = view?.node.querySelector('.live-process, .turn-details');
        const node = turnNode(row, inDetail, view?.node, brief, approvalInSide);
        for (const prev of view?.node.querySelectorAll(':scope > details, .hub-why') || []) {
          const next = node.querySelector('details.' + prev.classList[0]);
          if (next) next.open = prev.open;
        }
        view?.node.replaceWith(node);
        view = { node, signature };
        cache.set(row.key, view);
      } else if (view.relay !== relay) {
        // A late renderer changes only marked prompts. Rebuilding the turn
        // would inspect the same approval again and dismiss an open reader.
        let bodies, prompt = 0;
        for (const message of row.messages) {
          if (message.role !== 'user') continue;
          if (message.text?.startsWith('<hc')) {
            bodies ??= view.node.querySelectorAll(':scope > .chat-message.user > .chat-message-body');
            bodies[prompt].replaceWith(chatMessageBody(message.text, true, row.session));
          }
          prompt++;
        }
      }
      view.relay = relay;
      view.messages = row.messages;
      view.trace = trace;
      if (running && !brief) {
        const live = view.node.querySelector('.live-process');
        const label = processLabel(row.steps) + (row.progress?.length ? '' : stepCountLabel(row.steps));
        if (original(live.firstChild) !== label) ui(live.firstChild, label);
        const receipt = receipts.get(row.key);
        activityView.progress(live, row.steps, row.summary || receipt?.liveSummary, previousSteps, row.progress, receipt?.latestProgress);
      }
      view.live = !brief && running ? row : null;
      if (view.live) paintStream(view.node, row);
      if (container.children[index] !== view.node) container.insertBefore(view.node, container.children[index] || null);
    }
  }

  // A later submission must not consume a previous unsent message. Only an
  // explicit swap or dismissal can remove one, and neither action submits.
  function recoverDraft(key, entry, restore) {
    const session = allowed.get(detailId);
    const state = drafts.get(key);
    if (!visible() || !panel || compose.hidden || detail.hidden || selectedDetail().pending ||
        key !== draftId || key !== draftKeyFor(session) || state?.sending || !state?.unsent?.includes(entry)) return;
    state.unsent = state.unsent.filter(item => item !== entry);
    if (restore) {
      if (draft.value && draft.value !== entry.text) state.unsent.unshift({ text: draft.value });
      state.text = draft.value = entry.text;
      state.notice = entry.notice;
      draft.dispatchEvent(new Event('draft-context'));
    } else if (state.notice === entry.notice) state.notice = '';
    syncDraft(session);
    draft.focus({ preventScroll: true });
  }

  function syncDraft(session) {
    conversation.permissions?.detail(session);
    const id = draftKeyFor(session);
    compose.hidden = !id;
    if (id !== draftId) {
      if (document.activeElement === draft) draft.blur();
      draftId = id;
      draft.value = drafts.get(id)?.text || '';
      draft.dispatchEvent(new Event('draft-context'));
    }
    const placeholder = id ? '回复「' + session.title + '」' : '';
    if (original(draft, 'placeholder') !== placeholder) ui(draft, placeholder, 'placeholder');
    const state = drafts.get(id);
    send.disabled = !id || !draft.value.trim() || Boolean(state?.sending);
    if (displayedNotice?.key === id && displayedNotice?.notice === state?.notice &&
        displayedNotice?.unsent === state?.unsent) return;
    displayedNotice = { key: id, notice: state?.notice, unsent: state?.unsent };
    composeStatus.hidden = !state?.notice && !state?.unsent?.length;
    ui(composeStatus, state?.notice || '');
    if (state?.unsent?.length) {
      const details = element('details', 'hub-unsent');
      const heading = element('summary');
      heading.append(ui(element('span'), '已保留原文'));
      if (state.unsent.length > 1) heading.append(' × ' + state.unsent.length);
      const list = element('div');
      list.style.maxHeight = 'min(24dvh, 180px)';
      list.style.overflow = 'auto';
      for (const entry of state.unsent) {
        const actions = element('div', 'recover-draft');
        const swap = action('换回草稿', '', () => recoverDraft(id, entry, true));
        const discard = action('忽略', '', () => recoverDraft(id, entry, false));
        ui(discard, '丢弃上次草稿', 'title');
        swap.disabled = discard.disabled = Boolean(state.sending);
        actions.append(element('span'), swap, discard);
        if (entry.notice && entry.notice !== state.notice) list.append(ui(element('div'), entry.notice));
        list.append(element('pre', '', entry.text), actions);
      }
      details.append(heading, list);
      composeStatus.append(details);
    }
  }
  draft.addEventListener('input', () => {
    if (!draftId) return;
    const state = drafts.get(draftId);
    drafts.set(draftId, { text: draft.value, sending: state?.sending,
      ...(state?.unsent?.length && { notice: state.notice, unsent: state.unsent }) });
    send.disabled = !draft.value.trim() || Boolean(state?.sending);
    if (!state?.unsent?.length) composeStatus.hidden = true;
  });
  draft.addEventListener('keydown', event => {
    if (event.key !== 'Enter' || event.shiftKey || event.isComposing || event.keyCode === 229) return;
    event.preventDefault();
    if (!send.disabled) compose.requestSubmit();
  });
  compose.addEventListener('submit', async event => {
    event.preventDefault();
    const id = detailId;
    const key = draftId;
    const session = sessions.find(s => s.id === id);
    if (!visible() || !panel || compose.hidden || !session || key !== draftKeyFor(session) ||
        selectedDetail().pending || send.disabled || draft.value.length > draft.maxLength) return;
    const text = draft.value;
    if (conversation.deliveryReview?.blocked(text, session)) return;
    const startedAt = Date.now();
    const order = ++sequence;
    const fromPair = Boolean(paired);
    // Before the first main send, the overview infers its target from the
    // latest native turn. A side reply must not become that inferred target.
    const previous = fromPair && active && !allowed.has(last?.id)
      ? inboxRows(sessions, snapshots, receipts).at(-1)?.session : null;
    const state = { text: '', sending: true, notice: '正在发送…', unsent: drafts.get(key)?.unsent };
    drafts.set(key, state);
    draft.value = '';
    let delivered = false;
    let dispatching = false;
    syncDraft(session);
    try {
      const plan = await routeRequest('plan', { ...directRoute(session), text });
      if (plan.action !== 'continue' || plan.sessionId !== id || !plan.routeId) throw new Error();
      if (!sameRecipient(session, allowed.get(id))) {
        state.notice = '会话已变化，原文未发送。';
        return;
      }
      dispatching = true;
      const result = await routeRequest('dispatch', { routeId: plan.routeId });
      if (!sameRecipient(session, result.session) || !['sent', 'draft'].includes(result.delivery)) throw new Error();
      if (result.delivery !== 'sent') {
        state.notice = result.message || '未发送，请切到终端查看。';
        return;
      }
      delivered = true;
      if (!sameRecipient(session, allowed.get(id))) return;
      if (!result.queued) submitted(result.session);
      state.notice = result.queued ? '已排队，等待处理。' : '';
      const receipt = { startedAt, order, messages: [{ role: 'user', text }] };
      if (previous && !allowed.has(last?.id) && sameRecipient(previous, allowed.get(previous.id))) {
        last = latestDelivery(null, previous, 0);
      }
      recordReply(session, result.turnId, receipt, !fromPair);
      if (detailId === id) {
        scrollToLatest = true;
        if (!fromPair) previousPosition = 'end';
      }
      if (watching(id)) { queue.add(id); drain(); }
    } catch (error) {
      if (dispatching && !delivered && error.delivery !== 'not_sent') conversation.deliveryReview?.remember(text, session);
      state.notice = dispatching ? deliveryNotice(error) : '消息未发送。暂时无法确认目标会话，原文已保留。';
    } finally {
      const current = drafts.get(key);
      if (current) {
        current.sending = false;
        current.notice = state.notice;
        if (!delivered) {
          if (current.text) current.unsent = [{ text, notice: state.notice }, ...(current.unsent || [])];
          else current.text = text;
        }
        if (draftId === key && current.text !== draft.value) draft.value = current.text;
      }
      schedule();
    }
  });

  function taskProgress(focusTerminal = false) {
    const link = requestedTurn;
    requestedTurn = null;
    if (!panel || detail.hidden || childPanel) return;
    const { session: task, pending: preview } = selectedDetail();
    const snapshot = snapshots.get(task?.id);
    const rows = inboxRows(task?.id ? [task] : [], snapshots, receipts, preview);
    const current = rows.at(-1);
    const needsInput = snapshot?.status === 'approval' || task?.state === 'blocked';
    const busy = Boolean(preview || current?.status === 'inProgress' || snapshot?.status === 'busy' ||
      (!task?.chat && task?.state === 'working'));
    const state = preview?.note || (needsInput ? '等待确认' : busy ? '正在处理' :
      !task ? '发送消息后自动跟随任务' : !task.chat ? '原生终端' :
      snapshot?.status === 'unavailable' ? '暂时无法读取' :
      !snapshot || snapshot.status === 'starting' ? '正在连接…' :
      statusNames[current?.status] || (current ? '已完成' : '等待消息'));
    const box = byId('hub-process');
    const signature = JSON.stringify([paired ? draftKeyFor(task) : task?.id, task?.title, task?.cwd, task?.category, state, needsInput, busy, task?.chat]);
    if (signature !== box.dataset.view) {
      box.dataset.view = signature;
      const status = ui(element('span', 'hub-stage'), state);
      status.dataset.busy = String(busy && !needsInput);
      const line = element('div', 'hub-task-state');
      if (task?.category) line.append(stamp(task));
      if (task?.cwd) line.append(taskDirectory(task.cwd));
      line.append(status);
      const title = task?.title || '智能路由';
      if (task?.id) {
        const expand = action(title + ' ↗', 'hub-expand', () => {
          if (!paired || sameRecipient(task, paired)) open(task.id, needsInput || !task.chat);
        });
        ui(expand, (needsInput || !task.chat ? '打开终端' : '打开独立会话') + ' · ' + title, 'title');
        box.replaceChildren(expand, line);
      } else box.replaceChildren(ui(element('strong', ''), title), line);
    }
    const terminal = Boolean(task?.id && (terminalMode || !task.chat));
    terminalTab.disabled = !task?.id;
    chatTab.disabled = Boolean(task?.id && !task.chat);
    terminalTab.setAttribute('aria-pressed', String(terminal));
    chatTab.setAttribute('aria-pressed', String(!terminal));
    thread.hidden = terminal;
    terminalSlot.hidden = !terminal;
    syncDraft(terminal || preview ? null : task);
    detailTerminal(terminal ? task : null, focusTerminal);
    if (terminal) return;
    const key = !preview && snapshot?.threadId && JSON.stringify([sessionKey(task), task.createdAt, snapshot.threadId]);
    const resumed = key && returningTo === task.id && detailPositions.get(key);
    const pinned = scrollToLatest || key !== detailKey || atChatEnd(thread, 48);
    detailKey = key;
    returningTo = null;
    const anchor = !pinned && detailPosition.capture();
    renderTurns(rows, thread, detailViews, true);
    if (paired) conversation.compare?.();
    const target = link && !preview && sameSession(link.session, task) &&
      link.thread === snapshot?.threadId && detailViews.get(link.key)?.node;
    if (target && conversation.turnLinks?.locate(target)) detailPosition.measure();
    else if (resumed && detailViews.has(resumed.id)) {
      detailPosition.restore(resumed);
      detailPosition.measure();
    } else if (pinned) {
      thread.scrollTop = thread.scrollHeight;
      conversation.turnLinks?.sync(true);
    } else detailPosition.restore(anchor);
    scrollToLatest = false;
  }

  function render() {
    frame = null;
    if (!active) {
      if (paired) {
        taskProgress();
        showArrivals();
      }
      return;
    }
    const returning = previousPosition !== undefined;
    const position = previousPosition ?? (follow() || !log.children.length ? 'end' : overviewPosition.capture());
    previousPosition = undefined;
    const rows = inboxRows(sessions, snapshots, receipts, pending);
    renderTurns(rows, log, views);
    byId('hub-welcome').hidden = Boolean(rows.length);
    log.hidden = !rows.length;
    const count = new Set(sessions.map(s => s.category).filter(Boolean)).size;
    const working = sessions.filter(s => s.chat ? snapshots.get(s.id)?.status === 'busy' : s.state === 'working').length;
    const live = byId('hub-live');
    live.hidden = !sessions.length;
    const label = working ? working + ' 个任务处理中' : count + ' 个分类 · ' + sessions.length + ' 个任务';
    if (original(live) !== label) ui(live, label);
    if (panel && detail.hidden && !childPanel) sideContent(rows);
    if (!panel || detail.hidden || terminalMode) {
      for (const [key, view] of detailViews) {
        if (view.node.querySelector('.approval-slot')) { view.node.remove(); detailViews.delete(key); }
      }
    }
    taskProgress();
    renderDraft();
    if (position === 'end') scroll.scrollTop = scroll.scrollHeight;
    else overviewPosition.restore(position);
    if (returning) overviewPosition.measure();
    else syncJump();
    showArrivals();
  }

  function showArrivals() {
    for (const key of arrivals) {
      if (active) conversation.replies?.mark(scroll, latest, () => views.get(key)?.node.querySelector('.hub-answer'));
      if (panel && !detail.hidden && !thread.hidden) {
        conversation.replies?.mark(thread, byId('hub-detail-jump'), () => detailViews.get(key)?.node.querySelector('.hub-answer'));
      }
    }
    arrivals.clear();
  }

  function schedule() {
    if (!frame && visible()) frame = requestAnimationFrame(render);
  }


  // Deltas only touch the corresponding live rows. A scheduled full render
  // already includes every fragment, so it takes precedence in the same frame.
  const dirtyStreams = new Set();
  function scheduleStream(key) {
    if (!visible() || frame || dirtyStreams.has(key)) return;
    dirtyStreams.add(key);
    if (dirtyStreams.size > 1) return;
    requestAnimationFrame(() => {
      if (visible() && !frame) {
        const pinned = active && follow();
        const inDetail = panel && !detail.hidden && !thread.hidden;
        const scrollDetail = inDetail && atChatEnd(thread, 48);
        const mainAnchor = active && !pinned && overviewPosition.capture();
        const sideAnchor = inDetail && !scrollDetail && detailPosition.capture();
        for (const id of dirtyStreams) {
          const main = active && views.get(id);
          const side = inDetail && detailViews.get(id);
          if (main?.live) paintStream(main.node, main.live);
          if (side?.live) paintStream(side.node, side.live);
        }
        if (pinned) scroll.scrollTop = scroll.scrollHeight;
        else if (active) overviewPosition.restore(mainAnchor);
        if (scrollDetail) thread.scrollTop = thread.scrollHeight;
        else if (inDetail) detailPosition.restore(sideAnchor);
        syncJump();
      }
      dirtyStreams.clear();
    });
  }

  // The persisted native turn always wins over a live text fragment. Paint
  // incremental text in its own node to preserve selection and scroll position.
  function paintStream(node, row) {
    const receipt = receipts.get(row.key);
    const parts = receipt?.parts;
    if (receipt?.liveSummary || receipt?.latestProgress) {
      const live = node.querySelector('.live-process');
      if (live) activityView.progress(live, row.steps, row.summary || receipt.liveSummary, null, row.progress, receipt.latestProgress);
    }
    if (!parts) return;
    const text = [...parts].filter(([id]) => !row.messages.some(message => message.id === id) && !row.progress?.some(p => p.id === id))
      .map(([, text]) => text).join('\n\n');
    let body = node.querySelector('.hub-stream');
    if (!text) { body?.remove(); return; }
    if (!body) {
      body = element('div', 'chat-message-body hub-stream');
      node.insertBefore(body, node.querySelector('.progress-preview, .hub-progress, .hub-approval, .message-actions'));
    }
    markdown(body, text);
  }

  function recordReply(session, turnId, source, advance = true) {
    // A separately pinned conversation has no claim on the main router.
    if (advance) last = latestDelivery(last, session, source.order);
    const key = session.id + '/' + (turnId || source.key);
    const receipt = { ...source, session, key, lastActivityAt: Date.now(), note: '', status: session.chat ? 'inProgress' : 'native' };
    if (session.chat && !turnId) recentNative.set(session.id, Date.now() + 12000);
    if (!session.chat || turnId) receipts.set(key, receipt);
    if (session.chat && watching(session.id) && !document.hidden) {
      if (!timer) timer = setTimeout(tick, 1050);
      if (turnId) void streamReply(receipt, turnId);
    }
    if (receipts.size > 80) {
      const oldest = receipts.keys().next().value;
      streams.get(oldest)?.abort();
      receipts.delete(oldest);
    }
  }

  async function streamReply(receipt, turnId) {
    const { session, key } = receipt;
    const controller = new AbortController();
    streams.get(key)?.abort();
    streams.set(key, controller);
    const parts = new Map();
    receipt.parts = parts;
    try {
      await readReplyStream(session.id, turnId, controller, parts, () => {
        if (controller.signal.aborted) return;
        receipt.lastActivityAt = Date.now();
        if (receipt.overdue) {
          receipt.overdue = false;
          schedule();
          if (watching(session.id) && !timer) timer = setTimeout(tick, 1050);
        }
        scheduleStream(key);
      }, text => { receipt.liveSummary = text; },
        update => { receipt.latestProgress = update; });
    }
    finally {
      if (streams.get(key) === controller) streams.delete(key);
      // A completed history read already reconciled and stopped this stream.
      if (receipts.get(key) === receipt && receipt.parts === parts && watching(session.id) && !document.hidden) {
        queue.add(session.id);
        drain();
      }
    }
  }

  const checks = historyChecks();
  // Limit concurrent socket reads when restoring the workspace.
  function drain() {
    if (document.hidden || !visible()) return;
    for (const id of nextHistoryReads(queue, allowed, inflight, panel && detailId)) {
      queue.delete(id);
      if (!watching(id)) continue;
      const controller = new AbortController();
      inflight.set(id, controller);
      const scope = panel && id === detailId ? 'detail' : 'inbox';
      const pin = paired?.id === id && scope === 'detail' && paired;
      const checked = pin && allowed.get(id);
      readChatSnapshot('/api/sessions/' + encodeURIComponent(id) + '/chat?view=' + scope, snapshots.get(id), controller.signal)
        .then(snapshot => {
          if (controller.signal.aborted) return;
          const old = snapshots.get(id);
          if (!snapshot.timeline && ['starting', 'unavailable'].includes(snapshot.status)) snapshot.timeline = old?.timeline;
          for (const turn of snapshot.timeline || []) {
            const receipt = receipts.get(id + '/' + turn.id);
            if (receipt) {
              receipt.seen = true;
              if (turn.status !== 'inProgress') {
                streams.get(receipt.key)?.abort();
                delete receipt.parts;
              }
            }
          }
          snapshots.set(id, snapshot);
          if (pin && pin === paired) {
            pairedCheck = checked;
            if (conversation.compare && old === snapshot) schedule();
          }
          checks.read(snapshot);
          if (old !== snapshot && watching(id)) {
            const turn = conversation.replies?.completedReply(old, snapshot);
            if (turn) arrivals.add(id + '/' + turn);
          }
          if (snapshot.status === 'busy' && watching(id) && !timer) timer = setTimeout(tick, 1050);
          if (old !== snapshot) schedule();
        })
        .catch(() => {
          if (!controller.signal.aborted) {
            snapshots.set(id, { ...snapshots.get(id), status: 'unavailable' });
            schedule();
          }
        }).finally(() => {
          inflight.delete(id);
          if (syncing.delete(id)) schedule();
          drain();
        });
    }
  }

  function tick() {
    clearTimeout(timer);
    timer = null;
    if (!visible() || document.hidden) return;
    let pending = false;
    for (const s of sessions) {
      if (!s.chat || !watching(s.id)) continue;
      const snapshot = snapshots.get(s.id);
      if (snapshot?.status === 'busy' || recentNative.get(s.id) > Date.now()) {
        if (!inflight.has(s.id)) queue.add(s.id);
        pending = true;
      }
      else recentNative.delete(s.id);
    }
    const now = Date.now();
    for (const r of receipts.values()) {
      if (r.seen || !r.session.chat || !watching(r.session.id)) continue;
      if (historyPending(r, now)) {
        if (!inflight.has(r.session.id)) queue.add(r.session.id);
        pending = true;
      } else if (!r.overdue) {
        // Render the timeout even if the last read returned an unchanged
        // snapshot. Leave the receipt in place for a later native match.
        r.overdue = true;
        schedule();
      }
    }
    drain();
    if (pending) timer = setTimeout(tick, 1050);
  }
  function restoreHistory() {
    for (const [index, s] of sessions.entries()) {
      const read = inflight.get(s.id);
      if (watching(s.id) && (!read || read.signal.aborted) && includesHistory(s, index, detailId) &&
          checks.restore(s, snapshots.get(s.id), detailId)) queue.add(s.id);
    }
    tick();
  }
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) for (const stream of streams.values()) stream.abort();
    if (visible() && !document.hidden) restoreHistory();
  });

  function update(next) {
    const prev = new Map(sessions.map(s => [s.id, s]));
    sessions = next.filter(s => !s.temporary && !s.archived && s.harness !== 'shell' && s.state !== 'finished')
      .sort((a, b) => b.updatedAt - a.updatedAt);
    allowed = new Map(sessions.map(s => [s.id, s]));
    if (paired && !sameRecipient(paired, allowed.get(paired.id))) {
      unpair();
      panelState(false);
      renderSelection();
    }
    for (const id of queue) if (!allowed.get(id)?.chat) queue.delete(id);
    for (const id of syncing) if (!sameSession(prev.get(id), allowed.get(id))) syncing.delete(id);
    if (replyTo && !replyTo.stale && !sameRecipient(replyTo, allowed.get(replyTo.id))) {
      // Keep the chip and draft. Removing the chip would silently switch
      // the next Enter from a targeted reply to automatic routing.
      replyTo.stale = true;
      ui(replyChip.querySelector('span'), '会话已变化 · 请重新选择追问');
    }
    if (pending?.session?.id && !sameRecipient(pending.session, allowed.get(pending.session.id))) pending = null;
    if (detailId ? !allowed.has(detailId) : sessions.length) {
      inspectedOrder = undefined;
      terminalMode = false;
      if (active) showDetailTerminal(null);
      detailId = sessions.find(s => s.state === 'working')?.id || sessions[0]?.id;
      scrollToLatest = true;
      if (active) renderSelection();
    }
    for (const id of recentNative.keys()) if (!allowed.has(id)) recentNative.delete(id);
    for (const id of snapshots.keys()) if (!allowed.has(id)) snapshots.delete(id);
    for (const [id, read] of inflight) if (!allowed.has(id)) read.abort();
    for (const [key, r] of receipts) if (!sameRecipient(r.session, allowed.get(r.session.id))) {
      streams.get(key)?.abort();
      receipts.delete(key);
    }
    for (const [index, s] of sessions.entries()) {
      const before = prev.get(s.id);
      const switched = before && !sameRecipient(before, s);
      if (switched) {
        inflight.get(s.id)?.abort();
        recentNative.delete(s.id);
        snapshots.delete(s.id);
        if (active && panel && terminalMode && detailId === s.id) detailTerminal(s);
      }
      if (!watching(s.id) || !includesHistory(s, index, detailId, before)) continue;
      const changed = switched || before?.updatedAt !== s.updatedAt || before?.state !== s.state;
      const snapshot = snapshots.get(s.id);
      if (changed || (!inflight.has(s.id) && (snapshot?.status !== 'ready' || checks.due(snapshot)))) queue.add(s.id);
    }
    tick();
    schedule();
  }

  const preference = 'supera.route-provider';
  const settings = byId('settings-provider');
  const categorySelect = byId('category-provider');
  const categoryPreference = 'supera.category-provider';
  let categoryChoice = '';
  try { categoryChoice = localStorage.getItem(categoryPreference) || ''; } catch { /* In-memory only. */ }
  const local = byId('local-route');
  const dialog = byId('settings-dialog');
  const tabs = [...dialog.querySelectorAll('[role="tab"]')];
  function selectTab(active) {
    for (const tab of tabs) {
      tab.setAttribute('aria-selected', String(tab === active));
      tab.tabIndex = tab === active ? 0 : -1;
      byId(tab.getAttribute('aria-controls')).hidden = tab !== active;
    }
    if (active === tabs[0]) {
      const age = Date.now() - detectedAt;
      if (age < 0 || age >= 60_000) void detectProfiles();
      if (activity.hidden || lastState === 'error') void updateLocal();
    } else if (activity.hidden) clearTimeout(poll);
  }
  for (const tab of tabs) {
    tab.addEventListener('click', () => selectTab(tab));
    tab.addEventListener('keydown', event => {
      if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
      event.preventDefault();
      const target = event.key === 'Home' ? tabs[0] : event.key === 'End' ? tabs.at(-1) : tabs[(tabs.indexOf(tab) + (event.key === 'ArrowRight' ? 1 : tabs.length - 1)) % tabs.length];
      selectTab(target);
      target.focus();
    });
  }

  const localNote = byId('local-route-note');
  const transfer = byId('local-transfer');
  const progress = byId('local-progress');
  const localAction = byId('local-action');
  const activity = byId('local-activity');
  let poll;
  let localRevision = 0;
  let changing = false;
  let lastState = 'off';
  function showLocal({ state, stage, received, total, progress: percent, cached }) {
    const working = ['install', 'verify', 'download', 'loading'].includes(state);
    const disconnected = state === 'unavailable';
    const downloading = state === 'download' && Number.isFinite(percent);
    const failed = state === 'error';
    const failures = {
      install: '环境安装失败，请检查 Python 3 和网络连接。',
      verify: '模型文件校验失败，请重新下载。',
      download: '模型下载中断，请检查网络和磁盘空间。',
      loading: '加载失败，请检查本机可用内存。',
    };
    const notes = {
      off: cached ? '模型已保存在本机，开启后即可加载。' : '首次安装约占 830 MB，含 682 MB 模型文件。匹配成功的追问无需交给路由模型。',
      install: '正在安装运行环境，完成后会自动下载模型。',
      verify: '正在校验模型文件…',
      download: '正在下载本机模型',
      loading: '正在加载模型…',
      ready: '已开启。本机优先识别追问，空闲 5 分钟后释放内存。',
      idle: '已休眠，需要匹配时自动唤醒。',
      error: failures[stage] || '本机匹配异常，仍可使用路由模型。',
      unavailable: '暂时连不上本机服务，请检查 SuperA 是否正在运行。',
    };
    lastState = state;
    local.checked = working || state === 'ready' || state === 'idle';
    byId('probe-jev').hidden = state !== 'ready';
    local.indeterminate = disconnected;
    local.disabled = disconnected;
    transfer.hidden = !working && !failed && !disconnected;
    progress.hidden = !working;
    if (downloading) progress.value = percent;
    else progress.removeAttribute('value');
    const amount = downloading && total ? Math.floor(received / 1e6) + ' / ' + Math.ceil(total / 1e6) + ' MB' : '';
    if (original(localNote) !== notes[state]) ui(localNote, notes[state]);
    ui(byId('local-amount'), downloading ? percent + '%  ·  ' + amount
      : working ? '关闭设置后仍会继续' : failed ? '仍可使用路由模型' : '');
    ui(localAction, working ? '取消' : failed ? '重试' : '重新连接');
    activity.hidden = !working && !failed;
    ui(activity, downloading ? percent + '%' : failed ? '需重试' : '准备中');
    ui(activity, notes[state], 'title');
    if (working || (dialog.open && !byId('routing-settings').hidden && ['idle', 'ready', 'unavailable'].includes(state))) {
      poll = setTimeout(updateLocal, working ? 650 : 5000);
    }
  }
  async function updateLocal(enabled) {
    if (changing) return;
    clearTimeout(poll);
    const revision = ++localRevision;
    changing = enabled !== undefined;
    if (changing) {
      local.disabled = localAction.disabled = true;
      ui(localNote, enabled ? '正在启动本机匹配…' : '正在停止本机匹配…');
    }
    try {
      const data = await request('/api/route/local', !changing ? {} : {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ enabled }),
      }, 5000);
      if (revision === localRevision) showLocal(data);
    } catch {
      if (revision === localRevision) showLocal({ state: 'unavailable' });
    } finally {
      if (revision === localRevision) changing = localAction.disabled = false;
    }
  }
  byId('open-settings').addEventListener('click', () => {
    if (!activity.hidden || !byId('routing-settings').hidden) selectTab(tabs[0]);
  });
  dialog.addEventListener('close', () => { if (activity.hidden) clearTimeout(poll); });
  local.addEventListener('change', () => updateLocal(local.checked));
  localAction.addEventListener('click', () => updateLocal(lastState === 'unavailable' ? undefined : lastState === 'error'));
  const providers = { dsh: 'DeepSeek 账号', codex: 'Codex', deepseek: 'DeepSeek API', http: '兼容接口', ollama: 'Ollama', studio: 'LM Studio' };
  const providerName = id => providers[id?.split(':')[0]] || '路由服务';
  const syncProvider = choiceControl(selector, 'router');
  const syncSettings = choiceControl(settings, 'settings');
  const syncCategory = choiceControl(categorySelect, 'category');
  const probe = byId('route-probe');
  const probes = [probe, byId('probe-auto'), byId('probe-jev')];
  const updateProbes = () => {
    for (const button of probes) button.disabled = Boolean(testing) || (button === probe && !selector.value);
  };
  const note = byId('route-probe-note');
  const hint = original(note);
  let testing;
  function resetProbe() {
    testing?.abort();
    testing = null;
    ui(note, hint);
    note.removeAttribute('data-matched');
    updateProbes();
  }
  byId('settings-dialog').addEventListener('close', resetProbe);
  for (const button of probes) button.addEventListener('click', async () => {
    if (testing) return;
    const mode = button.dataset.mode;
    const controller = testing = new AbortController();
    updateProbes();
    note.removeAttribute('data-matched');
    ui(note, '正在匹配示例话题…');
    try {
      const result = await request('/api/route/probe', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...routeProfile(), mode }), signal: controller.signal,
      }, 25000);
      if (testing !== controller) return;
      note.dataset.matched = String(result.matched);
      const name = shortcuts[result.source] || (mode === 'model' ? '路由模型' : '');
      ui(note, [name, result.message, routeTime(result.durationMs)].filter(Boolean).join(' · '));
    } catch {
      if (testing === controller) ui(note, '测试失败，请检查连接。');
    } finally {
      if (testing === controller) {
        testing = null;
        updateProbes();
      }
    }
  });
  function routeProfile() {
    if (!selector.value) return null;
    return {
      ...(selector.value !== router.provider && { provider: selector.value }),
      ...categoryProfile(),
    };
  }
  function categoryProfile() {
    if (!categoryChoice) return selector.value ? {} : { skipCategory: true };
    return categorySelect.value === categoryChoice ? { categoryProvider: categoryChoice } : { skipCategory: true };
  }
  function categoryModel() {
    if (categoryProfile().skipCategory) return null;
    const id = categoryChoice || selector.value;
    const profile = router.provider === id ? router : router.alternatives?.find(item => item.provider === id);
    if (!profile) return null;
    return { provider: id, model: profile.model, name: providerName(id) + ' · ' + modelName(profile) };
  }
  let choice;
  try { choice = localStorage.getItem(preference); } catch { /* Session only. */ }

  function showRouter() {
    resetProbe();
    const configured = Boolean(selector.value);
    const localOnly = !configured && byId('extension-workspace-routing')?.checked;
    const chosen = router.alternatives?.find(item => item.provider === selector.value) || router;
    const label = byId('hub-status');
    settings.value = selector.value;
    if (!configured && selector.disabled && selector.options[0]) {
      selector.options[0].textContent = localOnly ? '本机匹配' : '未配置';
    }
    syncProvider();
    syncSettings();
    label.dataset.ready = String(Boolean(configured || localOnly));
    ui(label, configured ? '智能路由 · 自动分类' : localOnly ? '仅在本机匹配' : '请选择路由模型');
    ui(selector.parentElement, configured ? '路由模型 · ' + providerName(chosen.provider) + ' · ' + chosen.model : '请选择路由模型', 'title',
      configured ? translateLabel('路由模型') + ' · ' + translateLabel(providerName(chosen.provider)) + ' · ' + chosen.model : undefined);
    ui(byId('hub-intro'), configured
      ? (combined ? '新话题自动分类，追问接回原任务。所有回复都在这里。' : '直接提问，页面自动跟随任务。每个话题保留自己的上下文。')
      : localOnly ? '说出项目名，接回已有会话。匹配不明确时由你选择。' : '请先在设置中选择路由模型，或直接启动原生工具。');
    ui(byId('settings-routing-note'), configured
      ? '明确的追问在本机接回。无法确定时，' + providerName(chosen.provider) + ' 根据消息、候选标题和摘要决定续聊或新建。'
      : localOnly ? '说出项目名，接回已有会话。匹配不明确时由你选择。' : '先选择一个模型。独立会话仍可直接发送。');
    const follow = categorySelect.querySelector('option[value=""]');
    if (follow) follow.textContent = configured ? '跟随路由 · ' + modelName(chosen) : '跟随路由';
    const unavailable = categoryChoice && categorySelect.value !== categoryChoice;
    syncCategory();
    ui(byId('category-note'), unavailable ? '上次选择的分类模型不可用，请重新选择。'
      : !configured && !categoryChoice ? '选好路由模型后，新话题会自动归入文件夹。'
      : !categoryChoice || categoryChoice === selector.value
        ? '路由模型为新话题选择文件夹。点「＋」新建时，另发消息节选和已有分类名。'
        : '未分类的会话会将消息节选和已有分类名发给 ' + providerName(categoryChoice) + '，在后台归类。');
    ui(byId('category-background'), router.backgroundCategoryModel
      ? '读取列表时，本机服务 ' + router.backgroundCategoryModel + ' 会参考标题、任务摘要和项目简介，补分类或按项目调整。已用独立模型分类的新会话会跳过这一步。'
      : '当前未启用本机后台补分类。');
    renderRouter({ ...chosen, model: modelName(chosen), configured, localOnly });
  }
  document.addEventListener('workspace-routing-change', () => {
    if (!selector.value && selector.options.length) showRouter();
  });
  for (const input of [selector, settings]) input.addEventListener('change', () => {
    selector.value = choice = input.value;
    try { localStorage.setItem(preference, choice); } catch { /* Session only. */ }
    showRouter();
  });
  categorySelect.addEventListener('change', () => {
    categoryChoice = categorySelect.value;
    try { localStorage.setItem(categoryPreference, categoryChoice); } catch { /* In-memory only. */ }
    showRouter();
  });
  const detect = byId('route-detect');
  const found = byId('route-found');
  let detectedAt = 0;
  function showDetected() {
    const count = [...settings.options].filter(o => !o.disabled).length;
    const logins = router.needsLogin?.length ? ' · 请登录 ' + router.needsLogin.join('、') : '';
    ui(found, (count ? '本机找到 ' + count + ' 个选项，选中后可测试' : '未检测到模型') + logins);
  }
  async function detectProfiles() {
    if (detect.disabled) return;
    detect.disabled = true;
    ui(found, '正在检测本机服务…');
    try {
      const result = await request('/api/route/detect', { method: 'POST' }, 5500);
      configure({ detectedAt: Date.now(), ...result });
      showDetected();
    } catch {
      ui(found, '检测失败，已保留原有选项。');
    } finally { detect.disabled = false; }
  }
  detect.addEventListener('click', detectProfiles);

  function configure(snapshot, reconnect = false) {
    if (!snapshot) return;
    // Session polling can finish out of order with a manual scan. An older
    // inventory must not undo a fresh login or change the user's selection.
    const { detectedAt: checked, ...config } = snapshot;
    if (checked && checked <= detectedAt && Date.now() >= detectedAt) {
      if (reconnect) showRouter();
      return;
    }
    if (checked) detectedAt = checked;
    if (JSON.stringify(config) === JSON.stringify(router)) {
      if (checked) showDetected();
      if (reconnect) showRouter();
      return;
    }
    router = config;
    const profiles = [...(router.configured ? [router] : []), ...(router.alternatives || [])];
    const selected = choice ? profiles.find(option => option.provider === choice) : router.configured && router;
    const sourceOrder = [...new Set(profiles.map(p => providerName(p.provider)))];
    profiles.sort((a, b) => sourceOrder.indexOf(providerName(a.provider)) - sourceOrder.indexOf(providerName(b.provider)));
    for (const input of [selector, settings, categorySelect]) {
      const options = profiles.map(profile => {
        const title = modelName(profile);
        const option = new Option(title, profile.provider);
        const type = profile.provider.split(':')[0];
        option.dataset.source = providerName(profile.provider);
        if (type === 'dsh') {
          option.dataset.detail = profile.model + (profile.displayName ? ' · 客户端目录' : ' · 模型别名');
        } else if (type === 'codex') {
          option.dataset.source += router.codexCatalog ? ' · 本机模型目录' : ' · 默认配置';
        } else if (type === 'deepseek') option.dataset.detail = profile.model + ' · 模型别名';
        else if (type === 'http') option.dataset.source += ' · 本机配置';
        else if (['studio', 'ollama'].includes(type)) option.dataset.source += ' · 本机服务';
        return option;
      });
      if (input === categorySelect) {
        const follow = new Option('跟随路由', '');
        follow.dataset.source = '与自动路由同步';
        options.unshift(follow);
        const missing = categoryChoice && !profiles.some(p => p.provider === categoryChoice);
        if (missing) {
          const lost = new Option('模型不可用', 'unavailable');
          lost.disabled = true;
          options.unshift(lost);
        }
        input.replaceChildren(...options);
        input.value = missing ? 'unavailable' : categoryChoice;
        input.disabled = !profiles.length;
        continue;
      }
      if (!selected) {
        const placeholder = new Option(options.length ? '选择模型' : '未配置', '');
        placeholder.disabled = true;
        options.unshift(placeholder);
      }
      input.replaceChildren(...options);
      input.value = selected?.provider || '';
      input.disabled = options.length < 2;
    }
    showRouter();
    showDetected();
  }
  return {
    update, configure,
    routeProfile, categoryProfile, categoryModel,
    syncTransfer(transferring) {
      // Downloads can start in another tab. Once noticed, the existing
      // progress reader follows them independently of the settings dialog.
      if ((transferring && activity.hidden) || (!transferring && lastState === 'error')) void updateLocal();
    },
    report(plan) {
      if (!Number.isFinite(plan.durationMs)) return;
      const name = shortcuts[plan.source] || modelName(plan.timing || {}) ||
        modelName(router.alternatives?.find(item => item.provider === selector.value) || router);
      const fallback = Number.isFinite(plan.timing?.jevMs) && Number.isFinite(plan.timing?.modelMs);
      for (const id of ['route-model', 'hub-status']) {
        ui(byId(id), (fallback ? 'EdgeJev → ' : '') + name + ' · ' + routeTime(plan.durationMs));
        ui(byId(id), plan.reason || '上次路由用时 ' + routeTime(plan.durationMs), 'title');
      }
    },
    inspect,
    pair(session, terminal = false) {
      if (!conversation.paired || !session || !sameRecipient(session, allowed.get(session.id))) return;
      if (paired) unpair();
      paired = draftRecipient(session);
      side.dataset.paired = paired.id;
      inspect(session.id);
      if (terminal) viewTerminal(session.id);
    },
    canPair(session) { return Boolean(conversation.paired && session && sameRecipient(session, allowed.get(session.id))); },
    pairMode() { return !paired || !panel || childPanel || detail.hidden ? null :
      terminalMode || !selectedDetail().session?.chat ? 'terminal' : 'chat'; },
    detailBusy() {
      const state = drafts.get(draftId);
      return Boolean(draftId && (draft.value || state?.sending || state?.unsent?.length));
    },
    pairedId() { return paired?.id; },
    // Expose only the displayed, pinned native thread. No overview rows,
    // synthetic receipts or extra reads when the comparison opens.
    pairedAnswers() {
      if (!paired || active || !panel || childPanel || terminalMode || detail.hidden || thread.hidden ||
          detailId !== paired.id) return null;
      const session = allowed.get(paired.id);
      if (!sameRecipient(paired, session)) return null;
      return { session, checked: pairedCheck, snapshot: snapshots.get(paired.id), mounted(turn) {
        const view = detailViews.get(session.id + '/' + turn.id);
        return Boolean(view && view.messages === turn.messages && view.node.isConnected &&
          view.node.parentNode === thread && view.node.querySelector(':scope > .hub-answer'));
      } };
    },
    unpair() {
      if (!paired) return;
      unpair();
      panelState(false);
      renderSelection();
    },
    detailSession() { return panel && !childPanel ? selectedDetail().session : null; },
    showSubtasks(id) {
      unpair();
      if (active) detailId = id;
      childPanel = true;
      terminalMode = false;
      if (active) showDetailTerminal(null);
      detail.hidden = byId('hub-activity').hidden = true;
      side.dataset.childrenOnly = String(!active);
      for (const tab of [chatTab, terminalTab, byId('hub-activity-tab')]) tab.setAttribute('aria-pressed', 'false');
      panelState(true);
      renderSelection();
    },
    hideSubtasks() {
      if (!childPanel) return;
      showDetails(true);
      panelState(active);
    },
    restorePanel: schedule,
    draftKey() { return draftId; },
    unsentDrafts() {
      return sessions.flatMap(session => {
        const key = draftKeyFor(session);
        const text = drafts.get(key)?.text;
        return text?.trim() ? [[key, text]] : [];
      });
    },
    selectedId() { return active && panel ? detailId : null; },
    searchText(id) { return snapshots.get(id)?.timeline?.flatMap(turn => turn.messages.map(m => m.text)).join('\n'); },
    useContext(id) {
      const session = allowed.get(id);
      if (session) last = latestDelivery(last, session, ++sequence);
    },
    setActive(home, merged, id) {
      requestedTurn = null;
      if (childPanel) showDetails(true);
      if (active && !(home && merged)) previousPosition = follow() ? 'end' : overviewPosition.capture();
      // Only ordinary main-task changes preserve a pin. Launchers, view
      // changes and opening that very task in the main pane release it.
      if (paired && (home || !id || active || paired.id === id)) unpair();
      combined = merged;
      active = home && combined;
      if (!active) {
        cancelLatestJump(scroll);
        arrivals.clear();
        conversation.replies?.clear(scroll);
        if (!paired) conversation.replies?.clear(thread);
        // The same composer survives a trip to another task or view. Its
        // explicit recipient must travel with the draft, even during a send.
        if (replyTo && !hasDraft()) reply();
        conversation.shared?.clear();
        if (!paired) stopReading();
        if (!paired && !merged && (views.size || detailViews.size || snapshots.size)) {
          log.replaceChildren();
          thread.replaceChildren();
          views.clear();
          detailViews.clear();
          snapshots.clear();
          previousPosition = 'end';
        }
      }
      root.dataset.inbox = String(home);
      root.dataset.view = combined ? 'inbox' : 'follow';
      byId('hub-heading').hidden = !home;
      byId('hub-return').hidden = home || !combined;
      byId('hub-home').setAttribute('aria-current', home ? 'page' : 'false');
      byId('hub-route').hidden = !home;
      toggle.hidden = !combined;
      if (!active) {
        log.hidden = true;
        byId('hub-live').hidden = true;
        latest.hidden = true;
        byId('hub-welcome').hidden = false;
      }
      if (home && router.provider) showRouter();
      panelState(visible());
      if (active) inspect(allowed.has(id) ? id : detailId, false);
      if (active) {
        restoreHistory();
        schedule();
      }
    },
    context() {
      if (last && allowed.has(last.id)) return sameRecipient(last, allowed.get(last.id)) ? last.id : undefined;
      return inboxRows(sessions, snapshots, receipts).at(-1)?.session.id;
    },
    ready(id) { return snapshots.get(id)?.status === 'ready'; },
    references() {
      if (!active) return [];
      return inboxRows(sessions, snapshots, receipts).filter(row => views.has(row.key))
        .flatMap(({ session, id, key }) => {
          const snapshot = snapshots.get(session.id);
          const native = snapshot?.timeline?.find(turn => turn.id === id);
          return native ? [{ ...native, key, session, snapshot }] : [];
        });
    },
    replyTarget() { return replyTo; },
    restoreReply: reply,
    delivered(binding, session) {
      if (binding && binding === replyTo && sameRecipient(binding, session)) reply();
    },
    begin(text, imageCount, body) {
      if (active && !paired) {
        returningTo = null;
        showDetails(true);
        panelState(true);
        scrollToLatest = true;
      }
      previousPosition = 'end';
      pending = {
        key: 'sending-' + ++sequence, order: sequence, startedAt: Date.now(), note: body.currentOnly ? '正在投递…' : '正在匹配任务…',
        session: body.currentOnly ? sessions.find(s => s.id === body.currentSessionId) : null,
        messages: [{ role: 'user', text: text || '[图片 ×' + imageCount + ']' }],
      };
      schedule();
      return pending;
    },
    planned(plan) {
      if (!pending) return;
      pending.note = plan.action === 'create' ? '正在新建任务…' : '正在投递…';
      pending.reason = plan.reason;
      pending.session = sessions.find(s => s.id === plan.sessionId) ||
        { title: plan.title, category: plan.category, harness: plan.harness };
      schedule();
    },
    complete(result, next) {
      const { session, turnId } = result;
      if (active && selectedDetail().pending) {
        detailId = session.id;
        scrollToLatest = true;
        renderSelection();
      }
      if (result.delivery === 'sent' && pending) {
        recordReply(session, turnId, pending);
      }
      pending = null;
      if (session.chat) queue.add(session.id);
      update(next);
    },
    cancel() { pending = null; schedule(); },
  };
}


// Keep validators only as long as their corresponding in-memory snapshots.
const historyTags = new WeakMap();
export async function readChatSnapshot(path, previous, signal) {
  const saved = historyTags.get(previous);
  const tag = saved?.path === path && saved.tag;
  const response = await fetch(path, {
    cache: 'no-store',
    headers: { Accept: 'application/json', ...(tag && { 'If-None-Match': tag }) },
    signal: AbortSignal.any([signal, AbortSignal.timeout(12000)]),
  });
  if (response.status === 304 && tag) return previous;
  const snapshot = await response.json();
  if (!response.ok) throw new Error(snapshot.error || '读取对话失败');
  const next = response.headers.get('ETag');
  if (next) historyTags.set(snapshot, { path, tag: next, bytes: Number(response.headers.get('Content-Length')) });
  else if (previous && JSON.stringify(snapshot) === JSON.stringify(previous)) return previous;
  return snapshot;
}

// Bound the instant-reopen cache. Eviction only costs an ordinary native
// read when that task is reopened. Never reuse a pre-handoff snapshot.
export function recentChats(limit = 12, maxBytes = 8 * 1024 * 1024) {
  const entries = new Map();
  let total = 0;
  function remove(id) {
    total -= entries.get(id)?.bytes || 0;
    entries.delete(id);
  }
  function get(session) {
    const entry = entries.get(session.id);
    return entry && entry.key === sessionKey(session) ? entry.snapshot : undefined;
  }
  return {
    get, delete: remove,
    set(session, snapshot) {
      remove(session.id);
      const bytes = historyTags.get(snapshot)?.bytes ||
        (snapshot.messages || []).reduce((size, m) => size + (m.text?.length || 0) * 2, 256);
      if (bytes > maxBytes) return;
      total += bytes;
      entries.set(session.id, { key: sessionKey(session), bytes, snapshot });
      while (entries.size > limit || total > maxBytes) remove(entries.keys().next().value);
    },
    retain(sessions) {
      const live = new Set(sessions.filter(s => !s.archived && s.state !== 'finished' && get(s)).map(s => s.id));
      for (const id of entries.keys()) if (!live.has(id)) remove(id);
    },
  };
}

export async function readReplyStream(id, turnId, controller, parts, paint, onSummary, onProgress) {
  let latest;
  const summaries = new Map();
  try {
    const response = await fetch('/api/sessions/' + encodeURIComponent(id) + '/chat?view=live', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: controller.signal,
      body: JSON.stringify({ turnId }),
    });
    if (!response.ok || !response.body) return;
    const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
    let buffer = '';
    let total = 0;
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      total += value.length;
      if (total > 2000000) break;
      const lines = (buffer + value).split('\n');
      buffer = lines.pop();
      for (const line of lines) {
        const event = JSON.parse(line);
        if (event.summary === true) {
          summaries.set(event.id, (summaries.get(event.id) || '') + event.delta);
          onSummary?.([...summaries.values()].join('\n\n').slice(0, 8192));
        } else if (event.commentary === true) {
          const prior = latest?.id === event.id ? latest.text : parts.get(event.id) || '';
          parts.delete(event.id);
          latest = { id: event.id, text: event.text ?? prior + event.delta };
          onProgress?.(latest);
        } else {
          parts.set(event.id, event.text ?? (parts.get(event.id) || '') + event.delta);
          if (latest) { latest = null; onProgress?.(null); }
        }
      }
      paint();
    }
  } catch { /* History polling is independent of live event support. */ }
  finally { controller.abort(); }
}
