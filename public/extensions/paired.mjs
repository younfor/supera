import { ui } from '../i18n.mjs';
import { mountSessionTerminal } from './child-terminal.mjs';

export const apiVersion = 1;
const byId = id => document.getElementById(id);

function element(tag, cls, value) {
  const node = document.createElement(tag);
  node.className = cls;
  if (tag === 'button') node.type = 'button';
  if (value) node.textContent = value;
  return node;
}

function picker(host) {
  const dialog = element('dialog', 'session-dialog pair-picker');
  const heading = ui(element('h2', ''), '并排查看');
  heading.id = 'pair-heading';
  dialog.setAttribute('aria-labelledby', heading.id);
  const search = element('input', '');
  search.type = 'search';
  ui(search, '筛选标题或工作目录', 'placeholder');
  ui(search, '筛选标题或工作目录', 'aria-label');
  const options = element('div', 'pair-options');
  const note = element('p', 'archive-description');
  note.role = 'status';
  const close = ui(element('button', 'button subtle'), '取消');
  close.onclick = () => dialog.close();
  dialog.append(heading, search, options, note, close);
  const normalize = text => text.normalize('NFKC').toLowerCase();
  const rows = host.choices().map(session => {
    const option = element('button', '');
    const label = host.label(session);
    option.append(element('span', '', session.title), element('small', '', label + ' · ' + session.cwd));
    option.title = session.title + '\n' + session.cwd;
    option.onclick = () => {
      if (host.open(session)) dialog.close('opened');
      else {
        option.disabled = true;
        note.hidden = false;
        ui(note, '会话已变化，请重新选择。');
      }
    };
    options.append(option);
    return { option, text: normalize([session.title, label, session.cwd].join(' ')) };
  });
  function filter() {
    const query = normalize(search.value.trim());
    for (const row of rows) row.option.hidden = !row.text.includes(query);
    note.hidden = rows.some(row => !row.option.hidden);
    if (!note.hidden) ui(note, '没有匹配的会话');
  }
  filter();
  search.oninput = filter;
  dialog.onkeydown = event => {
    if (event.isComposing || !['ArrowUp', 'ArrowDown'].includes(event.key)) return;
    const targets = [search, ...options.querySelectorAll('button:not([hidden], :disabled)')];
    const index = targets.indexOf(event.target);
    if (index < 0) return;
    event.preventDefault();
    targets[(index + (event.key === 'ArrowDown' ? 1 : -1) + targets.length) % targets.length].focus();
  };
  dialog.onclose = () => {
    dialog.remove();
    const target = dialog.returnValue === 'opened' ? byId('hub-detail-tab') : byId('session-menu').querySelector('summary');
    target.focus({ preventScroll: true });
  };
  document.body.append(dialog);
  if (matchMedia('(pointer: coarse)').matches) close.autofocus = true;
  dialog.showModal();
  return dialog;
}

export function activate({ host, register, signal }) {
  const style = element('link', '');
  style.rel = 'stylesheet';
  style.href = '/extensions/paired.css';
  document.head.append(style);
  const list = byId('session-list');
  const menu = byId('session-menu');
  const image = byId('hub-panel-toggle').querySelector('svg');
  const open = element('button', 'session-rename');
  open.id = 'pair-session';
  open.setAttribute('aria-haspopup', 'dialog');
  open.append(image.cloneNode(true), ui(element('span', ''), '并排查看'));
  byId('active-archive').before(open);
  const sync = () => { open.hidden = !host.choices().length; };
  menu.addEventListener('toggle', sync, { signal });
  sync();
  let modal, dispose;
  open.onclick = () => {
    menu.open = false;
    modal = picker(host);
  };

  function row(entry, session) {
    const pair = element('button', 'session-rename session-pair');
    ui(pair, '并排查看', 'title');
    ui(pair, '并排查看 · ' + session.title, 'aria-label', 'View side by side · ' + session.title);
    pair.append(image.cloneNode(true));
    pair.onclick = () => {
      if (!signal.aborted && host.open(session)) byId('hub-detail-tab').focus({ preventScroll: true });
    };
    entry.append(pair);
  }

  // Never reparent the main terminal or use its input target. The socket
  // is created only for a visible terminal and disposed on every unpin.
  const slot = byId('hub-terminal');
  function terminal(session, focus) {
    if (!session) {
      dispose?.();
      dispose = null;
      return;
    }
    if (!dispose) {
      const retry = ui(element('button', 'button pair-reconnect'), '重新连接终端');
      retry.hidden = true;
      retry.onclick = () => {
        if (!signal.aborted && retry.isConnected) {
          terminal(null);
          terminal(session, true);
        }
      };
      const close = mountSessionTerminal(slot, host, session, () => { retry.hidden = false; });
      slot.append(retry);
      dispose = () => { close(); retry.remove(); };
    }
    if (focus && matchMedia('(pointer: fine)').matches) {
      slot.querySelector('textarea')?.focus({ preventScroll: true });
    }
  }

  register({ row, terminal, update: () => { list.dataset.pairHost = host.mode(); } });
  signal.addEventListener('abort', () => {
    modal?.close();
    terminal(null);
    host.close();
    delete list.dataset.pairHost;
    open.remove();
    style.remove();
  }, { once: true });
}
