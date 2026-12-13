import { icon } from '../controls.mjs';
import { ui } from '../i18n.mjs';

export const apiVersion = 1;

function node(tag, cls, zh, en) {
  const item = document.createElement(tag);
  item.className = cls;
  if (tag === 'button') item.type = 'button';
  return zh ? ui(item, zh, '', en) : item;
}

function label(button, zh, en) {
  ui(button, zh, 'aria-label', en);
  return ui(button, zh, 'title', en);
}

function available(session) {
  return session?.id && session.cwd && !session.temporary && !session.archived && session.state !== 'finished' &&
    Number.isSafeInteger(session.createdAt);
}

function identity({ id, cwd, harness, revision = '', createdAt }) {
  return JSON.stringify([id, cwd, harness, revision, createdAt]);
}

function browser(session, current, invoke, signal, changes) {
  const origin = identity(session);
  const { cwd, harness, revision = '', createdAt } = session;
  const dialog = node('dialog', 'session-dialog project-browser');
  const header = node('header', 'project-top');
  const title = node('h2', '', '项目文件', 'Project files');
  title.id = 'project-title';
  title.tabIndex = -1;
  title.autofocus = true;
  dialog.setAttribute('aria-labelledby', title.id);
  const refresh = label(node('button', 'project-refresh', '刷新', 'Refresh'), '刷新目录', 'Refresh folder');
  const close = label(node('button', 'project-close', '×'), '关闭', 'Close');
  const diff = node('button', 'project-diff', '工作区改动', 'Changes');
  diff.hidden = !changes;
  header.append(title, diff, refresh, close);

  const columns = node('div', 'project-columns');
  const sidebar = node('section', 'project-sidebar');
  const crumbs = node('nav', 'project-crumbs');
  ui(crumbs, '文件夹路径', 'aria-label', 'Folder path');
  const filter = node('input', 'project-filter');
  filter.type = 'search';
  filter.spellcheck = false;
  filter.autocomplete = 'off';
  filter.setAttribute('aria-keyshortcuts', '/');
  ui(filter, '筛选当前文件夹', 'placeholder', 'Filter this folder');
  ui(filter, '筛选当前文件夹', 'aria-label', 'Filter this folder');
  const list = node('div', 'project-list');
  sidebar.append(crumbs, filter, list);

  const detail = node('section', 'project-detail');
  const fileBar = node('div', 'project-heading');
  const back = node('button', 'project-back', '‹ 文件', '‹ Files');
  const fileName = node('strong', 'project-name');
  const copy = node('button', 'project-copy');
  const status = node('span', 'project-status');
  status.setAttribute('role', 'status');
  const area = node('div', 'project-area');
  fileBar.append(back, fileName, status, copy);
  detail.append(fileBar, area);
  columns.append(sidebar, detail);
  dialog.append(header, columns, node('footer', '', '只读 · 仅显示 Git 已跟踪的文件，隐藏和忽略项除外。',
    'Read-only · Tracked files only. Hidden and ignored items are omitted.'));
  document.body.append(dialog);

  let pending, selected, source;
  let rows = [];
  let stack = [{ name: cwd.split('/').at(-1) }];
  const cancel = () => pending?.abort();

  function reset() {
    selected?.removeAttribute('aria-current');
    selected = source = null;
    copy.hidden = true;
    ui(status, '');
    ui(fileName, '文件预览', '', 'Preview');
    fileName.removeAttribute('title');
    ui(area, '选择文件查看内容。', '', 'Select a file to preview.');
    delete dialog.dataset.preview;
  }

  function valid() {
    const now = current();
    if (!dialog.open || signal.aborted) return false;
    if (available(now) && origin === identity(now)) return true;
    cancel();
    reset();
    refresh.disabled = diff.disabled = filter.disabled = true;
    rows = [];
    crumbs.replaceChildren();
    ui(list, '会话已变化，请重新预览。');
    return false;
  }

  async function request(item, display, apply) {
    cancel();
    if (!valid()) return;
    pending = new AbortController();
    const abort = AbortSignal.any([signal, pending.signal]);
    try {
      const data = await invoke(session, { cwd, harness, revision, createdAt, item }, abort);
      if (!abort.aborted && valid()) apply(data);
    } catch (error) {
      if (!abort.aborted && valid()) ui(display, error.message);
    }
  }

  function preview(row, item) {
    reset();
    selected = row;
    row.setAttribute('aria-current', 'true');
    fileName.textContent = item.name;
    fileName.title = [...stack.map(folder => folder.name), item.name].join('/');
    dialog.dataset.preview = 'true';
    if (back.getClientRects().length) back.focus({ preventScroll: true });
    ui(area, '读取文件…', '', 'Loading file…');
    void request(item.id, area, ({ text }) => {
      const code = node('pre', 'project-code');
      code.tabIndex = 0;
      code.setAttribute('aria-label', item.name);
      const lines = text.split(/\r\n?|\n/);
      if (lines.at(-1) === '') lines.pop();
      for (const [i, value] of lines.entries()) {
        const line = node('span', 'project-line');
        line.textContent = value;
        line.dataset.line = String(i + 1);
        code.append(line);
      }
      if (!lines.length) { ui(area, '空文件', '', 'Empty file'); return; }
      area.replaceChildren(code);
      source = { text, code };
      copy.hidden = false;
      ui(copy, '复制', '', 'Copy');
    });
  }

  function render() {
    const query = filter.value.trim().normalize().toLowerCase();
    const buttons = rows.filter(row => row.search.includes(query)).map(row => row.button);
    list.replaceChildren(...buttons);
    if (!buttons.length) {
      if (query) ui(list, '没有匹配的文件。', '', 'No matching files.');
      else ui(list, '没有可显示的文件。', '', 'No files to show.');
    }
    if (selected && !selected.isConnected) { cancel(); reset(); }
  }

  function row(item) {
    const button = node('button', 'project-item');
    button.title = item.name;
    const name = node('span', '');
    name.textContent = item.name;
    button.append(icon(item.directory ? 'folder' : 'file'), name);
    if (item.directory) {
      button.classList.add('folder');
      ui(button, '进入文件夹 ' + item.name, 'aria-label', 'Open folder ' + item.name);
      button.onclick = () => {
        Object.assign(stack.at(-1), { filter: filter.value, scroll: list.scrollTop });
        load([...stack, item], true);
      };
    } else button.onclick = () => preview(button, item);
    return { button, search: item.name.normalize().toLowerCase() };
  }

  function load(path, navigate = false) {
    reset();
    if (!valid()) return;
    const previous = stack[path.length];
    const folder = path.at(-1);
    const scroll = navigate ? folder.scroll || 0 : list.scrollTop;
    if (navigate) filter.value = folder.filter || '';
    stack = path;
    rows = [];
    crumbs.replaceChildren();
    for (const [i, entry] of stack.entries()) {
      const part = node('button', 'project-crumb');
      part.textContent = part.title = entry.name;
      if (i) crumbs.append(' / ');
      if (entry === folder) {
        part.disabled = true;
        part.setAttribute('aria-current', 'location');
      } else part.onclick = () => load(stack.slice(0, i + 1), true);
      crumbs.append(part);
    }
    crumbs.scrollLeft = crumbs.scrollWidth;
    ui(list, '读取目录…', '', 'Loading folder…');
    filter.disabled = true;
    void request(folder.id, list, ({ items }) => {
      rows = items.map(row);
      filter.disabled = false;
      render();
      list.scrollTop = scroll;
      if (navigate && !dialog.contains(document.activeElement)) {
        const former = rows.find(r => r.button.title === previous?.name)?.button;
        (former?.isConnected ? former : list.querySelector('button') || refresh).focus();
      }
    });
  }

  function returnToList() {
    const origin = selected;
    cancel();
    reset();
    origin?.focus({ preventScroll: true });
    origin?.scrollIntoView({ block: 'nearest' });
  }
  filter.oninput = () => { render(); list.scrollTop = 0; };
  refresh.onclick = () => load(stack);
  close.onclick = () => dialog.close();
  back.onclick = returnToList;
  diff.onclick = () => {
    if (!valid() || !changes?.isConnected) return;
    dialog.close();
    changes.click();
  };
  copy.onclick = async () => {
    if (!source || !valid()) return;
    const active = source;
    try {
      await navigator.clipboard.writeText(active.text);
      if (source === active && valid()) ui(copy, '已复制', '', 'Copied');
    } catch {
      if (source === active && valid()) {
        document.getSelection().selectAllChildren(active.code);
        ui(status, '已选中，请手动复制。', '', 'Selected. Copy manually.');
      }
    }
  };
  dialog.addEventListener('keydown', event => {
    if (event.isComposing || event.altKey || event.ctrlKey || event.metaKey || event.repeat) return;
    if (event.key === 'Escape' && event.target === filter && filter.value) {
      filter.value = '';
      render();
    } else if (event.key === 'Escape' && back.getClientRects().length) returnToList();
    else if (event.key === 'Enter' && event.target === filter) list.querySelector('button')?.click();
    else if (event.key === 'ArrowDown' && event.target === filter) list.querySelector('button')?.focus();
    else if (event.key === 'ArrowDown' && list.contains(event.target)) event.target.nextElementSibling?.focus();
    else if (event.key === 'ArrowUp' && list.contains(event.target)) (event.target.previousElementSibling || filter).focus();
    else if (event.target !== filter && event.key === '/' && filter.getClientRects().length) filter.focus();
    else if (event.target !== filter && event.key === 'Backspace' && stack.length > 1) load(stack.slice(0, -1), true);
    else return;
    event.preventDefault();
  });
  dialog.addEventListener('click', event => { if (event.target === dialog) dialog.close(); });
  dialog.addEventListener('close', () => {
    cancel();
    source = null;
    dialog.remove();
  }, { once: true });
  dialog.showModal();
  load(stack);
  return dialog;
}

