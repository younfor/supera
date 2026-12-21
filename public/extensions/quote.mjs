import { ui } from '../i18n.mjs';
// Only an explicit click inserts text. Never submit or alter the routing mode.
export function quotedDraft(text, draft, limit) {
  const quote = text.trim().split(/\r?\n/).map(line => '> ' + line).join('\n');
  const next = quote + '\n\n' + draft;
  return next.length <= limit ? next : null;
}

export function activate({ signal }) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'quote-selection';
  ui(button, '引用到输入框');
  button.hidden = true;
  document.body.append(button);
  let source;
  let frame;
  const hide = () => { button.hidden = true; source = null; };
  function update() {
    frame = 0;
    const selection = document.getSelection();
    if (selection.isCollapsed || selection.rangeCount !== 1 || document.querySelector('dialog[open]')) return hide();
    const range = selection.getRangeAt(0);
    const common = range.commonAncestorContainer;
    const root = common.nodeType === Node.ELEMENT_NODE ? common : common.parentElement;
    const body = root?.closest('.chat-message-body.markdown');
    if (!body || body.classList.contains('hub-stream') || root.closest('.code-tools') ||
        body.closest('.thinking-summary, .live-content') || !selection.toString().trim()) return hide();
    const input = document.getElementById(body.closest('#hub-thread') ? 'hub-draft' : 'route-draft');
    const field = input.id === 'route-draft' && input.hidden ? document.getElementById('route-images') : input;
    if (input.disabled || input.readOnly || !field.getClientRects().length) return hide();
    const rect = range.getBoundingClientRect();
    if (!rect.height) return hide();
    source = { input, body, text: selection.toString(), range, top: rect.top };
    ui(button, '引用到输入框');
    button.hidden = false;
    const left = Math.min(window.innerWidth - button.offsetWidth - 8, Math.max(8, rect.left + (rect.width - button.offsetWidth) / 2));
    const top = rect.top > 46 ? rect.top - button.offsetHeight - 6 : rect.bottom + 6;
    button.style.left = left + 'px';
    button.style.top = Math.max(6, Math.min(window.innerHeight - button.offsetHeight - 6, top)) + 'px';
  }
  function queue() {
    if (!frame) frame = requestAnimationFrame(update);
  }
  document.addEventListener('selectionchange', queue, { signal });
  document.addEventListener('scroll', event => {
    if (!source) return;
    // A rolling native transcript may change scrollTop under a stationary
    // selection. Only keep the control if its original range stayed put.
    if (event.target.id === 'chat-scroll' && source.body.isConnected &&
        Math.abs(source.range.getBoundingClientRect().top - source.top) < 1) return;
    hide();
  }, { signal, capture: true, passive: true });
  window.addEventListener('resize', hide, { signal });
  document.addEventListener('keydown', event => { if (event.key === 'Escape') hide(); }, { signal });
  button.addEventListener('pointerdown', event => event.preventDefault());
  button.addEventListener('click', () => {
    if (!source?.body.isConnected) return hide();
    const { input, text } = source;
    if (input.disabled || input.readOnly || !input.getClientRects().length) return hide();
    const next = quotedDraft(text, input.value, input.maxLength);
    if (!next) { ui(button, '选文过长，请缩短'); return; }
    input.value = next;
    hide();
    document.getSelection().removeAllRanges();
    input.setSelectionRange(next.length, next.length);
    (input.id === 'route-draft' && input.hidden ? document.getElementById('route-images') : input).focus({ preventScroll: true });
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  signal.addEventListener('abort', () => {
    cancelAnimationFrame(frame);
    button.remove();
  }, { once: true });
}
