import { ui } from '../i18n.mjs';

export const apiVersion = 1;

// One native write may have succeeded even though its receipt was lost.
// Only ambiguous writes enter this small page-local list. Keep no image
// contents, credentials, routing tokens or callbacks into a terminal.
export function uncertainWrites() {
  const recent = [];
  const ids = new WeakMap();
  let sequence = 0;
  const attachments = images => images.map(image => {
    if (!ids.has(image)) ids.set(image, ++sequence);
    return ids.get(image);
  }).join(',');
  function match(text, target, images = []) {
    if (!recent.length) return;
    const key = attachments(images);
    return recent.find(item => item.text === text.trim() && item.images === key &&
      (!target || !item.id || item.id === target.id));
  }
  return {
    remember(text, target, images = []) {
      const { id, title, createdAt, revision } = target || {};
      recent.unshift({ text: text.trim(), images: attachments(images), id, title, createdAt, revision });
      if (recent.length > 12) recent.pop();
    },
    match,
    checked(item) {
      const index = recent.indexOf(item);
      if (index >= 0) recent.splice(index, 1);
    },
    clear() { recent.length = 0; },
  };
}

export function activate({ signal, register, inspect }) {
  const writes = uncertainWrites();
  let dialog;
  function blocked(...args) {
    const item = writes.match(...args);
    if (!item) return false;
    if (dialog?.open) return true;
    dialog?.remove();
    const prompt = dialog = document.createElement('dialog');
    prompt.className = 'session-dialog delivery-review';
    prompt.setAttribute('aria-labelledby', 'delivery-question');
    const heading = ui(document.createElement('h2'), '上一条可能已经送达');
    heading.id = 'delivery-question';
    heading.tabIndex = -1;
    heading.autofocus = true;
    const hint = ui(document.createElement('p'), '请先检查目标会话。核对后，原文仍留在输入框里。');
    const preview = document.createElement('blockquote');
    const title = document.createElement('strong');
    if (item.title) title.textContent = item.title;
    else ui(title, '目标会话');
    const excerpt = document.createElement('span');
    if (item.text) excerpt.textContent = item.text.slice(0, 160);
    else ui(excerpt, '图片');
    preview.append(title, excerpt);
    const actions = document.createElement('div');
    actions.className = 'dialog-actions';
    const open = item.id && inspect?.(item);
    const back = ui(document.createElement('button'), open ? '查看目标会话' : '返回查看');
    const checked = ui(document.createElement('button'), '已核对');
    back.type = checked.type = 'button';
    back.className = 'button subtle';
    checked.className = 'button primary';
    actions.append(back, checked);
    prompt.append(heading, hint, preview, actions);
    back.onclick = () => {
      prompt.close();
      if (open) open();
    };
    // Confirmation only releases the guard. A separate Send is still required.
    checked.onclick = () => { writes.checked(item); prompt.close(); };
    prompt.onclose = () => {
      prompt.remove();
      if (dialog === prompt) dialog = null;
    };
    document.body.append(prompt);
    prompt.showModal();
    return true;
  }
  signal.addEventListener('abort', () => {
    writes.clear();
    dialog?.close();
    dialog?.remove();
  }, { once: true });
  register({ remember: writes.remember, blocked });
}
