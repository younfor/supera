import test from 'node:test';
import assert from 'node:assert/strict';
import { attentionRows, resolveAttention } from '../public/extensions/attention.mjs';

function task(id, state, time = 20) {
  return { id, state, createdAt: 1, updatedAt: time, cwd: '/demo', title: 'Demo ' + id, chat: true, harness: 'codex' };
}

test('matches the existing badge and prioritizes the oldest request for input', () => {
  const sessions = [
    task('t1', 'failed', 2), task('t2', 'blocked', 50), task('t3', 'waiting', 42),
    task('t4', 'working'), task('t5', 'finished'), task('t6', 'done'),
    { ...task('t7', 'waiting'), archived: true }, task('t8', 'failed', 12),
  ];
  const rows = attentionRows(sessions, true);
  assert.deepEqual(rows.map(row => row.target.id), ['t3', 't2', 't1', 't8']);
  assert.deepEqual(rows.map(row => row.failed), [false, false, true, true]);
  assert.deepEqual(rows.map(row => row.view), ['chat', 'chat', 'terminal', 'terminal']);
  assert.equal(sessions[0].id, 't1');
});

test('chat is offered only for supported Codex requests when the card module is available', () => {
  const base = task('t1', 'waiting');
  for (const changes of [{ harness: 'claude' }, { chat: false }, { harness: 'shell' }, { state: 'failed' }]) {
    assert.equal(attentionRows([{ ...base, ...changes }], true)[0].view, 'terminal');
  }
  const row = attentionRows([base], false)[0];
  assert.equal(row.view, 'terminal');
  assert.equal(resolveAttention(row, [base], true), null);
  assert.equal(resolveAttention(row, [base], false), base);
});

test('no title, command, message or approval payload from a temporary session is projected', () => {
  const s = { ...task('t1', 'blocked'), temporary: true, title: 'Private title', command: 'Private command',
    messages: ['Private text'], approval: { token: 'Private token' }, category: 'Private category' };
  const row = attentionRows([s], true)[0];
  assert.equal(row.title, '');
  assert.equal(row.temporary, true);
  assert.doesNotMatch(JSON.stringify(row), /Private/);
  assert.equal(resolveAttention(row, [s], true), s);
});

test('a click cannot follow an outdated state, changed recipient, archived session or ambiguous address', () => {
  const taskA = task('t1', 'blocked');
  const row = attentionRows([taskA], true)[0];
  for (const change of [
    { state: 'done' }, { state: 'waiting' }, { archived: true }, { temporary: true }, { createdAt: 99 },
    { cwd: '/different' }, { revision: 'other' }, { updatedAt: 42 }, { harness: 'claude' }, { chat: false }, { stale: true },
  ]) {
    assert.equal(resolveAttention(row, [{ ...taskA, ...change }], true), null);
  }
  assert.equal(resolveAttention(row, [], true), null);
  assert.equal(resolveAttention(row, [taskA, taskA], true), null);
  const renamed = { ...taskA, title: 'New title' };
  assert.equal(resolveAttention(row, [renamed], true), renamed);
});

test('missing identity fields and duplicate native IDs remain visible but cannot be opened', () => {
  const taskA = task('t1', 'waiting');
  const bad = [{ id: 't1/../t2' }, { updatedAt: null }, { updatedAt: Number.MAX_SAFE_INTEGER },
    { createdAt: null }, { cwd: 'relative' }, { stale: true }, { harness: '' }];
  for (const change of bad) {
    const row = attentionRows([{ ...taskA, ...change }], true)[0];
    assert.equal(row.view, null);
    assert.equal(resolveAttention(row, [taskA], true), null);
  }
  assert.ok(attentionRows([taskA, taskA], true).every(row => !row.target));
});
