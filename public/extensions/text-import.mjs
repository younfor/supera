import { ui } from '../i18n.mjs';
import { safeReferenceText } from './context-excerpt.mjs';

export const apiVersion = 1;
const maxBytes = 8000;
const privateName = /(?:^|[._ -])(?:id_(?:rsa|dsa|ed25519|ecdsa)|key|env|auth|credentials?|private|passwd|secrets?|tokens?|ssh|config|cookies?)(?:[._ -]|$)|助记词|证书|敏感/iu;
const location = /[\\/]|www\.|\b[a-z0-9-]+\.(?:com|org|net|io|app|dev|cn|ai)\b|(?:https?|mailto|file|data|javascript):|\.(?:env|ssh|pem)\b/iu;
const terminal = /^[ \t]*(?:[$❯›%]\s|PS\s.*>|(?:bash|sudo|zsh|sh|curl|wget|ssh|export|powershell|cmd)\s)|-----BEGIN|助记词|(?:^|\s)(?:PASSWD|ACCESS_KEY|AUTH|PASSWORD|PIN)\s*[:=]/imu;

// Bound bytes before decoding. Do not read hidden files, directories, config
// files or anything that needs a fallback encoding. Never include filenames.
export async function readTextFile(file) {
  if (!file || !Number.isSafeInteger(file.size) || file.size < 1 || file.size > maxBytes ||
      !['', 'text/plain', 'text/markdown', 'text/x-markdown'].includes(file.type) || file.webkitRelativePath ||
      !/^[\p{L}\p{N}][\p{L}\p{N} _()-]{0,119}\.(?:txt|md)$/iu.test(file.name) ||
      privateName.test(file.name) || !safeReferenceText(file.name)) return;
  const bytes = await file.arrayBuffer();
  if (bytes.byteLength !== file.size) return;
  return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
}

// One plain-text quotation, with every line shown before insertion. Keep the
// existing draft (including its selection) intact and append only on approval.
export function textExcerpt(text) {
  if (!safeReferenceText(text) || /[\ud800-\udfff\ufeff\ufffd]/u.test(text) ||
      new TextEncoder().encode(text).length > maxBytes || location.test(text) || terminal.test(text)) return;
  return text.replace(/\r\n?|[\u2028\u2029]/g, '\n').split('\n').map(line => '> ' + line).join('\n');
}

function node(tag, className, zh, en) {
  const el = document.createElement(tag);
  el.className = className;
  if (tag === 'button') el.type = 'button';
  return zh ? ui(el, zh, '', en) : el;
}

function selectionAllowed(event, recipient) {
  const selection = document.getSelection();
  // Dragging selected text starts on a text node in Chromium.
  const target = event.target.nodeType === Node.TEXT_NODE ? event.target.parentElement : event.target;
  const body = target?.closest?.('.chat-message-body.markdown');
  if (!body || selection?.rangeCount !== 1 || selection.isCollapsed ||
      !body.contains(selection.anchorNode) || !body.contains(selection.focusNode) ||
      body.closest('.thinking-summary, .live-content, [data-temporary]') ||
      target.closest('a, pre, code, .code-tools')) return false;
  const range = selection.getRangeAt(0);
  for (const link of body.querySelectorAll('a, pre, code')) if (range.intersectsNode(link)) return false;
  if (body.closest('#chat-history')) return true;
  const turn = body.closest('.hub-turn');
  return Boolean(recipient?.id && !recipient.temporary && turn?.dataset.key?.startsWith(recipient.id + '/'));
}

