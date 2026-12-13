import { ui } from '../i18n.mjs';
import { canReference, crossTask, referenceBlock, validateReference } from './context-excerpt.mjs';
import { referenceDrag } from './reference-drag.mjs';

export const apiVersion = 1;

function node(tag, className = '', zh, en) {
  const el = document.createElement(tag);
  el.className = className;
  if (tag === 'button') el.type = 'button';
  return zh ? ui(el, zh, '', en) : el;
}

// At most one excerpt is sent. The picker only uses already rendered turns.
// The native receiver must be idle, in the same workspace and on the same thread.
export function choices(rows, picked, pinned, now = Date.now(), cache, fromSession) {
  if (pinned?.temporary) return [];
  const receivers = new Map();
  for (const { session, snapshot } of rows) {
    if (session.chat && session.cwd && !session.temporary && !session.archived && session.state !== 'finished' && session.harness === 'codex' &&
        !session.revision && snapshot?.status === 'ready' && snapshot.threadId &&
        (!pinned || session.id === pinned.id)) receivers.set(session.id, { session, threadId: snapshot.threadId });
  }
  const pairs = [];
  for (const row of rows.slice().reverse()) {
    if (fromSession && fromSession !== row.session.id) continue;
    if (picked && row.key !== picked.key) continue;
    const excerpt = canReference(row, now, cache);
    if (!excerpt || !row.snapshot?.threadId || !['ready', 'busy'].includes(row.snapshot.status) ||
        (picked && (picked.source !== row.session.id || picked.created !== row.session.createdAt || picked.turnId !== row.id ||
        picked.startedAt !== row.startedAt || picked.sourceThreadId !== row.snapshot.threadId ||
        picked.question !== excerpt.question || picked.answer !== excerpt.answer))) continue;
    const targets = [...receivers.values()].filter(t => t.session.cwd === row.session.cwd &&
      t.session.id !== row.session.id && row.snapshot.threadId !== t.threadId);
    if (targets.length) pairs.push({ source: row, excerpt, targets });
    if (pairs.length && (fromSession || picked || pairs.length === 8)) break;
  }
  return pairs;
}

function identity(row, excerpt) {
  return { key: row.key, source: row.session.id, created: row.session.createdAt, turnId: row.id,
    sourceThreadId: row.sourceThreadId || row.snapshot.threadId, startedAt: row.startedAt, ...excerpt };
}

