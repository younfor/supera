import { icon } from '../controls.mjs';
import { ui } from '../i18n.mjs';

export const apiVersion = 1;

const commands = { codex: 'codex resume', claude: 'claude --resume' };
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[47][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function identity(s) {
  if (!s || s.temporary || s.archived || s.revision || s.stale || s.parent || s.remote ||
      typeof s.harness !== 'string' || !Object.hasOwn(commands, s.harness) ||
      typeof s.id !== 'string' || !/^t[0-9a-z]{1,24}$/.test(s.id) ||
      !Number.isSafeInteger(s.createdAt) || s.createdAt <= 0 ||
      typeof s.cwd !== 'string' || !s.cwd.startsWith('/') || s.cwd.length > 4096 ||
      /[\p{C}\u2028\u2029\ufffc\ufffd]/u.test(s.cwd) ||
      (s.cwd !== '/' && s.cwd.slice(1).split('/').some(part => !part || part === '.' || part === '..'))) return;
  if (s.state === 'finished' ? s.chat !== false : s.chat !== true || !['idle', 'done'].includes(s.state)) return;
  return JSON.stringify([s.id, s.createdAt, s.cwd, s.harness, s.state]);
}

// current() is the host's verified, visible chat. A finished terminal, a
// cached thread ID, title or terminal output can never establish a binding.
function verifiedId(session, view) {
  const key = identity(session);
  if (!key || session.state === 'finished' || identity(view?.session) !== key || identity(view.checked) !== key ||
      !Number.isSafeInteger(session.updatedAt) || session.updatedAt !== view.session.updatedAt ||
      session.updatedAt !== view.checked.updatedAt || view.snapshot?.status !== 'ready') return;
  const id = view.snapshot.threadId;
  if (typeof id === 'string' && uuid.test(id)) return id;
}

// Directory and command are separate clipboard values. Only strict native
// IDs may ever be appended to one of these two fixed selector commands.
export function resumeEntry(session, sessions, view) {
  const key = identity(session);
  if (!key || !Array.isArray(sessions)) return;
  const rows = sessions.filter(row => row?.id === session.id);
  if (rows.length !== 1 || identity(rows[0]) !== key) return;
  const selector = commands[session.harness];
  const id = verifiedId(session, view);
  return { cwd: session.cwd, selector, command: id ? selector + ' ' + id : selector };
}

function local() {
  return ['127.0.0.1', 'localhost'].includes(location.hostname) &&
    !document.querySelector('script[src="/_phone.mjs"],script[data-supera-ssh]');
}

function node(tag, cls = '', zh, en) {
  const el = document.createElement(tag);
  el.className = cls;
  if (tag === 'button') el.type = 'button';
  return zh ? ui(el, zh, '', en) : el;
}

export function activate({ activeSession, current, inventory, register, signal }) {
  if (signal.aborted || !local()) return;
  const css = node('link');
  css.rel = 'stylesheet';
  css.href = '/extensions/resume-native.css';
  document.head.append(css);
  const menu = document.getElementById('session-menu');
  const option = node('button', 'session-rename resume-native-open');
  option.append(icon('shell'), node('span', '', '恢复入口', 'Resume options'));
  menu.querySelector('#active-archive').before(option);
  const ended = node('button', 'button subtle resume-native-ended', '查看恢复方式', 'How to resume');
  document.getElementById('reconnect').after(ended);
  for (const button of [option, ended]) {
    button.setAttribute('aria-haspopup', 'dialog');
    button.onclick = open;
  }

  const dialog = node('dialog', 'session-dialog resume-native-dialog');
  const header = node('header');
  const title = node('h2', '', '恢复原生会话', 'Resume a native session');
  title.id = 'resume-native-heading';
  title.tabIndex = -1;
  title.autofocus = true;
  dialog.setAttribute('aria-labelledby', title.id);
  const close = node('button', 'resume-native-close', '×');
  ui(close, '关闭', 'aria-label', 'Close');
  close.onclick = () => dialog.close();
  header.append(title, close);
  const body = node('div', 'resume-native-body');
  const status = node('p', 'resume-native-status');
  status.setAttribute('role', 'status');
  dialog.append(header, body, status);
  document.body.append(dialog);
  let pending, focus;

  function clear() {
    pending?.controller.abort();
    pending = null;
    body.replaceChildren();
    ui(status, '');
  }
  function stale() {
    clear();
    ui(status, '无法核对原会话。请关闭后重新选择。', '', 'Couldn’t verify this session. Close and select it again.');
  }
  function valid() {
    const s = activeSession();
    return pending && local() && identity(s) === pending.owner &&
      (!pending.thread || verifiedId(s, current()) === pending.thread);
  }
  function update() {
    const session = activeSession();
    option.hidden = !identity(session);
    ended.hidden = option.hidden || session.state !== 'finished';
    if (pending && !valid()) stale();
  }

  function field(label, value, directory = false) {
    const section = node('section');
    const code = node('code');
    code.textContent = value;
    code.dir = 'ltr';
    const copy = node('button', directory ? 'resume-copy-directory' : 'resume-copy-command');
    if (directory) ui(copy, '复制路径', '', 'Copy path');
    else ui(copy, '复制命令', '', 'Copy command');
    copy.onclick = async event => {
      if (!event.isTrusted || !dialog.open || !section.isConnected || signal.aborted) return;
      if (!valid()) return stale();
      try {
        await navigator.clipboard.writeText(value);
        if (section.isConnected) ui(status, directory ? '已复制工作目录。' : '已复制命令。',
          '', directory ? 'Folder path copied.' : 'Command copied.');
      } catch {
        if (!section.isConnected) return;
        document.getSelection()?.selectAllChildren(code);
        ui(status, '已选中文字，请手动复制。', '', 'Text selected. Copy it manually.');
      }
    };
    section.append(label, copy, code);
    return section;
  }

  async function open(event) {
    if (!event.isTrusted || signal.aborted || dialog.open || !local()) return;
    const selected = activeSession();
    const owner = identity(selected);
    if (!owner) return;
    clear();
    focus = event.currentTarget === ended ? ended : menu.querySelector('summary');
    menu.open = false;
    const controller = new AbortController();
    const thread = selected.chat ? verifiedId(selected, current()) : undefined;
    pending = { controller, owner, thread };
    ui(status, '正在核对本机会话…', '', 'Checking the local session…');
    dialog.showModal();
    try {
      const { sessions } = await inventory(controller.signal);
      if (controller.signal.aborted || !dialog.open) return;
      const session = activeSession();
      const entry = resumeEntry(session, sessions, thread ? current() : null);
      if (!entry || !valid()) return stale();
      ui(status, '');
      const intro = session.state === 'finished'
        ? node('p', '', '终端已退出。用原工具查找它保留的会话。', 'This terminal has exited. Look for a session saved by the original tool.')
        : node('p', '', '终端仍在运行。可先复制命令，退出原会话后再用。', 'The terminal is still running. Copy the command now and use it after exiting the original session.');
      const path = field(node('strong', '', '在此目录新开本机终端', 'Open a local terminal in this folder'), entry.cwd, true);
      const exact = entry.command !== entry.selector;
      const action = exact ? node('strong', '', '按原生会话 ID 恢复', 'Resume by session ID')
        : node('strong', '', '打开原生会话选择器', 'Open the native session picker');
      const note = node('p', 'resume-native-note');
      if (exact) ui(note, '使用原来的账号和配置。若未保留此记录，将无法恢复。', '', 'Use the original account and settings. Only saved sessions can be resumed.');
      else ui(note, '使用原来的账号和配置，在列表中核对标题和时间。只会列出工具保留的记录。',
        '', 'Use the original account and settings. Check the title and time in the list of saved sessions.');
      body.append(intro, path, field(action, entry.command), note);
    } catch {
      if (!controller.signal.aborted && dialog.open) stale();
    }
  }
  dialog.onclose = () => {
    if (dialog.open) return;
    clear();
    if (!signal.aborted) focus?.focus({ preventScroll: true });
  };
  window.addEventListener('pagehide', () => { clear(); dialog.close(); }, { signal });
  menu.addEventListener('toggle', () => { if (menu.open) update(); }, { signal });
  signal.addEventListener('abort', () => {
    clear();
    dialog.close();
    for (const el of [option, ended, dialog, css]) el.remove();
  }, { once: true });
  register(update);
  update();
}
