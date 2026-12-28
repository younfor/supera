import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { keepPressTarget } from '../public/controls.mjs';

function fixture(t) {
  // Node 22.5's mock timers throw on clearTimeout(undefined) and on
  // clearing an already-fired timer. Browsers accept both as no-ops.
  let now = 0;
  const timers = new Set();
  t.mock.method(globalThis, 'setTimeout', (fn, delay) => {
    const timer = { fn, at: now + delay };
    timers.add(timer);
    return timer;
  });
  t.mock.method(globalThis, 'clearTimeout', timer => timers.delete(timer));
  function tick(ms) {
    now += ms;
    for (const timer of timers) {
      if (timer.at > now) continue;
      timers.delete(timer);
      timer.fn();
    }
  }

  const host = new EventTarget();
  const doc = Object.assign(new EventTarget(), { defaultView: host, hidden: false });
  const list = Object.assign(new EventTarget(), { ownerDocument: doc });
  const paints = [];
  const refresh = keepPressTarget(list, force => paints.push(force));
  // EventTarget has no DOM propagation. Dispatch each event where the
  // browser's capture phase would deliver it, including releases off-list.
  function emit(type, fields = {}) {
    const target = type === 'visibilitychange' ? doc :
      ['pointerdown', 'keydown', 'click'].includes(type) ? list : host;
    target.dispatchEvent(Object.assign(new Event(type), {
      isPrimary: true, button: 0, pointerType: 'mouse', pointerId: 1, ...fields,
    }));
  }
  return { doc, list, paints, refresh, emit, tick };
}

test('background refreshes coalesce through the native click and preserve a forced repaint', t => {
  const { list, paints, refresh, emit, tick } = fixture(t);
  refresh();
  emit('pointerdown');
  refresh();
  refresh(true);
  refresh();
  tick(75);
  emit('pointerup');
  let paintsAtActivation;
  list.addEventListener('click', () => {
    refresh();
    paintsAtActivation = [...paints];
  });
  emit('click');
  assert.deepEqual(paintsAtActivation, [false]);
  tick(1);
  assert.deepEqual(paints, [false, true]);
  refresh();
  assert.deepEqual(paints, [false, true, false]);
});

test('delayed touch and trackpad clicks keep the pressed row even if a refresh arrives after lift', t => {
  const { paints, refresh, emit, tick } = fixture(t);
  emit('pointerdown', { pointerType: 'touch' });
  emit('pointerup', { pointerType: 'touch' });
  refresh();
  tick(300);
  assert.deepEqual(paints, []);
  emit('click');
  assert.deepEqual(paints, []);
  tick(1);
  assert.deepEqual(paints, [false]);

  paints.length = 0;
  emit('pointerdown', { pointerType: 'mouse' });
  emit('pointerup', { pointerType: 'mouse' });
  refresh();
  tick(60);
  assert.deepEqual(paints, []);
  emit('click');
  assert.deepEqual(paints, []);
  tick(1);
  assert.deepEqual(paints, [false]);
});

test('a canceled scroll or release outside the list flushes without synthesizing a click', t => {
  const { list, paints, refresh, emit, tick } = fixture(t);
  let clicks = 0;
  list.addEventListener('click', () => clicks++);
  const releases = [['touch', 'pointercancel', 0], ['mouse', 'pointerup', 120], ['touch', 'pointerup', 500]];
  for (const [pointerType, end, delay] of releases) {
    emit('pointerdown', { pointerType });
    refresh();
    emit(end, { pointerType });
    if (delay) tick(delay);
    assert.deepEqual(paints.splice(0), [false]);
  }
  assert.equal(clicks, 0);
});

test('Space holds the button through keyup and activation while other keys do not', t => {
  const { paints, refresh, emit, tick } = fixture(t);
  emit('keydown', { key: 'Tab' });
  refresh();
  emit('keydown', { key: ' ' });
  refresh();
  emit('keyup', { key: 'Shift' });
  tick(50);
  emit('keyup', { key: ' ' });
  emit('click');
  assert.deepEqual(paints, [false]);
  tick(1);
  assert.deepEqual(paints, [false, false]);

  // Releasing Space after focus moved may not produce an activation.
  emit('keydown', { key: ' ' });
  refresh(true);
  emit('keyup', { key: ' ' });
  tick(1);
  assert.deepEqual(paints, [false, false, true]);
});

test('an earlier release callback and other pointers cannot interrupt a second press', t => {
  const { paints, refresh, emit, tick } = fixture(t);
  emit('pointerdown');
  refresh(true);
  emit('pointerup');
  emit('click');
  emit('pointerdown', { pointerId: 2 });
  emit('pointerdown', { pointerId: 3, isPrimary: false });
  emit('pointerup', { pointerId: 3 });
  emit('pointercancel', { pointerId: 1 });
  refresh();
  tick(25);
  assert.deepEqual(paints, []);
  emit('pointerup', { pointerId: 2 });
  emit('click');
  tick(1);
  assert.deepEqual(paints, [true]);
});

test('blur, tab hiding and a lost release all unblock the next refresh', t => {
  const { doc, paints, refresh, emit, tick } = fixture(t);
  for (const end of ['blur', 'visibilitychange', 'timeout']) {
    emit('pointerdown');
    refresh();
    emit('visibilitychange');
    assert.deepEqual(paints, []);
    doc.hidden = end === 'visibilitychange';
    if (end === 'timeout') tick(10000);
    else emit(end);
    doc.hidden = false;
    refresh(true);
    assert.deepEqual(paints.splice(0), [false, true]);
  }
});

test('secondary clicks and presses without updates never cause extra paints', t => {
  const { paints, refresh, emit, tick } = fixture(t);
  emit('pointerdown', { button: 2 });
  refresh();
  assert.deepEqual(paints, [false]);
  emit('pointerdown');
  emit('pointerup');
  emit('click');
  tick(10000);
  assert.deepEqual(paints, [false]);
});

test('sidebar rows activate immediately on desktop pointerdown, update in place, and delay reference-drag arming', async () => {
  const [app, drag, css] = await Promise.all([
    readFile(new URL('../public/app.mjs', import.meta.url), 'utf8'),
    readFile(new URL('../public/extensions/reference-drag.mjs', import.meta.url), 'utf8'),
    readFile(new URL('../public/styles.css', import.meta.url), 'utf8'),
  ]);

  // Desktop non-drag clicks switch on pointerdown without waiting for pointerup/click,
  // while immediately syncing aria-current highlight even when keepPressTarget holds full paints.
  assert.match(app, /if \(event\.pointerType !== 'touch' && !inboxDragEligible\)\s*\{\s*rowPointerActivated = true;\s*activateRow\(\);\s*return;\s*\}/);
  assert.match(app, /syncHighlightedSessionRow\(\);\s*paintSessionList\(force\);/);

  // Poll updates that only mutate live metadata patch existing row DOM nodes in place.
  assert.match(app, /if \(!force && structureKey === listStructureKey && visible\.length\)/);
  assert.match(app, /entry\._updateSession = next =>/);

  // Reference drag only sets draggable=true after actual pointer movement, not on initial pointerdown.
  assert.match(drag, /document\.addEventListener\('pointermove'/);
  assert.match(drag, /Math\.hypot\(event\.clientX - pendingOrigin\.x, event\.clientY - pendingOrigin\.y\) < 6/);

  // Hover-triggered row action reveal is gated behind @media (hover: hover) so touch WebKit never double-taps.
  assert.match(css, /@media \(hover: hover\)\s*\{[\s\S]*?\.session-entry:hover > :is\(\.session-rename, \.session-archive\)/);
});
