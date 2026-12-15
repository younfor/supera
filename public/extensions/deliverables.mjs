import { icon } from '../controls.mjs';
import { ui } from '../i18n.mjs';
import { draftKeyFor, sameRecipient } from '../inbox.mjs';
import { cancelLatestJump } from '../workspace.mjs';

export const apiVersion = 1;
const controls = /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/u;
const secret = /(?:password|passwd|passphrase|credential|authorization|(?:api|private|access)[ _-]?key|secret|token|cookie|密钥|密码|令牌)["']?\s*[:=]|\bBearer\s+\S|-----BEGIN [\w ]*PRIVATE KEY|\b(?:sk-|gh[pousr]_|github_pat_|xox[baprs]-)[\w-]{8,}|\bAKIA[A-Z0-9]{16}\b|\beyJ[\w-]+\.[\w-]+\.[\w-]+|:\/\/[^/\s]*@/iu;
const privateFile = /(?:^|[\/\s"'])(?:\.env(?:[.\s"']|$)|\.ssh\b|\.npmrc\b|\.netrc\b|id_(?:rsa|ed25519)\b|credentials?\b)|\.(?:pem|key|p12|pfx|keystore)\b/iu;

// Keep only links whose entire target is suitable to display and copy. Never
// put a hidden signed URL behind an innocuous title or copy a redacted URL.
function publicLink(value) {
  try {
    const url = new URL(value);
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) return false;
    const decoded = decodeURIComponent(url.href);
    if (secret.test(decoded) || privateFile.test(decoded) || controls.test(decoded) || /[\r\n\t]/.test(decoded) ||
        /%[\da-f]{2}|[?#&](?:token|key|sig|auth|code|session|jwt)\b|#.*[=&?]/iu.test(decoded)) return false;
    // Long opaque values may be credentials. Public Git object identifiers
    // are common in the path of a link to a commit or file.
    if (/[\w-]{40,}/u.test(decoded.replace(/\/(?:commit|tree|blob)\/[a-f0-9]{40}(?=[/#?]|$)/gi, ''))) return false;
    for (const [key, val] of url.searchParams) {
      if (!/^(?:q|p|v|id|ref|page|lang|tab|query|version|sort|limit|offset|t|type)$/i.test(key) ||
          /[=&#@?]|[\w-]{25,}/u.test(val) || secret.test(val)) return false;
    }
    return true;
  } catch { return false; }
}

function filePath(value) {
  const path = value.replace(/(?::\d+(?::\d+)?|#L\d+(?:-L?\d+)?)$/, '');
  if (!/^(?:~\/)?[\p{L}\p{M}\p{N}_+.\- ()/]+$/u.test(path) || path.includes('//') ||
      /(?:^|\/)\.\.(?:\/|$)/u.test(path) || /(?:^|\/)\s|\s(?:\/|$)/u.test(path)) return false;
  if (/^(?:~\/|\.\/|\/).+\/[^/]+\/?$/u.test(path)) return true;
  if (/^[^/]*\s/u.test(path)) return false;
  // Ignore bare slash commands, package names, version strings and expressions.
  return /(?:^|\/)(?:[\p{L}\p{N}_+()-][\p{L}\p{N}_+(). -]*\.[a-z][a-z0-9]{0,9}|Dockerfile|Makefile|LICENSE)$/iu.test(path) &&
    !/^\d+(?:\.\d+)+$/u.test(path);
}

export function eligible(kind, value) {
  if (typeof value !== 'string' || !value.trim() || value.length > (kind === 'code' ? 32768 : 2048) ||
      controls.test(value) || secret.test(value) || privateFile.test(value)) return false;
  if (kind === 'code') {
    for (const match of value.matchAll(/https?:\/\/[^\s<>"'\x60]+/giu)) {
      if (!publicLink(match[0])) return false;
    }
    return true;
  }
  if (value.trim() !== value || /[\r\n\t]/u.test(value)) return false;
  if (kind === 'file') return value.length <= 255 && value !== '.' && value !== '..' &&
    !/[\\/\p{C}]|[\w-]{40,}/u.test(value);
  return kind === 'link' ? publicLink(value) : kind === 'path' && filePath(value);
}

function identity(view) {
  const s = view?.session;
  if (!s?.chat || s.temporary || s.archived || s.stale || s.revision || s.state === 'finished' ||
      !Number.isSafeInteger(s.createdAt) || !sameRecipient(s, view.checked) ||
      !view.snapshot?.threadId || !['ready', 'busy', 'approval'].includes(view.snapshot.status)) return null;
  const last = view.snapshot.trace?.at(-1);
  return JSON.stringify([draftKeyFor(s), view.snapshot.threadId, last?.promptId, last?.answerId, last?.status]);
}

// Link only completed native turns to their exact, visible final replies.
// Never mine intermediate prose, command captions or raw tool output.
function visibleTurns(view, history) {
  if (!history && !identity(view)) return [];
  const { messages, trace } = view.snapshot;
  const index = new Map((messages || []).map(m => [m.id, m]));
  const answers = [];
  for (const turn of trace || []) {
    if (turn.status !== 'completed' || turn.handoff || turn.approval) continue;
    const prompt = index.get(turn.promptId), reply = index.get(turn.answerId);
    if (prompt?.role !== 'user' || !prompt.id || prompt.handoff || prompt.referenced) continue;
    if (turn.answerId && (reply?.role !== 'assistant' || !reply.id || !reply.text || reply.handoff ||
        reply.referenced || (reply.phase && reply.phase !== 'final_answer'))) continue;
    // An image or file may be the entire result. Use the prompt only as a
    // scroll anchor when there is no reply, never to extract references.
    const anchor = turn.answerId ? reply : prompt;
    const row = view.rendered?.get(anchor.id);
    if (!row?.isConnected || !row.matches('article.chat-message.' + anchor.role)) continue;
    if (history ? row.parentNode !== history : row.parentNode?.id !== 'chat-history') continue;
    const body = row.querySelector(':scope > .chat-message-body' + (turn.answerId ? '.markdown' : ''));
    if (body && body.dataset.source === anchor.text) answers.push({ body, turn, latest: turn === trace.at(-1) });
  }
  return answers.reverse();
}

export function finalAnswers(view) {
  return visibleTurns(view).filter(entry => entry.turn.answerId).map(entry => entry.body);
}

function inspect(node) {
  if (node.closest('del, blockquote, [hidden], [aria-hidden=true]')) return;
  if (node.matches('a.chat-link')) {
    const text = node.textContent.trim();
    return { kind: 'link', value: node.href, title: text.length < 180 && !controls.test(text) &&
      !secret.test(text) && !privateFile.test(text) && !text.includes('://') ? text : '' };
  }
  if (node.closest('a')) return;
  if (node.matches('code.chat-code-inline')) {
    return { kind: 'path', value: node.textContent, title: node.textContent.split('/').filter(Boolean).at(-1) };
  }
  if (node.matches('pre.chat-code > code')) {
    return { kind: 'code', value: node.textContent, title: node.parentElement.dataset.language || '' };
  }
}

const operations = {
  add: ['工具新增', 'Created by tool'], update: ['工具修改', 'Edited by tool'], write: ['工具写入', 'Written by tool'],
};

function* records({ turn, body }) {
  // Only the native success receipt is authoritative. Two identical basenames
  // do not imply that a full path in the answer is the same file.
  for (const file of turn.files || []) {
    if (file && Object.hasOwn(operations, file.kind) && eligible('file', file.name)) {
      yield { kind: 'file', value: file.name, operation: file.kind, node: body };
    }
  }
  if (turn.steps?.some(step => step.kind === 'generate' && step.status === 'completed')) {
    yield { kind: 'image', value: '', node: body };
  }
  if (!turn.answerId) return;
  for (const node of body.querySelectorAll('a.chat-link, code.chat-code-inline, pre.chat-code > code')) {
    const item = inspect(node);
    if (item && eligible(item.kind, item.value)) yield { ...item, node };
  }
}

export function collect(view) {
  return collectTurns(visibleTurns(view));
}

// Only the dialog host can supply these rows. Keep normal chat identity and
// finalAnswers strict, even if another consumer gets a history snapshot.
export function collectHistory(scope) {
  if (scope?.snapshot?.readOnly !== true || scope.signal?.aborted !== false || scope.history?.id !== 'legacy-history-messages') {
    return { items: [], clipped: false };
  }
  return collectTurns(visibleTurns(scope, scope.history));
}

function collectTurns(turns) {
  const items = [], seen = new Set();
  let size = 0;
  for (const entry of turns) {
    for (const item of records(entry)) {
      const native = item.node === entry.body;
      const key = JSON.stringify([item.kind, item.value, item.operation, native && entry.turn.promptId]);
      if (seen.has(key)) continue;
      if (items.length >= 60 || size + item.value.length > 160000) return { items, clipped: true };
      size += item.value.length;
      seen.add(key);
      items.push({ ...item, native, body: entry.body, promptId: entry.turn.promptId, latest: entry.latest });
    }
  }
  return { items, clipped: false };
}

function element(tag, cls, zh, en) {
  const el = document.createElement(tag);
  el.className = cls;
  if (tag === 'button') el.type = 'button';
  return zh ? ui(el, zh, '', en) : el;
}

function description(item) {
  const title = element('bdi', '');
  const line = element('small', '');
  if (item.kind === 'file') {
    title.textContent = item.value;
    const [zh, en] = operations[item.operation];
    ui(line, zh, '', en);
  } else if (item.kind === 'image') {
    ui(title, '已生成图片', '', 'Image generated');
    ui(line, '仅有生成记录', '', 'Activity record only');
  } else if (item.kind === 'code') {
    const lines = item.value.split('\n').length;
    ui(title, (item.title || '代码') + ' · ' + lines + ' 行',
      '', (item.title || 'Code') + ' · ' + lines + (lines === 1 ? ' line' : ' lines'));
  } else title.textContent = item.title || new URL(item.value).hostname;
  if (!item.native) line.textContent = item.value.trim().split('\n', 1)[0].slice(0, 160);
  const text = element('span', '');
  text.append(title, line);
  if (item.native) {
    const record = element('div', 'output-record');
    record.append(icon(item.kind === 'image' ? 'check' : 'file'), text);
    return record;
  }
  const details = element('details', 'output-description');
  const summary = element('summary', '');
  summary.append(icon({ path: 'file', code: 'codex', link: 'open' }[item.kind]), text, icon('down'));
  const full = element('pre', '');
  full.textContent = item.value;
  details.append(summary, full);
  return details;
}

function reveal(node, scroll) {
  cancelLatestJump(scroll);
  const top = node.getBoundingClientRect().top - scroll.getBoundingClientRect().top;
  scroll.scrollTop += top - Math.min(84, scroll.clientHeight / 4);
  scroll.focus({ preventScroll: true });
}

export function activate({ current, signal, onHistory }) {
  const style = element('link', '');
  style.rel = 'stylesheet';
  style.href = '/extensions/deliverables.css';
  document.head.append(style);
  const menu = document.getElementById('session-menu');
  const trigger = element('button', 'session-rename outputs-open');
  trigger.append(icon('file'), element('span', '', '产物', 'Artifacts'));
  trigger.setAttribute('aria-haspopup', 'dialog');
  document.getElementById('active-rename').before(trigger);
  const sync = () => { trigger.hidden = !menu.open || !identity(current()); };
  menu.addEventListener('toggle', sync, { signal });
  sync();
  let dialog, marked, timer;
  function clear() {
    clearTimeout(timer);
    marked?.classList.remove('output-located');
    marked = null;
  }
  trigger.onclick = () => {
    const view = current(), key = identity(view);
    if (!key) return sync();
    menu.open = false;
    show({
      history: document.getElementById('chat-history'), scroll: document.getElementById('chat-scroll'),
      read: () => {
        const next = current();
        return identity(next) === key ? collect(next) : null;
      },
      valid: () => identity(current()) === key,
    });
  };
  onHistory?.(scope => {
    // A located row can outlive the artifact panel, but never the snapshot.
    scope.signal.addEventListener('abort', clear, { once: true });
    show({
      history: scope.history, scroll: scope.scroll, lifetime: scope.signal,
      read: () => collectHistory(scope), valid: () => !scope.signal.aborted,
    });
  });
  function show({ history, scroll, lifetime, read, valid }) {
    const result = read();
    if (!result || !valid()) return;
    const { items, clipped } = result;
    const panel = dialog = element('dialog', 'session-dialog reply-outputs');
    panel.setAttribute('aria-labelledby', 'outputs-heading');
    const header = element('header', '');
    const heading = element('h2', '', '产物', 'Artifacts');
    heading.id = 'outputs-heading';
    const close = element('button', 'button subtle', '关闭', 'Close');
    close.onclick = () => panel.close();
    header.append(heading, close);
    const intro = element('p', '', '来自已完成的对话。答复中的引用不代表文件已写入。',
      'From completed turns. References in replies do not confirm a file was written.');
    const list = element('div', 'outputs-list');
    const status = element('p', 'outputs-status');
    status.role = 'status';
    if (!items.length) ui(status, '暂无可展示的产物。', '', 'No artifacts to show yet.');
    else if (clipped) ui(status, '仅显示最近的部分内容。', '', 'Only the most recent items are shown.');
    function fresh(item) {
      if (panel.open && read()?.items.some(found =>
          found.node === item.node && found.body === item.body && found.promptId === item.promptId &&
          found.kind === item.kind && found.value === item.value && found.operation === item.operation)) return true;
      panel.close();
      return false;
    }
    let section;
    for (const item of items) {
      const group = item.latest ? (item.native ? 'writes' : 'reply') : 'earlier';
      if (section !== group) {
        section = group;
        const [zh, en] = {
          writes: ['本轮生成与修改', 'This turn · Tool results'],
          reply: ['本轮答复', 'This turn · Reply'],
          earlier: ['更早的对话', 'Earlier turns'],
        }[group];
        list.append(element('h3', 'output-section', zh, en));
      }
      const row = element('div', 'output-row');
      const locate = element('button', 'button subtle output-locate', '定位', 'Show');
      const copy = element('button', 'button subtle output-copy', '复制', 'Copy');
      locate.onclick = () => {
        if (!fresh(item)) return;
        panel.close();
        clear();
        marked = item.kind === 'code' ? item.node.parentElement : item.node;
        if (item.native) {
          const steps = item.body.parentNode.querySelector(':scope > details.turn-details');
          if (steps) {
            steps.open = true;
            marked = steps.querySelector('summary');
          }
        }
        marked.classList.add('output-located');
        reveal(marked, scroll);
        timer = setTimeout(clear, 1800);
      };
      copy.onclick = async () => {
        if (!fresh(item)) return;
        try {
          await navigator.clipboard.writeText(item.value);
          ui(status, '已复制', '', 'Copied');
        } catch {
          const details = row.querySelector('details');
          if (details) details.open = true;
          else row.classList.add('output-selectable');
          ui(status, '请选中原文手动复制。', '', 'Select the text to copy it manually.');
        }
      };
      row.append(description(item), locate);
      if (item.value) row.append(copy);
      list.append(row);
    }
    panel.append(header, intro, list, status);
    // Reuse the enabled, local workspace viewer. No directory listing or
    // Git operation until the user deliberately opens it.
    const changes = !lifetime && menu.parentElement.querySelector(':scope > .workspace-changes');
    if (changes && !changes.hidden && !changes.disabled) {
      const footer = element('footer', 'output-workspace');
      const jump = element('button', 'button subtle', '查看工作区改动', 'View workspace changes');
      jump.append(icon('open'));
      jump.onclick = () => {
        panel.close();
        if (valid() && changes.isConnected && !changes.hidden) changes.click();
      };
      footer.append(jump, element('p', '', '可能包含其他会话或手动修改。', 'May include other sessions and manual edits.'));
      panel.append(footer);
    }
    document.body.append(panel);
    const observer = new MutationObserver(() => {
      if (!valid() || items.some(item => !item.node.isConnected)) panel.close();
    });
    observer.observe(history, { childList: true, subtree: true });
    if (!lifetime) {
      observer.observe(document.getElementById('chat-panel'), { attributes: true, attributeFilter: ['hidden'] });
      observer.observe(document.getElementById('active-workspace'), { attributes: true, attributeFilter: ['hidden'] });
    }
    function dismiss() {
      observer.disconnect();
      panel.close();
      panel.remove();
    }
    lifetime?.addEventListener('abort', dismiss, { once: true });
    panel.onclose = () => {
      lifetime?.removeEventListener('abort', dismiss);
      observer.disconnect();
      panel.remove();
      if (dialog === panel) dialog = null;
    };
    panel.showModal();
  }
  signal.addEventListener('abort', () => {
    clear();
    dialog?.close();
    style.remove();
    trigger.remove();
  }, { once: true });
}
