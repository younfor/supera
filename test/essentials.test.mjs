import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bootPlan } from '../public/extensions.mjs';
import { counts } from '../public/extensions/task-status.mjs';

test('core interactions have no workspace authority and ignore old pin locations', () => {
  const plan = bootPlan(() => 'on');
  const core = plan.filter(item => item.entry.core);
  assert.deepEqual(core.map(item => item.entry.id).sort(), ["code","compact","delivery-review","directory","extension-filter","folders","images","new-reply","quote","relay","route-flight","suggestions","turn-links"]);
  for (const { entry, pinned } of core) {
    assert.ok(entry.defaultOn && !entry.workspace && !entry.local && entry.mac == null);
    assert.equal(pinned, false);
  }
  for (const { entry } of plan.filter(item => item.entry.mac != null)) {
    assert.ok(entry.local && !entry.defaultOn && !entry.core);
  }
});

test('menu bar only sees aggregate session counts and the attention capability', () => {
  const sessions = ['live', 'working', 'running', 'done', 'blocked', 'waiting', 'finished', 'failed', 'idle']
    .map((state, i) => ({ state, id: String(i), title: 'confidential', cwd: '/private' }));
  sessions.push({ state: 'failed', archived: true });
  assert.equal(counts(sessions, true), '3,2,1,1');
  assert.equal(counts(sessions, false), '3,2,1,0');
  assert.equal(counts([], false), '0,0,0,0');
});
