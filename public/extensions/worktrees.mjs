import { icon } from '../controls.mjs';
import { ui } from '../i18n.mjs';

export const apiVersion = 1;

function node(tag, cls, zh, en) {
  const el = document.createElement(tag);
  el.className = cls;
  if (tag === 'button') el.type = 'button';
  return zh ? ui(el, zh, '', en) : el;
}

function identity(session) {
  if (!session?.id || !session.cwd || session.stale || session.temporary || session.archived ||
      session.state === 'finished' || !Number.isSafeInteger(session.createdAt) || session.createdAt < 1) return;
  return JSON.stringify([session.id, session.createdAt, session.cwd, session.harness, session.revision || '']);
}

// Match directory boundaries, including nested worktrees. Never match a task
// in /project-old to /project or include an unavailable tree under its parent.
export function groupSessions(items, sessions) {
  const roots = [...items].sort((a, b) => b.path.length - a.path.length);
  const groups = new Map(items.map(item => [item.path, []]));
  for (const session of sessions) {
    if (!identity(session)) continue;
    const root = roots.find(({ path }) => session.cwd === path || session.cwd.startsWith(path + '/'));
    if (root && !root.unavailable) groups.get(root.path).push(session);
  }
  return groups;
}

function viewer(source, current, invoke, host, signal) {
  const { cwd, createdAt, harness, revision = '' } = source;
  const origin = identity(source);
  const dialog = node('dialog', 'session-dialog worktrees');
  const top = node('header', '');
  const title = node('h2', '', 'Git 工作树', 'Git worktrees');
  title.id = 'worktrees-title';
  title.tabIndex = -1;
  title.autofocus = true;
  dialog.setAttribute('aria-labelledby', title.id);
  const refresh = node('button', 'worktrees-refresh', '刷新', 'Refresh');
  const close = node('button', 'worktrees-close', '×');
  ui(close, '关闭', 'aria-label', 'Close');
  top.append(title, refresh, close);
  const status = node('p', 'worktrees-status');
  status.role = 'status';
  const list = node('div', 'worktrees-list');
  const note = node('footer', '', '打开会话或准备新对话。不会切换分支或发送消息。',
    'Open a session or prepare a new chat. No branch changes or messages sent.');
  dialog.append(top, status, list, note);
  let pending;

  function taskRow(item, session) {
    const key = identity(session);
    const selected = key === origin;
    const row = node(selected ? 'div' : 'button', 'worktree-task');
    const name = node('bdi', '');
    name.textContent = session.title || session.id;
    row.title = name.textContent + ' · ' + session.cwd;
    row.append(icon(session.harness), name);
    if (selected) row.append(node('small', '', '当前会话', 'Current session'));
    else {
      row.append(icon('current'));
      row.onclick = () => load(item, key);
    }
    return row;
  }

  function render(items) {
    const groups = groupSessions(items, host.sessions());
    const rows = [];
    for (const item of items.sort((a, b) => Number(b.current) - Number(a.current))) {
      const block = node('section', 'worktree');
      const heading = node('div', 'worktree-heading');
      const name = node('bdi', '');
      if (item.branch) name.textContent = item.branch;
      else if (item.unavailable === 'bare') ui(name, '裸仓库', '', 'Bare repository');
      else if (item.head) ui(name, '分离 HEAD · ' + item.head.slice(0, 8), '', 'Detached HEAD · ' + item.head.slice(0, 8));
      else ui(name, '未知分支', '', 'Unknown branch');
      name.title = name.textContent;
      heading.append(icon('folder'), name);
      if (item.current) heading.append(node('small', 'worktree-current', '当前', 'Current'));
      if (item.locked) {
        const locked = node('small', '', '已锁定', 'Locked');
        ui(locked, 'Git 不会自动清理这个工作树。', 'title', 'Protected from automatic Git pruning.');
        heading.append(locked);
      }
      if (item.unavailable || !item.choice) heading.append(node('small', 'worktree-disabled', '不可用', 'Unavailable'));
      else {
        const create = node('button', 'worktree-new', '新对话', 'New chat');
        create.onclick = () => load(item);
        heading.append(create);
      }
      const folder = node('code', '');
      folder.textContent = item.path;
      block.append(heading, folder);
      const tasks = groups.get(item.path);
      if (tasks.length) {
        const caption = node('p', 'worktree-caption', '已打开的会话 · ' + tasks.length, 'Open sessions · ' + tasks.length);
        block.append(caption, ...tasks.map(session => taskRow(item, session)));
      }
      rows.push(block);
    }
    list.replaceChildren(...rows);
  }

  const sessionFor = key => host.sessions().find(session => identity(session) === key);
  const valid = () => identity(current()) === origin && sessionFor(origin);
  const changed = () => ui(status, '会话已变化，请重新打开工作树。', '', 'Session changed. Reopen Git worktrees.');
  async function load(item, task) {
    if (pending || !dialog.open || signal.aborted) return;
    const source = valid();
    if (!source || (task && !sessionFor(task))) return changed();
    pending = new AbortController();
    const stop = AbortSignal.any([signal, pending.signal]);
    list.inert = true;
    refresh.disabled = true;
    dialog.setAttribute('aria-busy', 'true');
    const hint = setTimeout(() => ui(status, '正在核对工作树…', '', 'Checking worktrees…'), 180);
    ui(status, '');
    try {
      const response = await invoke(source, { cwd, harness, createdAt, revision, choice: item?.choice }, stop);
      if (stop.aborted || !dialog.open) return;
      if (!valid()) return changed();
      if (!item) return render(response.items);
      const target = task && sessionFor(task);
      if (response.cwd !== item.path || (task && !target)) return changed();
      // Close before focusing the editor. Re-open without losing the list
      // when a draft or an in-progress operation blocks the transition.
      dialog.close();
      if (!(target ? host.open(target) : host.create(response.cwd))) {
        dialog.showModal();
        ui(status, '请先处理当前输入或等待操作完成。', '', 'Finish your current input or wait for the operation to complete.');
      }
    } catch (error) {
      if (stop.aborted || !dialog.open) return;
      if (!valid()) return changed();
      if (error.message === '此工作目录不在 Git 工作树内。') {
        ui(status, error.message, '', 'This directory is not in a Git worktree.');
      } else if (error.message === '工作树已变化，请刷新后重新选择。') {
        ui(status, error.message, '', 'Worktree changed. Refresh and choose again.');
      } else {
        ui(status, '无法读取工作树，请检查 Git 和工作目录后刷新。', '',
          'Couldn’t read worktrees. Check Git and the working directory, then refresh.');
      }
    } finally {
      clearTimeout(hint);
      pending = null;
      list.inert = false;
      refresh.disabled = false;
      dialog.removeAttribute('aria-busy');
    }
  }

  refresh.onclick = () => load();
  close.onclick = () => dialog.close();
  dialog.addEventListener('close', () => {
    if (dialog.open) return;
    pending?.abort();
    dialog.remove();
  });
  document.body.append(dialog);
  dialog.showModal();
  void load();
  return dialog;
}

