// Native drag payloads can be read outside this window. Only transfer a
// one-use marker. The actual exchange stays in memory in the original tab.
const type = 'application/x-supera-reference';

export function referenceDrag({ signal, input, hint, resolve, pick, clear }) {
  const list = document.getElementById('session-list');
  const form = input.form;
  const active = () => !signal.aborted && !input.disabled && !input.readOnly &&
    input.closest('.workspace[data-inbox="true"][data-view="inbox"]:not([data-temporary])') &&
    !document.querySelector('dialog[open]');
  let armed, drag;
  function release() {
    armed?.removeAttribute('draggable');
    armed = null;
  }
  function end() {
    release();
    drag = null;
    hint.remove();
    form.classList.remove('reference-drop');
  }

  // The sidebar can repaint during a drag. Bind to the exact visible
  // exchange on dragstart, never to whichever turn is newest at drop.
  // Only arm draggable once the pointer actually drags past a small threshold,
  // so macOS WebKit never turns a light click or slight drift into a cancelled drag.
  let pendingRow = null;
  let pendingOrigin = null;
  function clearPending() {
    pendingRow = null;
    pendingOrigin = null;
  }
  list.addEventListener('pointerdown', event => {
    release();
    clearPending();
    if (event.pointerType === 'touch' || event.button !== 0 || !active()) return;
    const row = event.target.closest('button.session-row[data-session-id]');
    if (!row || row.closest('[data-folder="temporary"]')) return;
    pendingRow = row;
    pendingOrigin = { pointerId: event.pointerId, x: event.clientX, y: event.clientY };
  }, { signal });
  document.addEventListener('pointermove', event => {
    if (!pendingRow || !pendingOrigin || event.pointerId !== pendingOrigin.pointerId) return;
    if (Math.hypot(event.clientX - pendingOrigin.x, event.clientY - pendingOrigin.y) < 6) return;
    armed = pendingRow;
    armed.draggable = true;
    clearPending();
  }, { signal, capture: true });
  for (const name of ['pointerup', 'pointercancel']) {
    document.addEventListener(name, () => { clearPending(); if (!drag) release(); }, { signal, capture: true });
  }
  document.addEventListener('dragstart', event => {
    const button = event.target.closest?.('.reference-pick');
    if (!button && event.target !== armed) return;
    const choice = active() && resolve(button, armed?.dataset.sessionId);
    if (!choice || !event.dataTransfer) return event.preventDefault();
    const marker = crypto.getRandomValues(new Uint32Array(2)).join('-');
    event.dataTransfer.effectAllowed = 'copy';
    event.dataTransfer.clearData();
    event.dataTransfer.setData(type, marker);
    drag = { marker, choice };
    // The original row can be detached by a refresh before dragend bubbles.
    event.target.addEventListener('dragend', end, { once: true, signal });
    form.append(hint);
  }, { signal });
  function over(event) {
    if (!drag || !event.dataTransfer?.types.includes(type)) return;
    event.preventDefault();
    const here = form.contains(event.target);
    event.dataTransfer.dropEffect = here ? 'copy' : 'none';
    form.classList.toggle('reference-drop', here);
    if (event.type !== 'drop') return;
    const { marker, choice } = drag;
    end();
    if (here && active() && event.dataTransfer.getData(type) === marker) pick(choice);
  }
  for (const name of ['dragenter', 'dragover', 'drop']) document.addEventListener(name, over, { signal });
  form.addEventListener('dragleave', event => {
    if (!form.contains(event.relatedTarget)) form.classList.remove('reference-drop');
  }, { signal });
  window.addEventListener('blur', end, { signal });
  signal.addEventListener('abort', end, { once: true });
  input.addEventListener('draft-context', () => queueMicrotask(() => {
    if (input.closest('[data-temporary]')) clear();
  }), { signal });
  return end;
}
