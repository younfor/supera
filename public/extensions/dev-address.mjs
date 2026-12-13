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
function addresses(terminal, ownPort) {
  const buffer = terminal.buffer.active;
  const cursor = buffer.baseY + buffer.cursorY;
  // A tall new terminal may have hundreds of blank rows below the prompt.
  const end = Math.min(buffer.viewportY + terminal.rows, buffer.length, cursor);
  const results = new Set();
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
    if (candidate && !concealed(buffer, start, i)) {
      results.delete(candidate);
      results.add(candidate);
    }
  }
  return [...results];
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

export function localPage() {
  return ['127.0.0.1', 'localhost'].includes(location.hostname) &&
    !document.querySelector('script[src="/_phone.mjs"],script[data-supera-ssh]');
}

export function visiblePreview(terminal, ownPort) {
  return addresses(terminal, ownPort).at(-1) ?? null;
}

// Each visible xterm needs only one timer and one pass over the screen,
// regardless of which local UI consumers are enabled. No replay buffer.
const feeds = new WeakMap();
export function subscribe(terminal, receive) {
  let feed = feeds.get(terminal);
  if (!feed) {
    const listeners = new Set();
    let timer;
    function schedule() {
      timer ??= setTimeout(() => {
        timer = null;
        let results;
        // A consumer checks attachment and visibility before reading.
        const read = () => results ??= addresses(terminal, location.port);
        for (const listen of listeners) listen(read);
      }, 150);
    }
    const handlers = [terminal.onWriteParsed(schedule), terminal.onScroll(schedule), terminal.onResize(schedule)];
    feed = { listeners, schedule, stop() {
      clearTimeout(timer);
      for (const handler of handlers) handler.dispose();
    } };
    feeds.set(terminal, feed);
  }
  feed.listeners.add(receive);
  feed.schedule();
  return () => {
    if (!feed.listeners.delete(receive) || feed.listeners.size) return;
    feed.stop();
    feeds.delete(terminal);
  };
}

export function watchTerminal(host, signal, show) {
  let terminal, unsubscribe, suspended = false;
  function current() {
    if (signal.aborted || suspended || document.hidden || !localPage()) return null;
    const view = host.current();
    const screen = view?.element;
    return screen?.isConnected && screen.closest('#terminal-surface') &&
      !screen.closest('[hidden],[inert]') && screen.getClientRects().length ? view : null;
  }
  function detach() {
    if (!terminal) return;
    unsubscribe();
    terminal = unsubscribe = null;
    show(null, []);
  }
  function update() {
    const next = current();
    if (next === terminal) return;
    detach();
    if (!next) return;
    terminal = next;
    unsubscribe = subscribe(terminal, read => {
      if (current() !== next) return detach();
      show(next, read());
    });
  }
  document.addEventListener('visibilitychange', update, { signal });
  window.addEventListener('pagehide', () => { suspended = true; detach(); }, { signal });
  window.addEventListener('pageshow', () => { suspended = false; update(); }, { signal });
  signal.addEventListener('abort', detach, { once: true });
  return { current, update };
}
