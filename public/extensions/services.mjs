import { icon } from '../controls.mjs';
import { ui } from '../i18n.mjs';
import { localPage, watchTerminal } from './dev-address.mjs';

export const apiVersion = 1;

// A terminal attachment must still belong to the same physical session.
// Never accept handoffs, unverified timestamps or temporary conversations.
function identity(session) {
  if (!session?.id || !session.cwd || !session.harness || !Number.isSafeInteger(session.createdAt) ||
      session.createdAt <= 0 || session.state === 'finished' || session.temporary ||
      session.revision || session.archived || session.stale) return null;
  return JSON.stringify([session.id, session.createdAt, session.harness, session.cwd]);
}

function match(record, sessions) {
  const session = sessions.find(item => item.id === record.id);
  return identity(session) === record.owner ? session : null;
}

export function serviceHistory() {
  const records = new Map();
  let previous;
  return {
    records,
    // Adjacent writes often leave the same announcement on screen. Do
    // not continually move the timestamp or resurrect a dismissed row.
    observe(session, addresses, now = Date.now()) {
      const owner = identity(session);
      if (!owner) { previous = undefined; return false; }
      let changed = false;
      for (const address of addresses) {
        const key = owner + address;
        if (previous?.owner === owner && previous.addresses.includes(address)) continue;
        records.delete(key);
        records.set(key, { id: session.id, owner, address, seen: now });
        if (records.size > 24) records.delete(records.keys().next().value);
        changed = true;
      }
      previous = { owner, addresses };
      return changed;
    },
    retain(sessions) {
      let changed = false;
      for (const [key, record] of records) {
        if (!match(record, sessions)) {
          records.delete(key);
          changed = true;
        }
      }
      return changed;
    },
  };
}

// No terminal scan, history lookup or URL request. Revalidate ownership
// against the native inventory on the explicit return action, then against
// the live UI with no asynchronous gap before opening the terminal.
export async function returnToTerminal(record, host, inventory, signal) {
  signal.throwIfAborted();
  if (!match(record, host.sessions())) return 'gone';
  const { sessions } = await inventory(signal);
  signal.throwIfAborted();
  const session = match(record, sessions) && match(record, host.sessions());
  if (!session) return 'gone';
  return host.open(session) ? 'opened' : 'busy';
}

function node(tag, cls, zh, en) {
  const el = document.createElement(tag);
  if (tag === 'button') el.type = 'button';
  el.className = cls;
  return zh ? ui(el, zh, '', en) : el;
}

