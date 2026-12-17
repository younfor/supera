import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { appendFile, mkdir, mkdtemp, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { createTerminalHistory, hasTerminalHistory, historyArgs } from '../src/native/terminal-history.mjs';

const start = '2026-12-17T01:00:00Z', end = '2026-12-17T01:00:05Z';
const lines = (...rows) => rows.map(r => JSON.stringify(r)).join('\n') + '\n';
async function save(path, ...rows) {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, lines(...rows));
}

async function fixture(t, harness) {
  const cwd = await realpath(await mkdtemp(join(tmpdir(), 'supera-history-')));
  t.after(() => rm(cwd, { recursive: true, force: true }));
  const env = { HOME: cwd, GEMINI_CLI_HOME: cwd, PI_CODING_AGENT_DIR: join(cwd, '.pi'), TRAE_HOME: join(cwd, '.trae') };
  const labels = { 'supera.harness': harness };
  const args = historyArgs(labels, cwd, env);
  const terminal = { labels, cwd, address: 't1', state: 'live', pid: 75, created_ms: 4, status: { state: 'done' } };
  const open = [];
  const read = createTerminalHistory({ env, descriptors: async pid => {
    assert.equal(pid, 75);
    return open;
  } });
  assert.ok(hasTerminalHistory(labels));
  return { terminal, cwd, open, args, history: (options, current = terminal) => read(terminal, async () => current, options) };
}

test('Antigravity reads the exact live conversation, excluding tools, metadata and reasoning', async t => {
  const f = await fixture(t, 'antigravity');
  const root = join(f.cwd, '.gemini', 'antigravity-cli'), id = randomUUID();
  const path = join(root, 'brain', id, '.system_generated', 'logs', 'transcript.jsonl');
  const question = (step_index, text) => ({ step_index, created_at: start, type: 'USER_INPUT',
    source: 'USER_EXPLICIT', content: '<USER_REQUEST>\n' + text + '\n</USER_REQUEST><ADDITIONAL_METADATA>private' });
  const answer = { step_index: 4, type: 'PLANNER_RESPONSE', source: 'MODEL', created_at: end,
    content: 'Answer', thinking: 'private', tool_calls: [{ args: 'private' }] };
  await save(path, question(0, 'A'), { ...question(1, 'private'), source: 'SYSTEM' },
    { ...answer, step_index: 2, type: 'GENERIC', content: 'private' }, question(3, 'B'), answer);
  f.open.push(join(root, 'conversations', id + '.db'));
  const unbound = await f.history();
  assert.deepEqual(unbound.messages, []);
  assert.equal(unbound.status, 'unavailable');
  f.terminal.created_ms = Date.now();
  assert.equal((await f.history()).status, 'starting');
  f.open.push(join(root, 'presence', id + '.lock'));
  const view = await f.history();
  assert.deepEqual(view.messages.map(m => m.text), ['A', 'B', 'Answer']);
  assert.equal(view.trace[1].durationMs, 5000);
  assert.ok(!JSON.stringify(view).includes('private'));
  assert.deepEqual((await f.history({ inbox: true })).timeline.flatMap(turn => turn.messages), view.messages);
  assert.deepEqual((await f.history({}, { ...f.terminal, pid: 76 })).messages, []);
  f.open.push(join(root, 'presence', randomUUID() + '.lock'));
  assert.deepEqual((await f.history()).messages, []);
});