export function activate({ signal, currentEditor, draftState }) {
  const form = document.getElementById('route-form');
  const input = document.getElementById('route-draft');
  const style = node('link', '');
  style.rel = 'stylesheet';
  style.href = '/extensions/text-import.css';
  document.head.append(style);
  const note = node('p', 'text-import-note');
  note.setAttribute('role', 'status');
  note.hidden = true;
  input.before(note);
  let timer, dialog, source, revision = 0;
  const unmark = () => form.classList.remove('text-import-drop');
  function reset() {
    revision++;
    clearTimeout(timer);
    if (!note.hidden) note.hidden = true;
    dialog?.remove();
    dialog = null;
    unmark();
  }
  function notice(zh, en) {
    ui(note, zh, '', en);
    note.hidden = false;
    timer = setTimeout(() => { note.hidden = true; }, 4500);
  }
  function editor() {
    if (signal.aborted || input.disabled || input.readOnly || draftState.temporary() ||
        !input.getClientRects().length || form.querySelector('.reference-chip:not([hidden])')) return null;
    return currentEditor();
  }
  async function preview(data, recipient) {
    const ticket = revision;
    const draft = input.value;
    const current = () => ticket === revision && input.value === draft && recipient === editor();
    let quote;
    try {
      if (data.types.includes('Files')) {
        if (data.files.length === 1) quote = textExcerpt(await readTextFile(data.files[0]));
      } else if (data.types.includes('text/plain') && !data.types.includes('text/uri-list')) {
        quote = textExcerpt(data.getData('text/plain'));
      }
    } catch { /* An inaccessible or malformed file must never be partially inserted. */ }
    if (!current() || document.querySelector('dialog[open]')) return;
    if (!quote) return notice('仅支持不含敏感信息、链接或路径的选文，或 8 KB 以内的 UTF-8 文本文件（.txt、.md）。',
      'Use plain text or a UTF-8 .txt or .md file up to 8 KB, without sensitive data, links or paths.');
    const addition = (draft ? '\n\n' : '') + quote + '\n\n';
    if (draft.length + addition.length > input.maxLength) {
      return notice('草稿和摘录合计过长，请先缩短。', 'Shorten your draft or excerpt first.');
    }
    dialog = node('dialog', 'session-dialog text-import-dialog');
    const heading = node('h2', '', '预览文字摘录', 'Preview text excerpt');
    heading.id = 'text-import-title';
    dialog.setAttribute('aria-labelledby', heading.id);
    const block = node('pre', '');
    block.textContent = quote;
    block.tabIndex = 0;
    const info = node('p', '', '插入后仍可编辑。发送时，摘录将随草稿一起发出，也可能用于自动路由。',
      'You can edit this excerpt before sending. It goes with your message and may be used for automatic routing.');
    const actions = node('div', 'dialog-actions');
    const cancel = node('button', 'button subtle', '取消', 'Cancel');
    const insert = node('button', 'button primary', '插入草稿', 'Insert into draft');
    actions.append(cancel, insert);
    dialog.append(heading, block, info, actions);
    dialog.oncancel = cancel.onclick = reset;
    insert.onclick = () => {
      if (!current() || block.textContent !== quote) return reset();
      reset();
      input.setRangeText(addition, draft.length, draft.length, 'end');
      input.dispatchEvent(new Event('input', { bubbles: true }));
      input.focus({ preventScroll: true });
    };
    document.body.append(dialog);
    dialog.showModal();
    cancel.focus();
  }

  // Intercept on capture, before the optional image drop handler. Never
  // handle a reference drag, and leave image-only drops to that handler.
  function drag(event) {
    const data = event.dataTransfer;
    if (!data || !form.contains(event.target) || data.types.includes('application/x-supera-reference')) return;
    const files = data.types.includes('Files');
    if (!files && !data.types.includes('text/plain') && !data.types.includes('text/uri-list')) return;
    event.preventDefault();
    if (files) {
      const items = event.type === 'drop' ? [...data.files] : [...data.items].filter(i => i.kind === 'file');
      if (items.length && items.every(i => i.type.startsWith('image/'))) return;
    }
    event.stopPropagation();
    const recipient = editor();
    const accepts = recipient && (!source || source.allowed && source.editor === recipient) &&
      !document.querySelector('dialog[open]');
    if (event.type !== 'drop') {
      data.dropEffect = accepts ? 'copy' : 'none';
      form.classList.toggle('text-import-drop', Boolean(accepts));
      return;
    }
    reset();
    if (!event.isTrusted || !accepts) return;
    void preview(data, recipient);
  }
  const capture = { capture: true, signal };
  document.addEventListener('dragstart', event => {
    source = { editor: editor(), allowed: selectionAllowed(event, draftState.recipient()) };
  }, capture);
  for (const name of ['dragenter', 'dragover', 'drop']) document.addEventListener(name, drag, capture);
  form.addEventListener('dragleave', event => { if (!form.contains(event.relatedTarget)) unmark(); }, { signal });
  for (const name of ['dragend', 'blur']) window.addEventListener(name, () => { source = null; unmark(); }, { signal });
  for (const name of ['input', 'draft-context', 'compositionstart']) input.addEventListener(name, reset, { signal });
  document.addEventListener('visibilitychange', () => { if (document.hidden) reset(); }, { signal });
  signal.addEventListener('abort', () => { reset(); note.remove(); style.remove(); }, { once: true });
}
