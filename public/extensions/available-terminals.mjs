import { icon } from '../controls.mjs';
import { mountAvailableTerminal } from './child-terminal.mjs';
import { ui } from '../i18n.mjs';

export const apiVersion = 1;

function node(tag, cls, text) {
  const el = document.createElement(tag);
  if (cls) el.className = cls;
  if (tag === 'button') el.type = 'button';
  if (text) el.textContent = text;
  return el;
}

const label = (el, zh, en) => ui(el, zh, '', en);

export function activate({ host, signal }) {
  const css = node('link');
  css.rel = 'stylesheet';
  css.href = '/extensions/available-terminals.css';
  document.head.append(css);
  const menu = document.getElementById('workspace-choices');
  const option = node('button', 'choice-row');
  option.id = 'show-available-terminals';
  option.role = 'menuitem';
  option.setAttribute('aria-haspopup', 'dialog');
  option.append(icon('shell'), label(node('span'), '连接已有终端', 'Connect to terminal'));
  menu.append(option);

  const dialog = node('dialog', 'session-dialog available-dialog');
  const header = node('header');
  const title = node('h2');
  title.id = 'available-heading';
  dialog.setAttribute('aria-labelledby', title.id);
  const refresh = label(node('button', 'button subtle'), '刷新', 'Refresh');
  const close = node('button', 'button subtle');
  close.autofocus = true;
  header.append(title, refresh, close);
  const notice = node('p');
  notice.role = 'status';
  const content = node('div', 'available-list');
  dialog.append(header, notice, content);
  let socket, view;

  function disconnect() {
    const old = socket;
    socket = null;
    old?.close();
    view?.();
    view = null;
    dialog.classList.remove('connected');
    content.replaceChildren();
  }

  function reset() {
    disconnect();
    label(title, '连接已有终端', 'Connect to terminal');
    label(close, '关闭', 'Close');
    refresh.hidden = false;
  }

  function item(ws, row, ready) {
    const entry = node('div', 'available-row');
    const name = node('strong', '', row.tool);
    if (!row.tool) label(name, '终端', 'Terminal');
    const connect = label(node('button', 'button subtle'), '连接', 'Connect');
    ui(connect, '连接 ' + row.id, 'aria-label', 'Connect ' + row.id);
    connect.addEventListener('click', () => {
      if (socket !== ws || ws.readyState !== WebSocket.OPEN || view || signal.aborted) return;
      refresh.hidden = true;
      label(title, (row.tool || '终端') + ' · ' + row.id, (row.tool || 'Terminal') + ' · ' + row.id);
      label(close, '断开', 'Disconnect');
      label(notice, '正在连接…', 'Connecting…');
      dialog.classList.add('connected');
      try { view = mountAvailableTerminal(content, host, ws, row, ready); }
      catch {
        reset();
        label(notice, '无法打开终端，请刷新重试。', 'Unable to open the terminal. Refresh to try again.');
      }
    });
    entry.append(icon('shell'), name, node('small', '', row.id), node('bdi', '', row.folder), connect);
    return entry;
  }

  function load() {
    reset();
    label(notice, '正在查找当前工作区的终端…', 'Looking for terminals in this workspace…');
    const ws = socket = new WebSocket('ws://' + location.host + '/local-terminal');
    ws.binaryType = 'arraybuffer';
    let empty = false, connected = false;
    ws.onmessage = ({ data }) => {
      if (socket !== ws || !dialog.open) return;
      const event = JSON.parse(data);
      if (event.type === 'list') {
        if (!event.rows.length) {
          empty = true;
          label(notice, '当前工作区没有可连接的独立终端。已有会话和子任务可从侧栏打开。',
            'No unattached terminals in this workspace. Open sessions and subtasks from the sidebar.');
          return;
        }
        label(notice, '仅列出本工作区未归入会话的终端。连接后可直接输入，断开不会结束进程。',
          'Only terminals outside sessions in this workspace are listed. Connecting lets you type. Disconnecting keeps the process running.');
        const ready = () => {
          connected = true;
          label(notice, '直接输入到终端。断开后进程会继续运行。', 'Input goes to the terminal. Disconnecting keeps it running.');
        };
        content.replaceChildren(...event.rows.map(row => item(ws, row, ready)));
      }
    };
    ws.onclose = ({ code }) => {
      if (socket !== ws) return;
      reset();
      if (empty) return;
      if (code === 4002) label(notice, '列表已过期，请刷新后重新选择。', 'This list expired. Refresh to choose again.');
      else if (connected) label(notice, '连接已断开。刷新后可查看仍在运行的终端。', 'Disconnected. Refresh to see running terminals.');
      else label(notice, '终端不可用，请刷新后重试。', 'Terminal unavailable. Refresh to try again.');
    };
  }

  option.addEventListener('click', () => {
    menu.hidePopover();
    document.getElementById('workspace-tools')?.focus({ preventScroll: true });
    document.body.append(dialog);
    dialog.showModal();
    load();
  }, { signal });
  refresh.addEventListener('click', load, { signal });
  close.addEventListener('click', () => { disconnect(); dialog.close(); }, { signal });
  dialog.addEventListener('keydown', event => {
    event.stopPropagation();
    if (event.key === 'Escape' && view && content.contains(event.target)) event.preventDefault();
  });
  dialog.addEventListener('close', () => {
    if (dialog.open) return;
    disconnect();
    dialog.remove();
  });
  signal.addEventListener('abort', () => {
    disconnect();
    dialog.close();
    dialog.remove();
    option.remove();
    css.remove();
  }, { once: true });
}
