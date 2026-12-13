import { icon } from '../controls.mjs';
import { ui } from '../i18n.mjs';
import { canReference, safeReferenceText } from './context-excerpt.mjs';

export const apiVersion = 1;
const tools = { codex: 'Codex', claude: 'Claude Code' };
const thread = /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i;
const unsafe = /[\p{C}\u2028\u2029\ufffc\ufffd]/u;

function eligible(s) {
  return s?.chat && !s.archived && !s.temporary && !s.revision && ['idle', 'done'].includes(s.state) &&
    Object.hasOwn(tools, s.harness) && typeof s.id === 'string' && /^t[0-9a-z]{1,24}$/.test(s.id) &&
    s.title && !unsafe.test(s.title) && s.cwd?.startsWith('/') && !unsafe.test(s.cwd) &&
    Number.isSafeInteger(s.createdAt) && Number.isSafeInteger(s.updatedAt);
}

function identity({ id, title, cwd, harness, createdAt, updatedAt, threadId }) {
  return { id, title, cwd, harness, createdAt, updatedAt, threadId };
}

export function messageSource({ session, snapshot } = {}, now = Date.now()) {
  const turn = snapshot?.trace?.at(-1), reply = snapshot?.messages?.at(-1);
  if (!eligible(session) || snapshot?.status !== 'ready' || !thread.test(snapshot.threadId) ||
      turn?.status !== 'completed' || !Number.isSafeInteger(turn.startedAt) || now < turn.startedAt ||
      now - turn.startedAt > 30 * 60_000 || reply?.role !== 'assistant' || !reply.id ||
      turn.answerId !== reply.id || !reply.text?.trim()) return;
  const messages = snapshot.messages.slice(-2);
  const quote = messages[0].id === turn.promptId && canReference({ ...turn, session, messages }, now) &&
    reply.text.length <= 2400 && !unsafe.test(reply.text.replace(/\r?\n/g, ' ')) &&
    !/^[\/!⁄∕]/u.test(reply.text.normalize('NFKC').trimStart());
  return {
    origin: { ...identity(session), threadId: snapshot.threadId, answerId: reply.id, startedAt: turn.startedAt },
    answer: quote ? reply.text : null,
  };
}

export function recipients(source, sessions) {
  return sessions.filter(s => eligible(s) && s.cwd === source.cwd && s.id !== source.id &&
    (s.harness !== 'claude' || s.state === 'idle') &&
    (s.threadId === undefined || (thread.test(s.threadId) && s.threadId.toLowerCase() !== source.threadId.toLowerCase())))
    .map(identity);
}

function node(tag, cls, zh, en) {
  const el = document.createElement(tag);
  el.className = cls;
  if (tag === 'button') el.type = 'button';
  return zh ? ui(el, zh, '', en) : el;
}

function person(s) {
  const row = node('span', 'session-message-person');
  const title = node('bdi', ''), label = node('small', '');
  title.textContent = title.title = s.title;
  label.textContent = tools[s.harness] + ' · ' + s.id;
  row.append(icon(s.harness), title, label);
  return row;
}

