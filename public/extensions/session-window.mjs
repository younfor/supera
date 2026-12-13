import { icon } from '../controls.mjs';
import { ui } from '../i18n.mjs';

export const apiVersion = 1;
const uuid = /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i;
const tags = new Set('p h1 h2 h3 h4 h5 h6 pre code em strong del blockquote ul ol li table thead tbody tr th td'.split(' '));
const maxBytes = 256 * 1024;

// Bind refresh to the native thread, even if the terminal ID is recycled.
// This identity never leaves the main page.
function identity(view) {
  const { session: s, checked, snapshot } = view || {};
  if (!s?.chat || s.temporary || s.archived || s.stale || s.revision || s.state === 'finished' ||
      !['codex', 'claude'].includes(s.harness) || !Number.isSafeInteger(s.createdAt) ||
      !/^t[0-9a-z]{1,24}$/.test(s.id) || !s.cwd?.startsWith('/') ||
      ['id', 'cwd', 'createdAt', 'harness', 'revision', 'updatedAt', 'state'].some(k => checked?.[k] !== s[k]) ||
      !['ready', 'busy'].includes(snapshot?.status) || !Array.isArray(snapshot.trace) ||
      !Array.isArray(snapshot.messages) || !uuid.test(snapshot.threadId)) return;
  return JSON.stringify([s.id, s.createdAt, s.cwd, s.harness, snapshot.threadId]);
}

function displayed(view, message) {
  const row = view.rendered?.get(message.id);
  if (!row?.isConnected || row.parentNode?.id !== 'chat-history' || row.hidden) return;
  const body = row.querySelector(':scope > .chat-message-body');
  if (body?.dataset.source === message.text && !body.querySelector('.relay-card')) return body;
}

// Only structural Markdown tags and visible text. No HTML, URLs, hidden
// details, file references, event handlers or attachment metadata cross over.
function tokens(body) {
  const out = [];
  function walk(node, depth) {
    if (depth > 24 || out.length >= 4096) return false;
    if (node.nodeType === Node.TEXT_NODE) { out.push(' ' + node.data); return true; }
    if (node.nodeType !== Node.ELEMENT_NODE || node.hidden || node.matches('button, input, script, style, [aria-hidden=true]')) return true;
    const tag = node.localName;
    if (tag === 'br' || tag === 'hr') { out.push(tag); return true; }
    if (tags.has(tag)) out.push(tag);
    for (const child of node.childNodes) if (!walk(child, depth + 1)) return false;
    if (tags.has(tag)) out.push('/' + tag);
    return true;
  }
  if (walk(body, 0) && out.length <= 4096 && out.some(t => t.startsWith(' ') && t.trim())) return out;
}

function* completed(view) {
  const { trace, messages } = view.snapshot;
  const index = new Map(messages.map(m => [m.id, m]));
  for (let i = trace.length - 1; i >= 0; i--) {
    const turn = trace[i];
    if (turn.status !== 'completed' || turn.handoff || turn.approval) continue;
    const question = index.get(turn.promptId), answer = index.get(turn.answerId);
    if (question?.role !== 'user' || answer?.role !== 'assistant' || answer.phase === 'commentary' ||
        question.referenced || question.handoff || answer.handoff || !answer.text?.trim() ||
        !question.text?.trim() || /^(?:<hc[ >]|\[SuperA · |\[图片 ×)/u.test(question.text)) continue;
    const body = displayed(view, answer);
    if (body && displayed(view, question)) yield { question, answer, body };
  }
}

function snapshot(view) {
  const entries = [];
  let budget = maxBytes - 2048;
  const encoder = new TextEncoder();
  for (const { question, answer, body } of completed(view)) {
    if (entries.length >= 8 || question.text.length + answer.text.length > budget) break;
    const content = tokens(body);
    if (!content) break;
    const entry = { question: question.text, content };
    budget -= encoder.encode(JSON.stringify(entry)).length + 1;
    if (budget < 0) break;
    entries.push(entry);
  }
  if (!entries.length) return null;
  const title = String(view.session.title || '').slice(0, 160).replace(/\p{C}/gu, '');
  return JSON.stringify({ title, entries });
}

export function activate({ current, signal }) {
  const menu = document.getElementById('session-menu');
  const button = document.createElement('button');
  button.type = 'button';
  button.id = 'session-window-open';
  button.className = 'session-rename';
  button.hidden = true;
  button.append(icon('open'), ui(document.createElement('span'), '在独立窗口阅读', '', 'Open in Reader'));
  ui(button, '只读查看最近的完整问答', 'title', 'Read recent completed replies in a separate window');
  document.getElementById('active-rename').before(button);

  let offered, opened;
  function update() {
    const view = menu.open && current();
    offered = identity(view);
    button.hidden = !offered || completed(view).next().done;
  }
  menu.addEventListener('toggle', update, { signal });
  if (menu.open) update();
  button.addEventListener('click', event => {
    if (!event.isTrusted || !offered || button.hidden || offered !== identity(current())) {
      event.preventDefault();
      update();
      return;
    }
    opened = { identity: offered, key: crypto.randomUUID() };
    button.dataset.readKey = opened.key;
    menu.open = false;
    menu.querySelector('summary')?.focus();
  }, { signal });
  // The isolated native bridge consumes the one visible click. The native
  // refresh action can only read the same still-selected, verified thread.
  button.readSnapshot = key => {
    if (signal.aborted || !opened || key !== opened.key) return null;
    const view = current();
    return opened.identity === identity(view) ? snapshot(view) : null;
  };
  signal.addEventListener('abort', () => {
    delete button.readSnapshot;
    button.remove();
    document.dispatchEvent(new Event('supera:session-window-off'));
  }, { once: true });
}
