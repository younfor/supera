import assert from 'node:assert/strict';
import { test } from 'node:test';
import { historyChecks, includesHistory } from '../public/inbox.mjs';

const idle = { id: 't1', state: 'done', chat: true };

test('a brief switch refreshes the detail and active sessions, not every warm history', () => {
  const checks = historyChecks();
  const sessions = Array.from({ length: 32 }, (_, i) => ({ ...idle, id: 't' + i }));
  const snapshots = sessions.map(() => ({ status: 'ready' }));
  for (const snapshot of snapshots) checks.read(snapshot, 0);
  const restore = () => sessions.filter((s, i) => includesHistory(s, i, 't2') &&
    checks.restore(s, snapshots[i], 't2', 10_000)).map(s => s.id);
  assert.deepEqual(restore(), ['t2']);
  sessions[1].state = 'live'; // An idle PTY is not a running task.
  sessions[3].state = 'working';
  sessions[4].state = 'waiting';
  sessions[25].state = 'blocked';
  sessions[26].state = 'running';
  snapshots[5].status = 'busy';
  snapshots[6].status = 'unavailable';
  snapshots[7] = undefined;
  assert.deepEqual(restore(), ['t2', 't3', 't4', 't5', 't6', 't7', 't25', 't26']);
});

test('only skipped reads are due once, including after repeated short tab switches', () => {
  const checks = historyChecks();
  const snapshot = { status: 'ready' };
  checks.read(snapshot, 100);
  assert.equal(checks.due(snapshot, 90_000), false);
  assert.equal(checks.restore(idle, snapshot, 't2', 200), false);
  assert.equal(checks.restore(idle, snapshot, 't2', 60_099), false);
  assert.equal(checks.due(snapshot, 60_099), false);
  assert.equal(checks.due(snapshot, 60_100), true);
  checks.read(snapshot, 60_100); // A 304 revalidates the same snapshot object.
  assert.equal(checks.due(snapshot, 150_000), false);
});

test('returning after a long absence, clock changes or replacing a snapshot forces a read', () => {
  const checks = historyChecks();
  const snapshot = { status: 'ready' };
  checks.read(snapshot, 500);
  assert.equal(checks.restore(idle, snapshot, 't2', 60_500), true);
  assert.equal(checks.restore(idle, snapshot, 't2', 490), true);
  assert.equal(checks.restore(idle, { ...snapshot }, 't2', 600), true);
});
