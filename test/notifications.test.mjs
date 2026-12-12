import assert from 'node:assert/strict';
import { test } from 'node:test';
import { activityTracker } from '../public/extensions/notifications.mjs';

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
