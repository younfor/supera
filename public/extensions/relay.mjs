import { ui } from '../i18n.mjs';
import { icon } from '../controls.mjs';

export const apiVersion = 1;

// A marker is part of the received text, never proof of identity or delivery.
// No lookups of other sessions, no actions, and no parsing the content as HTML.
export function parseRelay(text) {
  if (typeof text !== 'string' || !text.startsWith('<hc')) return;
  // Native status notes use a different envelope than explicit messages.
  // Match only a complete note with a footer for that same terminal.
  if (text.startsWith('<hc>')) {
    const exit = /^<hc>(t[0-9a-z]+)(?: ([a-z0-9_-]{1,32}))? exited \(exit (0|[1-9]\d{0,2})\)\. (?:Last lines:\r?\n([\s\S]+?)\r?\n)?Read: hc read \1<\/hc>$/u.exec(text);
    if (exit && Number(exit[3]) <= 255 && !/<\/?hc(?:\s|>)/u.test(exit[4] || '')) {
      return { address: exit[1], name: exit[2], status: 'exited', code: Number(exit[3]), content: exit[4] || '' };
    }
    const blocked = /^<hc>(t[0-9a-z]+)(?: ([a-z0-9_-]{1,32}))? is blocked \((permission|question)\)\. See: hc read \1<\/hc>$/u.exec(text);
    if (blocked) return { address: blocked[1], name: blocked[2], status: blocked[3], content: '' };
    return;
  }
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
  const { name, address, content, status, code } = source;
  const card = el('section', '', 'relay-card');
  card.dataset.relayAddress = address;
  card.setAttribute('role', 'note');
  const head = el('div', '', 'relay-source');
  ui(head, '来源取自消息中的标记，未经身份验证', 'title');
  head.append(icon(status ? 'shell' : 'current'), el('strong', name || address));
  if (name) head.append(el('span', address));
  const body = el('div', content, 'relay-content');
  if (status) {
    card.dataset.relayStatus = status;
    ui(card, '子任务通知', 'aria-label');
    const label = status === 'exited' ? (code === 0 ? '已退出' : '退出码 ' + code)
      : status === 'permission' ? '等待批准' : '等待回答';
    head.append(ui(el('span', '', 'relay-state' + (code === 0 ? '' : ' attention')), label));
    if (content) {
      const details = el('details');
      const summary = el('summary');
      summary.append(head, icon('down'));
      details.append(summary, body);
      card.append(details);
    } else card.append(head);
    return card;
  }
  head.append(el('span', '→'), ui(el('span'), '当前会话'));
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
