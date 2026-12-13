import { original, ui } from '../i18n.mjs';

export const apiVersion = 1;

function label(tag, zh, en) {
  return ui(document.createElement(tag), zh, '', en);
}

function clipped(pre) {
  return pre.clientHeight > 0 && pre.scrollHeight > pre.clientHeight + 1;
}

// Copy only the visible request's display text into a scrollable reader.
// Leave the actual decision buttons, callbacks and request identity in place.
function reader(card, onClose) {
  const dialog = document.createElement('dialog');
  dialog.className = 'session-dialog phone-command-reader';
  const header = document.createElement('header');
  const title = label('h2', '在配对电脑上执行', 'Runs on paired computer');
  title.id = 'phone-command-heading';
  dialog.setAttribute('aria-labelledby', title.id);
  const done = label('button', '完成', 'Done');
  done.type = 'button';
  done.className = 'button subtle';
  done.autofocus = true;
  header.append(title, done);
  const content = document.createElement('div');
  content.tabIndex = 0;
  for (const item of card.querySelectorAll(':scope > p, .command-path span, :scope > pre')) {
    const copy = document.createElement(item.localName);
    copy.textContent = item.textContent;
    if (item.localName === 'pre') copy.dir = 'ltr';
    content.append(copy);
  }
  dialog.append(header, content);
  document.body.append(dialog);

  function clear() {
    dialog.onclose = null;
    done.onclick = null;
    watch.disconnect();
    dialog.close();
    dialog.replaceChildren();
    dialog.remove();
    onClose();
  }
  // During review, watch only this card's ancestor chain and the connection
  // curtain. A new request, view switch or revoked pairing discards the text.
  const watch = new MutationObserver(() => {
    if (!card.isConnected || card.closest('[hidden], [inert]') || !card.getClientRects().length ||
        document.querySelector('#phone-curtain[open]')) clear();
  });
  for (let node = card; node; node = node.parentElement) {
    watch.observe(node, { childList: true, attributes: true, attributeFilter: ['hidden', 'inert'] });
  }
  const curtain = document.getElementById('phone-curtain');
  if (curtain) watch.observe(curtain, { attributes: true, attributeFilter: ['open'] });
  done.onclick = clear;
  dialog.onclose = clear;
  dialog.showModal();
  return clear;
}

// The LAN bridge injects this marker only into its paired workspace. This
// extension changes presentation only. It never handles a token or a decision.
export function activate({ signal }) {
  if (signal.aborted || !document.querySelector('script[src="/_phone.mjs"]') ||
      document.querySelector('script[data-supera-ssh]')) return;
  const style = document.createElement('link');
  style.rel = 'stylesheet';
  style.href = '/extensions/phone-approvals.css';
  document.head.append(style);

  const originals = new WeakMap();
  let close;
  const sizes = new ResizeObserver(entries => {
    for (const { target } of entries) {
      if (!target.isConnected) sizes.unobserve(target);
      const button = target.parentElement?.querySelector('.phone-command-read');
      if (button) button.hidden = !clipped(target);
    }
  });

  function decorate(slot) {
    const card = slot.querySelector(':scope > .command-card');
    const head = card?.querySelector('.command-head');
    const pre = card?.querySelector('pre');
    if (!head || !pre || originals.has(card)) return;
    originals.set(card, original(card, 'aria-label'));
    ui(card, '确认配对电脑上的命令', 'aria-label', 'Review command on paired computer');
    const location = label('span', '在配对电脑上执行', 'Runs on paired computer');
    location.className = 'phone-command-location';
    const read = label('button', '查看全文', 'Full command');
    read.className = 'button subtle phone-command-read';
    read.type = 'button';
    read.setAttribute('aria-haspopup', 'dialog');
    read.hidden = true;
    read.onclick = () => {
      if (!card.isConnected || signal.aborted || !clipped(pre) || document.querySelector('dialog[open]')) return;
      close?.();
      close = reader(card, () => { close = null; });
    };
    head.prepend(location);
    head.append(read);
    sizes.observe(pre);
  }
  document.addEventListener('supera:approval-card', event => {
    if (event.target.matches?.('.approval-slot')) decorate(event.target);
  }, { signal });
  document.querySelectorAll('.approval-slot').forEach(decorate);
  document.addEventListener('visibilitychange', () => { if (document.hidden) close?.(); }, { signal });
  window.addEventListener('pagehide', () => close?.(), { signal });
  signal.addEventListener('abort', () => {
    close?.();
    sizes.disconnect();
    style.remove();
    for (const location of document.querySelectorAll('.phone-command-location')) {
      const card = location.closest('.command-card');
      if (originals.has(card)) ui(card, originals.get(card), 'aria-label');
      card?.querySelector('.phone-command-read')?.remove();
      location.remove();
    }
  }, { once: true });
}
