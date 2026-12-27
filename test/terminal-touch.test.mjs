import assert from 'node:assert/strict';
import test from 'node:test';
import { attachTerminalTouch } from '../public/terminal-touch.mjs';

function makeHarness({ alternate = false, mouseMode = 'none', rows = 20, screenHeight = 320 } = {}) {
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

  const terminal = {
    element,
    rows,
    modes: { mouseTrackingMode: mouseMode },
    buffer: { active: { type: alternate ? 'alternate' : 'normal' } },
    scrollLines(n) { scrolled.push(n); },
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

  return { scrolled, wheels, get cleared() { return cleared; }, fire, stepFrames, detach };
}

test('touch scrolling uses natural direction: drag up reveals newer output (+), drag down reveals history (-)', () => {
  const h = makeHarness({ rows: 20, screenHeight: 320 }); // 16px per row
  h.fire('touchstart', { y: 300, timeStamp: 100 });
  // Drag finger UP by 48px -> dy = +48 -> +3 lines (toward bottom / newer output).
  const up = h.fire('touchmove', { y: 252, timeStamp: 120 });
  assert.equal(up.prevented, true);
  assert.deepEqual(h.scrolled, [3]);

  // Drag finger DOWN by 64px -> dy = -64 -> -4 lines (toward top / earlier history).
  h.fire('touchmove', { y: 316, timeStamp: 150 });
  assert.deepEqual(h.scrolled, [3, -4]);

  h.fire('touchend', { y: 316, timeStamp: 300 }); // stationary release -> no momentum
  assert.equal(h.cleared, 1);
  h.stepFrames(5);
  assert.deepEqual(h.scrolled, [3, -4]);
  h.detach();
});

test('fast flick continues scrolling smoothly with momentum and stops cleanly on next touch', () => {
  const h = makeHarness({ rows: 20, screenHeight: 320 });
  h.fire('touchstart', { y: 400, timeStamp: 100 });
  h.fire('touchmove', { y: 352, timeStamp: 116 }); // +3 lines, velocity ~3 px/ms
  h.fire('touchmove', { y: 304, timeStamp: 132 }); // +3 lines
  h.fire('touchend', { y: 304, timeStamp: 140 });
  const beforeMomentum = h.scrolled.reduce((a, b) => a + b, 0);
  h.stepFrames(10, 16, 140);
  const afterMomentum = h.scrolled.reduce((a, b) => a + b, 0);
  assert.ok(afterMomentum > beforeMomentum + 5, 'expected positive momentum scroll');

  // Touching again cancels remaining momentum immediately.
  h.fire('touchstart', { y: 200, timeStamp: 400 });
  const frozen = h.scrolled.length;
  h.stepFrames(10, 16, 420);
  assert.equal(h.scrolled.length, frozen);
  h.detach();
});

test('alternate screen with mouse tracking forwards wheel lines instead of calling scrollLines', () => {
  const h = makeHarness({ alternate: true, mouseMode: 'any', rows: 20, screenHeight: 320 });
  h.fire('touchstart', { x: 120, y: 300, timeStamp: 10 });
  h.fire('touchmove', { x: 120, y: 268, timeStamp: 26 }); // +2 lines
  assert.deepEqual(h.scrolled, []);
  assert.equal(h.wheels.length, 2);
  assert.deepEqual(h.wheels.map(w => w.deltaY), [1, 1]);
  h.fire('touchend', { x: 120, y: 268, timeStamp: 200 });
  h.detach();
});

test('slow vertical drag does not break after 400ms once scrolling has started', async () => {
  const h = makeHarness({ rows: 20, screenHeight: 320 });
  h.fire('touchstart', { y: 300, timeStamp: 10 });
  h.fire('touchmove', { y: 280, timeStamp: 30 }); // starts scrolling, cancels long-press timer
  await new Promise(resolve => setTimeout(resolve, 430));
  h.fire('touchmove', { y: 248, timeStamp: 460 });
  assert.equal(h.scrolled.reduce((a, b) => a + b, 0), 3);
  h.detach();
});
