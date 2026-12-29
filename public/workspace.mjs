export const compactWorkspaceQuery = '(max-width: 768px), (max-width: 1024px) and (max-height: 500px) and (pointer: coarse)';

// The newest entry is the last open task. Terminal addresses can be reused
// after a restart, so never restore from an address or title alone.
export function sessionTabs(storage = () => localStorage) {
  const key = 'supera.session-tabs';
  const limit = 100;
  const tabs = new Map();
  const identity = session => session?.id && Number.isSafeInteger(session.createdAt) &&
    !session.temporary && !session.archived && session.state !== 'finished' && session.harness !== 'shell'
    ? JSON.stringify([session.id, session.createdAt, session.harness, session.revision]) : null;
  try {
    const saved = JSON.parse(storage().getItem(key));
    if (Array.isArray(saved)) for (const row of saved.slice(-limit)) {
      if (Array.isArray(row) && typeof row[0] === 'string' && ['chat', 'terminal'].includes(row[1])) {
        tabs.set(row[0], row[1]);
      }
    }
  } catch { /* Start with this window's choices only. */ }

  function remember(session, tab) {
    const id = identity(session);
    if (!id) return;
    tabs.delete(id);
    tabs.set(id, tab);
    if (tabs.size > limit) tabs.delete(tabs.keys().next().value);
    try { storage().setItem(key, JSON.stringify([...tabs])); } catch { /* Keep the in-memory choice. */ }
  }

  return {
    remember,
    last(sessions) {
      const last = [...tabs.keys()].at(-1);
      return last && sessions.find(session => identity(session) === last);
    },
    open(session, { terminal, created } = {}) {
      // Routing from Terminal can override this visit without changing the saved tab.
      const preferred = tabs.get(identity(session)) ?? (created && terminal ? 'terminal' : 'chat');
      remember(session, preferred);
      if (!session.chat || terminal === true) return 'terminal';
      return terminal === false ? 'chat' : preferred;
    },
  };
}

// Native status changes and new submissions wake the reader immediately.
// A slower fallback catches changes made outside the workspace.
export function chatReadDelay({ pending, status, unchanged, failed }) {
  if (pending) return 0;
  if (failed) return 2500;
  if (status === 'busy') return 850;
  if (status === 'ready' && unchanged >= 2) return 15000;
  return 1500;
}

const appearanceThemes = new Set([
  'dsh',
  'codex-warm', 'codex-dark', 'codex-light',
  'claude-dark', 'claude-light',
  'antigravity-dark', 'antigravity-light',
  'fjord', 'graphite', 'pine', 'dusk', 'gallery', 'herdr-yellow', 'mint',
]);

export function appearanceTheme(value) {
  // Keep stored legacy values intact; the old Codex/black setting now renders as graphite.
  if (value === 'black') return 'graphite';
  return appearanceThemes.has(value) ? value : 'dsh';
}

const themePairs = {
  codex: { dark: ['codex-dark'], light: ['codex-yellow'] },
  claude: { dark: ['claude-dark'], light: ['claude-yellow'] },
  antigravity: { dark: ['antigravity-dark'], light: ['antigravity-yellow'] },
  classic: { dark: ['dsh', 'fjord', 'graphite', 'pine', 'dusk'], light: ['herdr-yellow'] },
};

const legacyLightThemes = new Set([
  'codex-light', 'claude-light', 'antigravity-light', 'gallery', 'mint', 'herdr-yellow',
]);

export function themeFamily(harness) {
  return Object.hasOwn(themePairs, harness) ? harness : 'classic';
}

// Preserve both sides of the toggle. A previous global theme seeds the
// brightness of each tool, but its palette belongs only to its own family.
export function themePair(family, saved, legacy) {
  const options = themePairs[themeFamily(family)];
  const old = appearanceTheme(legacy);
  const light = legacyLightThemes.has(old) || Object.values(themePairs).some(pair => pair.light.includes(old));
  const pair = { mode: saved?.mode === 'light' || saved?.mode === 'dark' ? saved.mode : light ? 'light' : 'dark' };
  for (const side of ['dark', 'light']) {
    const values = options[side];
    pair[side] = values.includes(saved?.[side]) ? saved[side] : values.includes(old) ? old : values[0];
  }
  return pair;
}

export function selectTheme(family, pair, value) {
  const options = themePairs[themeFamily(family)];
  if (value === undefined) return { ...pair, mode: pair.mode === 'dark' ? 'light' : 'dark' };
  const mode = options.light.includes(value) ? 'light' : 'dark';
  return options[mode].includes(value) ? { ...pair, [mode]: value, mode } : pair;
}

export function visualFrame(viewport, compact) {
  if (!compact || !viewport || !Number.isFinite(viewport.height) || viewport.height < 1 ||
      Math.abs((viewport.scale ?? 1) - 1) > 0.02) return null;
  return { height: Math.round(viewport.height), top: Math.round(Math.max(0, viewport.offsetTop || 0)) };
}

