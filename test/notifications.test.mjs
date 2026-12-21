import assert from 'node:assert/strict';
import { test } from 'node:test';
import { activate, activityTracker } from '../public/extensions/notifications.mjs';

const session = (state, updatedAt, fields) => ({ id: 't1', state, updatedAt, ...fields });

test('background activity stops reading after completion and does not repeat the same alert', () => {
  const tracker = activityTracker();
  assert.deepEqual(tracker.update([session('done', 1)]), { changes: [], watching: false });
  assert.deepEqual(tracker.update([session('working', 2)]), { changes: [], watching: true });
  const completed = session('done', 3);
  assert.deepEqual(tracker.update([completed]), { changes: [{ session: completed, kind: 'done' }], watching: false });
  assert.deepEqual(tracker.update([completed]), { changes: [], watching: false });
});

test('a fast confirmed submission only recognizes a newer native status with the same revision', () => {
  const tracker = activityTracker();
  tracker.sent(session('done', 1), 0);
  assert.deepEqual(tracker.update([session('done', 1)], 10), { changes: [], watching: true });
  assert.equal(tracker.update([session('blocked', 2)], 500).changes[0].kind, 'waiting');
  tracker.sent(session('done', 3), 1000);
  assert.deepEqual(tracker.update([session('done', 4, { revision: 'switched' })], 1001), { changes: [], watching: false });
  tracker.sent(session('done', 5), 2000);
  assert.deepEqual(tracker.update([session('done', 6)], 63_000), { changes: [], watching: false });
});

test('archiving or switching tools cannot turn running work into a false alert', () => {
  const tracker = activityTracker();
  for (const next of [[], [session('done', 2, { archived: true })], [session('done', 3, { revision: 'new' })]]) {
    tracker.update([session('working', 1)]);
    assert.deepEqual(tracker.update(next), { changes: [], watching: false });
  }
});

function observe(t, { mac, hidden }) {
  const controller = new AbortController();
  const document = Object.assign(new EventTarget(), {
    hidden, documentElement: { dataset: mac ? { superaMac: 'true', macNotifications: 'on' } : {} },
  });
  const alerts = [];
  for (const kind of ['done', 'waiting']) {
    document.addEventListener('supera:notify-' + kind, () => alerts.push(kind));
  }
  class BrowserNotification {
    static permission = mac ? 'denied' : 'granted';
    constructor(title, { tag }) { alerts.push(tag); }
    close() {}
  }
  for (const [key, value] of Object.entries({ document, window: new EventTarget(), navigator: {}, Notification: BrowserNotification })) {
    const previous = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { configurable: true, value });
    t.after(() => {
      if (previous) Object.defineProperty(globalThis, key, previous);
      else delete globalThis[key];
    });
  }
  let watcher;
  const reads = [];
  activate({
    signal: controller.signal, subscribe(value) { watcher = value; },
    currentSessions: () => [session('working', 1)],
    async request(url) { reads.push(url); return { sessions: [session('done', 2)] }; },
  });
  t.after(() => controller.abort());
  return { watcher, alerts, reads, document, controller };
}

test('Mac forwards visible transitions for AppKit to filter, even with browser permission denied', t => {
  const { watcher, alerts, document } = observe(t, { mac: true, hidden: false });
  watcher.observe([session('waiting', 2)]);
  watcher.observe([session('waiting', 2)]);
  watcher.observe([session('running', 3)]);
  watcher.observe([session('done', 4)]);
  document.documentElement.dataset.macNotifications = 'off';
  watcher.observe([session('running', 5)]);
  watcher.observe([session('blocked', 6)]);
  assert.deepEqual(alerts, ['waiting', 'done']);
});

test('minimized Mac uses the activity view and never falls through to a browser notification', async t => {
  const { reads, alerts } = observe(t, { mac: true, hidden: true });
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(reads, ['/api/sessions?view=activity']);
  assert.deepEqual(alerts, ['done']);
});

test('disabling notifications cancels an outstanding Mac activity check', async t => {
  const { controller, reads, alerts } = observe(t, { mac: true, hidden: true });
  await Promise.resolve();
  controller.abort();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(reads.length, 1);
  assert.deepEqual(alerts, []);
});

test('a background browser tab still uses the Web Notification API', async t => {
  const { alerts } = observe(t, { mac: false, hidden: true });
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(alerts, ['supera-t1']);
});
