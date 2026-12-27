// On a phone, xterm turns a one-finger drag into text selection, so the
// scrollback cannot be reached. Scroll the viewport with natural touch
// direction, sub-row GPU-composited smoothing, and iOS-style momentum for a
// plain drag, leaving text selection to a long press (400ms stationary hold).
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
  let dragFrame = 0;
  let momentum = null;
  let rowsEl = null;
  let subRowOffset = 0;

  function resolveRowsEl() {
    if (rowsEl && rowsEl.isConnected !== false) return rowsEl;
    rowsEl = element.querySelector('.xterm-screen > .xterm-rows') || element.querySelector('.xterm-rows');
    return rowsEl;
  }

  function applySubRowOffset(px, active) {
    const target = resolveRowsEl();
    if (!target?.style) {
      subRowOffset = 0;
      return;
    }
    const clamped = Math.abs(px) < 0.25 ? 0 : Math.round(px * 4) / 4;
    subRowOffset = clamped;
    if (clamped === 0) {
      target.style.transform = '';
      target.style.willChange = active ? 'transform' : '';
    } else {
      target.style.willChange = 'transform';
      target.style.transform = `translate3d(0, ${-clamped}px, 0)`;
    }
  }

  function resetSubRowOffset() {
    applySubRowOffset(0, false);
  }

  function cancelDragFrame() {
    if (!dragFrame) return;
    cancelRaf(dragFrame);
    dragFrame = 0;
  }

  function stopMomentum(clearOffset = true) {
    if (momentum) {
      cancelRaf(momentum.frame);
      momentum = null;
    }
    if (clearOffset) resetSubRowOffset();
  }

  function rowHeight() {
    const screen = element.querySelector('.xterm-screen');
    if (screen && terminal.rows > 0 && screen.clientHeight > 0) {
      return screen.clientHeight / terminal.rows;
    }
    return element.querySelector('.xterm-rows > div')?.getBoundingClientRect().height || 16;
  }

  function isAltMouse() {
    const mode = terminal.modes?.mouseTrackingMode;
    return terminal.buffer?.active?.type === 'alternate' &&
      Boolean(mode && mode !== 'none' && mode !== 'x10');
  }

  function isAlternateBuffer() {
    return terminal.buffer?.active?.type === 'alternate';
  }

  function scrollByLines(lines, clientX, clientY) {
    if (!lines) return;
    if (isAltMouse() && typeof view.WheelEvent === 'function') {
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

  // Advance scroll state by a fractional pixel delta. Whole rows go to xterm's
  // viewport; the sub-row remainder translates `.xterm-rows` via GPU transform
  // so every frame moves smoothly instead of jumping in whole 16px steps.
  function applyDelta(state, deltaPx, clientX, clientY, active) {
    const cell = state.cell;
    state.remainder += deltaPx;
    const lines = Math.trunc(state.remainder / cell);
    if (lines) {
      scrollByLines(lines, clientX, clientY);
      state.remainder -= lines * cell;
    }

    if (isAlternateBuffer()) {
      resetSubRowOffset();
      return { hitBoundary: false };
    }

    const buf = terminal.buffer?.active;
    const hasBounds = Number.isFinite(buf?.viewportY) && Number.isFinite(buf?.baseY);
    if (hasBounds) {
      const atTop = buf.viewportY <= 0;
      const atBottom = buf.viewportY >= buf.baseY;
      if ((atTop && state.remainder < 0) || (atBottom && state.remainder > 0)) {
        state.remainder = 0;
        applySubRowOffset(0, active);
        return { hitBoundary: true };
      }
    }

    // Clamp visual sub-row offset strictly within (-cell, +cell).
    const maxOffset = Math.max(1, cell - 0.5);
    const visual = Math.max(-maxOffset, Math.min(maxOffset, state.remainder));
    applySubRowOffset(visual, active);
    return { hitBoundary: false };
  }

  function flushDrag() {
    dragFrame = 0;
    const current = touch;
    if (!current || !current.scrolled) return;
    const delta = current.pendingDy;
    current.pendingDy = 0;
    if (!delta) return;
    applyDelta(current, delta, current.x, current.y, true);
  }

  function scheduleDragFlush() {
    if (dragFrame) return;
    dragFrame = raf(flushDrag);
  }

  function pushSample(samples, y, t) {
    samples.push({ y, t });
    const cutoff = t - 110;
    while (samples.length > 2 && samples[0].t < cutoff) samples.shift();
    if (samples.length > 16) samples.shift();
  }

  function computeVelocity(samples, releaseTime) {
    if (samples.length < 2) return 0;
    const newest = samples[samples.length - 1];
    if (releaseTime - newest.t > 95) return 0;
    // Use the oldest sample within ~100ms of release for stable iOS-like fling speed.
    const cutoff = newest.t - 100;
    let oldest = samples[0];
    for (let i = samples.length - 2; i >= 0; i--) {
      oldest = samples[i];
      if (oldest.t <= cutoff) break;
    }
    const dt = newest.t - oldest.t;
    if (dt < 4) return 0;
    return (oldest.y - newest.y) / dt;
  }

  function startMomentum(velocityPxPerMs, cell, initialRemainder, clientX, clientY) {
    stopMomentum(false);
    if (Math.abs(velocityPxPerMs) < 0.12) {
      resetSubRowOffset();
      return;
    }
    const state = {
      velocity: Math.max(-8.5, Math.min(8.5, velocityPxPerMs)),
      cell,
      remainder: initialRemainder,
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
      const dt = Math.min(34, Math.max(1, now - state.lastTime));
      state.lastTime = now;
      const { hitBoundary } = applyDelta(state, state.velocity * dt, clientX, clientY, true);
      if (hitBoundary) {
        momentum = null;
        resetSubRowOffset();
        return;
      }
      // iOS UIScrollView-like smooth exponential deceleration (~0.955 per 16ms frame).
      state.velocity *= Math.pow(0.955, dt / 16);
      if (Math.abs(state.velocity) < 0.03) {
        momentum = null;
        resetSubRowOffset();
        return;
      }
      state.frame = raf(tick);
    };
    state.frame = raf(tick);
  }

  element.addEventListener('touchstart', event => {
    clearTimeout(timer);
    cancelDragFrame();
    const carriedRemainder = momentum ? momentum.remainder : subRowOffset;
    stopMomentum(false);
    if (!media.matches || event.touches.length !== 1) {
      resetSubRowOffset();
      touch = null;
      return;
    }
    const start = event.touches[0];
    const now = event.timeStamp || Date.now();
    touch = {
      x: start.clientX,
      y: start.clientY,
      cell: rowHeight(),
      remainder: carriedRemainder,
      pendingDy: 0,
      scrolled: false,
      samples: [{ y: start.clientY, t: now }],
    };
    // Only allow long-press text selection if the finger stays still for 400ms.
    timer = setTimeout(() => {
      if (touch && !touch.scrolled) {
        resetSubRowOffset();
        touch = null;
      }
    }, 400);
  }, { capture: true, passive: true, signal });

  element.addEventListener('touchmove', event => {
    if (!touch) return;
    const point = event.touches[0];
    const dy = touch.y - point.clientY;
    const dx = point.clientX - touch.x;
    if (!touch.scrolled && Math.abs(dy) < 5 && Math.abs(dx) < 5) return;
    if (!touch.scrolled && Math.abs(dx) > Math.abs(dy)) {
      clearTimeout(timer);
      resetSubRowOffset();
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
    pushSample(touch.samples, point.clientY, now);
    touch.pendingDy += dy;
    touch.y = point.clientY;
    touch.x = point.clientX;
    scheduleDragFlush();
  }, { capture: true, passive: false, signal });

  element.addEventListener('touchend', event => {
    clearTimeout(timer);
    cancelDragFrame();
    const current = touch;
    touch = null;
    if (current?.scrolled) {
      if (current.pendingDy) {
        applyDelta(current, current.pendingDy, current.x, current.y, true);
        current.pendingDy = 0;
      }
      event.preventDefault();
      terminal.clearSelection?.();
      const now = event.timeStamp || Date.now();
      const velocity = computeVelocity(current.samples, now);
      startMomentum(velocity, current.cell, current.remainder, current.x, current.y);
    } else {
      resetSubRowOffset();
    }
  }, { capture: true, passive: false, signal });

  element.addEventListener('touchcancel', () => {
    clearTimeout(timer);
    cancelDragFrame();
    stopMomentum(true);
    touch = null;
  }, { capture: true, passive: true, signal });

  return () => {
    clearTimeout(timer);
    cancelDragFrame();
    stopMomentum(true);
    listeners.abort();
  };
}
