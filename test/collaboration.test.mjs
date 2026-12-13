import assert from 'node:assert/strict';
import test from 'node:test';
import { collaborationSnapshot, resolveChild } from '../public/extensions/collaboration.mjs';

const child = { id: 't2', title: 'Check', created: 101, tool: 'codex', state: 'working' };
const parent = { id: 't1', title: 'Budget', createdAt: 100, state: 'running', subtasks: [child] };
const marker = { recipient: 't1', recipientCreated: '100', recipientRevision: '', relayAddress: 't2' };

test('group descendants by session and put tasks awaiting input first, excluding private and archived data', () => {
  const sessions = [
    { ...parent, cwd: 'hidden', draft: 'hidden', subtasks: [{ ...child, messages: ['hidden'] }] },
    { ...parent, id: 't3', subtasks: [
      { ...child, id: 't4', state: 'completed' }, { ...child, id: 't5', state: 'idle' },
      { ...child, id: 't6', state: 'blocked' }, { ...child, id: 't7', archived: true },
      { ...child, id: 't8', created: 99 },
    ] },
    ...[{ temporary: true }, { archived: true }, { state: 'finished' }].map((fields, i) =>
      ({ ...parent, ...fields, id: 'tp' + i, subtasks: [{ ...child, id: 'tc' + i }] })),
  ];
  const snapshot = collaborationSnapshot(sessions);
  assert.deepEqual(snapshot.groups.map(g => [g.id, g.children.map(t => t.id)]), [
    ['t3', ['t6', 't5', 't4']], ['t1', ['t2']],
  ]);
  assert.ok(!JSON.stringify(snapshot).includes('hidden'));
  assert.deepEqual(collaborationSnapshot([]), { groups: [], directions: [] });
});

test('directions are unique exact local markers, never inferred from ownership or native status notes', () => {
  const other = { ...parent, id: 't3', subtasks: [] };
  const sessions = [parent, other];
  assert.deepEqual(collaborationSnapshot(sessions).directions, []);
  const rejected = [
    { relayStatus: 'permission' }, { relayStatus: 'exited' }, { relayAddress: 'host/t2' },
    { relayAddress: 't42' }, { relayAddress: 't1' }, { recipient: 't7' },
    { recipientCreated: undefined }, { recipientCreated: '101' }, { recipientRevision: 'old' },
  ].map(fields => ({ ...marker, ...fields }));
  assert.deepEqual(collaborationSnapshot(sessions, rejected).directions, []);
  const cross = { ...marker, relayAddress: 't3' };
  assert.deepEqual(collaborationSnapshot(sessions, [marker, marker, cross]).directions, [
    { from: { id: 't2', title: 'Check' }, to: { id: 't1', title: 'Budget' } },
    { from: { id: 't3', title: 'Budget' }, to: { id: 't1', title: 'Budget' } },
  ]);
  for (const change of [{ revision: 'new' }, { temporary: true }, { archived: true }]) {
    assert.deepEqual(collaborationSnapshot([parent, { ...other, ...change }], [cross]).directions, []);
  }
});

test('open resolves the current task again, allowing a rename but never a recycled parent or child', () => {
  const [owner] = collaborationSnapshot([parent]).groups;
  const [task] = owner.children;
  const updated = { ...child, title: 'Updated' };
  const current = { ...parent, subtasks: [updated] };
  assert.deepEqual(resolveChild([current], owner, task), { session: current, task: updated });
  for (const fields of [
    { revision: 'handoff' }, { createdAt: 99 }, { temporary: true }, { archived: true },
    { subtasks: [] }, { subtasks: [{ ...child, created: 108 }] }, { subtasks: [{ ...child, archived: true }] },
  ]) assert.equal(resolveChild([{ ...parent, ...fields }], owner, task), undefined);
  const duplicate = [parent, { ...parent, id: 't9' }];
  assert.equal(resolveChild(duplicate, owner, task), undefined);
  assert.deepEqual(collaborationSnapshot(duplicate, [marker]), { groups: [], directions: [] });
});
