import { ui } from './i18n.mjs';
import { streamPrefix } from './workspace.mjs';
import { decorateMarkdown } from './extensions.mjs';
import { marked } from './vendor/marked.mjs';

// Consume GFM tokens directly. No raw HTML, model-provided attributes,
// embedded images or automatic resource loads.
function node(tag, className) {
  const el = document.createElement(tag);
  if (className) el.className = className;
  return el;
}

function tableRow(cells, heading = false) {
  const line = node('tr');
  for (const cell of cells) {
    const item = node(heading ? 'th' : 'td');
    if (heading) item.scope = 'col';
    if (cell.align) item.style.textAlign = cell.align;
    render(item, cell.tokens);
    line.append(item);
  }
  return line;
}

function table(token) {
  const box = node('div', 'markdown-table');
  box.tabIndex = 0;
  box.setAttribute('role', 'region');
  ui(box, '表格，可左右滚动', 'aria-label');
  const grid = node('table');
  const head = node('thead');
  const body = node('tbody');
  head.append(tableRow(token.header, true));
  for (const cells of token.rows) body.append(tableRow(cells));
  grid.append(head, body);
  box.append(grid);
  return box;
}

function webLink(href) {
  try {
    const url = new URL(href);
    if (['http:', 'https:'].includes(url.protocol) && !url.username && !url.password) return url.href;
  } catch { /* Render the label alone. */ }
}

const LOCAL_IMAGE_EXT = /\.(?:png|jpe?g|webp|gif)$/i;
function localImageLink(raw) {
  if (typeof raw !== 'string') return null;
  let value = raw.trim();
  if (!value || value.length > 2048 || /[\u0000-\u001f\u007f]/.test(value)) return null;
  if (/^file:\/\//i.test(value)) {
    try {
      const url = new URL(value);
      if (url.hostname && url.hostname !== 'localhost') return null;
      value = decodeURIComponent(url.pathname);
    } catch { return null; }
  }
  if (!value.startsWith('/') || !LOCAL_IMAGE_EXT.test(value)) return null;
  const name = value.split('/').pop() || value;
  return { path: value, name, src: '/api/local-image?path=' + encodeURIComponent(value) };
}

