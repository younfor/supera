import { ui, original } from '../i18n.mjs';
export const apiVersion = 1;

// Two entry points, one user gesture and at most one launch in flight.
export function activate({ block, openDesktop, signal }) {
  const label = document.querySelector('.rail-footer .engine + span');
  const shortcut = document.createElement('button');
  shortcut.type = 'button';
  shortcut.className = 'desktop-workspace';
  ui(shortcut, '在 Mac 客户端打开此工作区', 'title');
  ui(shortcut, '本地工作区，在 Mac 打开', 'aria-label');
  if (label) ui(shortcut, original(label));
  label?.replaceWith(shortcut);

  const bar = document.createElement('div');
  bar.className = 'desktop-launch';
  const open = document.createElement('button');
  open.type = 'button';
  ui(open, '打开客户端');
  const status = document.createElement('span');
  status.setAttribute('role', 'status');
  bar.append(open, status);
  block.append(bar);

  const notice = document.createElement('div');
  notice.className = 'archive-notice failed';
  const reason = document.createElement('span');
  notice.append(reason);
  let timer;
  async function launch(event) {
    if (signal.aborted || open.disabled || document.documentElement.dataset.superaMac === 'true') return;
    const fromRail = event.currentTarget === shortcut;
    clearTimeout(timer);
    notice.remove();
    open.disabled = shortcut.disabled = true;
    ui(status, '');
    ui(open, '正在打开…');
    try {
      const result = await openDesktop();
      if (result?.opened !== true) throw new Error('未能打开 SuperA，请重试。');
      if (!signal.aborted && !fromRail) ui(status, '已在 Mac 打开');
    } catch (error) {
      if (signal.aborted) return;
      const message = error.name === 'Error' ? error.message : '无法连接本地服务，请稍后重试。';
      if (fromRail) {
        ui(reason, message);
        document.getElementById('archive-notices')?.append(notice);
      } else {
        ui(status, message);
      }
    } finally {
      if (!signal.aborted) {
        open.disabled = shortcut.disabled = false;
        ui(open, '打开客户端');
        timer = setTimeout(() => { ui(status, ''); notice.remove(); }, 6000);
      }
    }
  }
  shortcut.addEventListener('click', launch, { signal });
  open.addEventListener('click', launch, { signal });
  signal.addEventListener('abort', () => {
    clearTimeout(timer);
    notice.remove();
    bar.remove();
    if (label) {
      ui(label, original(label));
      shortcut.replaceWith(label);
    }
  }, { once: true });
}
