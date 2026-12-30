import { createChatImages } from '../src/native/chat-images.mjs';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { appendFile, mkdir, mkdtemp, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { createAgyInputReceipt, createTerminalHistory, hasTerminalHistory, historyArgs } from '../src/native/terminal-history.mjs';

const start = '2026-12-17T01:00:00Z', end = '2026-12-17T01:00:05Z';
const lines = (...rows) => rows.map(r => JSON.stringify(r)).join('\n') + '\n';
async function save(path, ...rows) {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, lines(...rows));
}

async function fixture(t, harness) {
  const cwd = await realpath(await mkdtemp(join(tmpdir(), 'supera-history-')));
  t.after(() => rm(cwd, { recursive: true, force: true }));
  const env = { HOME: cwd, PI_CODING_AGENT_DIR: join(cwd, '.pi'), TRAE_HOME: join(cwd, '.trae') };
  const labels = { 'supera.harness': harness };
  const args = historyArgs(labels, cwd, env);
  const terminal = { labels, cwd, address: 't1', state: 'live', pid: 75, created_ms: 4, status: { state: 'done' } };
  const open = [];
  const read = createTerminalHistory({ env, descriptors: async pid => {
    assert.equal(pid, 75);
    return open;
  } });
  assert.ok(hasTerminalHistory(labels));
  return { terminal, cwd, open, args, env, history: (options, current = terminal) => read(terminal, async () => current, options) };
}

test('Antigravity reads the exact live conversation, excluding tools, metadata and reasoning', async t => {
  const f = await fixture(t, 'antigravity');
  const root = join(f.cwd, '.gemini', 'antigravity-cli'), id = randomUUID();
  const path = join(root, 'brain', id, '.system_generated', 'logs', 'transcript.jsonl');
  const question = (step_index, text) => ({ step_index, created_at: start, type: 'USER_INPUT',
    source: 'USER_EXPLICIT', content: '<USER_REQUEST>\n' + text + '\n</USER_REQUEST><ADDITIONAL_METADATA>private' });
  const answer = { step_index: 4, type: 'PLANNER_RESPONSE', source: 'MODEL', created_at: end,
    content: 'Answer', thinking: 'private', tool_calls: [{ args: 'private' }],
    input_tokens: 2000, cache_read_tokens: 18000, output_tokens: 250 };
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
  assert.deepEqual(view.usage, {
    timing: { kind: 'request', tokens: 250, ms: 5000 },
    used: 20250,
    parts: { input: 2000, cached: 18000, written: 0, generated: 250 },
    output: 250,
    rate: 50,
  });
  assert.ok(!JSON.stringify(view).includes('private'));
  assert.deepEqual((await f.history({ inbox: true })).timeline.flatMap(turn => turn.messages), view.messages);
  assert.deepEqual((await f.history({}, { ...f.terminal, pid: 76 })).messages, []);
  f.open.push(join(root, 'presence', randomUUID() + '.lock'));
  assert.deepEqual((await f.history()).messages, []);
});