export function activate({ signal, register, referenceRows }) {
  const css = node('link');
  css.rel = 'stylesheet';
  css.href = '/extensions/shared-context.css';
  document.head.append(css);
  const input = document.getElementById('route-draft');
  const chip = node('div', 'reference-chip');
  const toggle = node('button', 'reference-expand');
  const label = node('span', 'reference-label');
  const question = node('span', 'reference-question');
  const excerptText = node('pre', 'reference-text');
  excerptText.id = 'reference-text';
  toggle.setAttribute('aria-controls', excerptText.id);
  ui(toggle, '预览将附在消息后的文字', 'title', 'Preview the exact text appended to your message');
  toggle.append(label, question);
  const remove = node('button', 'button subtle reference-remove', '移除', 'Remove');
  ui(remove, '移除引用', 'aria-label', 'Remove reference');
  chip.append(toggle, remove, excerptText);
  chip.hidden = true;
  document.getElementById('hub-reply').after(chip);
  const cache = new WeakMap();
  const buttons = new WeakMap();
  let picked, dismiss;
  const endDrag = referenceRows && referenceDrag({
    input, signal, clear,
    hint: node('span', 'reference-drop-hint', '松开以预览引用', 'Drop to preview reference'),
    resolve(button, sessionId) {
      const source = button && buttons.get(button);
      if (button ? !source : !sessionId) return;
      const pair = choices(referenceRows(), source, null, Date.now(), cache, button ? undefined : sessionId)[0];
      if (pair) return identity(pair.source, pair.excerpt);
    },
    pick(choice) {
      const pair = choices(referenceRows(), choice, null, Date.now(), cache)[0];
      if (pair) select(choice, pair.source.session.title);
    },
  });
  function expand(open) {
    toggle.setAttribute('aria-expanded', String(open));
    excerptText.hidden = !open;
  }
  toggle.onclick = () => expand(excerptText.hidden);
  function select(choice, title) {
    if (signal.aborted || dismiss || input.closest?.('[data-temporary]')) return;
    picked = choice;
    ui(label, '引用 · ' + title, '', 'Reference · ' + title);
    question.textContent = picked.question;
    ui(excerptText, referenceBlock({ ...picked, language: 'zh-CN' }), '', referenceBlock({ ...picked, language: 'en' }));
    chip.hidden = false;
    expand(true);
    input.focus({ preventScroll: true });
  }
  function clear() {
    endDrag?.();
    dismiss?.(false);
    picked = null;
    ui(label, '');
    ui(excerptText, '');
    question.textContent = '';
    chip.hidden = true;
  }
  remove.onclick = () => { clear(); input.focus({ preventScroll: true }); };
  signal.addEventListener('abort', () => { clear(); chip.remove(); css.remove(); }, { once: true });

  function attach(row, actions) {
    const excerpt = canReference(row, Date.now(), cache);
    if (!excerpt) return;
    const button = node('button', 'hub-ask reference-pick', '引用', 'Reference');
    const choice = identity(row, excerpt);
    buttons.set(button, choice);
    button.draggable = Boolean(referenceRows);
    ui(button, '点击或拖到输入框，预览这段问答', 'title', 'Click or drag into the composer to preview this exchange');
    button.onclick = () => select(choice, row.session.title);
    actions.append(button);
  }

  function review({ text, imageCount = 0, target, inbox }) {
    if (target?.temporary || input.closest?.('[data-temporary]')) {
      const blocked = Boolean(picked);
      clear();
      return blocked ? false : null;
    }
    if (!picked && !crossTask(text)) return null;
    if (dismiss) return false;
    const rows = inbox.references();
    const entries = choices(rows, picked, target, Date.now(), cache);
    const names = new Map();
    for (const { session } of rows) {
      if (!names.has(session.title)) names.set(session.title, new Set());
      names.get(session.title).add(session.id);
    }
    const titleOf = session => names.get(session.title)?.size > 1 ? session.id + ' · ' + session.title : session.title;
    const currentId = inbox.context();
    const language = document.documentElement.lang === 'en' ? 'en' : 'zh-CN';
    const dialog = node('dialog', 'session-dialog reference-dialog');
    const title = node('h2', '', '引用其他任务', 'Reference another task');
    title.id = 'reference-heading';
    dialog.setAttribute('aria-labelledby', title.id);
    const source = node('select'), receiver = node('select');
    const preview = node('blockquote');
    const folder = node('p', 'reference-folder');
    const hint = node('p', 'archive-description');
    const cancel = node('button', 'button subtle', '取消', 'Cancel');
    const plain = imageCount
      ? node('button', 'button subtle', '不附引用', 'Without excerpt')
      : node('button', 'button subtle', '仅发原文', 'Send as is');
    ui(plain, target ? '按原选择发给 ' + titleOf(target) : '保留自动路由', 'title',
      target ? 'Send to the original recipient · ' + titleOf(target) : 'Keep automatic routing');
    const send = node('button', 'button primary', '引用并发送', 'Include & send');
    const actions = node('div', 'dialog-actions');
    actions.append(cancel, plain, send);
    function field(zh, en, select) {
      const field = node('label');
      field.append(node('span', '', zh, en), select);
      return field;
    }
    const original = node('p', 'reference-message');
    original.textContent = text;
    dialog.append(title, original);
    if (imageCount) dialog.append(node('p', 'reference-images', '随消息发送 ' + imageCount + ' 张图片',
      imageCount === 1 ? '1 image will be sent with your message' : imageCount + ' images will be sent with your message'));
    if (entries.length) {
      dialog.append(field('引用来源', 'From', source), preview, field('发送至', 'Send to', receiver), folder);
      source.disabled = entries.length === 1;
      for (const { source: row, excerpt } of entries) {
        source.add(new Option(titleOf(row.session) + (source.disabled ? '' : ' · ' + excerpt.question), row.key));
      }
      if (!picked) {
        const index = entries.findIndex(entry => entry.targets.some(t => t.session.id === currentId));
        if (index >= 0) source.selectedIndex = index;
      }
    }
    dialog.append(hint, actions);
    function selection() {
      const entry = entries[source.selectedIndex];
      const recipient = entry?.targets[receiver.selectedIndex];
      if (!recipient) return;
      const { source: row, excerpt } = entry;
      const reference = { ...excerpt, source: row.session.id, created: row.session.createdAt, startedAt: row.startedAt,
        sourceThreadId: row.snapshot.threadId, turnId: row.id,
        target: recipient.session.id, targetCreated: recipient.session.createdAt, threadId: recipient.threadId,
        language };
      return { target: recipient.session, reference, row };
    }
    function refresh() {
      const current = selection();
      send.disabled = !current || !validateReference(current.reference, current.row.session, current.target, text);
      if (imageCount && !text.trim()) {
        ui(hint, '附带引用时请补充文字说明，也可以不附引用直接发送图片。', '',
          'Add a message to include this excerpt, or send the images without it.');
      } else if (send.disabled) {
        ui(hint, '没有可引用的问答。请检查来源、工作目录和目标会话，或只发送原文。', '',
          'No eligible exchange. Check the source, folder and receiving conversation, or send without a reference.');
      } else ui(hint, '引用后，原文和这段摘录会一起发给所选会话的模型，保存在该会话的原生记录中。', '',
        'If included, this excerpt goes to the selected conversation’s model with your message and stays in its native history.');
    }
    source.onchange = () => {
      const entry = entries[source.selectedIndex];
      receiver.replaceChildren();
      if (entry) {
        receiver.disabled = entry.targets.length === 1;
        for (const { session } of entry.targets) {
          receiver.add(new Option(titleOf(session) + ' · Codex', session.id));
        }
        folder.textContent = entry.source.session.cwd;
        if (entry.targets.some(t => t.session.id === currentId)) receiver.value = currentId;
        preview.textContent = referenceBlock(selection().reference);
      }
      refresh();
    };
    receiver.onchange = refresh;
    source.onchange();
    document.body.append(dialog);
    return new Promise(resolve => {
      dismiss = result => {
        dismiss = null;
        dialog.remove();
        if (result) clear();
        resolve(result);
      };
      dialog.oncancel = event => { event.preventDefault(); dismiss(false); };
      cancel.onclick = () => dismiss(false);
      // The receiver dropdown belongs only to the excerpt. Opting out must
      // retain the original pinned reply or the user's automatic routing.
      plain.onclick = () => dismiss({});
      send.onclick = () => {
        const current = selection();
        if (!current) return;
        const { target, reference, row } = current;
        const fresh = choices(inbox.references(), { key: row.key, ...reference }, target, Date.now(), cache)[0];
        if (!fresh || fresh.targets[0].threadId !== reference.threadId || preview.textContent !== referenceBlock(reference) ||
            !validateReference(reference, fresh.source.session, fresh.targets[0].session, text)) {
          send.disabled = true;
          ui(hint, '会话已变化，引用未发送。请重新选择。', '', 'The conversation changed. Choose the reference again.');
          return;
        }
        dismiss({ target, reference });
      };
      dialog.showModal();
      cancel.focus();
    });
  }
  register({ attach, clear, review });
}