export function drawerAction(open, dx, dy) {
  if (Math.abs(dx) < 42 || Math.abs(dx) < Math.abs(dy) * 1.45) return null;
  if (open && dx < 0) return 'close';
  if (!open && dx > 0) return 'open';
  return null;
}

// All image entry points share the byte limit and reserve the exact UTF-16
// length of the insertion, including spaces and any text on the clipboard.
export function planImageInsert(files, images, input, pastedText) {
  const { value, maxLength } = input;
  const paste = pastedText !== undefined;
  const end = input.selectionEnd ?? value.length;
  const start = paste ? input.selectionStart : end;
  let text = paste ? pastedText : end === value.length && value && !/(?:\s|［图片 \d+］)$/u.test(value) ? ' ' : '';
  let total = images.reduce((sum, image) => sum + image.size, 0);
  const added = [];
  let warning = '';
  for (const file of files) {
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) {
      warning ||= '支持 PNG、JPEG 和 WebP。';
      continue;
    }
    if (!file.size || file.size > 5 * 1024 * 1024 || total + file.size > 10 * 1024 * 1024 ||
        images.length + added.length >= 4) {
      warning ||= '最多 4 张图片，每张 5 MiB，总计 10 MiB。';
      continue;
    }
    const marker = '［图片 ' + (images.length + added.length + 1) + '］';
    if (value.length - (end - start) + text.length + marker.length > maxLength) {
      warning ||= '输入框空间不足，请先缩短文字再添加图片。';
      break;
    }
    added.push(file);
    text += marker;
    total += file.size;
  }
  return { added, start, end, text: added.length ? text : '', warning };
}

export function atChatEnd({ scrollHeight, scrollTop, clientHeight }, tolerance = 40) {
  return scrollHeight - scrollTop - clientHeight <= tolerance;
}

const latestJumps = new WeakMap();

export function cancelLatestJump(pane) {
  latestJumps.get(pane)?.();
}

// A native smooth scroll keeps its original destination even as a stream
// grows. Track the moving end only for the duration of this explicit jump.
export function jumpToLatest(pane, reduced, onArrival) {
  cancelLatestJump(pane);
  pane.focus({ preventScroll: true });
  if (reduced || atChatEnd(pane, 1)) {
    pane.scrollTop = pane.scrollHeight;
    onArrival?.();
    return;
  }
  const controller = new AbortController();
  const start = performance.now();
  const from = pane.scrollTop;
  let expected = from;
  function cancel() {
    controller.abort();
    latestJumps.delete(pane);
  }
  latestJumps.set(pane, cancel);
  for (const type of ['wheel', 'pointerdown', 'touchstart', 'keydown']) {
    pane.addEventListener(type, cancel, { passive: true, signal: controller.signal });
  }
  function advance(now) {
    if (controller.signal.aborted) return;
    // Yield to scrollbar drags, other navigation and the regular follow logic.
    if (!pane.clientHeight || Math.abs(pane.scrollTop - expected) > 1) return cancel();
    const end = pane.scrollHeight - pane.clientHeight;
    const t = Math.min(1, Math.max(0, now - start) / 260);
    expected = end - (end - from) * (1 - t) ** 3;
    pane.scrollTop = expected;
    if (t < 1) requestAnimationFrame(advance);
    else {
      cancel();
      onArrival?.();
    }
  }
  requestAnimationFrame(advance);
}

