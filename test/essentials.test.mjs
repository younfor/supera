import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bootPlan } from '../public/extensions.mjs';

test('core interactions have no workspace authority and ignore old pin locations', () => {
  const plan = bootPlan(() => 'on');
  const core = plan.filter(item => item.entry.core);
  assert.deepEqual(core.map(item => item.entry.id).sort(), ["code","compact","delivery-review","directory","extension-filter","folders","images","new-reply","quote","relay","route-flight","suggestions","turn-links"]);
  for (const { entry, pinned } of core) {
    assert.ok(entry.defaultOn && !entry.workspace && !entry.local && entry.mac == null);
    assert.equal(pinned, false);
  }
});

test('every optional extension has a destination, even after being moved back from built-in', () => {
  const groups = new Set(['routing', 'collab', 'project', 'devices', 'general']);
  for (const { entry } of bootPlan(() => 'on')) {
    if (!entry.core) assert.ok(groups.has(entry.group), entry.id);
  }
});
