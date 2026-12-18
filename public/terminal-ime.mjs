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
  let shiftedLetter = false;
  let render;
  const listen = (type, handle) => root.addEventListener(type, event => {
    if (event.target === field && field.ownerDocument.documentElement.dataset.superaMac === 'true' &&
        !terminal.options.screenReaderMode) handle(event);
  }, { capture: true, signal: controller.signal });

  function position() {
    // xterm positions its hidden textarea at the real cursor on every render.
    const { left, top, height, lineHeight } = field.style;
    Object.assign(preview.style, { left, top, height, lineHeight,
      fontSize: terminal.options.fontSize + 'px', fontFamily: terminal.options.fontFamily });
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

  // Suppress xterm's delayed key handler without cancelling the WebKit edit.
  listen('keydown', event => {
    imeKey = composing || event.isComposing || event.keyCode === 229;
    // xterm 6 defers A-Z to keypress and ignores a composed insertText
    // after keydown. WebKit can deliver the edit without that keypress.
    shiftedLetter = !imeKey && event.shiftKey && !event.metaKey && !event.ctrlKey &&
      !event.altKey && /^[A-Z]$/.test(event.key);
    if (imeKey) event.stopPropagation();
  });
  listen('keypress', event => {
    if (event.charCode) shiftedLetter = false; // xterm handles the character.
    if (composing || imeKey || event.isComposing) event.stopPropagation();
  });
  listen('keyup', () => { imeKey = shiftedLetter = false; });
  listen('compositionstart', event => {
    event.stopPropagation();
    shiftedLetter = false;
    clearPreview();
    composing = true;
    preview.classList.add('active');
    position();
    render = terminal.onRender(position);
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
    if ((imeKey || shiftedLetter) && event.inputType === 'insertText') {
      shiftedLetter = false;
      event.stopPropagation();
      commit(event.data);
    } else if (imeKey && event.inputType === 'deleteContentBackward') {
      event.stopPropagation();
      if (!field.disabled && !terminal.options.disableStdin) terminal.input('\x7f');
    }
  });
  listen('blur', () => {
    imeKey = shiftedLetter = false;
    clearPreview();
  });
  return () => {
    controller.abort();
    clearPreview();
  };
}
