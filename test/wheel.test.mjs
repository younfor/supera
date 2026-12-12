import { test } from 'node:test';
import assert from 'node:assert/strict';
import { codexWheel } from '../public/controls.mjs';

function fixture(t) {
  const previous = globalThis.WheelEvent;
  globalThis.WheelEvent = class {
    static DOM_DELTA_LINE = 1;
    constructor(type, props) { Object.assign(this, { type }, props); }
  };
  t.after(() => { if (previous) globalThis.WheelEvent = previous; else delete globalThis.WheelEvent; });
  const events = [];
  const screen = { clientHeight: 425 };
  const term = {
    rows: 25, modes: { mouseTrackingMode: 'any' }, buffer: { active: { type: 'alternate' } },
    element: { querySelector: () => screen, dispatchEvent: e => { if (term.handler(e)) events.push(e); } },
    attachCustomWheelEventHandler(handler) { this.handler = handler; },
  };
  codexWheel(term);
  const wheel = (deltaY, options) => term.handler({ clientX: 90, clientY: 52, deltaMode: 0, timeStamp: 10, deltaY, ...options });
  return { wheel, term, events, screen };
}

test('Codex maps both continuous and coarse trackpad input to equal native row distances', t => {
  const { wheel, events, screen } = fixture(t);
  for (let i = 0; i < 30; i++) assert.equal(wheel(-6), false);
  assert.equal(events.length, 10);
  assert.ok(events.every(e => e.deltaY === -1 && e.deltaMode === 1 && e.clientX === 90 && e.clientY === 52));
  for (let i = 0; i < 3; i++) wheel(60);
  assert.equal(events.length, 20);
  assert.ok(events.slice(10).every(e => e.deltaY === 1));
  screen.clientHeight = 500;
  wheel(-60);
  assert.equal(events.length, 23);
  wheel(5000);
  assert.equal(events.length, 35);
});

test('Codex leaves ordinary scrollback, shortcuts and applications without wheel reporting alone', t => {
  const { term, wheel, events } = fixture(t);
  for (const key of ['ctrlKey', 'metaKey', 'shiftKey', 'altKey']) assert.equal(wheel(60, { [key]: true }), true);
  assert.equal(wheel(0), true);
  term.buffer.active.type = 'normal';
  assert.equal(wheel(100), true);
  term.buffer.active.type = 'alternate';
  term.modes.mouseTrackingMode = 'none';
  assert.equal(wheel(100), true);
  term.modes.mouseTrackingMode = 'vt200';
  wheel(14);
  wheel(12, { timeStamp: 500 });
  assert.equal(events.length, 0);
  wheel(-3, { deltaMode: 1 });
  assert.equal(events.length, 3);
  wheel(1, { deltaMode: 2 });
  assert.equal(events.length, 28);
});
