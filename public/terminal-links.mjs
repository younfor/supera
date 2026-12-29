const limit = 8192;

export function terminalHref(raw) {
  if (typeof raw !== 'string' || raw.length > limit || /[\s\\\p{Cc}\p{Cf}]/u.test(raw)) return null;
  const authority = /^https?:\/\/([^/?#]+)/i.exec(raw)?.[1];
  if (!authority || authority.includes('@')) return null;
  try {
    const url = new URL(raw);
    return url.hostname && !url.username && !url.password ? url.href : null;
  } catch { return null; }
}

const LOCAL_IMAGE_PATH = /\.(?:png|jpe?g|webp|gif)$/i;
export function terminalImagePath(raw) {
  if (typeof raw !== 'string' || raw.length > 2048 || /[\s\\\p{Cc}\p{Cf}]/u.test(raw)) return null;
  let value = raw;
  if (/^file:\/\//i.test(value)) {
    try {
      const url = new URL(value);
      if (url.hostname && url.hostname !== 'localhost') return null;
      value = decodeURIComponent(url.pathname);
    } catch { return null; }
  }
  if (!value.startsWith('/') || value.startsWith('//') || !LOCAL_IMAGE_PATH.test(value)) return null;
  return value;
}

function resolveTerminalTarget(raw, origin) {
  const web = terminalHref(raw);
  if (web) return web;
  const imagePath = terminalImagePath(raw);
  if (!imagePath || !origin || !/^https?:\/\//i.test(origin)) return null;
  try {
    return new URL('/api/local-image?path=' + encodeURIComponent(imagePath), origin).href;
  } catch { return null; }
}

// xterm 6 caches providers for a row even when an unhovered link is overwritten.
// Its public buffer exposes the label but only the OSC service knows its target.
const oscId = cell => cell.hasExtendedAttrs?.() && cell.extended.urlId;
function currentOsc(terminal, text, { start, end }) {
  const buffer = terminal.buffer.active;
  if (start.y > buffer.length || end.x > terminal.cols) return false;
  const line = buffer.getLine(start.y - 1);
  const cell = line?.getCell(start.x - 1);
  if (!cell) return false;
  const id = oscId(cell);
  if (!id || terminal._core?._oscLinkService?.getLinkData(id)?.uri !== text) return false;
  for (let x = start.x - 1; x < end.x; x++) {
    if (!line.getCell(x, cell) || cell.isInvisible() || oscId(cell) !== id) return false;
  }
  return true;
}

function urlEnd(text, from) {
  const brackets = [];
  let i = from;
  for (; i < text.length; i++) {
    const ch = text[i];
    if (/[\s<>"‘’“”。，、！？；：（）【】《》「」『』]/.test(ch) || ch === '\x60') break;
    const open = '([{'.indexOf(ch);
    if (open >= 0) brackets.push(')]}'[open]);
    else if (')]}'.includes(ch) && ch !== brackets.pop()) break;
  }
  while (i > from && ".,:;!?'…([{".includes(text[i - 1])) i--;
  return i;
}

// Read one complete logical line on demand. Keep a cell offset for each UTF-16
// unit so combining marks, wide glyphs and soft wraps don't shift hit targets.
function bareLinks(terminal, y) {
  const { cols } = terminal;
  const buffer = terminal.buffer.active;
  const rows = Math.min(64, Math.floor(limit / cols));
  let first = y - 1, last = first;
  if (!rows || first < 0 || first >= buffer.length) return [];
  while (buffer.getLine(first).isWrapped) {
    if (!first || last - first + 1 >= rows) return [];
    first--;
  }
  while (last + 1 < buffer.length && buffer.getLine(last + 1).isWrapped) {
    if (last - first + 1 >= rows) return [];
    last++;
  }

  let text = '';
  const offsets = [];
  const cell = buffer.getNullCell();
  for (let row = first; row <= last; row++) {
    const line = buffer.getLine(row);
    for (let x = 0; x < cols; x++) {
      if (!line.getCell(x, cell)) return [];
      const width = cell.getWidth();
      if (!width) continue;
      let chars = cell.getChars();
      // A wide glyph pushed to the next row leaves a null padding cell.
      if (!chars && x === cols - 1 && row < last && buffer.getLine(row + 1).getCell(0)?.getWidth() === 2) continue;
      if (cell.isInvisible() || oscId(cell)) chars = '\0';
      text += chars || ' ';
      if (text.length > limit) return [];
      while (offsets.length < text.length) offsets.push(row * cols + x + width - 1);
    }
  }

  const position = n => ({ x: n % cols + 1, y: Math.floor(n / cols) + 1 });
  const links = [];
  const covered = [];
  const scheme = /https?:\/\//ig;
  for (let match; (match = scheme.exec(text));) {
    const at = match.index;
    if (at && /[\w@.+/-]/.test(text[at - 1])) continue;
    const until = urlEnd(text, scheme.lastIndex);
    scheme.lastIndex = until;
    const raw = text.slice(at, until);
    const start = position(offsets[at]), end = position(offsets[until - 1]);
    if (start.y <= y && y <= end.y && terminalHref(raw)) {
      links.push({ text: raw, range: { start, end } });
      covered.push([at, until]);
    }
  }
  const localImg = /(?:file:\/\/)?\/[^\s<>"'`()\[\]{}|\\\u0000-\u001f]+?\.(?:png|jpe?g|webp|gif)(?=$|[\s<>"'`()\[\]{}.,:;!?'’”）。，、！？；：】》」』])/ig;
  for (let match; (match = localImg.exec(text));) {
    const at = match.index;
    const until = at + match[0].length;
    if (at && /[\w:@.-]/.test(text[at - 1])) continue;
    if (covered.some(([s, e]) => at < e && until > s)) continue;
    const raw = match[0];
    const start = position(offsets[at]), end = position(offsets[until - 1]);
    if (start.y <= y && y <= end.y && terminalImagePath(raw)) {
      links.push({ text: raw, range: { start, end } });
    }
  }
  return links;
}

export function attachTerminalLinks(terminal) {
  const element = terminal.element;
  const page = element.ownerDocument;
  const origin = page.defaultView?.location?.origin || '';
  const listeners = new AbortController();
  const { signal } = listeners;
  let down;
  element.addEventListener('mousedown', event => {
    down = event.isTrusted && !event.button && !event.ctrlKey ? event : null;
  }, { capture: true, signal });
  element.addEventListener('mouseleave', () => { down = null; }, { signal });
  element.addEventListener('mouseup', () => { down = null; }, { signal });

  // Both providers use xterm's default hover underline and pointer.
  const leave = () => element.removeAttribute('title');
  function handlers(current) {
    return {
      hover(event, text, range) {
        const href = resolveTerminalTarget(text, origin);
        if (href && current(text, range)) element.title = href;
        else leave();
      },
      leave,
      activate(event, text, range) {
        if (!down || !event.isTrusted || event.type !== 'mouseup' || event.button || event.ctrlKey ||
            event.defaultPrevented || terminal.hasSelection() ||
            Math.hypot(event.clientX - down.clientX, event.clientY - down.clientY) > 4) return;
        const href = resolveTerminalTarget(text, origin);
        if (!href || element.title !== href || !current(text, range)) return leave();
        if (page.documentElement.dataset.superaMac !== 'true') {
          page.defaultView.open(href, '_blank', 'noopener,noreferrer');
          return;
        }
        // The isolated client consumes this while mouseup bubbles. Microtasks
        // can run between native event listeners, so defer fallback cleanup.
        element.dataset.superaTerminalHref = href;
        setTimeout(() => { delete element.dataset.superaTerminalHref; }, 0);
      },
    };
  }
  terminal.options.linkHandler = handlers((text, range) => currentOsc(terminal, text, range));
  const provider = terminal.registerLinkProvider({
    provideLinks(y, callback) {
      const links = bareLinks(terminal, y);
      // xterm may synchronously hover in callback(), then reuse the same
      // objects after the row changes. Only cached hits need a fresh read.
      let fresh = true;
      for (const link of links) {
        const { start, end } = link.range;
        Object.assign(link, handlers(() => fresh || bareLinks(terminal, y).some(({ text, range }) =>
          text === link.text && range.start.x === start.x && range.start.y === start.y &&
          range.end.x === end.x && range.end.y === end.y)));
      }
      callback(links);
      fresh = false;
    },
  });
  return () => {
    listeners.abort();
    provider.dispose();
    terminal.options.linkHandler = null;
    delete element.dataset.superaTerminalHref;
    leave();
  };
}
