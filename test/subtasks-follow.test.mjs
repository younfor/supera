import assert from 'node:assert/strict';
import { test } from 'node:test';
import { childQueue } from '../public/extensions/subtasks.mjs';

const a = { id: 't2', created: 10, state: 'working' };
const b = { id: 't3', created: 20, state: 'working' };
const c = { id: 't4', created: 30, state: 'working' };
const session = { id: 't1', revision: 'a', subtasks: [a, b, c] };

test('follow remaining live children once, taking blocked tasks before working and idle tasks', () => {
  const pending = childQueue();
  pending.add(session, [a, b]);
  assert.equal(pending.take(session), a);
  pending.add(session, [c]);
  const updated = { ...session, subtasks: [{ ...a, finished: true }, b, { ...c, state: 'blocked' }] };
  assert.equal(pending.take(updated), updated.subtasks[2]);
  assert.equal(pending.take(updated), b);
  assert.equal(pending.take(updated), undefined);
});

test('short-lived children and archived tasks are skipped before opening their pane', () => {
  const pending = childQueue();
  pending.add(session, session.subtasks);
  const updated = { ...session, subtasks: [{ ...a, finished: true }, { ...b, archived: true }, c] };
  assert.equal(pending.take(updated), c);
  assert.equal(pending.take(session), undefined); // Restoring does not enqueue it again.
});

test('user interaction drops pending previews and never redirects to a reused address or another parent', () => {
  const pending = childQueue();
  pending.add(session, [a, b]);
  pending.clear();
  assert.equal(pending.take(session), undefined);
  for (const change of [{ id: 't9' }, { revision: 'b' }, { archived: true }, { subtasks: [{ ...a, created: 99 }] }]) {
    pending.add(session, [a]);
    assert.equal(pending.take({ ...session, ...change }), undefined);
    assert.equal(pending.take(session), undefined);
  }
});
