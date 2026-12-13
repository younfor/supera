import assert from 'node:assert/strict';
import test from 'node:test';
import { collectSubtasks } from '../src/native/native-subtasks.mjs';
import { childQueue } from '../public/extensions/subtasks.mjs';
import { organizeSubtasks, phase } from '../public/extensions/subtask-lifecycle.mjs';

test('a native done, idle or ready turn can receive new input until its process actually exits', () => {
  const parent = { address: 't1', state: 'live', created_ms: 1, labels: { 'supera.owner': 'native' } };
  const children = ['done', 'ready', 'idle', 'waiting', 'working'].map((state, i) => ({
    address: 't' + (i + 2), parent: 't1', state: 'live', status: { state }, created_ms: 2 + i,
  }));
  const ended = { ...children[0], address: 't7', state: 'finished', exit_code: 0, finished_ms: 10 };
  const tasks = collectSubtasks([parent, ...children, ended], [{ id: 't1' }]).get('t1');
  const { primary, sections, tone } = organizeSubtasks(tasks);
  assert.equal(tone, 'blocked');
  assert.deepEqual(primary.map(t => t.id), ['t5', 't6']);
  assert.deepEqual(sections.map(([, name, items]) => [name, items.map(t => t.id)]),
    [['Idle', ['t4', 't3', 't2']], ['Finished', ['t7']]]);
  assert.equal(phase({ state: 'done', finished: false }), 'idle');
  assert.equal(phase({ state: 'done', finished: true }), 'completed');
});

test('waiting tasks stay visible, finished tasks sort by exit time and archives never mix with the queue', () => {
  const running = Array.from({ length: 4 }, (_, i) => ({ id: 'tr' + i, state: 'working', finished: false }));
  const waiting = { id: 'tb', state: 'blocked', finished: false };
  const ended = [
    { id: 'tx', state: 'exited', created: 7, ended: 9, finished: true },
    { id: 'tc', state: 'completed', created: 3, ended: 10, finished: true },
  ];
  const archived = { ...waiting, id: 'ta', archived: true };
  const tasks = Object.freeze([...running, ...ended, archived, waiting].map(Object.freeze));
  const { primary, sections, ordered, label } = organizeSubtasks(tasks);
  assert.deepEqual(primary.map(t => t.id), ['tb', 'tr0', 'tr1']);
  assert.deepEqual(sections.map(([, name, items]) => [name, items.map(t => t.id)]), [
    ['More running', ['tr2', 'tr3']], ['Finished', ['tc', 'tx']], ['Archived', ['ta']],
  ]);
  assert.equal(ordered.length, new Set(ordered).size);
  assert.equal(ordered.length, tasks.length);
  assert.equal(label[1], 'Needs input 1 · Running 4 · Finished 2 · Archived 1');
  assert.equal(organizeSubtasks(ended).primary.length, 0);
  assert.equal(organizeSubtasks([archived]).tone, 'history');
  assert.equal(organizeSubtasks([{ state: 'idle', finished: false }]).tone, 'history');
});

test('a waiting child is never opened for a replacement parent at the same address', () => {
  const queue = childQueue();
  const child = { id: 't2', created: 11, state: 'blocked', finished: false };
  const session = { id: 't1', createdAt: 10, subtasks: [child] };
  queue.add(session, [child]);
  assert.equal(queue.take({ ...session, createdAt: 12 }), undefined);
});