export function activate({ activeSession, host, signal, invoke }) {
  if (signal.aborted || !['127.0.0.1', 'localhost'].includes(location.hostname) ||
      document.querySelector('script[src="/_phone.mjs"],script[data-supera-ssh]')) return;
  const css = node('link', '');
  css.rel = 'stylesheet';
  css.href = '/extensions/worktrees.css';
  document.head.append(css);
  let dialog;
  function show(detail, key) {
    if (dialog?.open || !key || signal.aborted) return;
    const current = () => activeSession(detail);
    const source = current();
    if (identity(source) !== key) return;
    dialog = viewer(source, current, invoke, host, signal);
  }

  const menu = document.getElementById('session-menu');
  const option = node('button', 'session-rename worktrees-open', 'Git 工作树', 'Git worktrees');
  option.setAttribute('aria-haspopup', 'dialog');
  option.prepend(icon('folder'));
  menu.querySelector('#active-cwd').after(option);
  menu.addEventListener('toggle', () => {
    if (menu.open) option.hidden = !identity(activeSession(false));
  }, { signal });
  option.onclick = () => {
    menu.open = false;
    show(false, identity(activeSession(false)));
  };

  const browse = node('button', 'button subtle worktrees-browse', 'Git 工作树', 'Git worktrees');
  browse.setAttribute('aria-haspopup', 'dialog');
  document.addEventListener('click', event => {
    const anchor = event.target.closest('.task-directory');
    if (!anchor) return;
    browse.remove();
    const panel = document.getElementById('session-path');
    const detail = Boolean(anchor.closest('#hub-process'));
    if (!panel || (!detail && !anchor.closest('.session-identity'))) return;
    const source = activeSession(detail);
    const key = identity(source);
    if (!key || source.cwd !== anchor.dataset.path) return;
    browse.onclick = () => {
      panel.hidePopover();
      show(detail, key);
    };
    panel.append(browse);
  }, { capture: true, signal });

  signal.addEventListener('abort', () => {
    dialog?.close();
    option.remove();
    browse.remove();
    css.remove();
  }, { once: true });
}
