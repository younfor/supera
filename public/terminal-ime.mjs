// In WKWebView, a 229 keydown may produce either direct text or marked
// text. xterm 6 reads the textarea on a timer. By then the next composition
// may own it, or Enter may already have cleared it. Use the actual commits
// instead, keeping the usual xterm path for ordinary keys and paste.
export function attachTerminalIme(terminal) {
  const root = terminal.element;
  const field = terminal.textarea;
  const preview = root?.querySelector('.composition-view');
  if (!field || !preview) return () => {};

  const controller = new AbortController();
  let composing = false;
  let imeKey = false;
  let shiftedLetter = null;
  let deadKey = false;
  let render;
  const listen = (type, handle) => root.addEventListener(type, event => {
    if (event.target === field && field.ownerDocument.documentElement.dataset.superaMac === 'true' &&
        !terminal.options.screenReaderMode) handle(event);
  }, { capture: true, signal: controller.signal });

  function position() {
    // xterm positions its hidden textarea at the real cursor. Move the preview
    // with a transform so cursor movement does not trigger layout on every key.
    const { left, top, height, lineHeight } = field.style;
    Object.assign(preview.style, { height, lineHeight,
      fontSize: terminal.options.fontSize + 'px', fontFamily: terminal.options.fontFamily,
      transform: `translate(${left || '0px'}, ${top || '0px'})` });
  }

  function clearPreview() {
    composing = false;
    render?.dispose();
    render = null;
    preview.classList.remove('active');
    preview.textContent = '';
  }

  function commit(text) {
    if (text && !/[\u0000-\u001f\u007f-\u009f]/u.test(text) && !field.disabled && !terminal.options.disableStdin) {
      terminal.input(text);
    }
  }

  listen('keydown', event => {
    imeKey = composing || event.isComposing || event.keyCode === 229;
    const afterDeadKey = deadKey;
    if (event.key === 'Dead') deadKey = true;
    else if (imeKey || event.key?.length === 1 || event.key === 'Escape') deadKey = false;

    // xterm defers A-Z to keypress. For an explicit Shift+letter, use
    // the resolved key immediately even when no character events follow.
    // Leave Caps Lock, dead keys and marked text to the input method.
    shiftedLetter = null;
    if (!imeKey && !event.defaultPrevented && event.shiftKey && !event.metaKey &&
        !event.ctrlKey && !event.altKey && /^[A-Z]$/.test(event.key)) {
      const direct = event.cancelable && !afterDeadKey && !event.getModifierState?.('CapsLock');
      shiftedLetter = { key: event.key, direct };
      if (direct) {
        event.preventDefault();
        event.stopPropagation();
        commit(event.key);
      }
    }
    if (imeKey) event.stopPropagation();
  });
  listen('keypress', event => {
    if (composing || imeKey || event.isComposing || shiftedLetter?.direct) event.stopPropagation();
    else if (event.charCode) shiftedLetter = null; // xterm handles the character.
  });
  listen('keyup', () => {
    imeKey = false;
    shiftedLetter = null;
  });
  listen('compositionstart', event => {
    event.stopPropagation();
    shiftedLetter = null;
    deadKey = false;
    clearPreview();
    composing = true;
    preview.classList.add('active');
    position();
    render = terminal.onCursorMove(position);
  });
  listen('compositionupdate', event => {
    event.stopPropagation();
    if (composing) preview.textContent = event.data;
  });
  listen('compositionend', event => {
    event.stopPropagation();
    const active = composing;
    // Keep the confirmation key owned by the IME through keypress / keyup.
    // An Enter used to accept a word must not also submit the CLI prompt.
    clearPreview();
    if (active) commit(event.data);
  });
  listen('input', event => {
    if (composing || event.isComposing || event.inputType === 'insertFromComposition') {
      event.stopPropagation();
      return;
    }
    if (shiftedLetter?.direct) {
      // Ignore only a duplicate edit for the key already sent.
      if (event.inputType === 'insertText' && event.data === shiftedLetter.key) event.stopPropagation();
      return;
    }
    if ((imeKey || shiftedLetter) && event.inputType === 'insertText') {
      shiftedLetter = null;
      event.stopPropagation();
      commit(event.data);
    } else if (imeKey && event.inputType === 'deleteContentBackward') {
      event.stopPropagation();
      if (!field.disabled && !terminal.options.disableStdin) terminal.input('\x7f');
    }
  });
  listen('blur', () => {
    imeKey = deadKey = false;
    shiftedLetter = null;
    clearPreview();
  });
  return () => {
    controller.abort();
    clearPreview();
  };
}