test('a cold Antigravity reader can verify a completed chat after agy closes its database', async t => {
  const f = await fixture(t, 'antigravity');
  const root = join(f.cwd, '.gemini', 'antigravity-cli'), id = randomUUID(), other = randomUUID();
  const lock = join(root, 'presence', id + '.lock');
  const brain = join(root, 'brain', id);
  const log = key => join(root, 'brain', key, '.system_generated', 'logs', 'transcript.jsonl');
  const question = text => ({ step_index: 0, created_at: start, type: 'USER_INPUT', source: 'USER_EXPLICIT',
    content: '<USER_REQUEST>' + text + '</USER_REQUEST>' });
  await save(log(id), question('original'), { step_index: 1, created_at: end, type: 'PLANNER_RESPONSE',
    source: 'MODEL', content: 'response' });
  await save(log(other), question('different conversation'));
  const active = f.terminal;
  active.foreground = { pid: active.pid, name: 'agy' };
  active.status.app = 'antigravity';
  f.open.push(lock, brain);
  const chat = await f.history();
  assert.equal(chat.status, 'ready');
  assert.equal(chat.threadId, id);
  assert.deepEqual(chat.messages.map(m => m.text), ['original', 'response']);
  assert.equal((await f.history({ inbox: true })).timeline.length, 1);
  const switched = { ...active, foreground: { pid: active.pid, name: 'sh' } };
  assert.deepEqual((await f.history({}, switched)).messages, []);
  const read = createTerminalHistory({ env: f.env, descriptors: async () => f.open });
  const moved = await read(active, async () => {
    f.open.splice(0, 2, join(root, 'presence', other + '.lock'), join(root, 'brain', other));
    return active;
  });
  assert.deepEqual(moved.messages, []);
  assert.equal((await read(active, async () => active)).threadId, other);
  for (const files of [[lock], [brain], [lock, join(brain, 'scratch')], [lock, join(root, 'brain', other)],
    [lock, brain, join(root, 'brain', other)], [lock, brain, join(root, 'conversations', other + '.db')],
    [lock, brain, join(root, 'presence', other + '.lock')]]) {
    f.open.splice(0, f.open.length, ...files);
    assert.equal((await f.history()).status, 'unavailable');
  }
  const alias = randomUUID();
  await symlink(brain, join(root, 'brain', alias));
  f.open.splice(0, f.open.length, join(root, 'presence', alias + '.lock'), join(root, 'brain', alias));
  assert.equal((await f.history()).status, 'unavailable');
});

