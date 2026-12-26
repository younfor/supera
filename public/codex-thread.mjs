import { renderDiffBody, renderDiffStats, parseMultiFileDiff } from './codex-diff.mjs';
import { decorateCodeBlocks } from './codex-highlight.mjs';

const ICONS = {
  chevron: '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m9 18 6-6-6-6"/></svg>',
  terminal: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="4 17 10 11 4 5"/><line x1="12" y1="19" x2="20" y2="19"/></svg>',
  file: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/></svg>',
  search: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>',
  plan: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 11l3 3L22 4"/><path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11"/></svg>',
  agent: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="8" r="4"/><path d="M4 20a8 8 0 0 1 16 0"/></svg>',
  tool: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z"/></svg>',
  diff: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3v14M5 10h14M5 21h14"/></svg>',
  copy: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>',
  check: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 6 9 17l-5-5"/></svg>',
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

const EXPLORE_VERBS = {
  read: '读取', list: '列出', grep: '搜索', search: '网页搜索', open: '打开网页', find: '页内查找',
};
const CHANGE_VERBS = {
  add: '新增', update: '修改', delete: '删除', move: '重命名',
};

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

export function createCodexThreadRenderer({ markdown, chatMessageBody }) {
  const openKeys = new Set();
  const timeFmt = new Intl.DateTimeFormat('zh-CN', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });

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

  function renderMarkdownNode(text, className = 'cx-md') {
    const body = el('div', className);
    markdown(body, text || '');
    decorateCodeBlocks(body);
    return body;
  }

  function renderExploreGroup(group, keyPrefix) {
    const det = bindDisclosure(el('details', 'cx-explored'), `${keyPrefix}:exp:${group.id}`, false);
    const sum = el('summary', 'cx-row-summary');
    const inProgress = group.entries.some(e => e.status === 'inProgress');
    sum.append(
      svgIcon('search', 'cx-row-icon'),
      el('span', inProgress ? 'cx-shimmer' : 'cx-row-label', inProgress ? '正在探索工作区…' : formatExploreSummary(group.entries)),
      svgIcon('chevron', 'cx-chevron'),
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

  function renderReasoning(item, keyPrefix) {
    const det = bindDisclosure(el('details', 'cx-thought'), `${keyPrefix}:th:${item.id}`, false);
    const sum = el('summary', 'cx-row-summary');
    const running = item.status === 'inProgress';
    const label = running ? '正在思考…' : (item.durationMs ? `已思考 ${formatElapsed(item.durationMs)}` : '已思考');
    sum.append(
      el('span', running ? 'cx-shimmer' : 'cx-row-label', label),
      svgIcon('chevron', 'cx-chevron'),
    );
    const body = renderMarkdownNode(item.summary || item.text || '', 'cx-thought-body');
    det.append(sum, body);
    return det;
  }

  function renderCommand(item, keyPrefix, liveOutputMap) {
    const running = item.status === 'inProgress';
    const failed = item.status === 'failed' || (Number.isInteger(item.exitCode) && item.exitCode !== 0);
    const det = bindDisclosure(el('details', 'cx-cmd'), `${keyPrefix}:cmd:${item.id}`, running || failed);
    det.dataset.state = item.status || 'completed';
    if (failed) det.dataset.failed = 'true';

    const sum = el('summary', 'cx-cmd-head');
    const cmdLine = (item.command || '').replace(/\s+/g, ' ').trim();
    sum.append(
      svgIcon('terminal', 'cx-row-icon'),
      el('span', 'cx-cmd-verb', running ? '正在运行' : '已运行'),
      el('code', 'cx-cmd-preview', cmdLine || item.description || 'shell'),
    );
    const meta = el('span', 'cx-cmd-meta');
    if (running) {
      meta.append(el('span', 'cx-spinner'));
    } else {
      if (item.durationMs != null) meta.append(el('span', 'cx-meta-pill', formatElapsed(item.durationMs)));
      if (Number.isInteger(item.exitCode) && item.exitCode !== 0) {
        meta.append(el('span', 'cx-exit-badge', `exit ${item.exitCode}`));
      }
    }
    meta.append(svgIcon('chevron', 'cx-chevron'));
    sum.append(meta);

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
    det.append(sum, body);
    return det;
  }

  function renderFileChange(item, keyPrefix) {
    const frag = document.createDocumentFragment();
    for (const [idx, change] of (item.changes || []).entries()) {
      const det = bindDisclosure(el('details', 'cx-file-change'), `${keyPrefix}:fc:${item.id}:${idx}`, false);
      const sum = el('summary', 'cx-file-head');
      sum.append(
        svgIcon('file', 'cx-row-icon'),
        el('span', 'cx-file-verb', CHANGE_VERBS[change.kind] || '修改'),
        el('span', 'cx-file-path', change.path),
        renderDiffStats(change.added, change.removed),
        svgIcon('chevron', 'cx-chevron'),
      );
      det.append(sum, renderDiffBody(change));
      frag.append(det);
    }
    return frag;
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

  function renderSubAgent(item, keyPrefix) {
    const det = bindDisclosure(el('details', 'cx-subagent'), `${keyPrefix}:sa:${item.id}`, false);
    const sum = el('summary', 'cx-cmd-head');
    sum.append(
      svgIcon('agent', 'cx-row-icon'),
      el('span', 'cx-cmd-verb', item.tool || '子任务'),
      el('span', 'cx-file-path', item.title || item.prompt?.slice(0, 80) || ''),
    );
    const meta = el('span', 'cx-cmd-meta');
    if (item.model) meta.append(el('span', 'cx-meta-pill', item.model));
    if (item.status === 'inProgress') meta.append(el('span', 'cx-spinner'));
    meta.append(svgIcon('chevron', 'cx-chevron'));
    sum.append(meta);
    const body = el('div', 'cx-tool-body');
    if (item.prompt) body.append(el('div', 'cx-tool-label', '任务指令'), el('pre', 'cx-tool-pre', item.prompt));
    if (item.output) body.append(el('div', 'cx-tool-label', '返回结果'), el('pre', 'cx-tool-pre', item.output));
    if (item.error) body.append(el('div', 'cx-tool-label cx-err', '错误'), el('pre', 'cx-tool-pre cx-err', item.error));
    det.append(sum, body);
    return det;
  }

  function renderTool(item, keyPrefix) {
    const det = bindDisclosure(el('details', 'cx-tool-card'), `${keyPrefix}:tl:${item.id}`, false);
    const sum = el('summary', 'cx-cmd-head');
    const name = item.server ? `${item.server} · ${item.tool}` : (item.tool || '工具');
    sum.append(
      svgIcon('tool', 'cx-row-icon'),
      el('span', 'cx-cmd-verb', '调用工具'),
      el('code', 'cx-cmd-preview', name),
    );
    const meta = el('span', 'cx-cmd-meta');
    if (item.durationMs != null) meta.append(el('span', 'cx-meta-pill', formatElapsed(item.durationMs)));
    if (item.status === 'inProgress') meta.append(el('span', 'cx-spinner'));
    meta.append(svgIcon('chevron', 'cx-chevron'));
    sum.append(meta);
    const body = el('div', 'cx-tool-body');
    if (item.args) body.append(el('div', 'cx-tool-label', '参数'), el('pre', 'cx-tool-pre', item.args));
    if (item.output) body.append(el('div', 'cx-tool-label', '结果'), el('pre', 'cx-tool-pre', item.output));
    if (item.error) body.append(el('div', 'cx-tool-label cx-err', '错误'), el('pre', 'cx-tool-pre cx-err', item.error));
    det.append(sum, body);
    return det;
  }

  function renderTurnDiffSummary(diffSummary, turnId) {
    if (!diffSummary?.files?.length) return null;
    const det = bindDisclosure(el('details', 'cx-turn-diff'), `turn-diff:${turnId}`, false);
    const sum = el('summary', 'cx-turn-diff-head');
    sum.append(
      svgIcon('diff', 'cx-row-icon'),
      el('span', 'cx-turn-diff-title', `${diffSummary.files.length} 个文件已变更`),
      renderDiffStats(diffSummary.totalAdded, diffSummary.totalRemoved),
      svgIcon('chevron', 'cx-chevron'),
    );
    const list = el('div', 'cx-turn-diff-list');
    for (const [i, file] of diffSummary.files.entries()) {
      const itemDet = bindDisclosure(el('details', 'cx-file-change'), `turn-diff-file:${turnId}:${i}`, diffSummary.files.length === 1);
      const itemSum = el('summary', 'cx-file-head');
      itemSum.append(
        svgIcon('file', 'cx-row-icon'),
        el('span', 'cx-file-verb', CHANGE_VERBS[file.kind] || '修改'),
        el('span', 'cx-file-path', file.path),
        renderDiffStats(file.added, file.removed),
        svgIcon('chevron', 'cx-chevron'),
      );
      itemDet.append(itemSum, renderDiffBody(file));
      list.append(itemDet);
    }
    det.append(sum, list);
    return det;
  }

  function renderTimelineBlocks(items, keyPrefix, liveOutputMap) {
    const wrap = el('div', 'cx-timeline');
    for (const block of groupTimelineItems(items)) {
      if (block.type === 'exploreGroup') wrap.append(renderExploreGroup(block, keyPrefix));
      else if (block.type === 'reasoning') wrap.append(renderReasoning(block, keyPrefix));
      else if (block.type === 'commentary') wrap.append(renderMarkdownNode(block.text, 'cx-commentary'));
      else if (block.type === 'command') wrap.append(renderCommand(block, keyPrefix, liveOutputMap));
      else if (block.type === 'fileChange') wrap.append(renderFileChange(block, keyPrefix));
      else if (block.type === 'plan') wrap.append(renderPlan(block));
      else if (block.type === 'subAgent') wrap.append(renderSubAgent(block, keyPrefix));
      else if (block.type === 'tool') wrap.append(renderTool(block, keyPrefix));
      else if (block.type === 'image') {
        const row = el('div', 'cx-row-summary');
        row.append(svgIcon('file', 'cx-row-icon'), el('span', 'cx-row-label', (block.kind === 'generate' ? '生成图片 ' : '查看图片 ') + (block.path || block.prompt || '')));
        wrap.append(row);
      } else if (block.type === 'divider') {
        const div = el('div', 'cx-divider');
        div.append(el('span', '', block.label));
        wrap.append(div);
      }
    }
    return wrap;
  }

  function renderTurn(turn, { session, live, isLast }) {
    const section = el('section', 'cx-turn');
    section.dataset.turnId = turn.id;
    section.dataset.status = turn.status;

    for (const userMsg of turn.userMessages || []) {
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
      section.append(row);
    }

    const running = isLast && turn.status === 'inProgress';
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

    const finalText = (running && live?.finalText) ? live.finalText : (turn.finalMessage?.text || '');
    const keyPrefix = turn.id;

    if (items.length > 0) {
      if (!running && finalText) {
        const worked = bindDisclosure(el('details', 'cx-worked'), `worked:${turn.id}`, false);
        const sum = el('summary', 'cx-worked-summary');
        const label = turn.durationMs ? `已工作 ${formatElapsed(turn.durationMs)}` : `查看过程（${items.length} 项）`;
        sum.append(el('span', 'cx-worked-label', label), svgIcon('chevron', 'cx-chevron'));
        worked.append(sum, renderTimelineBlocks(items, keyPrefix, live?.commandOutputs));
        section.append(worked);
      } else {
        section.append(renderTimelineBlocks(items, keyPrefix, live?.commandOutputs));
      }
    }

    if (running) {
      const activeRow = el('div', 'cx-live-indicator');
      const lastItem = items.at(-1);
      const statusText = live?.finalText ? '正在回复…'
        : lastItem?.type === 'command' && lastItem.status === 'inProgress' ? '正在执行命令…'
        : lastItem?.type === 'fileChange' ? '正在修改文件…'
        : lastItem?.type === 'explore' ? '正在检索工作区…'
        : '正在思考…';
      activeRow.append(el('span', 'cx-live-dot'), el('span', 'cx-shimmer', statusText));
      if (turn.startedAt) {
        const elapsed = formatElapsed(Date.now() - turn.startedAt);
        if (elapsed) activeRow.append(el('span', 'cx-live-elapsed', elapsed));
      }
      section.append(activeRow);
    }

    if (finalText) {
      const row = el('article', 'cx-assistant-row');
      if (turn.finalMessage?.id) row.dataset.msgId = turn.finalMessage.id;
      const body = renderMarkdownNode(finalText, 'cx-assistant-body chat-message-body');
      const actions = el('div', 'cx-msg-actions');
      actions.append(makeCopyAction(() => finalText, '复制回复'));
      if (!running && turn.durationMs) {
        actions.append(el('span', 'cx-time', `用时 ${formatElapsed(turn.durationMs)}`));
      }
      if (!running && turn.status === 'interrupted') {
        actions.append(el('span', 'cx-state-pill', '已中断'));
      } else if (!running && turn.status === 'failed') {
        actions.append(el('span', 'cx-state-pill cx-err', '执行失败'));
      }
      row.append(body, actions);
      section.append(row);
    }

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
    const diffCard = renderTurnDiffSummary(diffSummary, turn.id);
    if (diffCard) section.append(diffCard);

    return section;
  }

  function render({ container, turns, session, live, pendingPrompt }) {
    const frag = document.createDocumentFragment();
    const prompts = new Map();
    const list = turns || [];
    for (let i = 0; i < list.length; i++) {
      const turn = list[i];
      const node = renderTurn(turn, { session, live: i === list.length - 1 ? live : null, isLast: i === list.length - 1 });
      const firstUser = turn.userMessages?.[0];
      if (firstUser) prompts.set(firstUser.id, { title: firstUser.text, node });
      frag.append(node);
    }
    if (pendingPrompt && !pendingPrompt.echoed && pendingPrompt.text) {
      const section = el('section', 'cx-turn cx-turn-pending');
      const row = el('article', 'cx-user-row');
      const bubble = el('div', 'cx-user-bubble');
      const body = chatMessageBody(pendingPrompt.text, true, session, { localImages: pendingPrompt.images });
      bubble.append(...body.childNodes);
      row.append(bubble);
      const indicator = el('div', 'cx-live-indicator');
      indicator.append(el('span', 'cx-live-dot'), el('span', 'cx-shimmer', pendingPrompt.creating ? '正在新建任务…' : '正在思考…'));
      section.append(row, indicator);
      frag.append(section);
    }
    container.replaceChildren(frag);
    return prompts;
  }

  return { render };
}
