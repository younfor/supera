import { ui } from '../i18n.mjs';
import { popoverOpen, preparePopover } from '../controls.mjs';

export function activate({ signal }) {
  const panel = document.createElement('div');
  panel.id = 'session-path';
  panel.popover = 'auto';
  preparePopover(panel, null, signal);
  panel.setAttribute('role', 'group');
  ui(panel, '工作目录', 'aria-label');
  const label = document.createElement('span');
  ui(label, '工作目录');
  const copy = document.createElement('button');
  copy.type = 'button';
  copy.className = 'button subtle';
  const path = document.createElement('code');
  const status = document.createElement('span');
  status.setAttribute('role', 'status');
  panel.append(label, copy, path, status);
  document.body.append(panel);
  document.documentElement.classList.add('show-directory');

  let anchor;
  const fallbackAnchor = () => document.querySelector('#session-menu > summary');
  const visibleAnchor = () => (anchor?.getClientRects().length ? anchor : fallbackAnchor());
  const resize = new ResizeObserver(position);
  function position() {
    if (!popoverOpen(panel)) return;
    const host = visibleAnchor();
    if (!host?.getClientRects().length) return panel.hidePopover();
    const box = host.getBoundingClientRect();
    const frame = window.visualViewport;
    const x = (frame?.offsetLeft || 0) + 8;
    const y = (frame?.offsetTop || 0) + 8;
    const bottom = y + (frame?.height || innerHeight) - 16;
    const right = x + (frame?.width || innerWidth) - 16;
    panel.style.left = Math.max(x, Math.min(box.left, right - panel.offsetWidth)) + 'px';
    const top = bottom - box.bottom > panel.offsetHeight + 8 ? box.bottom + 6 : box.top - panel.offsetHeight - 6;
    panel.style.top = Math.max(y, Math.min(top, bottom - panel.offsetHeight)) + 'px';
  }
  document.addEventListener('click', event => {
    const target = event.target.closest('.task-directory');
    if (!target) return;
    anchor = target;
    ui(copy, '复制路径');
    ui(status, '');
    path.textContent = target.dataset.path;
  }, { signal, capture: true });
  panel.addEventListener('beforetoggle', event => {
    resize.disconnect();
    if (event.newState === 'closed') { anchor = null; return; }
    if (!anchor) return event.preventDefault();
    const host = visibleAnchor();
    if (host) resize.observe(host);
    resize.observe(panel);
    requestAnimationFrame(position);
  });
  panel.addEventListener('toggle', event => {
    if (event.newState === 'open') position();
  });
  window.addEventListener('resize', position, { signal });
  window.addEventListener('scroll', event => {
    if (anchor && (event.target === window || event.target.contains?.(anchor))) panel.hidePopover();
  }, { signal, capture: true, passive: true });
  copy.addEventListener('click', async () => {
    const source = anchor;
    try {
      await navigator.clipboard.writeText(path.textContent);
      if (source === anchor) ui(copy, '已复制');
    } catch {
      if (source !== anchor) return;
      window.getSelection().selectAllChildren(path);
      ui(status, '路径已选中，请手动复制。');
    }
  });
  signal.addEventListener('abort', () => {
    resize.disconnect();
    panel.remove();
    document.documentElement.classList.remove('show-directory');
  }, { once: true });
}
