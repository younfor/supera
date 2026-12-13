import { icon } from '../controls.mjs';
import { ui } from '../i18n.mjs';

export const apiVersion = 1;

const paths = new Set([
  'docs', 'doc', 'guide', 'app', 'demo', 'preview', 'examples', 'playground',
  'storybook', 'dist', 'public', 'web', 'site', 'en', 'zh', 'zh-CN',
]);
const announcement = /^ *(?:[➜➤→*-] +)?(?:local(?: url| address)? *:|(?:now |server )?listening (?:at|on)|(?:server |app )?running (?:at|on)|server started (?:at|on)|starting development server at) +(https?:\/\/[^ ]+) *$/i;

// Match the entire announcement before URL normalization. Never strip a query,
// fragment, userinfo or unknown path to turn a rejected link into a valid one.
export function previewAddress(line, ownPort) {
  if (!line || line.length > 180 || /[\x00-\x1f\x7f]/.test(line)) return null;
  const raw = announcement.exec(line)?.[1];
  if (!raw) return null;
  const match = /^(https?:\/\/(?:localhost|127\.0\.0\.1):([1-9]\d{3,4}))(\/[A-Za-z./-]*)?$/.exec(raw);
  if (!match) return null;
  const [, origin, port, path = '/'] = match;
  if (+port < 1024 || +port > 65535 || port === String(ownPort)) return null;
  const parts = path.slice(1).split('/');
  if (!parts.at(-1)) parts.pop();
  if (parts.length > 4 || parts.some((part, i) => !paths.has(part) &&
      !(part === 'index.html' && i === parts.length - 1 && !path.endsWith('/')))) return null;
  return origin + path;
}

// Read only the visible tail of the parsed screen. Don't accept a prefix of
// a wrapped, clipped or still-being-written line (e.g. a split token query).
export function visiblePreview(terminal, ownPort) {
  const buffer = terminal.buffer.active;
  const cursor = buffer.baseY + buffer.cursorY;
  // A tall new terminal may have hundreds of blank rows below the prompt.
  const end = Math.min(buffer.viewportY + terminal.rows, buffer.length, cursor);
  let latest = null;
  for (let i = Math.max(buffer.viewportY, end - 32); i < end; i++) {
    const first = buffer.getLine(i);
    if (!first || first.isWrapped) continue;
    const start = i;
    let line = first;
    let text = '';
    while (i + 1 < end && buffer.getLine(i + 1)?.isWrapped) {
      if (text.length <= 180) text += line.translateToString(false);
      line = buffer.getLine(++i);
    }
    if (buffer.getLine(i + 1)?.isWrapped) continue;
    const candidate = previewAddress(text + line.translateToString(true), ownPort);
    if (candidate && !concealed(buffer, start, i)) latest = candidate;
  }
  return latest;
}

function concealed(buffer, start, end) {
  const cell = buffer.getNullCell();
  for (let i = start; i <= end; i++) {
    const line = buffer.getLine(i);
    for (let x = 0; x < line.length; x++) {
      if (line.getCell(x, cell)?.isInvisible()) return true;
    }
  }
  return false;
}

function localPage() {
  return ['127.0.0.1', 'localhost'].includes(location.hostname) &&
    !document.querySelector('script[src="/_phone.mjs"],script[data-supera-ssh]');
}

export function activate({ host, signal, register }) {
  if (signal.aborted || !localPage()) return;
  const css = document.createElement('link');
  css.rel = 'stylesheet';
  css.href = '/extensions/run-preview.css';
  document.head.append(css);
  let terminal, link, pending;
  const subscriptions = [];

  function current() {
    if (signal.aborted || document.hidden || !localPage()) return null;
    const view = host.current();
    const screen = view?.element;
    return screen?.isConnected && screen.closest('#terminal-surface') &&
      !screen.closest('[hidden],[inert]') && screen.getClientRects().length ? view : null;
  }

  function clearLink() {
    if (!link) return;
    link.removeAttribute('href');
    link.remove();
    link = null;
  }

  function detach() {
    clearTimeout(pending);
    pending = null;
    for (const subscription of subscriptions.splice(0)) subscription.dispose();
    clearLink();
    terminal = null;
  }

  function render() {
    pending = null;
    if (!terminal || current() !== terminal) return detach();
    const address = visiblePreview(terminal, location.port);
    if (!address) return clearLink();
    if (link?.href === address) return;
    clearLink();
    const source = terminal;
    const anchor = document.createElement('a');
    anchor.className = 'run-preview';
    anchor.dataset.superaPreview = '';
    anchor.target = '_blank';
    anchor.rel = 'noopener noreferrer';
    anchor.href = address;
    anchor.title = address;
    ui(anchor, '打开本机预览 ' + address, 'aria-label', 'Open local preview ' + address);
    anchor.append(ui(document.createElement('span'), '预览', '', 'Preview'), ':' + anchor.port, icon('open'));
    function verify(event) {
      if (!event.isTrusted || link !== anchor || anchor.href !== address || current() !== source ||
          visiblePreview(source, location.port) !== address) {
        event.preventDefault();
        event.stopPropagation();
      }
    }
    anchor.addEventListener('click', verify);
    anchor.addEventListener('auxclick', verify);
    // Use an existing toolbar slot so the detected line never changes the
    // size of the underlying PTY, including in the narrower summary pane.
    const detail = source.element.closest('#hub-terminal');
    document.getElementById(detail ? 'hub-side-close' : 'terminal-find').before(anchor);
    link = anchor;
  }

  function schedule() {
    if (terminal && !pending) pending = setTimeout(render, 150);
  }

  function update() {
    const next = current();
    if (next === terminal) return;
    detach();
    if (!next) return;
    terminal = next;
    subscriptions.push(next.onWriteParsed(schedule), next.onScroll(schedule), next.onResize(schedule));
    schedule();
  }

  document.addEventListener('visibilitychange', update, { signal });
  window.addEventListener('pagehide', detach, { signal });
  window.addEventListener('pageshow', update, { signal });
  signal.addEventListener('abort', () => {
    detach();
    css.remove();
    document.dispatchEvent(new Event('supera:preview-off'));
  }, { once: true });
  register({ update });
  update();
}
