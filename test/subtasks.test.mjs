import { test } from 'node:test';
import assert from 'node:assert/strict';
import { collectSubtasks, readSubtask, verifySubtask } from '../native-subtasks.mjs';

const root = { address: 't1', created_ms: 5, labels: { 'supera.owner': 'native' }, state: 'live' };
const task = { address: 't2', parent: 't1', created_ms: 6, name: 'check', state: 'live', status: { state: 'blocked' },
  argv: ['claude', 'private argument'], cwd: '/private', labels: { arbitrary: 'private' } };
const nested = { address: 't3', parent: 't2', created_ms: 7, state: 'finished', exit_code: 0 };

test('nested children follow a verified parent without exposing unrelated terminals or native arguments', () => {
  const items = [nested, root, task, { ...task, address: 't4', parent: null },
    { ...task, address: 't5', created_ms: 1 }, { ...task, address: 'other/t1' },
    { ...task, address: 't6', labels: root.labels }, { ...task, address: 't7', parent: 't7' }];
  const tasks = collectSubtasks(items, [{ id: 't1' }]).get('t1');
  assert.deepEqual(tasks.map(t => [t.id, t.state]), [['t3', 'completed'], ['t2', 'blocked']]);
  assert.ok(!JSON.stringify(tasks).includes('private'));
  assert.equal(collectSubtasks(items, [{ id: 't1', archived: true }]).size, 0);
  assert.equal(collectSubtasks(items, [{ id: 't1', state: 'finished' }]).size, 0);
  assert.equal(collectSubtasks(items, [{ id: 't4' }]).size, 0);
  assert.deepEqual(collectSubtasks(items, [{ id: 't8', current: 't1' }]).get('t8'), tasks);
});

test('recheck the creation time and ancestry before reading a bounded terminal snapshot', async () => {
  const terminals = [root, task, nested];
  const body = { child: 't3', created: 7 };
  assert.throws(() => verifySubtask(terminals, root, { ...body, created: 8 }), { status: 409 });
  assert.throws(() => verifySubtask([root, nested], root, body), { status: 409 });
  const read = async (method, params) => {
    if (method === 'terminal.list') return { terminals };
    assert.equal(method, 'terminal.read');
    assert.deepEqual(params, { terminal: 't3', lines: 180 });
    return { text: 'x'.repeat(100000), private: 'private' };
  };
  const result = await readSubtask(read, root, body, AbortSignal.timeout(1000));
  assert.equal(result.text.length, 64000);
  assert.equal(result.private, undefined);
});
