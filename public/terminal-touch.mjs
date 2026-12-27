// On a phone, xterm turns a one-finger drag into text selection, so the
// scrollback cannot be reached. Scroll the viewport with natural touch
// direction and momentum for a plain drag, leaving text selection to a
// long press (400ms stationary hold).
export function attachTerminalTouch(terminal, query) {
  const element = terminal.element;
  const page = element.ownerDocument;
  const view = page.defaultView;
  const media = view.matchMedia(query);
  const listeners = new AbortController();
  const { signal } = listeners;
  const raf = view.requestAnimationFrame?.bind(view) || (fn => setTimeout(() => fn(Date.now()), 16));
  const cancelRaf = view.cancelAnimationFrame?.bind(view) || clearTimeout;

  let touch = null;
  let timer = 0;
  let momentum = null;

  function stopMomentum() {
    if (!momentum) return;
    cancelRaf(momentum.frame);
    momentum = null;
  }

  function rowHeight() {
    const screen = element.querySelector('.xterm-screen');
    if (screen && terminal.rows > 0 && screen.clientHeight > 0) {
      return screen.clientHeight / terminal.rows;
    }
    return element.querySelector('.xterm-rows > div')?.getBoundingClientRect().height || 16;
  }

  function scrollByLines(lines, clientX, clientY) {
    if (!lines) return;
    const mode = terminal.modes?.mouseTrackingMode;
    const altMouse = terminal.buffer?.active?.type === 'alternate' &&
      mode && mode !== 'none' && mode !== 'x10';
    if (altMouse && typeof view.WheelEvent === 'function') {
      // Full-screen TUI apps (e.g. Codex) own their own scrollback in alternate
      // screen; forward normalized wheel lines so xterm encodes mouse reports.
      const step = Math.sign(lines);
      const count = Math.min(Math.abs(lines), Math.max(1, terminal.rows || 24));
      for (let i = 0; i < count; i++) {
        element.dispatchEvent(new view.WheelEvent('wheel', {
          clientX, clientY,
          deltaMode: view.WheelEvent.DOM_DELTA_LINE,
          deltaY: step,
          cancelable: true,
        }));
      }
      return;
    }
    // Natural touch scrolling: dragging finger UP (dy > 0) pushes content up
    // to reveal newer output below (+lines); dragging DOWN reveals earlier history (-lines).
    terminal.scrollLines(lines);
  }

  function startMomentum(velocityPxPerMs, cell, clientX, clientY) {
    stopMomentum();
    if (Math.abs(velocityPxPerMs) < 0.15) return;
    const state = {
      velocity: Math.max(-4.5, Math.min(4.5, velocityPxPerMs)),
      remainder: 0,
      lastTime: 0,
      frame: 0,
    };
    momentum = state;
    const tick = now => {
      if (momentum !== state) return;
      if (!state.lastTime) {
        state.lastTime = now;
        state.frame = raf(tick);
        return;
      }
      const dt = Math.min(40, Math.max(1, now - state.lastTime));
      state.lastTime = now;
      state.remainder += state.velocity * dt;
      const lines = Math.trunc(state.remainder / cell);
      if (lines) {
        scrollByLines(lines, clientX, clientY);
        state.remainder -= lines * cell;
      }
      // Smooth exponential decay (~0.94 per 16ms frame, natural iOS feel).
      state.velocity *= Math.pow(0.94, dt / 16);
      if (Math.abs(state.velocity) < 0.04) {
        momentum = null;
        return;
      }
      state.frame = raf(tick);
    };
    state.frame = raf(tick);
  }

  element.addEventListener('touchstart', event => {
    clearTimeout(timer);
    stopMomentum();
    if (!media.matches || event.touches.length !== 1) { touch = null; return; }
    const start = event.touches[0];
    const now = event.timeStamp || Date.now();
    touch = {
      x: start.clientX,
      y: start.clientY,
      distance: 0,
      scrolled: false,
      cell: rowHeight(),
      lastTime: now,
      velocity: 0,
    };
    // Only allow long-press text selection if the finger stays still for 400ms.
    timer = setTimeout(() => {
      if (touch && !touch.scrolled) touch = null;
    }, 400);
  }, { capture: true, passive: true, signal });

  element.addEventListener('touchmove', event => {
    if (!touch) return;
    const point = event.touches[0];
    const dy = touch.y - point.clientY;
    const dx = point.clientX - touch.x;
    if (!touch.scrolled && Math.abs(dy) < 6 && Math.abs(dx) < 6) return;
    if (!touch.scrolled && Math.abs(dx) > Math.abs(dy)) {
      clearTimeout(timer);
      touch = null;
      return;
    }
    if (!touch.scrolled) {
      clearTimeout(timer);
      touch.scrolled = true;
    }
    event.preventDefault();
    event.stopPropagation();

    const now = event.timeStamp || Date.now();
    const dt = Math.max(1, now - touch.lastTime);
    const instVelocity = dy / dt;
    touch.velocity = touch.velocity * 0.35 + instVelocity * 0.65;
    touch.lastTime = now;

    touch.distance += dy;
    const lines = Math.trunc(touch.distance / touch.cell);
    if (lines) {
      scrollByLines(lines, point.clientX, point.clientY);
      touch.distance -= lines * touch.cell;
    }
    touch.y = point.clientY;
    touch.x = point.clientX;
  }, { capture: true, passive: false, signal });

  element.addEventListener('touchend', event => {
    clearTimeout(timer);
    const current = touch;
    touch = null;
    if (current?.scrolled) {
      event.preventDefault();
      terminal.clearSelection?.();
      const now = event.timeStamp || Date.now();
      // Only launch momentum if the finger was still moving near release.
      if (now - current.lastTime < 90) {
        startMomentum(current.velocity, current.cell, current.x, current.y);
      }
    }
  }, { capture: true, passive: false, signal });

  element.addEventListener('touchcancel', () => {
    clearTimeout(timer);
    stopMomentum();
    touch = null;
  }, { capture: true, passive: true, signal });

  return () => {
    clearTimeout(timer);
    stopMomentum();
    listeners.abort();
  };
}
