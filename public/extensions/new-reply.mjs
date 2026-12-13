import { ui } from '../i18n.mjs';
import { cancelLatestJump } from '../workspace.mjs';

export const apiVersion = 1;

// The detail pane reads a longer history than the overview. An older page
// arriving, a reconnect or a handoff is not itself evidence of a new reply.
export function completedReply(before, after) {
  if (!before?.threadId || before.threadId !== after?.threadId || before === after) return;
  const grouped = Boolean(after.timeline);
  const turns = grouped ? after.timeline : after.trace;
  const previous = (grouped ? before.timeline : before.trace)?.at(-1);
  const last = turns?.at(-1);
  if (!previous || last?.status !== 'completed') return;
  const id = grouped ? 'id' : 'promptId';
  if (!previous[id] || !last[id]) return;
  if (previous[id] === last[id]) {
    if (previous.status !== 'inProgress') return;
  } else if (!turns.some(turn => turn[id] === previous[id])) return;
  if (!grouped) return last.answerId;
  if (last.messages?.some(m => m.role === 'assistant' && m.text?.trim())) return last.id;
}

function label(button, marked) {
  button.toggleAttribute('data-new-reply', marked);
  ui(button.querySelector('span'), marked ? '新回复' : '最新');
  const title = marked ? '跳到新回复' : '回到最新';
  ui(button, title, 'title');
  ui(button, title, 'aria-label');
}

export function activate({ signal, register }) {
  const markers = new Map();
  function clear(pane) {
    markers.get(pane)?.abort();
  }
  function mark(pane, button, resolve) {
    if (!button || button.hidden || !pane.clientHeight) return;
    const below = () => {
      const row = resolve();
      if (row && pane.contains(row) &&
          row.getBoundingClientRect().top >= pane.getBoundingClientRect().bottom) return row;
    };
    if (!below()) return;
    clear(pane);
    const marker = new AbortController();
    markers.set(pane, marker);
    label(button, true);
    marker.signal.addEventListener('abort', () => {
      markers.delete(pane);
      label(button, false);
    }, { once: true });
    pane.addEventListener('scroll', () => {
      if (button.hidden || !below()) clear(pane);
    }, { passive: true, signal: marker.signal });
    // Temporarily use the existing control. Reading a long answer should
    // start at its first line, even if another task has since moved below it.
    button.addEventListener('click', event => {
      const row = below();
      clear(pane);
      if (!row) return;
      event.stopImmediatePropagation();
      cancelLatestJump(pane);
      pane.focus({ preventScroll: true });
      const offset = row.getBoundingClientRect().top - pane.getBoundingClientRect().top;
      pane.scrollTo({ top: pane.scrollTop + offset - 12,
        behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth' });
    }, { capture: true, signal: marker.signal });
  }
  signal.addEventListener('abort', () => {
    for (const marker of markers.values()) marker.abort();
  }, { once: true });
  register({ completedReply, mark, clear });
}
