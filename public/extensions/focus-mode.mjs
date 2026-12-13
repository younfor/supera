import { readingAnchor, restoreRowOffset } from '../controls.mjs';
import { ui } from '../i18n.mjs';
import { atChatEnd, compactWorkspaceQuery } from '../workspace.mjs';

export const apiVersion = 1;
const byId = id => document.getElementById(id);

function button(id, zh, en, path) {
  const el = document.createElement('button');
  el.id = id;
  el.type = 'button';
  el.hidden = true;
  const icon = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  icon.setAttribute('viewBox', '0 0 24 24');
  icon.setAttribute('aria-hidden', 'true');
  const corners = document.createElementNS(icon.namespaceURI, 'path');
  corners.setAttribute('d', path);
  icon.append(corners);
  el.append(icon, ui(document.createElement('span'), zh, '', en));
  return el;
}

// Reflow only on entry and exit. The visible answer can wrap differently
// at full width. Keep its relative position without rebuilding any rows.
function expand(root, value) {
  const scroller = byId('chat-scroll');
  const reading = !byId('chat-panel').hidden && scroller.clientHeight;
  const pinned = reading && atChatEnd(scroller, 2);
  const anchor = reading && !pinned && readingAnchor(scroller,
    Array.from(byId('chat-history').children, row => [row, row]));
  root.classList.toggle('focus-mode', value);
  if (pinned) scroller.scrollTop = scroller.scrollHeight;
  else if (anchor) restoreRowOffset(scroller, anchor.id, anchor, true);
}

export function activate({ signal }) {
  if (signal.aborted) return;
  const root = document.querySelector('.workspace');
  const active = byId('active-workspace');
  const menu = byId('session-menu');
  const compact = matchMedia(compactWorkspaceQuery);
  const enter = button('focus-mode-enter', '专注模式', 'Focus mode', 'M4 9V4h5m6 0h5v5m0 6v5h-5m-6 0H4v-5');
  const exit = button('focus-mode-exit', '退出专注', 'Exit focus', 'M4 9h5V4m6 0v5h5m0 6h-5v5m-6 0v-5H4');
  enter.className = 'session-rename';
  exit.className = 'button subtle';
  exit.setAttribute('aria-keyshortcuts', 'Escape');
  byId('active-rename').before(enter);
  menu.before(exit);
  const css = document.createElement('link');
  css.rel = 'stylesheet';
  css.href = '/extensions/focus-mode.css';
  let viewing;
  function update() {
    enter.hidden = !css.sheet || compact.matches || Boolean(viewing);
    exit.hidden = !viewing;
  }
  css.onload = update;
  document.head.append(css);

  function leave(refocus) {
    if (!viewing) return;
    viewing.abort();
    viewing = null;
    expand(root, false);
    update();
    if (refocus && !active.hidden) menu.querySelector('summary').focus({ preventScroll: true });
  }
  function escape(event) {
    if (event.key !== 'Escape' || event.defaultPrevented || event.repeat || event.isComposing ||
        event.keyCode === 229 || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    if (menu.open || event.target.closest?.('input, textarea, select, [contenteditable], details, [popover], .terminal-panel, .xterm, .approval-slot') ||
        document.querySelector('dialog[open], [data-popup="open"]') ||
        (typeof menu.showPopover === 'function' && document.querySelector(':popover-open'))) return;
    event.preventDefault();
    leave(true);
  }
  enter.onclick = () => {
    if (signal.aborted || viewing || active.hidden || compact.matches || !css.sheet) return;
    menu.open = false;
    viewing = new AbortController();
    const options = { signal: viewing.signal };
    expand(root, true);
    update();
    exit.focus({ preventScroll: true });
    document.addEventListener('keydown', escape, options);
    // Returning home or explicitly requesting another pane takes precedence.
    const observer = new MutationObserver(() => { if (active.hidden) leave(false); });
    observer.observe(active, { attributeFilter: ['hidden'] });
    viewing.signal.addEventListener('abort', () => observer.disconnect(), { once: true });
    root.addEventListener('click', event => {
      if (event.target.closest('#pair-session, .relay-open')) leave(false);
    }, { ...options, capture: true });
    root.addEventListener('supera:approval-card', event => {
      if (event.target.closest('#hub-side')) leave(document.activeElement === exit);
    }, options);
  };
  exit.onclick = () => leave(true);
  compact.addEventListener('change', () => {
    if (compact.matches) leave(document.activeElement === exit);
    update();
  }, { signal });
  signal.addEventListener('abort', () => {
    leave(document.activeElement === exit);
    for (const node of [enter, exit, css]) node.remove();
  }, { once: true });
}
