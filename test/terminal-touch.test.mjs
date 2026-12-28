import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { attachTerminalTouch } from '../public/terminal-touch.mjs';

function makeHarness({
  alternate = false,
  mouseMode = 'none',
  rows = 20,
  screenHeight = 320,
  baseY = 100,
  viewportY = 50,
} = {}) {
  const listeners = new Map();
  const scrolled = [];
  const wheels = [];
  let cleared = 0;
  let rafQueue = [];
  let nextFrame = 1;

  class FakeWheelEvent {
    static DOM_DELTA_LINE = 1;
    constructor(type, init) {
      this.type = type;
      Object.assign(this, init);
    }
  }

  const rowsEl = {
    isConnected: true,
    style: { transform: '', willChange: '' },
  };

  const view = {
    WheelEvent: FakeWheelEvent,
    matchMedia: () => ({ matches: true }),
    requestAnimationFrame(fn) {
      const id = nextFrame++;
      rafQueue.push({ id, fn });
      return id;
    },
    cancelAnimationFrame(id) {
      rafQueue = rafQueue.filter(item => item.id !== id);
    },
  };

  const element = {
    ownerDocument: { defaultView: view },
    querySelector(selector) {
      if (selector === '.xterm-screen') return { clientHeight: screenHeight };
      if (selector === '.xterm-screen > .xterm-rows' || selector === '.xterm-rows') return rowsEl;
      if (selector === '.xterm-rows > div') return { getBoundingClientRect: () => ({ height: screenHeight / rows }) };
      return null;
    },
    addEventListener(type, fn, opts) {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(fn);
      opts?.signal?.addEventListener('abort', () => {
        const list = listeners.get(type) || [];
        const i = list.indexOf(fn);
        if (i >= 0) list.splice(i, 1);
      });
    },
    dispatchEvent(event) {
      if (event instanceof FakeWheelEvent) wheels.push(event);
      return true;
    },
  };

  const activeBuffer = {
    type: alternate ? 'alternate' : 'normal',
    baseY,
    viewportY,
  };

  const terminal = {
    element,
    rows,
    modes: { mouseTrackingMode: mouseMode },
    buffer: { active: activeBuffer },
    scrollLines(n) {
      scrolled.push(n);
      if (activeBuffer.type === 'normal') {
        activeBuffer.viewportY = Math.max(0, Math.min(activeBuffer.baseY, activeBuffer.viewportY + n));
      }
    },
    clearSelection() { cleared++; },
  };

  const detach = attachTerminalTouch(terminal, '(max-width: 900px)');

  function fire(type, { x = 100, y = 200, timeStamp = 0, touches } = {}) {
    let prevented = false;
    let stopped = false;
    const event = {
      touches: touches ?? (type === 'touchend' || type === 'touchcancel' ? [] : [{ clientX: x, clientY: y }]),
      timeStamp,
      preventDefault() { prevented = true; },
      stopPropagation() { stopped = true; },
    };
    for (const fn of [...(listeners.get(type) || [])]) fn(event);
    return { prevented, stopped };
  }

  function stepFrames(count, stepMs = 16, startTime = 1000) {
    let now = startTime;
    for (let i = 0; i < count; i++) {
      const batch = rafQueue.splice(0);
      if (!batch.length) break;
      now += stepMs;
      for (const item of batch) item.fn(now);
    }
  }

  return { scrolled, wheels, rowsEl, activeBuffer, get cleared() { return cleared; }, fire, stepFrames, detach };
}

test('touch scrolling uses natural direction, rAF coalescing, and sub-row transform', () => {
  const h = makeHarness({ rows: 20, screenHeight: 320, baseY: 100, viewportY: 50 }); // 16px per row
  h.fire('touchstart', { y: 300, timeStamp: 100 });
  // Drag finger UP by 54px -> +3 lines (48px) + 6px sub-row transform on rAF.
  const up = h.fire('touchmove', { y: 246, timeStamp: 120 });
  assert.equal(up.prevented, true);
  assert.deepEqual(h.scrolled, []);
  h.stepFrames(1, 16, 120);
  assert.deepEqual(h.scrolled, [3]);
  assert.equal(h.rowsEl.style.transform, 'translate3d(0, -6px, 0)');

  // Drag finger DOWN by 70px (net -64px from 6px remainder) -> -4 lines, 0px remainder.
  h.fire('touchmove', { y: 316, timeStamp: 150 });
  h.stepFrames(1, 16, 150);
  assert.deepEqual(h.scrolled, [3, -4]);
  assert.equal(h.rowsEl.style.transform, '');

  h.fire('touchend', { y: 316, timeStamp: 300 }); // stationary release -> no momentum
  assert.equal(h.cleared, 1);
  assert.equal(h.rowsEl.style.transform, '');
  h.stepFrames(5);
  assert.deepEqual(h.scrolled, [3, -4]);
  h.detach();
});