function panel(history, host, inventory, signal) {
  const dialog = node('dialog', 'session-dialog services-dialog');
  dialog.setAttribute('aria-labelledby', 'services-title');
  const header = node('header', '');
  const title = node('h2', '', '运行服务', 'Local services');
  title.id = 'services-title';
  title.tabIndex = -1;
  title.autofocus = true;
  const clear = node('button', 'services-clear', '清空记录', 'Clear list');
  const close = node('button', 'services-close', '×');
  ui(close, '关闭', 'aria-label', 'Close');
  header.append(title, clear, close);
  const description = node('p', 'services-note', '本页终端中出现过的本机地址。服务可能已停止。',
    'Local addresses seen in this tab’s terminals. Services may have stopped.');
  const list = node('div', 'services-list');
  const status = node('div', 'services-status');
  status.setAttribute('role', 'status');
  dialog.append(header, description, list, status);
  document.body.append(dialog);

  let pending;
  function stop() {
    pending?.abort();
    pending = null;
    ui(status, '');
  }
  function dismiss() {
    stop();
    dialog.close();
  }
  close.onclick = dismiss;
  dialog.oncancel = stop;
  dialog.onclose = () => { stop(); dialog.remove(); };
  dialog.onclick = event => { if (event.target === dialog) dismiss(); };
  clear.onclick = () => {
    stop();
    history.records.clear();
    render();
    close.focus();
  };

  async function jump(key, record) {
    stop();
    if (history.records.get(key) !== record || !localPage()) return;
    pending = new AbortController();
    const abort = AbortSignal.any([signal, pending.signal]);
    ui(status, '正在核对会话…', '', 'Checking session…');
    try {
      const result = await returnToTerminal(record, host, inventory, abort);
      if (abort.aborted) return;
      if (result === 'opened') return dismiss();
      if (result === 'gone') {
        history.records.delete(key);
        render();
        ui(status, '原终端已变化，已移除此记录。', '', 'The terminal changed. This entry was removed.');
      } else {
        ui(status, '请先处理当前草稿或操作，再切换终端。', '', 'Finish your draft or current action before switching terminals.');
      }
    } catch {
      if (!abort.aborted) ui(status, '暂时无法核对会话，请稍后再试。', '', 'Could not check this terminal. Try again later.');
    }
  }

  function render() {
    const sessions = host.sessions();
    const items = [];
    for (const [key, record] of history.records) {
      const session = match(record, sessions);
      if (!session) continue;
      const row = node('div', 'service-entry');
      const open = node('button', 'service-open');
      const content = node('span', 'service-content');
      const address = node('code', '');
      address.textContent = record.address;
      const name = node('span', 'service-owner');
      name.textContent = name.title = session.title;
      const time = new Date(record.seen).toLocaleTimeString('en-GB');
      const stamp = node('span', 'service-seen', '上次看到 ' + time, 'Last seen ' + time);
      content.append(address, name, stamp);
      open.append(icon('shell'), content, node('span', 'service-action', '回到终端', 'Go to terminal'));
      open.onclick = event => { if (event.isTrusted) void jump(key, record); };
      const remove = node('button', 'service-remove', '×');
      ui(remove, '移除记录 ' + record.address, 'aria-label', 'Remove entry ' + record.address);
      ui(remove, '移除记录', 'title', 'Remove entry');
      remove.onclick = () => {
        stop();
        const next = row.nextElementSibling || row.previousElementSibling;
        history.records.delete(key);
        row.remove();
        if (next) next.querySelector('button').focus();
        else { render(); close.focus(); }
      };
      row.append(open, remove);
      items.unshift(row);
    }
    clear.hidden = !items.length;
    list.replaceChildren(...items);
    if (!items.length) ui(list, '暂无记录。打开开发服务所在的终端，查看它输出的本机地址。', '',
      'No entries yet. View a terminal that prints a local development URL.');
  }
  render();
  dialog.showModal();
  return { dialog, dismiss, render };
}

export function activate({ host, inventory, register, signal }) {
  if (!localPage() || signal.aborted) return;
  const style = node('link', '');
  style.rel = 'stylesheet';
  style.href = '/extensions/services.css';
  document.head.append(style);
  const menu = document.getElementById('rail-choices');
  const option = node('button', 'choice-row');
  option.id = 'local-services';
  option.role = 'menuitem';
  option.setAttribute('aria-haspopup', 'dialog');
  option.append(icon('shell'), node('span', '', '运行服务', 'Local services'));
  menu.append(option);

  const history = serviceHistory();
  let viewer;
  const owners = new WeakMap();
  const monitor = watchTerminal({ current() {
    const source = host.current();
    if (!source) return null;
    const owner = identity(host.owner());
    if (!owner) return null;
    if (!owners.has(source)) owners.set(source, owner);
    return owners.get(source) === owner ? source : null;
  } }, signal, (terminal, addresses) => {
    const session = terminal && host.owner();
    if (history.observe(session, addresses)) {
      history.retain(host.sessions());
      viewer?.render();
    }
  });
  function update() {
    if (history.records.size && history.retain(host.sessions())) viewer?.render();
    monitor.update();
  }
  option.onclick = () => {
    menu.hidePopover();
    if (viewer || !localPage()) return;
    update();
    viewer = panel(history, host, inventory, signal);
    viewer.dialog.addEventListener('close', () => { viewer = null; }, { once: true });
  };
  function reset() {
    viewer?.dismiss();
    history.records.clear();
    history.observe(null, []);
  }
  window.addEventListener('pagehide', reset, { signal });
  signal.addEventListener('abort', () => {
    reset();
    option.remove();
    style.remove();
  }, { once: true });
  register({ update });
  update();
}
