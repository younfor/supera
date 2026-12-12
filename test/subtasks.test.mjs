import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, rm, symlink } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { childTimeline, collectSubtasks, readSubtask, verifySubtask } from '../src/native/native-subtasks.mjs';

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

test('a finished Claude task uses its own public turns, including a Magpie launch with an incomplete history', async t => {
  const claudeHome = await mkdtemp(join(tmpdir(), 'supera-subtasks-'));
  t.after(() => rm(claudeHome, { recursive: true, force: true }));
  const folder = join(claudeHome, 'projects', '-private');
  await mkdir(folder, { recursive: true });
  const id = 'aadbecde-9191-42ab-9f90-2abc78901234';
  const path = join(folder, id + '.jsonl');
  function item(type, uuid, content, at, extra = {}) {
    return JSON.stringify({ type, uuid, timestamp: new Date(at).toISOString(), cwd: task.cwd, sessionId: id,
      message: { role: type, content }, ...extra });
  }
  const terminal = { ...task, state: 'finished', finished_ms: 1000, exit_code: 0 };
  const snapshot = { text: '\nResume this session with:\nclaude --resume ' + id, how: 'history', complete: false };
  const content = [
    item('user', 'old', 'old', 4),
    item('user', 'q', '问题', 10),
    item('assistant', 'a', [{ type: 'thinking', text: 'hidden' }, { type: 'text', text: '答复' }], 400),
    item('user', 'other', 'other path', 500, { cwd: '/another' }),
    item('user', 'side', 'side', 600, { isSidechain: true }),
    item('assistant', 'future', 'future', 3000),
  ].join('\n');
  await writeFile(path, content, { mode: 0o600 });
  const read = (args = {}, snap = snapshot) => childTimeline({ ...terminal, ...args }, snap, { claudeHome });
  for (const argv of [['claude'], ['/usr/bin/env', 'FOO=hidden', '/bin/magpie', 'claude', 'run']]) {
    const turns = await read({ argv });
    assert.equal(turns.length, 1);
    assert.deepEqual(turns[0].messages.map(m => m.text), ['问题', '答复']);
  }
  assert.deepEqual(await read({ argv: ['sh', '-c', 'claude'] }), []);
  assert.deepEqual(await read({ created_ms: 800 }), []);
  assert.deepEqual(await read({}, { text: 'echo ' + snapshot.text }), []);
  await rm(path);
  await writeFile(join(claudeHome, 'other'), content);
  await symlink(join(claudeHome, 'other'), path);
  assert.deepEqual(await read(), []);
});

test('no native scroll or synthetic dialogue while a child is running, and no private scratch output for headless results', async () => {
  const signal = AbortSignal.timeout(1000);
  const body = { child: nested.address, created: nested.created_ms };
  const request = async method => {
    assert.equal(method, 'terminal.list');
    return { terminals: [root, task, { ...nested, state: 'live' }] };
  };
  const view = await readSubtask(request, root, body, signal);
  assert.equal(view.text, undefined);
  assert.deepEqual(view.timeline, []);
  const result = await readSubtask(async method => method === 'terminal.list'
    ? { terminals: [root, task, { ...nested, argv: ['dsh', 'headless'] }] }
    : { text: 'dsh: reasoning:\nprivate\n{"minutes":100}\n' }, root, body, signal);
  assert.deepEqual(JSON.parse(result.result), { minutes: 100 });
  assert.ok(!JSON.stringify(result).includes('private'));
});

test('renaming or archiving a subtask only changes its own labels, even after exit', async () => {
  const signal = AbortSignal.timeout(1000);
  const body = { child: nested.address, created: nested.created_ms };
  const changes = [];
  const request = async (method, params) => {
    if (method === 'terminal.list') return { terminals: [root, task, nested] };
    assert.equal(method, 'terminal.label');
    changes.push(params);
  };
  await readSubtask(request, root, { ...body, action: 'rename', title: '整理数据' }, signal);
  await readSubtask(request, root, { ...body, action: 'archive', archived: true }, signal);
  await assert.rejects(readSubtask(request, root, { ...body, action: 'archive', archived: 'false' }, signal), { status: 400 });
  await assert.rejects(readSubtask(request, root, { ...body, revision: 'old', action: 'rename', title: '过时' }, signal), { status: 409 });
  assert.deepEqual(changes, [
    { terminal: nested.address, labels: { 'supera.childTitle': '整理数据' } },
    { terminal: nested.address, labels: { 'supera.childArchived': 'yes' } },
  ]);
});
