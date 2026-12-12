import { decorateMarkdown } from './extensions.mjs';
import { marked } from './vendor/marked.mjs';

// Consume GFM tokens directly. No raw HTML, model-provided attributes,
// embedded images or automatic resource loads.
function node(tag, className) {
  const el = document.createElement(tag);
  if (className) el.className = className;
  return el;
}

function table(token) {
  const box = node('div', 'markdown-table');
  box.tabIndex = 0;
  box.setAttribute('role', 'region');
  box.setAttribute('aria-label', '表格，可左右滚动');
  const grid = node('table');
  const head = node('thead');
  const body = node('tbody');
  function row(cells, heading) {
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
  head.append(row(token.header, true));
  for (const cells of token.rows) body.append(row(cells, false));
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
      case 'image': case 'link': {
        const href = webLink(t.href);
        child = node(href ? 'a' : 'span', href ? 'chat-link' : '');
        if (href) { child.href = href; child.target = '_blank'; child.rel = 'noreferrer noopener'; }
        if (!t.tokens?.length) child.textContent = t.text || '链接';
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

const sources = new WeakMap();
export function markdown(body, text) {
  if (sources.get(body) === text) return;
  const fragment = document.createDocumentFragment();
  try {
    render(fragment, marked.lexer(text, { gfm: true, breaks: true }));
  } catch {
    fragment.replaceChildren(document.createTextNode(text));
  }
  const offsets = [...body.querySelectorAll('.markdown-table, pre')].map(box => box.scrollLeft);
  body.replaceChildren(fragment);
  if (offsets.some(Boolean)) body.querySelectorAll('.markdown-table, pre').forEach((box, i) => { box.scrollLeft = offsets[i] || 0; });
  body.classList.add('markdown');
  decorateMarkdown(body);
  sources.set(body, text);
}