test('Pi follows its own named file, including consecutive questions and partial JSONL writes', async t => {
  const f = await fixture(t, 'pi');
  assert.equal(f.args[0], '--session');
  const file = f.args[1];
  const question = id => ({ type: 'message', id, timestamp: start, message: { role: 'user', content: id } });
  const header = { type: 'session', id: randomUUID(), cwd: f.cwd };
  await save(file, { ...header, cwd: '/different' }, question('private'));
  assert.deepEqual((await f.history()).messages, []);
  await save(file, header, question('one'), question('two'), question('two'));
  const reply = lines({ type: 'message', id: 'a', timestamp: end, message: {
    role: 'assistant', content: [{ type: 'thinking', text: 'private' }, { type: 'text', text: 'ok' }] } });
  await appendFile(file, reply.slice(0, 12));
  f.terminal.status.state = 'working';
  const pending = await f.history();
  assert.equal(pending.status, 'busy');
  assert.deepEqual(pending.messages.map(m => m.text), ['one', 'two']);
  await appendFile(file, reply.slice(12));
  f.terminal.status.state = 'done';
  assert.deepEqual((await f.history()).messages.map(m => m.text), ['one', 'two', 'ok']);
  f.terminal.status.state = 'blocked';
  assert.equal((await f.history()).status, 'approval');
  assert.equal((await f.history({}, null)).messages.length, 0);
});

test('Gemini verifies the full session ID, including on replacement and in the inbox', async t => {
  const f = await fixture(t, 'gemini');
  assert.equal(f.args[0], '--session-id');
  const id = f.args[1];
  const path = join(f.cwd, '.gemini', 'tmp', 'project', 'chats', 'session-2026-12-17-' + id.slice(0, 8) + '.jsonl');
  const prompts = Array.from({ length: 25 }, (_, i) => ({ id: 'q' + i, timestamp: start,
    type: 'user', content: [{ text: 'Question ' + i }] }));
  await save(path, { sessionId: id, kind: 'main' }, ...prompts,
    { id: 'a', type: 'gemini', content: [{ thought: true, text: 'private' }, { text: 'yes' }] },
    { id: 'system', type: 'info', content: 'private' });
  const compact = await f.history({ inbox: true });
  assert.equal(compact.timeline.length, 12);
  assert.equal(compact.timeline.at(-1).messages.at(-1).text, 'yes');
  assert.equal((await f.history({ inbox: true, detail: true })).timeline.length, 24);
  await save(path, { sessionId: id.slice(0, 8) + 'different' }, ...prompts);
  assert.deepEqual((await f.history()).messages, []);
  const other = join(f.cwd, 'foreign.jsonl');
  await save(other, { sessionId: id }, ...prompts);
  await rm(path);
  await symlink(other, path);
  assert.deepEqual((await f.history()).messages, []);
});

test('TRAE binds the TUI thread to its rollout and only shows completed public message items', async t => {
  const f = await fixture(t, 'trae');
  const root = join(f.cwd, '.trae', 'cli');
  const hex = Date.parse(start).toString(16).padStart(12, '0');
  const id = hex.slice(0, 8) + '-' + hex.slice(8) + '-7000-8444-000000000000';
  const path = join(root, 'sessions', '2026', '12', '17', 'rollout-2026-12-17T01-00-00-' + id + '.jsonl');
  const event = (type, text) => ({ type: 'event_msg', timestamp: start, payload: { type: 'item_completed',
    item: { id: type, type, content: [{ type: type === 'UserMessage' ? 'text' : 'Text', text }] } } });
  await save(path, { type: 'session_meta', payload: { id, source: 'cli', cwd: f.cwd } },
    event('UserMessage', 'Hello'), event('Reasoning', 'private'), event('AgentMessage', 'World'));
  assert.deepEqual((await f.history()).messages, []);
  f.open.push(join(root, 'tui-thread-reference-capabilities', id));
  assert.deepEqual((await f.history()).messages.map(m => m.text), ['Hello', 'World']);
  f.open.push(join(root, 'tui-thread-reference-capabilities', randomUUID()));
  assert.deepEqual((await f.history()).messages, []);
  f.open.splice(0, 2, path);
  assert.equal((await f.history()).threadId, id);
});

test('unbound legacy Pi and Gemini do not guess from cwd or time, and a shell has no chat', () => {
  for (const harness of ['pi', 'gemini', 'shell']) {
    assert.equal(hasTerminalHistory({ 'supera.harness': harness }), false);
  }
});