// A prefill writes to the native composer only. Once the write has started,
// an absent receipt must never expose a second write or a retry action.
export function pendingDraftState({ writing, unknown, sending, available, unchanged, ready, canFill, inTerminal, blocked, reason, claudeIdle, connected, retryImages, trust, retryNative, starting, awaitingIdle }) {
  if (writing) return { phase: 'writing', title: '正在填入终端', hint: '仅填入草稿，不会自动发送。' };
  if (unknown) return { phase: 'unknown', title: '填入结果未确认', hint: '请先检查终端，避免重复发送。' };
  if (sending) return { phase: 'sending', title: '正在发送…', hint: '' };
  if (!available) return { phase: 'unavailable', title: '消息未发送', hint: '原会话已变化，草稿已保留。' };
  if (!unchanged) return { phase: 'edited', title: '原文未发送', hint: '取消等待后可继续编辑，两份草稿都会保留。' };
  if (starting) return {
    phase: 'waiting', title: blocked ? '等待终端确认' : '正在启动 Codex…',
    hint: blocked ? '请在终端完成确认，就绪后自动发送。' : '就绪后自动发送。',
  };
  if (trust) return { phase: 'trust', title: '等待目录确认', hint: '请在终端选择是否信任此目录。按回车确认信任后自动发送。' };
  if (blocked) return { phase: 'waiting', title: '消息未发送', hint: '请在终端处理确认请求。' };
  if (awaitingIdle) return { phase: 'deferred', title: '等待发送', hint: 'Antigravity 正在处理，空闲后自动发送。' };
  if (retryNative) return { phase: 'review', title: '消息未发送', hint: reason || '请检查终端输入框，再重试。' };
  if (retryImages && !ready) return { phase: 'review', title: '消息未发送', hint: reason || '请先在终端完成登录或确认，清空输入框后再发送。' };
  // The first Claude transcript may not exist until after the first message.
  // Allow a user to verify the connected terminal and request a guarded send.
  if (claudeIdle && (!ready || reason)) return {
    phase: inTerminal && connected ? 'review' : 'waiting',
    title: '消息未发送', hint: reason || '请在终端确认 Claude Code 已就绪。',
  };
  if (ready) return { phase: 'ready', title: '会话已就绪', hint: '消息未发送，确认后继续。' };
  if (canFill) return { phase: 'fill', title: '消息未发送', hint: '填入后，在终端按回车发送。' };
  return { phase: 'waiting', title: '消息未发送', hint: reason ||
    (inTerminal ? '尚未确认会话是否就绪。请查看上方终端。' : '尚未确认会话是否就绪。请打开终端检查。') };
}

const running = new Set(['live', 'running', 'working']);
const waiting = new Set(['blocked', 'waiting']);

export function sessionTransitions(previous, next) {
  if (!previous) return [];
  return next.flatMap(session => {
    if (session.archived || !running.has(previous.get(session.id))) return [];
    const kind = session.state === 'done' ? 'done' : waiting.has(session.state) ? 'waiting' : null;
    return kind ? [{ session, kind }] : [];
  });
}

export function sessionAge(timestamp, now = Date.now()) {
  if (!Number.isFinite(timestamp) || timestamp <= 0) return '';
  const seconds = Math.max(0, (now - timestamp) / 1000);
  for (const [span, unit] of [[31536000, '年'], [2592000, '个月'], [86400, '天'], [3600, '小时'], [60, '分钟']]) {
    if (seconds >= span) return Math.floor(seconds / span) + unit;
  }
  return '刚刚';
}

export function durationLabel(ms, { live = false } = {}) {
  if (!Number.isFinite(ms) || ms < 0) return '';
  if (ms < 1000) return live ? '' : '不到 1 秒';
  const total = Math.floor(ms / 1000);
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor(total / 60) % 60;
  const seconds = total % 60;
  // A fixed-width trailing unit keeps the live disclosure stable across ticks.
  if (live && hours) return hours + ' 小时 ' + String(minutes).padStart(2, '0') + ' 分';
  if (live && minutes) return minutes + ' 分 ' + String(seconds).padStart(2, '0') + ' 秒';
  return [hours && hours + ' 小时', minutes && minutes + ' 分', seconds && seconds + ' 秒'].filter(Boolean).join(' ');
}

export function filterSessions(sessions, filter, showArchives) {
  if (filter === 'archive') return sessions.filter(session => session.archived);
  if (filter === 'running') return sessions.filter(session => !session.archived && running.has(session.state));
  return showArchives ? sessions : sessions.filter(session => !session.archived);
}

function searchText(value) {
  return String(value ?? '').normalize('NFKC').toLowerCase();
}

export function matchingSessions(sessions, query, recent = [], content = () => '') {
  const words = searchText(query).trim().split(/\s+/u).filter(Boolean);
  const recency = new Map(recent.map((id, index) => [id, index]));
  const rank = session => recency.get(session.id) ?? Infinity;
  return sessions.flatMap(session => {
    if (!words.length) return [{ session, score: 0 }];
    const title = searchText(session.title);
    const project = searchText([session.category, session.cwd, session.harness].filter(Boolean).join(' '));
    const latest = searchText(content(session));
    const hits = words.map(word => title.includes(word) ? 8 : project.includes(word) ? 4 : latest.includes(word) ? 1 : 0);
    return hits.every(Boolean) ? [{ session, score: hits.reduce((sum, hit) => sum + hit, 0) }] : [];
  }).sort((a, b) => b.score - a.score || rank(a.session) - rank(b.session)).map(({ session }) => session);
}

export function rememberInput(history, sessionId, text, { delivery, queued } = {}) {
  const value = text.trim();
  if (delivery !== 'sent' || queued === true || !sessionId || !value) return;
  const recent = history.get(sessionId) || [];
  if (recent[0] === value) return;
  history.set(sessionId, [value, ...recent].slice(0, 30));
}

