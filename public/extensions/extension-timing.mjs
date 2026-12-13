import { ui } from '../i18n.mjs';

export const apiVersion = 1;

const labels = {
  active: ['已启用', 'Active'],
  loading: ['正在启用', 'Loading'],
  off: ['已关闭', 'Off'],
  paused: ['已暂停', 'Paused'],
};

function node(tag, zh, en) {
  const el = document.createElement(tag);
  return zh ? ui(el, zh, '', en) : el;
}

function row({ id, title, state, ms }) {
  const tr = node('tr');
  tr.dataset.id = id;
  tr.dataset.state = state;
  const name = node('th', title);
  name.scope = 'row';
  const time = node('td');
  if (ms != null) time.textContent = (ms < .1 ? '<0.1' : ms.toFixed(1)) + ' ms';
  else if (state === 'loading') time.textContent = '…';
  else {
    time.className = 'untimed';
    ui(time, '未采样', '', 'Not timed');
  }
  tr.append(name, node('td', ...labels[state]), time);
  return tr;
}

export function activate({ signal, block, snapshot, watch }) {
  const css = node('link');
  css.rel = 'stylesheet';
  css.href = '/extensions/extension-timing.css';
  const open = node('button', '查看本页用时', 'View timings');
  open.type = 'button';
  open.className = 'button subtle';
  open.id = 'extension-timing-open';
  open.setAttribute('aria-haspopup', 'dialog');
  open.hidden = true;
  css.onload = () => { open.hidden = false; };
  document.head.append(css);
  block.append(open);
  const settings = block.closest('dialog');
  const settingsClose = document.getElementById('settings-close');
  let dialog, body, frame;
  function refresh() {
    if (!dialog || frame) return;
    // Coalesce concurrent imports. Never rebuild a hidden list, and don't
    // include table construction in the launch time of an unrelated module.
    frame = requestAnimationFrame(() => {
      frame = null;
      const priority = entry => entry.state === 'paused' || entry.state === 'loading';
      const entries = snapshot().sort((a, b) => priority(b) - priority(a) || (b.ms ?? -1) - (a.ms ?? -1));
      body.replaceChildren(...entries.map(row));
    });
  }
  watch(refresh);

  function dismiss() {
    if (!dialog) return;
    cancelAnimationFrame(frame);
    frame = null;
    dialog.close();
    dialog.remove();
    dialog = body = null;
    if (settings.open) (signal.aborted ? settingsClose : open).focus({ preventScroll: true });
  }

  open.onclick = () => {
    if (signal.aborted || !settings.open || dialog) return;
    dialog = node('dialog');
    dialog.id = 'extension-timing-dialog';
    dialog.className = 'session-dialog';
    const header = node('header');
    const title = node('h2', '扩展性能', 'Extension performance');
    title.id = 'extension-timing-title';
    dialog.setAttribute('aria-labelledby', title.id);
    const close = settingsClose.cloneNode(true);
    close.removeAttribute('id');
    close.type = 'button';
    ui(close, '关闭扩展性能', 'aria-label', 'Close extension performance');
    ui(close, '关闭（Esc）', 'title', 'Close (Esc)');
    close.onclick = dismiss;
    header.append(title, close);
    const scroll = node('div');
    scroll.tabIndex = 0;
    const table = node('table');
    const columns = table.createTHead().insertRow();
    columns.append(node('th', '扩展', 'Extension'), node('th', '本页状态', 'Page status'),
      node('th', '最近用时', 'Latest time'));
    body = table.createTBody();
    scroll.append(table);
    const intro = node('p',
      '从导入模块到激活完成的用时，包含异步等待。此处不测量聊天延迟。',
      'Time from import to activation, including async waits. Chat latency is not measured.');
    const footnote = node('p',
      '计时前已加载或未成功激活的扩展无采样。刷新可测启动用时，关闭计时会清空记录。',
      'Not timed means loaded earlier or not yet activated. Reload to time startup. Turning timing off clears results.');
    dialog.append(header, intro, scroll, footnote);
    dialog.oncancel = event => { event.preventDefault(); dismiss(); };
    document.body.append(dialog);
    dialog.showModal();
    refresh();
  };
  settings.addEventListener('close', dismiss, { signal });
  signal.addEventListener('abort', () => {
    dismiss();
    css.remove();
    open.remove();
  }, { once: true });
}