test('Antigravity input receipts read only new CLI log lines for the exact text', async t => {
  const f = await fixture(t, 'antigravity');
  const root = join(f.cwd, '.gemini', 'antigravity-cli'), id = randomUUID();
  const log = join(root, 'log', 'cli-test.log');
  await mkdir(dirname(log), { recursive: true });
  await writeFile(log, 'I1223 15:32:36.000000 1 input_loop.go:225] HandleUserInput called with text: "新方案是啥"\n');
  f.open.push(join(root, 'conversations', id + '.db'), join(root, 'presence', id + '.lock'), log);
  const receipt = createAgyInputReceipt({ env: f.env, descriptors: async () => f.open });
  const pending = await receipt(f.terminal, '新方案是啥');
  assert.ok(pending);
  assert.equal(await pending.check(), false);
  await appendFile(log, 'I1223 15:32:36.100000 1 input_loop.go:225] HandleUserInput called with text: "other"\n');
  assert.equal(await pending.check(), false);
  await appendFile(log, 'I1223 15:32:36.617128 17944 input_loop.go:225] HandleUserInput called with text: "新方案是啥"\n');
  assert.equal(await pending.check(), true);
  await appendFile(log, 'x'.repeat(70 * 1024) + '\n');
  assert.equal(await pending.check(), true);
  await pending.close();
  const imageOnly = await receipt(f.terminal, '');
  assert.ok(imageOnly);
  assert.equal(await imageOnly.check(), false);
  await appendFile(log, 'I1223 15:32:37.000000 1 input_loop.go:225] HandleUserInput called with text: ""\n');
  assert.equal(await imageOnly.check(), true);
  await imageOnly.close();
  assert.equal(await receipt(f.terminal, null), null);
  // Real agy processes often hold read-only FDs to other cli-*.log files alongside
  // their own writable log. Disambiguate by matching the process PID header.
  const ownLog = join(root, 'log', 'cli-own.log');
  const otherLog = join(root, 'log', 'cli-other.log');
  await writeFile(ownLog, `I1227 00:12:11.115527 66 server.go:4119] Starting language server process with pid ${f.terminal.pid}\n`);
  await writeFile(otherLog, 'I1227 00:13:59.388574 82 server.go:4119] Starting language server process with pid 999999\n');
  f.open.splice(f.open.indexOf(log), 1, ownLog, otherLog);
  const multi = await receipt(f.terminal, '第二条追问');
  assert.ok(multi);
  assert.equal(await multi.check(), false);
  await appendFile(otherLog, 'I1227 09:48:12.000000 1 input_loop.go:225] HandleUserInput called with text: "第二条追问"\n');
  assert.equal(await multi.check(), false);
  await appendFile(ownLog, 'y'.repeat(80 * 1024) + '\nI1227 09:48:12.799961 101397 input_loop.go:225] HandleUserInput called with text: "第二条追问"\n');
  assert.equal(await multi.check(), true);
  await multi.close();
  f.open.splice(f.open.indexOf(ownLog), 2);
  assert.equal(await receipt(f.terminal, '新方案是啥'), null);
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

test('malformed launch ids never fall back to legacy discovery, and a shell has no chat', () => {
  assert.equal(hasTerminalHistory({ 'supera.harness': 'shell' }), false);
  assert.equal(hasTerminalHistory({ 'supera.harness': 'pi', 'supera.transcript': '' }), false);
  const retired = { 'supera.harness': 'gemini', 'supera.transcript': randomUUID() };
  assert.equal(hasTerminalHistory(retired), false);
  assert.deepEqual(historyArgs(retired, '/'), []);
});

test('older Pi history needs unique turn evidence and stays bound to that file', async t => {
  const f = await fixture(t, 'pi');
  const { terminal, cwd } = f;
  const stamp = start.slice(0, 16).replace(':', '-');
  const question = 'Where are the release notes?';
  const reply = 'They are in the handbook.';
  delete terminal.labels['supera.transcript'];
  terminal.created_ms = Date.parse(start);
  terminal.foreground = { pid: terminal.pid };
  assert.equal(hasTerminalHistory(terminal.labels), true);
  async function candidate(id, dir = cwd) {
    const path = join(dirname(f.args[1]), stamp + '-00-000Z_' + id + '.jsonl');
    const header = { type: 'session', id, cwd: dir, timestamp: start };
    const event = (role, text) => ({ id: role, type: 'message', message: { role, content: text } });
    await save(path, header, event('user', question), event('assistant', reply));
    return path;
  }
  const first = randomUUID();
  const path = await candidate(first);
  await candidate(randomUUID(), '/foreign');
  assert.deepEqual((await f.history()).messages, []);
  const screen = { how: 'screen', complete: true, text: question + '\n' + reply };
  const read = createTerminalHistory({ env: f.env, readScreen: async () => screen });
  assert.equal((await read(terminal, async () => terminal)).threadId, first);
  terminal.labels['supera.lastDelivered'] = question;
  assert.equal((await f.history()).threadId, first);
  await candidate(randomUUID());
  const ambiguous = createTerminalHistory({ env: f.env });
  assert.deepEqual((await ambiguous(terminal, async () => terminal)).messages, []);
  assert.equal((await f.history()).threadId, first);
  await rm(path);
  assert.deepEqual((await f.history()).messages, []);
});

test('new Pi and TRAE editors are ready before the first turn, setup and drafts stay in Terminal', async t => {
  for (const harness of ['pi', 'trae']) {
    const f = await fixture(t, harness);
    const terminal = { ...f.terminal, cols: 100 };
    const rule = '─'.repeat(terminal.cols);
    const frame = { how: 'screen', complete: true, text: harness === 'pi'
      ? [rule, '', rule, '~/work', '0.0%/1.0M (auto)   local/qwen • high'].join('\n')
      : ['▄'.repeat(100), '❯', '▀'.repeat(100), '  Model · ~/work · Context 100% unused',
        ' (shift+tab to cycle) · ? for shortcuts'].join('\n') };
    const read = createTerminalHistory({ env: f.env, descriptors: async () => [], readScreen: () => frame });
    const history = () => read(terminal, async () => terminal);
    assert.equal((await history()).status, 'ready');
    frame.text = frame.text.replace('\n', '\ndraft');
    assert.equal((await history()).status, 'unavailable');
    frame.text = 'Review hooks (private)';
    const setup = await history();
    assert.match(setup.message, /登录或确认/);
    assert.ok(!JSON.stringify(setup).includes('private'));
  }
});

test('Pi model errors do not expose credentials and clear after recovery', async t => {
  const f = await fixture(t, 'pi');
  await save(f.args[1], { type: 'session', cwd: f.cwd, id: randomUUID() },
    { id: 'q', type: 'message', message: { role: 'user', content: 'Hello' } },
    { id: 'e', type: 'message', message: { role: 'assistant', stopReason: 'error', errorMessage: 'private', content: [] } });
  const error = await f.history();
  assert.match(error.message, /未能回复/);
  assert.ok(!JSON.stringify(error).includes('private'));
  await appendFile(f.args[1], lines({ id: 'a', type: 'message', message: { role: 'assistant', content: 'Hello!' } }));
  assert.equal((await f.history()).status, 'ready');
});

test('Antigravity resolves only verified user uploads inside this exact thread', async t => {
  const f = await fixture(t, 'antigravity');
  const root = join(f.cwd, '.gemini', 'antigravity-cli'), id = randomUUID();
  const brain = join(root, 'brain', id);
  const log = join(brain, '.system_generated', 'logs', 'transcript.jsonl');
  const dir = join(brain, '.user_uploaded');
  await mkdir(dir, { recursive: true });
  const file = join(dir, 'uploaded_media_1797580260000.jpg');
  const second = join(dir, 'uploaded_media_1_1797580260000.jpg');
  const bytes = Buffer.from([255, 216, 255, 217]);
  await writeFile(file, bytes);
  await symlink(file, second);
  const row = (step_index, uri) => ({ step_index, type: 'USER_INPUT', source: 'USER_EXPLICIT',
    created_at: start, content: '<USER_REQUEST>［图片 1］看看这个问题</USER_REQUEST>',
    media: [{ uri, mime_type: 'image/jpeg' }] });
  await save(log, row(0, file), row(1, second), row(2, file.replace(id, randomUUID())), row(3, '/private/pic.jpg'));
  f.open.push(join(root, 'conversations', id + '.db'), join(root, 'presence', id + '.lock'));
  const images = createChatImages(f.env);
  const snapshot = await f.history();
  const view = images.history(f.terminal, snapshot);
  const [first, alias, foreign, arbitrary] = view.messages;
  assert.equal(first.text, '[图片 ×1] ［图片 1］看看这个问题');
  assert.ok(!JSON.stringify(view).includes(file));
  assert.equal(snapshot.messages[0].images, undefined);
  const [key] = first.images;
  assert.match(key, /^[a-f0-9]{64}$/);
  assert.deepEqual((await images.read(f.terminal, snapshot, key)).bytes, bytes);
  assert.equal(images.history(f.terminal, await f.history({ inbox: true })).timeline[0].messages[0].images[0], key);
  assert.equal(await images.read(f.terminal, snapshot, alias.images[0]), undefined);
  assert.deepEqual(foreign.images, [null]);
  assert.deepEqual(arbitrary.images, [null]);
  assert.equal(await images.read({ ...f.terminal, created_ms: 5 }, snapshot, key), undefined);
  assert.equal(await images.read(f.terminal, { ...snapshot, threadId: randomUUID() }, key), undefined);
  await writeFile(file, 'wrong type');
  assert.equal(await images.read(f.terminal, snapshot, key), undefined);
  await rm(file);
  assert.equal(await images.read(f.terminal, snapshot, key), undefined);
});

test('Antigravity hydrates truncated visible message content from transcript_full.jsonl without trusting symlinks', async t => {
  const f = await fixture(t, 'antigravity');
  const root = join(f.cwd, '.gemini', 'antigravity-cli'), id = randomUUID(), other = randomUUID();
  const logsDir = join(root, 'brain', id, '.system_generated', 'logs');
  const compactPath = join(logsDir, 'transcript.jsonl');
  const fullPath = join(logsDir, 'transcript_full.jsonl');
  const fullTable = [
    '结论如下：',
    '',
    '| 模型 | 分数 | 备注 |',
    '|---|---:|---|',
    '| GPT-Live-1.2 | 91.3 | 全双工 |',
    '| Gemini 4 Live | 88.3 | 低延迟 |',
  ].join('\n');
  const truncatedTable = '结论如下：\n<truncated 40 bytes>\n| Gemini 4 Live | 88.3 | 低延迟 |';
  const fullUser = '<USER_REQUEST>\n' + '请对比这些模型：' + '详细背景'.repeat(20) + '\n</USER_REQUEST>';
  const truncatedUser = '<USER_REQUEST>\n请对比这些模型：\n<truncated 120 bytes>\n</USER_REQUEST>';
  const userRow = (content, extra = {}) => ({
    step_index: 10, created_at: start, type: 'USER_INPUT', source: 'USER_EXPLICIT', content, ...extra,
  });
  const replyRow = (content, extra = {}) => ({
    step_index: 11, created_at: end, type: 'PLANNER_RESPONSE', source: 'MODEL', content, ...extra,
  });
  await save(compactPath,
    userRow(truncatedUser, { truncated_fields: ['content'] }),
    replyRow(truncatedTable, { truncated_fields: ['content'] }));
  f.open.push(join(root, 'conversations', id + '.db'), join(root, 'presence', id + '.lock'));

  // Missing transcript_full.jsonl gracefully falls back to compact content.
  const withoutFull = await f.history({ rich: true });
  assert.equal(withoutFull.messages[1].text, truncatedTable);
  assert.equal(withoutFull.richTurns[0].finalMessage.text, truncatedTable);

  // Symlinked transcript_full.jsonl pointing at another conversation is rejected.
  const foreignFull = join(root, 'brain', other, '.system_generated', 'logs', 'transcript_full.jsonl');
  await save(foreignFull, userRow(fullUser), replyRow(fullTable));
  await symlink(foreignFull, fullPath);
  const symlinked = await f.history({ rich: true });
  assert.equal(symlinked.messages[1].text, truncatedTable);

  // Real sibling transcript_full.jsonl restores full Markdown table & user text in both plain and rich views.
  await rm(fullPath);
  await save(fullPath, userRow(fullUser), replyRow(fullTable));
  // Bump compact mtime/size so cache invalidates just like a live append.
  await appendFile(compactPath, lines({ step_index: 12, created_at: end, type: 'GENERIC', source: 'MODEL', content: 'ok' }));
  const hydrated = await f.history({ rich: true });
  assert.equal(hydrated.messages[0].text, '请对比这些模型：' + '详细背景'.repeat(20));
  assert.equal(hydrated.messages[1].text, fullTable);
  assert.equal(hydrated.richTurns[0].userMessages[0].text, '请对比这些模型：' + '详细背景'.repeat(20));
  assert.equal(hydrated.richTurns[0].finalMessage.text, fullTable);
});

test('new Antigravity editors are ready before the first turn, while trust dialogs, drafts and later turns stay guarded', async t => {
  const f = await fixture(t, 'antigravity');
  const cols = 100;
  const rule = '─'.repeat(cols);
  const terminal = {
    ...f.terminal, cols, turn: 0, status: { app: 'antigravity', state: 'idle' },
    foreground: { pid: f.terminal.pid, name: 'agy' },
  };
  const emptyPrompt = [rule, '>', rule, '? for shortcuts     auto · Gemini Neon · high', ''].join('\n');
  const frame = { how: 'screen', complete: true, text: emptyPrompt };
  const read = createTerminalHistory({ env: f.env, descriptors: async () => [], readScreen: () => frame });
  assert.equal((await read(terminal, async () => terminal)).status, 'ready');

  // An unsent draft stays unavailable so the user checks Terminal.
  frame.text = [rule, '> unsent', rule, '? for shortcuts     auto · Gemini Neon · high', ''].join('\n');
  assert.equal((await read(terminal, async () => terminal)).status, 'unavailable');

  // A workspace trust dialog surfaces the confirmation hint immediately.
  frame.text = [
    'Do you trust the contents of this project?',
    '> Yes, I trust this folder',
    '  No, exit',
    '  ↑/↓ Navigate · enter Confirm',
    '     Gemini Neon · high',
  ].join('\n');
  const trust = await read(terminal, async () => terminal);
  assert.equal(trust.status, 'unavailable');
  assert.match(trust.message, /登录或确认/);

  // Once a turn has started or foreground is not agy, a missing transcript is never masked as ready.
  frame.text = emptyPrompt;
  assert.equal((await read({ ...terminal, turn: 1 }, async () => ({ ...terminal, turn: 1 }))).status, 'unavailable');
  const shellFg = { ...terminal, foreground: { pid: terminal.pid, name: 'zsh' } };
  assert.equal((await read(shellFg, async () => shellFg)).status, 'unavailable');
});
