import assert from 'node:assert/strict';
import test from 'node:test';
import { activate, flightPath } from '../public/extensions/route-flight.mjs';
import { bootPlan, chatImpact } from '../public/extensions.mjs';

const input = { left: 300, top: 540, width: 640, height: 42 };
const row = { left: 12, right: 264, top: 240, bottom: 274, width: 252, height: 34 };
const panel = { left: 276, top: 60, width: 800, height: 450 };

test('the flight goes through the actual sidebar row and ends inside the task, not the full window', () => {
  assert.deepEqual(flightPath(input, row, panel), {
    origin: [420, 556], target: [138, 257], center: [676, 285],
  });
  for (const hidden of [undefined, { ...row, width: 0 }, { ...row, left: -200 }, { ...row, right: 400 }]) {
    assert.equal(flightPath(input, hidden, panel), undefined);
  }
  assert.equal(flightPath(input, row, { ...panel, height: 0 }), undefined);
});

test('route motion is built in for Follow mode', async () => {
  const { entry } = bootPlan(() => null).find(x => x.entry.id === 'route-flight');
  assert.equal(entry.defaultOn, true);
  assert.equal((await entry.load()).activate, activate);
  assert.equal(chatImpact[entry.id][0], '会话切换');
});

test('flight respects reduced motion and cleans up even if interrupted by a second switch or extension disable', async t => {
  const names = ['window','document','matchMedia'];
  const previous = names.map(key => Object.getOwnPropertyDescriptor(globalThis, key));
  t.after(() => names.forEach((key,i) => {
    if (previous[i]) Object.defineProperty(globalThis, key, previous[i]);
    else delete globalThis[key];
  }));
  const reduced = Object.assign(new EventTarget(), { matches: true });
  const layers = new Set(), animations = new Set();
  function element(rect) {
    return {
      style: { setProperty() {} }, dataset: {}, classList: { add() {}, remove() {} },
      children: [], setAttribute() {}, append(child) { this.children.push(child); },
      remove() { layers.delete(this); this.removed = true; },
      getBoundingClientRect: () => rect || { left: 345, right: 470, top: 230, height: 42, width: 125 },
      animate(frames, timing) {
        const { promise, resolve } = Promise.withResolvers();
        const animation = { currentTime: 0, frames, timing, finished: promise, cancel() { animations.delete(this); resolve(); } };
        animations.add(animation);
        return animation;
      },
    };
  }
  globalThis.matchMedia = () => reduced;
  globalThis.window = new EventTarget();
  globalThis.document = Object.assign(new EventTarget(), {
    createElement: () => element(), body: { append(layer) { layers.add(layer); } },
  });
  let motion;
  const controller = new AbortController();
  activate({ signal: controller.signal, register: api => { motion = api; } });
  const play = () => motion.play({ input: element(input), row: element(row), panel: element(panel),
    list: element({top:120,bottom:490}), title: '旅行', text: '西湖几点日落？' });
  const begin = () => motion.begin({ text: 'hello', panel: element(panel) });
  assert.equal(begin(), undefined);
  assert.equal(motion.departure(element()), undefined);
  assert.equal(play(), false);
  assert.equal(animations.size, 0);
  reduced.matches = false;
  assert.ok(begin());
  assert.equal(layers.size, 1);
  assert.equal([...layers][0].dataset.phase, 'matching');
  assert.deepEqual(motion.departure().origin, [407.5, 251]);
  assert.equal(animations.size, 0);
  motion.finish(false);
  assert.equal(layers.size, 0);
  assert.ok(begin());
  motion.settle();
  assert.equal([...layers][0].dataset.phase, 'landing');
  motion.finish(true);
  assert.equal(layers.size, 1);
  motion.cancel();
  // Moving from a chat uses the real bubble's current bounds after reflow.
  const body = element({ left: 410, top: 192, width: 340, height: 86 });
  const leaving = motion.departure(body);
  assert.deepEqual(leaving.origin, [580, 235]);
  assert.equal(layers.size, 0);
  assert.equal(motion.play({ input: element(input), list: element({top:0,bottom:0}),
    panel: element(panel), departure: leaving, title: 'New task', text: 'hello' }), true);
  assert.equal([...layers][0].dataset.phase, 'switch');
  assert.equal([...layers][0].children[1].children[0], body);
  assert.equal([...animations][1].timing.delay, 0);
  motion.finish(true);
  assert.equal(layers.size, 1);
  motion.cancel();
  assert.equal(play(), true);
  assert.equal(play(), true);
  await Promise.resolve();
  assert.equal(layers.size, 1);
  window.dispatchEvent(new Event('resize'));
  assert.equal(layers.size, 0);
  assert.equal(play(), true);
  controller.abort();
  assert.equal(animations.size, 0);
  assert.equal(layers.size, 0);
});
