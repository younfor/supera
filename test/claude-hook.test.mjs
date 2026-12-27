import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { appendFile, mkdir, mkdtemp, readFile, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { claudeConversation, claudeQueueReceipt, hookArgs, hookFile, readClaudeChat, readClaudeHistory } from '../src/native/claude-hook.mjs';
import { readClaudeModel } from '../src/native/native-model.mjs';
import { deliverNative } from '../server.mjs';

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

async function liveTranscript(t) {
  const home = await mkdtemp(join(tmpdir(), 'supera-live-'));
  t.after(() => rm(home, { recursive: true, force: true }));
  await mkdir(join(home, 'sessions'));
  await mkdir(join(home, 'projects', '-project'), { recursive: true });
  const file = hookFile(home, labels);
  const log = join(home, 'projects', '-project', id + '.jsonl');
  await writeFile(join(home, 'sessions', '451.json'), JSON.stringify({ pid: 451, cwd: '/project', sessionId: id }));
  await writeFile(file, JSON.stringify({ event: 'UserPromptSubmit', id }));
  const read = (state = 'working', inbox = false) =>
    readClaudeChat({ ...terminal, status: { state } }, file, { inbox, claudeHome: home });
  const model = () => readClaudeModel(terminal.pid, terminal.cwd, { claudeHome: home, history: readClaudeHistory });
  return { read, model, log, home, file };
}

function line(type, uuid, content, extra = {}) {
  return JSON.stringify({ type, uuid, sessionId: id, timestamp: '2026-12-15T01:00:00Z',
    message: { role: type, model: 'demo/opus', content }, ...extra }) + '\n';
}

function followUp(source, prompt, options = {}) {
  return {
    type: 'attachment', uuid: 'record-' + source, sessionId: id, timestamp: '2026-12-15T01:00:10Z',
    renderedRole: 'system', rendered: 'private wrapper',
    attachment: { type: 'queued_command', prompt, source_uuid: source, delivery_id: 'delivery-' + source,
      commandMode: 'prompt', origin: { kind: 'human' }, humanTurn: true, ...options },
  };
}

test('a busy Claude acknowledges an exact new enqueue even if the screen never showed the queue', async t => {
  const { home, file, log, read } = await liveTranscript(t);
  const previous = process.env.CLAUDE_CONFIG_DIR;
  process.env.CLAUDE_CONFIG_DIR = home;
  t.after(() => {
    if (previous === undefined) delete process.env.CLAUDE_CONFIG_DIR;
    else process.env.CLAUDE_CONFIG_DIR = previous;
  });
  const text = 'https://example.test/team/project/merge_requests 继续看剩下的';
  const active = { ...terminal, address: 't1', created_ms: 1, turn: 1, cols: 100, rows: 25,
    labels: { ...labels, 'supera.owner': 'native' }, status: { app: 'claude-code', state: 'working' } };
  const rule = '─'.repeat(active.cols);
  const writes = [];
  await writeFile(log, line('user', 'q1', 'review'));
  let queued = false;
  const client = {
    async connect() {},
    async attach() { return { send: bytes => writes.push(bytes.toString()) }; },
    async request(method) {
      if (method === 'terminal.get') {
        if (writes.length === 2 && !queued) {
          queued = true;
          await appendFile(log, JSON.stringify({ type: 'queue-operation', operation: 'enqueue',
            timestamp: new Date().toISOString(), sessionId: id, content: text }) + '\n');
        }
        return active;
      }
      const editing = writes.length === 1;
      return { how: 'screen', complete: true, text: [rule, '❯ ' + (editing ? text : ''), rule,
        '⏸ manual mode on' + (editing ? '' : ' · esc to interrupt')].join('\n') };
    },
    close() {},
  };
  const result = await deliverNative(active, text, assert.fail, new Set(), { newClient: () => client, claudeHook: file });
  assert.deepEqual(writes, ['\x1b[200~' + text + '\x1b[201~', '\r']);
  assert.equal(result.delivery, 'sent');
  assert.equal(result.queued, true);
  assert.deepEqual((await read()).messages.map(m => m.id), ['q1']);
  await appendFile(log, JSON.stringify(followUp('q2', text)) + '\n');
  assert.deepEqual((await read()).messages.map(m => m.id), ['q1', 'q2']);
});

test('a Claude receipt ignores previous, partial, unrelated and non-human records', async t => {
  const { home, file, log } = await liveTranscript(t);
  const queue = { type: 'queue-operation', operation: 'enqueue', sessionId: id, content: '继续',
    timestamp: '2026-12-15T01:00:10Z' };
  const row = JSON.stringify(queue) + '\n';
  const sent = Date.parse(queue.timestamp);
  await writeFile(log, row + row.slice(0, -4));
  const receipt = await claudeQueueReceipt(terminal, file, queue.content, { claudeHome: home });
  await appendFile(log, row.slice(-4) + [
    { ...queue, sessionId: 'another' }, { ...queue, isSidechain: true }, { ...queue, agentId: 'child' },
    { ...queue, operation: 'remove' }, { ...queue, content: '请继续' }, { ...queue, timestamp: new Date(sent - 1) },
    followUp('auto', queue.content, { humanTurn: false }), followUp('sub', queue.content, { commandMode: 'task' }),
  ].map(e => JSON.stringify(e) + '\n').join(''));
  assert.equal(await receipt(sent), false);
  const accepted = JSON.stringify(followUp('q2', queue.content)) + '\n';
  await appendFile(log, accepted.slice(0, -3));
  assert.equal(await receipt(sent), false);
  await appendFile(log, accepted.slice(-3));
  assert.equal(await receipt(sent), true);
});

test('Claude receipt stays bound to the hook, PID registration and original transcript boundary', async t => {
  const { home, file, log } = await liveTranscript(t);
  const queue = JSON.stringify({ type: 'queue-operation', operation: 'enqueue', sessionId: id,
    content: 'again', timestamp: new Date().toISOString() }) + '\n';
  await writeFile(log, line('user', 'q1', 'first'));
  const receipt = await claudeQueueReceipt(terminal, file, 'again', { claudeHome: home });
  const other = id.slice(0, -1) + '5';
  await appendFile(log, queue);
  await writeFile(file, JSON.stringify({ event: 'SessionStart', id: other }));
  assert.equal(await receipt(0), false);
  await writeFile(file, JSON.stringify({ event: 'UserPromptSubmit', id }));
  const register = sessionId => writeFile(join(home, 'sessions', '451.json'),
    JSON.stringify({ pid: 451, cwd: '/project', sessionId }));
  await register(other);
  assert.equal(await receipt(0), false);
  await register(id);
  await writeFile(log, line('user', 'q2', 'other') + queue);
  assert.equal(await receipt(0), false);
});

test('Claude adds an absorbed prompt to its running turn across polls without losing steps or receipts', async t => {
  const { log, read } = await liveTranscript(t);
  const edit = { type: 'tool_use', id: 'edit', name: 'Edit', input: { file_path: '/project/guide.md' } };
  const queue = { type: 'queue-operation', sessionId: id, content: 'Compare the options' };
  await writeFile(log, line('user', 'q1', 'Review the plan') +
    JSON.stringify({ ...queue, operation: 'enqueue' }) + '\n' +
    line('assistant', 'tool', [edit]) +
    JSON.stringify({ ...queue, operation: 'remove', reason: 'absorbed_mid_turn', commandUuid: 'q2' }) + '\n');
  const before = await read();
  assert.deepEqual(before.messages.map(m => m.id), ['q1']);
  const accepted = JSON.stringify(followUp('q2', queue.content)) + '\n';
  await appendFile(log, accepted.slice(0, -3));
  assert.deepEqual((await read()).messages, before.messages);
  await appendFile(log, accepted.slice(-3));
  const live = await read();
  assert.equal(live.status, 'busy');
  assert.deepEqual(live.messages, [...before.messages, {
    id: 'q2', role: 'user', text: queue.content, startedAt: Date.parse('2026-12-15T01:00:10Z'),
  }]);
  assert.deepEqual(live.trace, before.trace);
  assert.equal(before.messages.length, 1);
  await appendFile(log, accepted + line('user', 'result', [{ type: 'tool_result', tool_use_id: 'edit',
    content: 'private output', is_error: false }]) +
    line('assistant', 'answer', 'Comparison', { timestamp: '2026-12-15T01:00:30Z' }));
  const done = await read('done');
  assert.deepEqual(done.messages.map(m => m.id), ['q1', 'q2', 'answer']);
  assert.equal(done.trace.length, 1);
  assert.equal(done.trace[0].promptId, 'q1');
  assert.equal(done.trace[0].answerId, 'answer');
  assert.equal(done.trace[0].durationMs, 30000);
  assert.deepEqual(done.trace[0].files, [{ name: 'guide.md', kind: 'update' }]);
  const inbox = await read('done', true);
  assert.equal(inbox.timeline.length, 1);
  assert.deepEqual(inbox.timeline[0].messages, done.messages);
  assert.doesNotMatch(JSON.stringify([done, inbox]), /private/);
});

test('Claude keeps identical follow-ups distinct by source and filters task notifications and private blocks', () => {
  const start = JSON.parse(line('user', 'first', 'Check'));
  const again = followUp('second', 'Check');
  const turns = claudeConversation([
    start, again, { ...again, uuid: 'replayed' }, JSON.parse(line('user', 'second', 'Check')),
    followUp('third', [{ type: 'text', text: 'Check' }, { type: 'image', source: { data: 'private' } }]),
    followUp('photo', [{ type: 'image', source: { data: 'private' } }]),
    followUp('task', 'private', { commandMode: 'task-notification' }),
    followUp('agent', 'private', { origin: { kind: 'task-notification' } }),
    followUp('auto', 'private', { humanTurn: false }),
    followUp('other', 'private', { type: 'hook_success' }),
    followUp('system', '<system-reminder>private'),
    { ...followUp('nested', 'private'), isSidechain: true },
    { ...followUp('meta', 'private'), isMeta: true },
    { ...followUp('sub', 'private'), agentId: 'child' },
    JSON.parse(line('assistant', 'answer', 'Done')),
    JSON.parse(line('user', 'next', 'Next turn')),
    followUp('next', 'Next turn'),
  ]);
  assert.deepEqual(turns.map(turn => turn.messages.map(m => m.id)), [['first', 'second', 'third', 'photo', 'answer'], ['next']]);
  assert.deepEqual(turns[0].messages.map(m => m.text), ['Check', 'Check', 'Check', '[图片 ×1]', 'Done']);
  assert.doesNotMatch(JSON.stringify(turns), /private/);
});

test('large tool output preserves the prompt, time, activity, recent model and local-only receipts', async t => {
  const { log, read, model } = await liveTranscript(t);
  const edit = { type: 'tool_use', id: 'change', name: 'Edit', input: { file_path: '/private/guide.md' } };
  const result = { type: 'tool_result', tool_use_id: 'change', is_error: false, content: 'secret'.repeat(250000) };
  await writeFile(log, line('user', 'q', '核对文档') +
    line('assistant', 'tool', [{ type: 'thinking', thinking: 'private' }, edit]) +
    line('user', 'receipt', [result]));
  const live = await read();
  assert.equal(live.status, 'busy');
  assert.deepEqual(live.messages.map(m => m.text), ['核对文档']);
  assert.equal(live.trace[0].startedAt, Date.parse('2026-12-15T01:00:00Z'));
  assert.equal(live.trace[0].status, 'inProgress');
  assert.equal(live.trace[0].steps[0].detail, 'guide.md');
  assert.equal(await model(), 'demo/opus');
  await appendFile(log, line('assistant', 'tool', [edit]) +
    line('user', 'other', 'private', { sessionId: 'another' }) +
    line('assistant', 'nested', 'private', { isSidechain: true }) +
    line('assistant', 'tool2', [{ type: 'tool_use', name: 'Bash', input: { command: 'git status --private' } }]));
  const answer = Buffer.from(line('assistant', 'answer', '好了'));
  await appendFile(log, answer.subarray(0, -6));
  const mid = await read();
  assert.equal(mid.messages.length, 1);
  assert.deepEqual(mid.trace[0].steps.map(s => s.detail), ['guide.md', 'git status']);
  await appendFile(log, answer.subarray(-6));
  const inbox = await read('done', true);
  assert.deepEqual(inbox.timeline[0].files, []);
  assert.equal(inbox.timeline[0].status, 'completed');
  const done = await read('done');
  assert.deepEqual(done.messages.map(m => m.text), ['核对文档', '好了']);
  assert.deepEqual(done.trace[0].files, [{ name: 'guide.md', kind: 'update' }]);
  assert.equal(live.trace[0].steps.length, 1);
  assert.doesNotMatch(JSON.stringify([live, mid, inbox, done]), /private|secret/);
});

test('history follows a growing turn, evicts old turns and rejects truncation, rewrite and symlink reuse', async t => {
  const { log, read } = await liveTranscript(t);
  await writeFile(log, Array.from({ length: 26 }, (_, i) => line('user', 'id' + i, 'task ' + i)).join(''));
  assert.equal((await read()).trace.length, 24);
  assert.equal((await read('working', true)).timeline.length, 12);
  await appendFile(log, line('user', 'result', [{ type: 'tool_result', content: 'large'.repeat(250000) }]));
  assert.equal((await read()).trace.at(-1).promptId, 'id25');
  await writeFile(log, line('user', 'new', '新任务'));
  assert.deepEqual((await read()).messages.map(m => m.text), ['新任务']);
  await writeFile(log, line('user', 'replaced', '同一文件被重新写入，长度增加'));
  assert.deepEqual((await read()).messages.map(m => m.id), ['replaced']);
  await rm(log);
  await writeFile(log + '.other', line('user', 'foreign', 'private'));
  await symlink(log + '.other', log);
  assert.equal((await read()).status, 'starting');
});

test('polling reuses parsed history and reads only the boundary and new bytes on append', async () => {
  let bytes = Buffer.from(line('user', 'q', '继续') +
    line('user', 'r', [{ type: 'tool_result', content: 'x'.repeat(1024 * 1024) }]));
  let read = 0;
  const file = {
    async read(data, offset, length, position) {
      read += length;
      return { bytesRead: bytes.copy(data, offset, position, position + length) };
    },
  };
  const poll = () => readClaudeHistory(file, { size: bytes.length, dev: 0, ino: 0, mtimeMs: bytes.length }, id, value => value);
  const first = await poll();
  read = 0;
  await poll();
  assert.equal(read, 0);
  bytes = Buffer.concat([bytes, Buffer.from(line('assistant', 'a', '完成'))]);
  const next = await poll();
  assert.ok(read > 0 && read < 1024);
  assert.equal(first.timeline[0].messages.length, 1);
  assert.equal(next.timeline[0].messages.at(-1).text, '完成');
});

test('Claude times and usage follow the current turn and deduplicate streamed blocks and cache reads', async t => {
  const { log, read } = await liveTranscript(t);
  const block = (uuid, id, count, flags) => line('assistant', uuid, '', {
    timestamp: '2026-12-15T01:00:05Z', ...flags, message: { role: 'assistant', content: 'done', id,
      usage: { input_tokens: 30, cache_creation_input_tokens: 50, cache_read_input_tokens: 500, output_tokens: count } },
  });
  await writeFile(log, line('user', 'u', 'go') + block('a', 'private-id', 10) + block('b', 'private-id', 20));
  const live = await read('working');
  assert.deepEqual(live.usage, { used: 600, parts: { input: 30, cached: 500, written: 50, generated: 20 }, output: 20, timing: { kind: 'request', tokens: 20, ms: 5000 } });
  assert.equal(live.trace[0].completedAt, undefined);
  await appendFile(log, block('c', 'other-id', 30) + block('d', 'agent', 800, { isSidechain: true }) +
    JSON.stringify({ sessionId: id, type: 'system', subtype: 'turn_duration', durationMs: 6250,
      timestamp: '2026-12-15T01:00:07Z' }) + '\n');
  const result = await read('done');
  assert.deepEqual(result.usage, { used: 610, parts: { input: 30, cached: 500, written: 50, generated: 30 }, output: 50, rate: 8, timing: { kind: 'request', tokens: 20, ms: 5000 } });
  assert.equal(result.trace[0].durationMs, 6250);
  assert.equal(result.trace[0].completedAt, Date.parse('2026-12-15T01:00:07Z'));
  assert.doesNotMatch(JSON.stringify(result), /private-id|other-id/);
  await appendFile(log, line('user', 'q', 'next'));
  assert.equal((await read()).usage, undefined);
});

test('Claude times each response once and excludes the wait for the final tool result', async t => {
  const { log, read } = await liveTranscript(t);
  const timestamp = s => new Date(Date.parse('2026-12-15T01:00:00Z') + s * 1000).toISOString();
  const block = (uuid, id, seconds, tokens, content) => line('assistant', uuid, '', {
    timestamp: timestamp(seconds), thinkingDurationMs: 5, toolInputStreamMs: 10,
    message: { role: 'assistant', content, id, usage: { input_tokens: 100, output_tokens: tokens } },
  });
  const tool = seconds => line('user', 'tool-' + seconds, [{ type: 'tool_result' }], { timestamp: timestamp(seconds) });
  await writeFile(log, line('user', 'start', 'work') +
    block('a', 'one', 1, 120, [{ type: 'thinking' }]) +
    block('b', 'one', 2, 120, [{ type: 'tool_use', name: 'Read' }]));
  const first = await read('working');
  assert.deepEqual(first.usage.timing, { kind: 'request', tokens: 120, ms: 2000 });
  await appendFile(log, tool(20) + tool(30));
  assert.deepEqual((await read('working')).usage, first.usage);
  await appendFile(log, block('c', 'two', 31, 30, 'finished'));
  assert.deepEqual((await read('done')).usage, {
    output: 150, used: 130, parts: { input: 100, cached: 0, written: 0, generated: 30 }, rate: 150000 / 31000, timing: { kind: 'request', tokens: 150, ms: 3000 },
  });
  await appendFile(log, line('user', 'again', 'next', { timestamp: timestamp(50) }) +
    block('d', 'three', 49, 90, 'backwards'));
  assert.deepEqual((await read('working')).usage, { output: 90, used: 190, parts: { input: 100, cached: 0, written: 0, generated: 90 } });
});
