import { insertDraft } from './insert-draft.mjs';

export const apiVersion = 1;

// A transfer is a local edit, never a submit. Re-check the actual visible
// editor at insertion time, including IME composition and pending handoffs.
export function activate({ signal, editor }) {
  const insert = text => !signal.aborted && insertDraft(text, editor);
  window.superaInsertQuickDraft = insert;
  signal.addEventListener('abort', () => {
    if (window.superaInsertQuickDraft === insert) delete window.superaInsertQuickDraft;
  }, { once: true });
}