export function activate({ activeSession, invoke, signal }) {
  const css = node('link', '');
  css.rel = 'stylesheet';
  css.href = '/extensions/project-files.css';
  document.head.append(css);
  let dialog;
  const browse = node('button', 'button subtle browse-project', '浏览文件', 'Browse files');
  browse.setAttribute('aria-haspopup', 'dialog');

  function show(detail, target) {
    if (dialog?.open || signal.aborted) return;
    const current = () => activeSession(detail);
    const session = current();
    if (!available(session) || (target && identity(session) !== target)) return;
    const diff = document.querySelector((detail ? '#hub-side header' : '.session-actions') + ' .workspace-changes');
    const viewer = dialog = browser(session, current, invoke, signal, diff);
    viewer.addEventListener('close', () => {
      if (dialog === viewer) dialog = null;
    }, { once: true });
  }

  // Append to the existing popover only for the active header's folder.
  // Folder buttons in historical turns keep their copy-only behavior.
  document.addEventListener('click', event => {
    const anchor = event.target.closest('.task-directory');
    if (!anchor) return;
    browse.remove();
    const panel = document.getElementById('session-path');
    const detail = Boolean(anchor.closest('#hub-process'));
    if (!panel || (!detail && !anchor.closest('.session-identity'))) return;
    const session = activeSession(detail);
    if (!available(session) || session.cwd !== anchor.dataset.path) return;
    const target = identity(session);
    browse.onclick = () => {
      panel.hidePopover();
      show(detail, target);
    };
    panel.append(browse);
  }, { signal, capture: true });

  const shortcuts = ['session-menu', 'hub-side-close'].map((id, i) => {
    const button = label(node('button', 'button subtle icon-button project-shortcut'), '项目文件', 'Project files');
    button.setAttribute('aria-haspopup', 'dialog');
    button.append(icon('folder'));
    button.onclick = () => show(Boolean(i));
    document.getElementById(id).before(button);
    return button;
  });
  signal.addEventListener('abort', () => {
    dialog?.close();
    browse.remove();
    for (const button of shortcuts) button.remove();
    css.remove();
  }, { once: true });
}
