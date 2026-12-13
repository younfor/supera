import { icon } from '../controls.mjs';
import { ui } from '../i18n.mjs';

export const apiVersion = 1;

// The clipboard boundary accepts the same restricted aliases as the CLI.
// Never copy a command, a URL or SSH options supplied in a response.
export function connectionCommand(device) {
  if (typeof device?.alias !== 'string' || !/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,62}$/.test(device.alias) ||
      !Number.isInteger(device.port) || device.port < 1024 || device.port > 65535) return null;
  return 'supera ssh connect ' + device.alias;
}

function node(tag, cls = '', zh, en) {
  const el = document.createElement(tag);
  el.className = cls;
  if (tag === 'button') el.type = 'button';
  return zh ? ui(el, zh, '', en) : el;
}

function guide() {
  const help = node('details', 'devices-help');
  help.append(node('summary', '', '如何登记和配对', 'How to register and pair'));
  const steps = node('ol');
  const remote = node('li', '', '在远端项目目录启动 SuperA，记下端口。例如', 'Start SuperA in the remote project directory. Note the port, for example');
  const save = node('li', '', '在本机用 SuperA CLI 登记可信的 SSH 别名和远端 SuperA 端口，然后点刷新。例如',
    'Register a trusted SSH alias and the remote SuperA port with the local CLI, then refresh. For example');
  remote.append(node('code', '', 'supera --port 4317'));
  save.append(node('code', '', 'supera ssh add studio --port 4317'));
  steps.append(remote, save,
    node('li', '', '在本机终端运行复制的命令。两分钟内用本机浏览器打开一次性链接，勿分享链接。',
      'Run the copied command in a local terminal. Open the private, one-time link in a local browser within two minutes.'),
    node('li', '', '浏览器可操作远端工作区和终端。在连接终端按回车或 Ctrl+C 断开。',
      'The browser can control the remote workspace and terminal. Press Enter or Ctrl+C in the connecting terminal to disconnect.'));
  help.append(steps);
  return help;
}

export function activate({ signal, list }) {
  if (signal.aborted || !['127.0.0.1', 'localhost'].includes(location.hostname) ||
      document.querySelector('script[src="/_phone.mjs"],script[data-supera-ssh]')) return;
  const css = node('link');
  css.rel = 'stylesheet';
  css.href = '/extensions/devices.css';
  document.head.append(css);
  const menu = document.getElementById('rail-choices');
  const option = node('button', 'choice-row');
  option.id = 'show-devices';
  option.role = 'menuitem';
  option.setAttribute('aria-haspopup', 'dialog');
  option.append(icon('shell'), node('span', '', 'SSH 设备', 'SSH devices'));
  menu.append(option);

  const dialog = node('dialog', 'session-dialog devices-dialog');
  const header = node('header');
  const heading = node('h2', '', 'SSH 设备', 'SSH devices');
  heading.id = 'devices-heading';
  dialog.setAttribute('aria-labelledby', heading.id);
  const refresh = node('button', 'devices-refresh', '刷新', 'Refresh');
  const close = node('button', 'devices-close', '×');
  ui(close, '关闭', 'aria-label', 'Close');
  close.autofocus = true;
  header.append(heading, refresh, close);
  const body = node('div', 'devices-body');
  const info = node('p', 'devices-info', '仅列出本机登记的设备。复制命令后，在本机终端运行以连接。',
    'Saved on this computer. Run the copied command in a local terminal to connect.');
  const rows = node('div', 'devices-list');
  const status = node('p', 'devices-status');
  status.role = 'status';
  const help = guide();
  body.append(info, rows, status, help);
  dialog.append(header, body);
  document.body.append(dialog);
  let pending, copy;

  function entry(device) {
    const command = connectionCommand(device);
    if (!command) throw new Error('Invalid device');
    const row = node('section', 'devices-entry');
    const label = node('div', 'devices-name');
    const alias = node('bdi');
    alias.textContent = device.alias;
    const port = node('small', '', 'SuperA 端口 ' + device.port, 'SuperA port ' + device.port);
    label.append(alias, port);
    const code = node('code');
    code.textContent = command;
    const button = node('button', 'device-copy', '复制命令', 'Copy command');
    ui(button, '复制 ' + device.alias + ' 的连接命令', 'aria-label', 'Copy connection command for ' + device.alias);
    button.onclick = async event => {
      if (!event.isTrusted || !dialog.open || !row.isConnected || signal.aborted) return;
      copy = row;
      try {
        await navigator.clipboard.writeText(command);
        if (copy === row) ui(status, '已复制 ' + device.alias + ' 的连接命令。', '', 'Copied the command for ' + device.alias + '.');
      } catch {
        if (copy !== row) return;
        document.getSelection()?.selectAllChildren(code);
        ui(status, '已选中命令，请手动复制。', '', 'Command selected. Copy it manually.');
      }
    };
    row.append(label, code, button);
    return row;
  }

  function clear() {
    pending?.abort();
    pending = copy = null;
    rows.replaceChildren();
    ui(status, '');
    refresh.disabled = false;
  }

  async function load() {
    clear();
    const controller = pending = new AbortController();
    refresh.disabled = true;
    ui(status, '正在读取本机列表…', '', 'Reading saved devices…');
    try {
      const { devices } = await list(controller.signal);
      if (pending !== controller || !dialog.open) return;
      rows.replaceChildren(...devices.map(entry));
      if (devices.length) ui(status, '');
      else {
        ui(status, '本机还没有登记 SSH 设备。', '', 'No SSH devices registered here yet.');
        help.open = true;
      }
    } catch {
      if (pending === controller && dialog.open) ui(status,
        '无法读取本机设备。请在本机终端运行 supera ssh list 检查登记信息。',
        '', 'Couldn’t read saved devices. Run supera ssh list in a local terminal to check the registry.');
    } finally {
      if (pending === controller) {
        pending = null;
        refresh.disabled = false;
      }
    }
  }

  option.onclick = () => {
    if (dialog.open || signal.aborted) return;
    help.open = false;
    dialog.showModal();
    void load();
  };
  refresh.onclick = load;
  close.onclick = () => dialog.close();
  dialog.onclose = () => {
    if (dialog.open) return;
    clear();
    if (!signal.aborted) document.getElementById('rail-view')?.focus({ preventScroll: true });
  };
  signal.addEventListener('abort', () => {
    clear();
    dialog.close();
    dialog.remove();
    option.remove();
    css.remove();
  }, { once: true });
}
