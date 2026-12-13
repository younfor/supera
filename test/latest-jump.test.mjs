import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cancelLatestJump, jumpToLatest } from '../public/workspace.mjs';

class Pane extends EventTarget {
  clientHeight = 500;
  scrollHeight = 8000;
  top = 0;
  get scrollTop() { return this.top; }
  set scrollTop(value) { this.top = Math.round(Math.min(this.scrollHeight - this.clientHeight, value)); }
  get gap() { return this.scrollHeight - this.clientHeight - this.scrollTop; }
  focus(options) { this.focused = options.preventScroll; }
}

function frames(t) {
  const queue = [];
  const before = globalThis.requestAnimationFrame;
  globalThis.requestAnimationFrame = fn => queue.push(fn);
  t.after(() => {
    if (before) globalThis.requestAnimationFrame = before;
    else delete globalThis.requestAnimationFrame;
  });
  t.mock.method(performance, 'now', () => 0);
  return ms => queue.splice(0).forEach(fn => fn(ms));
}

test('latest follows a moving destination and resumes the stream before the next scroll event', t => {
  const step = frames(t), pane = new Pane();
  let following = false;
  jumpToLatest(pane, false, () => { following = true; });
  assert.ok(pane.focused);
  step(100);
  assert.ok(pane.scrollTop > 0 && pane.gap > 0 && !following);
  pane.scrollHeight += 400;
  step(210);
  pane.scrollHeight += 400;
  step(300);
  assert.equal(pane.gap, 0);
  assert.ok(following);
});

test('wheel, touch, pointer, keys or another navigation can interrupt only their own pane', t => {
  const step = frames(t);
  for (const input of ['wheel', 'pointerdown', 'touchstart', 'keydown', 'navigation', 'session']) {
    const left = new Pane(), right = new Pane();
    jumpToLatest(left, false, assert.fail);
    jumpToLatest(right, false);
    step(80);
    if (input === 'navigation') left.scrollTop = 100;
    else if (input === 'session') cancelLatestJump(left);
    else left.dispatchEvent(new Event(input));
    const before = left.scrollTop;
    left.scrollHeight += 200;
    right.scrollHeight += 200;
    step(300);
    assert.equal(left.scrollTop, before, input);
    assert.equal(right.gap, 0);
  }
});

test('reduced motion jumps immediately and supersedes pending movement', t => {
  const step = frames(t), pane = new Pane();
  jumpToLatest(pane, false, assert.fail);
  step(100);
  let arrivals = 0;
  jumpToLatest(pane, true, () => arrivals++);
  assert.equal(pane.gap, 0);
  assert.equal(arrivals, 1);
  pane.scrollTop = 123;
  step(300);
  assert.equal(pane.scrollTop, 123);
});
