// Shared by the two native Mac draft actions. Check the live empty composer
// at insertion time, including pending handoffs, attachments and composition.
export function insertDraft(text, editor) {
  const input = document.getElementById('route-draft');
  if (typeof text !== 'string' || !text.trim() || !input ||
      input.value || input.disabled || input.readOnly || text.length > input.maxLength ||
      !input.getClientRects().length || document.querySelector('dialog[open]') || !editor()) return false;
  const value = text.replace(/\r\n?/g, '\n');
  input.setRangeText(value, 0, 0, 'end');
  input.dispatchEvent(new Event('input', { bubbles: true }));
  input.focus({ preventScroll: true });
  return input.value === value;
}