test('sub-row transform clamps to zero at scrollback boundaries and stops momentum', () => {
  const h = makeHarness({ rows: 20, screenHeight: 320, baseY: 20, viewportY: 18 });
  h.fire('touchstart', { y: 400, timeStamp: 100 });
  h.fire('touchmove', { y: 340, timeStamp: 116 }); // +3 lines hits bottom (viewportY -> 20)
  h.fire('touchend', { y: 340, timeStamp: 120 });
  assert.equal(h.activeBuffer.viewportY, 20);
  assert.equal(h.rowsEl.style.transform, '');
  const before = h.scrolled.length;
  h.stepFrames(10, 16, 120);
  // Momentum stops cleanly at the bottom boundary with zero lingering offset.
  assert.equal(h.rowsEl.style.transform, '');
  assert.ok(h.scrolled.length <= before + 2);
  h.detach();
});

test('fast flick uses sliding-window velocity for smooth momentum and stops on next touch', () => {
  const h = makeHarness({ rows: 20, screenHeight: 320, baseY: 500, viewportY: 100 });
  h.fire('touchstart', { y: 400, timeStamp: 100 });
  h.fire('touchmove', { y: 352, timeStamp: 116 });
  h.stepFrames(1, 16, 116);
  h.fire('touchmove', { y: 304, timeStamp: 132 });
  h.stepFrames(1, 16, 132);
  // Simulate iOS tiny last-frame jitter right before finger lifts: sliding window still preserves flick speed.
  h.fire('touchmove', { y: 303, timeStamp: 136 });
  h.fire('touchend', { y: 303, timeStamp: 140 });
  const beforeMomentum = h.scrolled.reduce((a, b) => a + b, 0);
  h.stepFrames(12, 16, 140);
  const afterMomentum = h.scrolled.reduce((a, b) => a + b, 0);
  assert.ok(afterMomentum > beforeMomentum + 10, `expected strong momentum, got ${afterMomentum - beforeMomentum}`);

  // Touching again cancels remaining momentum immediately.
  h.fire('touchstart', { y: 200, timeStamp: 400 });
  const frozen = h.scrolled.length;
  h.stepFrames(10, 16, 420);
  assert.equal(h.scrolled.length, frozen);
  h.detach();
});

test('alternate screen with mouse tracking forwards wheel lines without sub-row transform', () => {
  const h = makeHarness({ alternate: true, mouseMode: 'any', rows: 20, screenHeight: 320 });
  h.fire('touchstart', { x: 120, y: 300, timeStamp: 10 });
  h.fire('touchmove', { x: 120, y: 264, timeStamp: 26 }); // +2 lines + 4px remainder
  h.stepFrames(1, 16, 26);
  assert.deepEqual(h.scrolled, []);
  assert.equal(h.wheels.length, 2);
  assert.deepEqual(h.wheels.map(w => w.deltaY), [1, 1]);
  assert.equal(h.rowsEl.style.transform, '');
  h.fire('touchend', { x: 120, y: 264, timeStamp: 200 });
  h.detach();
});

test('slow vertical drag does not break after 400ms once scrolling has started', async () => {
  const h = makeHarness({ rows: 20, screenHeight: 320, baseY: 100, viewportY: 50 });
  h.fire('touchstart', { y: 300, timeStamp: 10 });
  h.fire('touchmove', { y: 280, timeStamp: 30 }); // starts scrolling, cancels long-press timer
  h.stepFrames(1, 16, 30);
  await new Promise(resolve => setTimeout(resolve, 430));
  h.fire('touchmove', { y: 248, timeStamp: 460 });
  h.stepFrames(1, 16, 460);
  assert.equal(h.scrolled.reduce((a, b) => a + b, 0), 3);
  h.detach();
});

test('terminal LRU keep-alive pool parks views across session switches and credits pooled sockets', async () => {
  const app = await readFile(new URL('../public/app.mjs', import.meta.url), 'utf8');

  // Pool is bounded, parks live views hidden instead of disposing them, and reuses them on re-attach.
  assert.match(app, /const MAX_TERMINAL_POOL = 6;/);
  assert.match(app, /function parkTerminalView\(view\)/);
  assert.match(app, /const cached = terminalPool\.get\(poolKey\);/);
  assert.match(app, /cached\.element\.hidden = false;/);

  // Pooled views continue receiving and crediting stream bytes so herdr-core never stalls.
  assert.match(app, /if \(message\.type === 'credit' \|\| attachment === view\) view\.ws\.send/);
  assert.match(app, /const isPooled = !isActive && Boolean\(view\.poolKey && terminalPool\.get\(view\.poolKey\) === view\);/);

  // Explicit teardown / reconnect / handoff / pagehide still disposes sockets cleanly.
  assert.match(app, /pruneTerminalPool\(sessions\);/);
  assert.match(app, /stopTerminal\(\{ dispose: true \}\);\s*clearTerminalPool\(\);/);
});