function render(parent, tokens) {
  for (const t of tokens) {
    let child;
    switch (t.type) {
      case 'space': case 'def': continue;
      case 'table': parent.append(table(t)); continue;
      case 'paragraph': child = node('p', 'chat-line'); break;
      case 'heading': child = node('h' + Math.max(2, t.depth), 'chat-line'); break;
      case 'list':
        child = node(t.ordered ? 'ol' : 'ul');
        if (t.ordered) child.start = t.start;
        render(child, t.items);
        parent.append(child);
        continue;
      case 'list_item': child = node('li'); break;
      case 'blockquote': case 'em': case 'strong': case 'del': case 'hr': case 'br': child = node(t.type); break;
      case 'codespan': child = node('code', 'chat-code-inline'); child.textContent = t.text; break;
      case 'code': {
        child = node('pre', 'chat-code');
        const language = t.lang?.split(/\s/)[0];
        if (/^[a-zA-Z0-9_+.#-]{1,24}$/.test(language || '')) child.dataset.language = language;
        const code = node('code');
        code.textContent = t.text;
        child.append(code);
        break;
      }
      case 'image': {
        const localImg = localImageLink(t.href);
        if (localImg) {
          const figure = node('figure', 'chat-md-image');
          const trigger = node('button', 'chat-md-image-btn');
          trigger.type = 'button';
          trigger.dataset.localImageSrc = localImg.src;
          trigger.dataset.localImageAlt = t.text || localImg.name;
          trigger.setAttribute('aria-haspopup', 'dialog');
          const img = node('img');
          img.src = localImg.src;
          img.alt = t.text || localImg.name;
          img.loading = 'lazy';
          img.decoding = 'async';
          img.addEventListener('error', () => { figure.dataset.broken = 'true'; }, { once: true });
          trigger.append(img);
          const bar = node('figcaption', 'chat-md-image-bar');
          const caption = node('span', 'chat-md-image-caption');
          caption.textContent = t.text || localImg.name;
          caption.title = localImg.path;
          const openLink = node('a', 'chat-link chat-md-image-open');
          openLink.href = localImg.src;
          openLink.target = '_blank';
          openLink.rel = 'noreferrer noopener';
          ui(openLink, '打开原图 ↗');
          bar.append(caption, openLink);
          figure.append(trigger, bar);
          parent.append(figure);
          continue;
        }
        const href = webLink(t.href);
        child = node(href ? 'a' : 'span', href ? 'chat-link' : '');
        if (href) { child.href = href; child.target = '_blank'; child.rel = 'noreferrer noopener'; }
        if (!t.tokens?.length) {
          if (t.text) child.textContent = t.text;
          else ui(child, '链接');
        }
        break;
      }
      case 'link': {
        const href = webLink(t.href);
        const localImg = !href ? localImageLink(t.href) : null;
        if (localImg) {
          child = node('a', 'chat-link chat-local-image-link');
          child.href = localImg.src;
          child.dataset.localImageSrc = localImg.src;
          child.dataset.localImageAlt = t.text || localImg.name;
          child.title = localImg.path;
          child.target = '_blank';
          child.rel = 'noreferrer noopener';
          if (!t.tokens?.length) child.textContent = t.text || localImg.name;
          break;
        }
        child = node(href ? 'a' : 'span', href ? 'chat-link' : '');
        if (href) { child.href = href; child.target = '_blank'; child.rel = 'noreferrer noopener'; }
        if (!t.tokens?.length) {
          if (t.text) child.textContent = t.text;
          else ui(child, '链接');
        }
        break;
      }
      case 'checkbox': parent.append(t.checked ? '☑ ' : '☐ '); continue;
      case 'text': if (t.tokens) { render(parent, t.tokens); continue; }
      default: parent.append(t.text ?? t.raw); continue;
    }
    if (t.tokens) render(child, t.tokens);
    parent.append(child);
  }
}

function updateParagraph(paragraph, tokens) {
  const fresh = document.createDocumentFragment();
  render(fresh, tokens);
  let old = paragraph.firstChild;
  while (old && fresh.firstChild) {
    const next = fresh.firstChild;
    if (old.nodeType === Node.TEXT_NODE && next.nodeType === Node.TEXT_NODE && next.data.startsWith(old.data)) {
      if (next.length > old.length) old.appendData(next.data.slice(old.length));
    } else if (!old.isEqualNode(next)) break;
    old = old.nextSibling;
    next.remove();
  }
  while (old) {
    const next = old.nextSibling;
    old.remove();
    old = next;
  }
  paragraph.append(fresh);
}

const streams = new WeakMap();
function renderStream(body, tokens) {
  const previous = streams.get(body);
  const state = streamPrefix(previous, tokens);
  let start = state.keep;
  const ends = state.ends = previous?.ends.slice(0, start) ?? [];
  let count = ends.at(-1) ?? 0;
  const tail = body.childNodes[count];
  const next = tokens[start];
  if (state.tableRows && tail?.classList?.contains('markdown-table')) {
    const rows = tail.querySelector('tbody');
    while (rows.childElementCount > state.tableRows) rows.lastChild.remove();
    for (const cells of next.rows.slice(state.tableRows)) rows.append(tableRow(cells));
    ends.push(++count);
    start++;
  } else if (state.listItems && tail?.tagName === (next.ordered ? 'OL' : 'UL')) {
    while (tail.childElementCount > state.listItems) tail.lastChild.remove();
    render(tail, next.items.slice(state.listItems));
    ends.push(++count);
    start++;
  } else if (next?.type === 'paragraph' && tail?.tagName === 'P') {
    updateParagraph(tail, next.tokens);
    ends.push(++count);
    start++;
  } else if (next?.type === 'code' && tail?.tagName === 'PRE' &&
      previous?.blocks[start]?.type === 'code' && next.lang === previous.blocks[start].language) {
    const code = tail.firstChild;
    const text = code.firstChild;
    if (text && next.text.startsWith(text.data)) text.appendData(next.text.slice(text.length));
    else code.textContent = next.text;
    ends.push(++count);
    start++;
  }
  // Tokens such as references render zero nodes. Remember actual boundaries.
  const fragment = document.createDocumentFragment();
  for (let i = start; i < tokens.length; i++) {
    render(fragment, [tokens[i]]);
    ends.push(count + fragment.childNodes.length);
  }
  while (body.childNodes.length > count) body.lastChild.remove();
  body.append(fragment);
  streams.set(body, state);
}

const sources = new WeakMap();
export function markdown(body, text, { streaming = false } = {}) {
  if (sources.get(body) === text) return;
  try {
    const tokens = marked.lexer(text, { gfm: true, breaks: true });
    if (streaming || body.classList.contains('hub-stream')) {
      renderStream(body, tokens);
    } else {
      const fragment = document.createDocumentFragment();
      render(fragment, tokens);
      const offsets = [...body.querySelectorAll('.markdown-table, pre')].map(box => box.scrollLeft);
      body.replaceChildren(fragment);
      if (offsets.some(Boolean)) body.querySelectorAll('.markdown-table, pre').forEach((box, i) => { box.scrollLeft = offsets[i] || 0; });
    }
  } catch {
    streams.delete(body);
    body.replaceChildren(document.createTextNode(text));
  }
  body.classList.add('markdown');
  decorateMarkdown(body);
  sources.set(body, text);
}
