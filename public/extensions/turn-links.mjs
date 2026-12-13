import { ui } from '../i18n.mjs';
import { atChatEnd } from '../workspace.mjs';

export const apiVersion = 1;

// Move only the detail pane. scrollIntoView would also move its ancestors
// when the pane is docked below the overview in a compact window.
export function revealExchange(thread, row) {
  if (row.parentElement !== thread || !thread.clientHeight) return false;
  const top = row.getBoundingClientRect().top - thread.getBoundingClientRect().top;
  const inset = Math.min(18, Math.round(thread.clientHeight * 0.08));
  thread.scrollTop += Math.round(top - inset);
  return true;
}

export function activate({ signal, register }) {
  const thread = document.getElementById('hub-thread');
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'button subtle';
  button.append(document.querySelector('#hub-jump svg').cloneNode(true),
    ui(document.createElement('span'), '最新'));
  button.id = 'hub-detail-jump';
  button.setAttribute('aria-controls', thread.id);
  ui(button, '回到最新', 'aria-label');
  ui(button, '回到最新', 'title');
  thread.before(button);

  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  let marked, timer;
  function clear() {
    clearTimeout(timer);
    marked?.classList.remove('turn-located');
    marked = null;
  }
  function sync(atEnd) {
    if (button.hidden !== atEnd) button.hidden = atEnd;
  }
  function locate(row) {
    if (!revealExchange(thread, row)) return false;
    clear();
    marked = row;
    row.classList.add('turn-located');
    timer = setTimeout(clear, 1800);
    return true;
  }
  button.addEventListener('click', () => {
    clear();
    thread.focus({ preventScroll: true });
    thread.scrollTo({ top: thread.scrollHeight, behavior: reduced.matches ? 'instant' : 'smooth' });
  }, { signal });
  signal.addEventListener('abort', () => {
    clear();
    button.remove();
  }, { once: true });
  sync(atChatEnd(thread, 2));
  register({ locate, sync });
}
