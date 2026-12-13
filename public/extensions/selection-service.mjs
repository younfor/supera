import { insertDraft } from './insert-draft.mjs';

export const apiVersion = 1;

// The native Edit command owns clipboard access and the preview. There is no
// page-to-native read operation, and the bridge cannot send or run a command.
export function activate({ signal, editor }) {
  if (signal.aborted || window !== window.top ||
      !['127.0.0.1', 'localhost'].includes(location.hostname) ||
      document.querySelector('script[src="/_phone.mjs"], script[data-supera-ssh]')) return;
  const insert = text => !signal.aborted && typeof text === 'string' && text.length <= 60_000 &&
    !/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f]/.test(text) && insertDraft(text, editor);
  window.superaInsertSelectionDraft = insert;
  signal.addEventListener('abort', () => {
    if (window.superaInsertSelectionDraft === insert) delete window.superaInsertSelectionDraft;
  }, { once: true });
}
