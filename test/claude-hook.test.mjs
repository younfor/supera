import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { claudeConversation, hookArgs, hookFile, readClaudeChat } from '../src/native/claude-hook.mjs';

const id = '12345678-abcd-1234-abcd-123456781234';
const labels = { 'supera.harness': 'claude', 'supera.claude': id };
const terminal = { state: 'live', labels, pid: 451, cwd: '/project', foreground: { pid: 451, name: 'claude' } };

test('session hook stores only lifecycle metadata and clears it on exit', async t => {
  const dir = await mkdtemp(join(tmpdir(), "supera 'hook-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  assert.equal(hookFile(dir, { ...labels, 'supera.claude': '../elsewhere' }), null);
  assert.equal(hookFile(dir, { ...labels, 'supera.harness': 'codex' }), null);
  const file = hookFile(dir, labels);
  const [option, config] = hookArgs(file);
  assert.equal(option, '--settings');
  async function send(event, extra) {
    const { command } = JSON.parse(config).hooks[event][0].hooks[0];
    const proc = spawn('/bin/sh', ['-c', command]);
    proc.stdin.end(JSON.stringify({ hook_event_name: event, session_id: id, prompt: 'private', transcript_path: '/private', ...extra }));
    const [code] = await once(proc, 'close');
    assert.equal(code, 0);
  }
  await send('SessionStart');
  await send('Stop', { agent_id: 'nested' });
  assert.deepEqual(JSON.parse(await readFile(file)), { event: 'SessionStart', id });
  assert.equal((await stat(file)).mode & 0o777, 0o600);
  await send('SessionEnd');
  await assert.rejects(stat(file), { code: 'ENOENT' });
});

test('Claude reads only matching foreground transcript text and leaves approval to the terminal', async t => {
  const home = await mkdtemp(join(tmpdir(), 'supera-transcript-'));
  t.after(() => rm(home, { recursive: true, force: true }));
  const file = hookFile(home, labels);
  const read = (inbox, values) => readClaudeChat({ ...terminal, ...values }, file, { inbox, claudeHome: home });
  await mkdir(join(home, 'sessions'));
  await mkdir(join(home, 'projects', '-project'), { recursive: true });
  await writeFile(join(home, 'sessions', '451.json'), JSON.stringify({ pid: 451, cwd: '/project', sessionId: id }));
  const msg = (type, uuid, content, extra) => ({ type, uuid, sessionId: id, message: { role: type, content }, ...extra });
  const objects = [
    msg('user', 'first', '你好'),
    msg('assistant', 'tool', [{ type: 'thinking', thinking: 'private' }, { type: 'tool_use', input: 'private' },
      { type: 'tool_use', name: 'WebSearch', input: { query: '模型对比', private: 'private' } },
      { type: 'tool_use', name: 'Bash', input: { command: 'npm run build --private' } }]),
    msg('user', 'reply', [{ type: 'tool_result', content: 'private' }]),
    msg('assistant', 'nested', 'private', { isSidechain: true }),
    msg('assistant', 'other', 'private', { sessionId: 'unrelated' }),
    msg('user', 'meta', 'private', { isMeta: true }),
    msg('assistant', 'edit', [{ type: 'tool_use', id: 'file', name: 'Write', input: { file_path: '/private/notes.md' } }]),
    msg('user', 'ack', [{ type: 'tool_result', tool_use_id: 'file', is_error: false, content: 'private' }]),
    msg('assistant', 'final', [{ type: 'text', text: '你好呀' }, { type: 'redacted_thinking', data: 'private' }]),
  ];
  await writeFile(join(home, 'projects', '-project', id + '.jsonl'), objects.map(obj => JSON.stringify(obj)).join('\n'));
  assert.equal((await read()).status, 'starting');
  await writeFile(file, JSON.stringify({ event: 'Stop', id: id.slice(0, -1) + '5' }));
  assert.equal((await read()).status, 'starting');
  await writeFile(file, JSON.stringify({ event: 'Stop', id }));
  assert.equal((await read(false, { pid: 50 })).status, 'starting');
  const view = await read(false);
  assert.equal(view.status, 'ready');
  assert.deepEqual(view.messages.map(m => m.text), ['你好', '你好呀']);
  assert.deepEqual(view.trace[0].files, [{ name: 'notes.md', kind: 'write' }]);
  assert.deepEqual(view.trace[0].steps, [{ kind: 'tool', count: 1, status: null },
    { kind: 'search', detail: '模型对比', count: 1, status: null }, { kind: 'command', detail: 'npm run build', count: 1, status: null },
    { kind: 'edit', detail: 'notes.md', count: 1, status: null }]);
  const feed = await read(true, { status: { state: 'blocked' } });
  assert.equal(feed.status, 'approval');
  assert.deepEqual(feed.timeline[0].files, []);
  assert.deepEqual(feed.timeline[0].messages, view.messages);
  assert.doesNotMatch(JSON.stringify([view, feed]), /private/);
});

test('Claude only matches a successful edit result to an outstanding tool use in that turn', () => {
  const msg = (type, uuid, content) => ({ type, uuid, message: { role: type, content } });
  const edit = (id, name = 'Edit') => ({ type: 'tool_use', id, name, input: { file_path: '/project/' + id + '.txt' } });
  const result = (tool_use_id, is_error) => ({ type: 'tool_result', tool_use_id, is_error, content: 'hidden' });
  const entries = [
    msg('user', 'q1', 'Start'),
    msg('assistant', 'attempt', [edit('x'), edit('y'), edit('late'), edit('z'), edit('read', 'Read')]),
    msg('user', 'first', [result('z'), result('y', true), result('read', false), result('x', false)]),
    msg('user', 'second', [result('x', false), result('y', false)]),
    msg('user', 'q2', 'Next'),
    msg('user', 'stale', [result('late', false)]),
  ];
  const turns = claudeConversation(entries, { artifacts: true });
  assert.deepEqual(turns.map(t => t.files), [[{ name: 'x.txt', kind: 'update' }], []]);
  assert.doesNotMatch(JSON.stringify(turns), /hidden|project/);
  assert.deepEqual(claudeConversation(entries).map(t => t.files), [[], []]);
});
