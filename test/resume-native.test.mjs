import test from 'node:test';
import assert from 'node:assert/strict';
import { resumeEntry } from '../public/extensions/resume-native.mjs';

const threadId = '01901234-1234-789a-8cde-123456789ab1';
const base = {
  id: 't7', createdAt: 100, updatedAt: 200, cwd: '/demo/工作目录/with spaces',
  state: 'done', harness: 'codex', chat: true,
};
const checked = session => ({
  session, checked: { ...session }, snapshot: { status: 'ready', threadId },
});

test('an exited terminal never uses cached or printed IDs, even when session metadata looks valid', () => {
  for (const [harness, selector] of [['codex', 'codex resume'], ['claude', 'claude --resume']]) {
    const session = { ...base, harness, state: 'finished', chat: false,
      threadId, title: 'codex resume ' + threadId, command: 'other', lastLine: 'claude --resume ' + threadId };
    const row = { ...session, updatedAt: undefined };
    assert.deepEqual(resumeEntry(session, [row], checked(session)), { selector, command: selector, cwd: session.cwd });
    assert.equal(resumeEntry(session, [row], checked(base)).command, selector);
  }
});

test('an active, verified chat contributes only the native UUID, never a path, message or other command', () => {
  for (const [harness, selector] of [['codex', 'codex resume'], ['claude', 'claude --resume']]) {
    const session = { ...base, harness, cwd: '/demo/$()/my project', title: 'Other tool' };
    const view = checked(session);
    Object.defineProperty(view.snapshot, 'messages', { get() { throw Error('must not read messages'); } });
    assert.deepEqual(resumeEntry(session, [session], view), { selector, command: selector + ' ' + threadId, cwd: session.cwd });
    assert.equal(resumeEntry(session, [session]).command, selector);
  }
});

test('stale, inactive or malformed thread metadata can never add arguments to the selector', () => {
  for (const change of [
    v => { v.checked = null; },
    v => { v.checked.updatedAt++; },
    v => { v.checked.createdAt++; },
    v => { v.checked.id = 't8'; },
    v => { v.checked.cwd = '/other'; },
    v => { v.session = { ...base, harness: 'claude' }; },
    v => { v.snapshot.status = 'busy'; },
    ...[null, '', '--last', [threadId], '00000000-0000-0000-0000-000000000000', 't7', threadId + ' --all',
      threadId + '\n', threadId + '; x', 'x' + threadId].map(id => v => { v.snapshot.threadId = id; }),
  ]) {
    const view = checked(base);
    change(view);
    assert.equal(resumeEntry(base, [base], view).command, 'codex resume');
  }
});

test('rejects ambiguous, stale, unsupported and private workspace identities', () => {
  for (const change of [
    { archived: true }, { temporary: true }, { revision: 'handoff' }, { remote: true }, { stale: true }, { parent: 't1' },
    { chat: false }, { chat: 'yes' }, { state: 'finished' }, { state: 'working' }, { state: 'blocked' },
    { createdAt: undefined }, { createdAt: -1 }, { id: 't7\n' }, { id: null }, { harness: 'shell' },
    { harness: 'constructor' }, { harness: 'codex --last' }, { harness: ['codex'] },
    ...['', 'relative', '/a//b', '/a/../b', '/a/./b', '/x\ncmd', '/x\u202ecmd', '/x\0', '/x\u2029', '/' + 'a'.repeat(5000)]
      .map(cwd => ({ cwd })),
  ]) {
    const session = { ...base, ...change };
    assert.equal(resumeEntry(session, [session], checked(session)), undefined);
  }
  for (const rows of [undefined, [], [base, base], [{ ...base, id: 't8' }], [{ ...base, archived: true }],
    [{ ...base, state: 'idle' }], [{ ...base, createdAt: 101 }], [{ ...base, cwd: '/new' }], [{ ...base, harness: 'claude' }]]) {
    assert.equal(resumeEntry(base, rows, checked(base)), undefined);
  }
});
