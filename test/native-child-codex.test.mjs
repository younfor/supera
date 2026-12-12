import assert from 'node:assert/strict';
import { chmod, copyFile, link, mkdir, mkdtemp, rename, rm, symlink, truncate, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { codexChildTimeline } from '../src/native/native-child-codex.mjs';

// Synthetic Codex 0.177.3 TUI records. No installed CLI, model or real
// session directory is required, even when CODEX_HOME exists on this host.
async function fixture(t) {
  const prior = process.env.CODEX_HOME;
  const home = await mkdtemp(join(tmpdir(), 'sa-child-'));
  process.env.CODEX_HOME = home;
  t.after(async () => {
    if (prior === undefined) delete process.env.CODEX_HOME;
    else process.env.CODEX_HOME = prior;
    await rm(home, { recursive: true, force: true });
  });
  const start = new Date(2026, 11, 12, 18, 40, 13, 125).getTime();
  const hex = start.toString(16).padStart(12, '0');
  const id = hex.slice(0, 8) + '-' + hex.slice(8) + '-7fe1-a5ef-de7e1abdacdb';
  const turn = id.slice(0, -1) + 'a';
  const terminal = { address: 't2', parent: 't1', argv: ['codex', '-s', 'read-only'], cwd: '/project',
    state: 'finished', exit_code: 0, created_ms: start - 1000, finished_ms: start + 2000 };
  const snapshot = { complete: false, how: 'history',
    text: 'Disconnected. No turn is running.\nTo reconnect, run:\n  codex resume ' + id + '\nToken usage: total=4 input=2 output=2' };
  const path = join(home, 'sessions', '2026', '12', '12', 'rollout-2026-12-12T18-40-13-' + id + '.jsonl');
  await mkdir(dirname(path), { recursive: true, mode: 0o700 });
  const timestamp = new Date(start).toISOString();
  const event = (type, data) => ({ type: 'event_msg', timestamp, payload: { type, turn_id: turn, ...data } });
  const item = data => event('item_completed', { thread_id: id, item: data });
  const rows = [
    { type: 'session_meta', timestamp, payload: { id, session_id: id, timestamp, cwd: terminal.cwd,
      originator: 'codex-tui', source: 'vscode', thread_source: 'user', base_instructions: { text: 'not public' } } },
    event('task_started'),
    { type: 'response_item', timestamp, payload: { role: 'user', type: 'message', content: [{ type: 'input_text', text: 'injected context' }] } },
    { type: 'turn_context', timestamp, payload: { cwd: terminal.cwd } },
    item({ type: 'UserMessage', content: [{ type: 'text', text: '提问' }, { type: 'image', text: 'image data' }] }),
    item({ type: 'Reasoning', content: [{ type: 'Text', text: 'private' }] }),
    item({ type: 'AgentMessage', phase: 'commentary', content: [{ type: 'Text', text: 'progress' }] }),
    item({ type: 'AgentMessage', phase: 'final_answer', content: [{ type: 'Text', text: '答复' }] }),
    event('task_complete', { last_agent_message: 'untrusted fallback' }),
  ];
  async function save(entries) {
    await writeFile(path, entries.map(e => JSON.stringify(e)).join('\n') + '\n', { mode: 0o600 });
    await utimes(path, start / 1000, start / 1000);
  }
  await save(rows);
  const read = (changes, snap) => codexChildTimeline({ ...terminal, ...changes }, { ...snapshot, ...snap });
  return { home, start, id, turn, path, rows, terminal, snapshot, save, read };
}

test('exact TUI reconnect footer can recover public messages even from incomplete PTY history', async t => {
  const f = await fixture(t);
  const expected = [{ id: f.turn, messages: [
    { id: f.turn + '-0', role: 'user', text: '提问' }, { id: f.turn + '-1', role: 'assistant', text: '答复' },
  ], steps: [], status: 'completed', startedAt: f.start }];
  assert.deepEqual(await f.read(), expected);
  assert.deepEqual(await f.read({ argv: ['/usr/bin/env', 'LANG=en_US', 'codex'] }, {
    text: 'To continue this session, run codex resume ' + f.id,
  }), expected);
});

test('normal exit accepts the native title picker only after one exact resume command', async t => {
  const f = await fixture(t);
  const lines = [
    'Token usage: total=24 input=12 output=12',
    'To continue this session, run:',
    '  codex resume ' + f.id,
    'Or run codex resume --all and select 确认命令.',
  ];
  const expected = await f.read();
  assert.equal(expected.length, 1);
  const text = lines.join('\n') + '\n';
  assert.deepEqual(await f.read({}, { text }), expected);
  const tokens = 'Token usage: total=2,485 input=1,182 (+ 1,024 cached) output=1,303 (reasoning 500)';
  assert.deepEqual(await f.read({}, { text: text.replace(lines[0], tokens) }), expected);
  assert.deepEqual(await f.read({}, { text: f.snapshot.text.replace(/Token usage:.*/, tokens) }), expected);
  assert.deepEqual(await f.read({}, { text: lines.join('\r\n') }), expected);
  assert.deepEqual(await f.read({}, { text: lines.slice(1, 3).join('\n') }), expected);
  for (const bad of [
    text.replace(lines[2], '  codex resume ' + f.turn + '\n' + lines[2]),
    text.replace(lines[2], lines[2] + ' ' + f.turn),
    text.replace(lines[3], 'Or run codex resume ' + f.turn),
    text.replace('确认命令', f.turn.toUpperCase()), text.replace('确认命令', f.id),
    text.replace('确认命令', 'codex resume --last'), text.replace('确认命令', '标题; echo wrong'),
    text.replace('确认命令', '标题\n  codex resume ' + f.turn),
    text.replace('output=12', 'output=12 ' + f.turn), text.replace(lines[1], 'To reconnect, run:'),
    text.replace(lines[2], '  codex resume --all'), text + 'extra', text + text,
  ]) assert.deepEqual(await f.read({}, { text: bad }), []);
});

test('unverified process, wrong session window and pasted or ambiguous resume commands do not open history', async t => {
  const f = await fixture(t);
  for (const change of [
    { state: 'live' }, { exit_code: 1 }, { parent: null }, { argv: ['bash', 'codex'] }, { status: { app: 'claude' } },
    { argv: ['codex', 'resume', f.id] }, { argv: ['/tmp/forged/codex'] }, { argv: ['env', 'CODEX_HOME=/tmp', 'codex'] },
    { cwd: '/different' }, { finished_ms: f.start - 1 }, { created_ms: f.start + 1 },
  ]) assert.deepEqual(await f.read(change), []);
  for (const text of [
    '', 'codex resume ' + f.id, 'Assistant output\n' + f.snapshot.text, f.snapshot.text + '\nother text', f.snapshot.text + '\n' + f.snapshot.text,
    f.snapshot.text.replace(f.id, '../' + f.id), f.snapshot.text.replace(f.id, f.turn),
  ]) assert.deepEqual(await f.read({}, { text }), []);
  assert.deepEqual(await f.read({}, { how: 'screen' }), []);
});

test('foreign, resumed, incomplete and malformed transcripts never return a partial conversation', async t => {
  const f = await fixture(t);
  for (const modify of [
    r => r[0].payload.id = f.turn, r => r[0].payload.originator = 'codex_exec',
    r => r[0].payload.thread_source = 'subagent', r => r[0].payload.cwd = '/other',
    r => r[3].payload.cwd = '/other', r => r[4].payload.thread_id = f.turn, r => r[7].payload.turn_id = f.id,
    r => r[7].timestamp = new Date(f.terminal.finished_ms + 1).toISOString(), r => r.pop(), r => r.push(r[0]),
  ]) {
    const rows = structuredClone(f.rows);
    modify(rows);
    await f.save(rows);
    assert.deepEqual(await f.read(), []);
  }
  await f.save(f.rows);
  await utimes(f.path, f.start / 1000, f.terminal.finished_ms / 1000 + 4);
  assert.deepEqual(await f.read(), []);
  await writeFile(f.path, '{invalid JSON');
  await utimes(f.path, f.start / 1000, f.start / 1000);
  assert.deepEqual(await f.read(), []);
});

test('symlinks, hard links, duplicate timestamps, writable and over-limit files are rejected', async t => {
  const f = await fixture(t);
  const other = join(f.home, 'other');
  const duplicate = f.path.replace('18-40-13-', '18-40-14-');
  await copyFile(f.path, duplicate);
  assert.deepEqual(await f.read(), []);
  await rm(duplicate);
  await link(f.path, other);
  assert.deepEqual(await f.read(), []);
  await rm(f.path);
  await symlink(other, f.path);
  assert.deepEqual(await f.read(), []);
  await rm(f.path);
  await rename(other, f.path);
  const dir = dirname(f.path);
  await rename(dir, other);
  await symlink(other, dir);
  assert.deepEqual(await f.read(), []);
  await rm(dir);
  await rename(other, dir);
  assert.equal((await f.read()).length, 1);
  await chmod(f.path, 0o666);
  assert.deepEqual(await f.read(), []);
  await chmod(f.path, 0o600);
  await truncate(f.path, 8 * 1024 * 1024);
  await utimes(f.path, f.start / 1000, f.start / 1000);
  assert.deepEqual(await f.read(), []);
});
