// On a phone, xterm turns a one-finger drag into text selection, so the
// scrollback cannot be reached. Scroll the viewport for a plain drag and
// leave selection to a long press, which xterm already handles.
export function attachTerminalTouch(terminal, query) {
  const element = terminal.element;
  const page = element.ownerDocument;
  const media = page.defaultView.matchMedia(query);
  const listeners = new AbortController();
  const { signal } = listeners;
  let touch = null;
  let timer;

  element.addEventListener('touchstart', event => {
    clearTimeout(timer);
    if (!media.matches || event.touches.length !== 1) { touch = null; return; }
    const start = event.touches[0];
    touch = { x: start.clientX, y: start.clientY, distance: 0, scrolled: false };
    timer = setTimeout(() => { if (touch) touch = null; }, 400);
  }, { capture: true, passive: true, signal });

  element.addEventListener('touchmove', event => {
    if (!touch) return;
    const point = event.touches[0];
    const dy = touch.y - point.clientY;
    const dx = point.clientX - touch.x;
    if (!touch.scrolled && Math.abs(dy) < 8 && Math.abs(dx) < 8) return;
    if (!touch.scrolled && Math.abs(dx) > Math.abs(dy)) { touch = null; return; }
    event.preventDefault();
    event.stopPropagation();
    touch.scrolled = true;
    // xterm owns the scrollback. Move by buffer rows rather than pixels so
    // the drag works even though its viewport is a transparent overlay.
    const cell = element.querySelector('.xterm-rows > div')?.getBoundingClientRect().height || 16;
    touch.distance += dy;
    const lines = Math.trunc(touch.distance / cell);
    if (lines) {
      // Dragging up reveals earlier output, so scroll against the gesture.
      terminal.scrollLines(-lines);
      touch.distance -= lines * cell;
    }
    touch.y = point.clientY;
    touch.x = point.clientX;
  }, { capture: true, passive: false, signal });

  element.addEventListener('touchend', event => {
    if (touch?.scrolled) {
      event.preventDefault();
      terminal.clearSelection();
    }
    clearTimeout(timer);
    touch = null;
  }, { capture: true, passive: false, signal });

  return () => {
    clearTimeout(timer);
    listeners.abort();
  };
}