export function stepInputHistory(cursor, entries, key, draft) {
  if (key === 'Escape' && cursor) return { cursor: null, text: cursor.draft };
  if (!entries?.length || !['ArrowUp', 'ArrowDown'].includes(key)) return null;
  if (!cursor && key === 'ArrowDown') return null;
  const index = (cursor?.index ?? -1) + (key === 'ArrowUp' ? 1 : -1);
  if (index < 0) return { cursor: null, text: cursor.draft };
  const position = Math.min(index, entries.length - 1);
  return { cursor: { index: position, draft: cursor?.draft ?? draft }, text: entries[position] };
}

// Markdown references can change earlier blocks after their definition arrives.
// Keep the lexer authoritative and reuse only a proven stable DOM prefix.
export function streamPrefix(previous, tokens) {
  const references = JSON.stringify(tokens.links);
  let keep = 0;
  let tableRows = 0;
  let listItems = 0;
  if (previous?.references === references) {
    while (keep < tokens.length && keep < previous.blocks.length) {
      const old = previous.blocks[keep];
      const next = tokens[keep];
      if (old.type !== next.type || typeof next.raw !== 'string') break;
      if (old.raw !== next.raw) {
        // Only the last line of an appending table can still be incomplete.
        if (next.type === 'table' && old.rows && next.rows.length >= old.rows) {
          const base = old.raw.replace(/\n$/, '');
          if (next.raw === base || next.raw.startsWith(base + '\n')) tableRows = old.rows;
          else if (next.raw.startsWith(old.raw)) tableRows = old.rows - 1;
        }
        // A blank line can turn *every* list item into a paragraph. Only
        // keep items when the parser still agrees on the surrounding list.
        if (next.type === 'list' && old.ordered === next.ordered &&
            old.start === next.start && old.loose === next.loose) {
          while (listItems < old.items.length && listItems < next.items.length) {
            const before = old.items[listItems];
            const after = next.items[listItems];
            if (before.text !== after.text ||
                (before.raw !== after.raw && before.raw + '\n' !== after.raw)) break;
            listItems++;
          }
        }
        break;
      }
      keep++;
    }
  }
  const blocks = tokens.map(t => t.type === 'list'
    ? { type: t.type, raw: t.raw, ordered: t.ordered, start: t.start, loose: t.loose,
      items: t.items.map(({ raw, text }) => ({ raw, text })) }
    : { type: t.type, raw: t.raw, rows: t.rows?.length, language: t.lang });
  return { references, blocks, keep, tableRows, listItems };
}

// Structure only; callers construct elements and assign textContent. Raw HTML is never interpreted.
export function chatBlocks(source) {
  if (!source) return [];
  const blocks = [];
  let lines = [];
  let fence = null;
  const flush = () => {
    if (lines.length) blocks.push({ kind: fence ? 'code' : 'text', text: lines.join('\n') });
    lines = [];
  };
  for (const line of source.replace(/\r\n?/gu, '\n').split('\n')) {
    if (!fence) {
      const match = /^ {0,3}(`{3,}|~{3,})[^`~]*$/u.exec(line);
      if (match) { flush(); fence = match[1]; }
      else lines.push(line);
    } else if (line.trim().startsWith(fence) && [...line.trim()].every(char => char === fence[0])) {
      flush();
      fence = null;
    } else lines.push(line);
  }
  flush();
  return blocks;
}

export function chatInlines(text) {
  const tokens = [];
  let start = 0;
  const pattern = /(`+)([^`\n]+?)\1(?!`)|\[([^\]\n]+)\]\(([^\s)]+)\)|(https?:\/\/[^\s<>]+[^\s<>.,!?;:)\]”。，、；：！？）】》」』])/gu;
  for (const match of text.matchAll(pattern)) {
    if (match.index > start) tokens.push({ kind: 'text', text: text.slice(start, match.index) });
    if (match[2]) tokens.push({ kind: 'code', text: match[2] });
    else {
      const raw = match[4] ?? match[5];
      let url;
      try { url = new URL(raw); } catch { /* Keep malformed links as text. */ }
      if (url && ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password) {
        tokens.push({ kind: 'link', text: match[3] ?? raw, href: url.href });
      } else tokens.push({ kind: 'text', text: match[0] });
    }
    start = match.index + match[0].length;
  }
  if (start < text.length) tokens.push({ kind: 'text', text: text.slice(start) });
  return tokens;
}

export function composerPrimaryAction({
  shell = false,
  creating = false,
  interruptible = false,
  mode = 'chat',
  composingNew = false,
  hasDraftSession = false,
  handoffPending = false,
  text = '',
  imageCount = 0,
  composing = false,
}) {
  if (shell || creating) return 'none';
  const hasDraft = Boolean(String(text || '').trim() || imageCount > 0 || composing);
  if (interruptible && mode === 'chat' && !composingNew && !hasDraftSession && !handoffPending && !hasDraft) {
    return 'stop';
  }
  return 'send';
}
