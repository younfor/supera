export const apiVersion = 1;

// A transfer is a local edit, never a submit. Re-check the actual visible
// editor at insertion time, including IME composition and pending handoffs.
export function activate({ signal, editor }) {
  const insert = text => {
    const input = document.getElementById('route-draft');
    if (signal.aborted || typeof text !== 'string' || !text.trim() || !input ||
        input.value || input.disabled || input.readOnly || text.length > input.maxLength ||
        !input.getClientRects().length || document.querySelector('dialog[open]') || !editor()) return false;
    const value = text.replace(/\r\n?/g, '\n');
    input.setRangeText(value, 0, 0, 'end');
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.focus({ preventScroll: true });
    return input.value === value;
  };
  window.superaInsertQuickDraft = insert;
  signal.addEventListener('abort', () => {
    if (window.superaInsertQuickDraft === insert) delete window.superaInsertQuickDraft;
  }, { once: true });
}
