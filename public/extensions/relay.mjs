import { icon } from '../controls.mjs';

export const apiVersion = 1;

// A marker is part of the received text, never proof of identity or delivery.
// No lookups of other sessions, no actions, and no parsing the content as HTML.
export function parseRelay(text) {
  if (typeof text !== 'string' || !text.startsWith('<hc ')) return;
  const match = /^<hc from="((?:[a-z0-9_-]{1,32}\/)?t[0-9a-z]+)(?: ([a-z0-9_-]{1,32}))?"(?: reach="hc send \1 when done or stuck")?>([\s\S]+)<\/hc>$/u.exec(text);
  if (!match || !match[3].trim() || /<\/?hc(?:\s|>)/u.test(match[3])) return;
  return { address: match[1], name: match[2], content: match[3].trim() };
}

function el(tag, text, className) {
  const item = document.createElement(tag);
  if (text) item.textContent = text;
  if (className) item.className = className;
  return item;
}

function render(text) {
  const source = parseRelay(text);
  if (!source) return;
  const { name, address, content } = source;
  const card = el('section', '', 'relay-card');
  card.setAttribute('role', 'note');
  const head = el('div', '', 'relay-source');
  head.title = '来源取自消息中的标记，未经身份验证';
  head.append(icon('current'), el('strong', name || address));
  if (name) head.append(el('span', address));
  head.append(el('span', '→'), el('span', '当前会话'));
  const body = el('div', content, 'relay-content');
  card.append(head);
  if (content.length <= 220 && content.split('\n').length <= 4) card.append(body);
  else {
    const details = el('details');
    const summary = el('summary');
    summary.append(el('span', content.slice(0, 150)), icon('down'));
    details.append(summary, body);
    card.append(details);
  }
  return card;
}

export function activate({ register, signal }) {
  const css = el('link');
  css.rel = 'stylesheet';
  css.href = new URL('./relay.css', import.meta.url);
  document.head.append(css);
  signal.addEventListener('abort', () => css.remove(), { once: true });
  register(render);
}