function compose({ origin, answer }, { host, invoke, signal }) {
  const controller = new AbortController();
  const pending = AbortSignal.any([signal, controller.signal]);
  const dialog = node('dialog', 'session-dialog session-message');
  const title = node('h2', '', '发给其他会话', 'Send to another session');
  title.id = 'session-message-title';
  dialog.setAttribute('aria-labelledby', title.id);
  const from = node('div', 'session-message-from');
  from.append(node('span', '', '来自', 'From'), person(origin));
  const folder = node('small', 'session-message-folder');
  folder.append(icon('folder'), origin.cwd);
  const list = node('div', 'session-message-list');
  const draft = node('input', 'session-message-draft');
  draft.maxLength = 1200;
  ui(draft, '想让对方做什么？', 'placeholder', 'What should this session do?');
  ui(draft, '独立消息', 'aria-label', 'New message');
  draft.autocomplete = 'off';
  const attach = node('label', 'session-message-attach');
  const quote = node('input', '');
  quote.type = 'checkbox';
  quote.disabled = !answer;
  attach.append(quote, answer ? node('span', '', '附上这条答复', 'Include this reply')
    : node('span', '', '这条答复不适合引用，可以单独发消息', 'This reply can’t be included. Send a new message instead.'));
  const editor = node('div', 'session-message-editor');
  editor.append(node('span', '', '发送至', 'To'), list, draft, attach);
  const to = node('div', 'session-message-from');
  const preview = node('pre', '');
  const note = node('p', '');
  note.role = 'status';
  const actions = node('div', 'dialog-actions');
  const cancel = node('button', 'button subtle', '取消', 'Cancel');
  const review = node('button', 'button primary', '预览消息', 'Preview');
  const back = node('button', 'button subtle', '返回编辑', 'Edit');
  const send = node('button', 'button primary', '确认发送', 'Send');
  actions.append(cancel, back, review, send);
  dialog.append(title, from, folder, editor, to, preview, note, actions);
  document.body.append(dialog);
  let target, payload, sending = false;
  const choices = () => recipients(origin, host.choices());
  function current() {
    const latest = messageSource(host.current() || {});
    return latest && latest.answer === answer && JSON.stringify(latest.origin) === JSON.stringify(origin) &&
      choices().some(item => JSON.stringify(item) === JSON.stringify(target));
  }
  const targets = choices();
  for (const item of targets) {
    const label = node('label', '');
    const pick = node('input', '');
    pick.type = 'radio';
    pick.name = 'session-message-target';
    pick.value = item.id;
    pick.onchange = () => { target = item; update(); draft.focus(); };
    label.append(person(item), pick);
    list.append(label);
  }
  function update() {
    const text = draft.value;
    const valid = safeReferenceText(text) && !unsafe.test(text) && !/^[\/!⁄∕]/u.test(text.normalize('NFKC').trimStart());
    review.disabled = !target || !valid;
    if (text.trim() && !valid) ui(note, '请使用不含命令或敏感信息的普通短句。', '', 'Use plain text without commands or sensitive details.');
    else if (targets.length) ui(note, '仅显示同目录的空闲会话。发送后，对方将开始处理。', '',
      'Only idle sessions in this folder are listed. Sending starts a new turn.');
    else ui(note, '此目录没有其他可接收消息的空闲会话。', '', 'No other idle session in this folder can receive messages.');
  }
  function edit() {
    payload = null;
    to.hidden = preview.hidden = back.hidden = send.hidden = true;
    review.hidden = editor.hidden = !targets.length;
    if (!targets.length) ui(cancel, '关闭', '', 'Close');
    update();
  }
  function changed() {
    edit();
    ui(note, '未发送。请检查两个会话是否空闲、内容是否已变化。', '',
      'Not sent. Check that both sessions are idle and unchanged.');
  }
  draft.oninput = update;
  draft.onpaste = event => {
    if (unsafe.test(event.clipboardData?.getData('text/plain') || '')) {
      event.preventDefault();
      ui(note, '请粘贴单行纯文本。', '', 'Paste one line of plain text.');
    }
  };
  review.onclick = async () => {
    if (review.disabled || !current()) return changed();
    review.disabled = true;
    editor.inert = true;
    ui(note, '核对会话中…', '', 'Checking sessions…');
    const request = { source: origin, target, note: draft.value, language: document.documentElement.lang,
      ...(quote.checked && answer && { answer }) };
    try {
      const result = await invoke(origin, { ...request, action: 'preview' }, pending);
      if (pending.aborted) return;
      if (!result.ticket || !result.text || !current()) return changed();
      payload = { ...request, action: 'send', ticket: result.ticket };
      preview.textContent = result.text;
      to.replaceChildren(node('span', '', '发给', 'To'), person(target));
      editor.hidden = review.hidden = true;
      to.hidden = preview.hidden = send.hidden = back.hidden = false;
      ui(note, '以上为将发送的全部文字。预览 1 分钟内有效。', '', 'This is the complete message. The preview expires in one minute.');
      back.focus();
    } catch { if (!pending.aborted) changed(); }
    finally { editor.inert = false; }
  };
  back.onclick = () => { edit(); draft.focus(); };
  send.onclick = async event => {
    if (!event.isTrusted || event.detail > 1 || !payload || sending || pending.aborted) return;
    if (!current()) return changed();
    sending = true;
    cancel.disabled = send.disabled = back.disabled = true;
    ui(note, '正在发送…', '', 'Sending…');
    let delivered;
    try {
      delivered = (await invoke(origin, payload, pending)).delivery;
    } catch (error) { delivered = error.delivery; }
    finally { sending = false; cancel.disabled = back.disabled = send.disabled = false; }
    if (pending.aborted) return;
    if (delivered === 'not_sent') return changed();
    payload = null;
    back.hidden = send.hidden = true;
    ui(cancel, '关闭', '', 'Close');
    cancel.focus();
    if (delivered === 'sent') {
      ui(note, '已发送。你可以留在当前会话。', '', 'Sent. You can stay in this session.');
      void host.refresh();
    } else ui(note, '尚未确认送达，请先查看目标会话，避免重复发送。', '',
      'Delivery is uncertain. Check the other session before sending again.');
  };
  cancel.onclick = () => dialog.close();
  dialog.oncancel = event => { if (sending) event.preventDefault(); };
  dialog.onclose = () => { controller.abort(); dialog.remove(); };
  edit();
  dialog.showModal();
  return dialog;
}

export function activate(context) {
  const { host, signal, register } = context;
  const style = node('link', '');
  style.rel = 'stylesheet';
  style.href = '/extensions/session-message.css';
  document.head.append(style);
  const button = node('button', 'button subtle session-message-open');
  button.append(icon('follow'), node('span', '', '发给…', 'Forward…'));
  ui(button, '发给其他会话', 'aria-label', 'Send to another session');
  let dialog;
  button.onclick = () => {
    if (signal.aborted || dialog?.open) return;
    const source = messageSource(host.current() || {});
    if (!source) {
      ui(button.lastElementChild, '答复已过期', '', 'Reply expired');
      button.disabled = true;
      return;
    }
    const opened = dialog = compose(source, context);
    opened.addEventListener('close', () => { if (dialog === opened) dialog = null; }, { once: true });
  };
  register(view => {
    const source = view?.verified && messageSource(host.current() || {});
    const actions = source && view.messages.get(source.origin.answerId)?.querySelector('.message-actions');
    if (!actions) button.remove();
    else if (button.parentNode !== actions) {
      if (button.disabled) ui(button.lastElementChild, '发给…', '', 'Forward…');
      button.disabled = false;
      actions.append(button);
    }
  });
  signal.addEventListener('abort', () => { button.remove(); dialog?.close(); style.remove(); }, { once: true });
}
