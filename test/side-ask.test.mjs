import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import test from 'node:test';
import {
  buildSideAskPrompt,
  parseClaudeStreamLine,
  runClaudeSideAsk,
  runCodexSideAsk,
  sanitizeSideHistory,
} from '../src/native/side-ask.mjs';
import { canSideAskSession } from '../public/extensions/quote.mjs';

test('buildSideAskPrompt formats quote, bounded history and question cleanly', () => {
  const prompt = buildSideAskPrompt({
    quote: 'line 1\nline 2',
    question: 'Why does this fallback exist?',
    history: [
      { role: 'user', text: 'What is 5186c7cd?' },
      { role: 'assistant', text: 'A fallback user id.' },
    ],
    includeHistory: true,
  });
  assert.match(prompt, /> line 1\n> line 2/);
  assert.match(prompt, /用户：What is 5186c7cd\?/);
  assert.match(prompt, /助手：A fallback user id\./);
  assert.match(prompt, /Why does this fallback exist\?/);
  assert.throws(() => buildSideAskPrompt({ question: '   ' }), { status: 400 });
  assert.equal(sanitizeSideHistory(Array.from({ length: 20 }, (_, i) => ({ role: 'user', text: 'm' + i }))).length, 12);
});

test('parseClaudeStreamLine handles stream deltas, assistant fallback and result errors', () => {
  assert.deepEqual(
    parseClaudeStreamLine(JSON.stringify({
      type: 'stream_event',
      event: { type: 'content_block_delta', delta: { type: 'text_delta', text: 'Hello ' } },
    })),
    { kind: 'delta', text: 'Hello ' },
  );
  assert.deepEqual(
    parseClaudeStreamLine(JSON.stringify({
      type: 'assistant',
      message: { content: [{ type: 'text', text: 'Hello world' }] },
    })),
    { kind: 'assistant', text: 'Hello world' },
  );
  assert.deepEqual(
    parseClaudeStreamLine(JSON.stringify({
      type: 'result',
      is_error: true,
      result: 'Session not found',
    })),
    { kind: 'result', text: 'Session not found', isError: true, error: 'Session not found' },
  );
  assert.equal(parseClaudeStreamLine('not json'), null);
  assert.deepEqual(
    parseClaudeStreamLine(JSON.stringify({
      type: 'stream_event',
      event: { type: 'content_block_delta', delta: { type: 'thinking_delta', thinking: 'Compare the schemas' } },
    })),
    { kind: 'thinking', text: 'Compare the schemas' },
  );
  // Without partial events a finished thinking block arrives inside the assistant message.
  assert.deepEqual(
    parseClaudeStreamLine(JSON.stringify({
      type: 'assistant',
      message: { content: [{ type: 'thinking', thinking: 'Check audit_log' }, { type: 'text', text: 'Answer' }] },
    })),
    { kind: 'assistantThinking', text: 'Check audit_log', text: 'Answer' },
  );
  assert.equal(parseClaudeStreamLine(JSON.stringify({
    type: 'stream_event',
    event: { type: 'content_block_delta', delta: { type: 'signature_delta', signature: 'abc' } },
  })), null);
});

test('runClaudeSideAsk forwards reasoning separately from the answer and reports it once', async () => {
  const lines = [
    { type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'thinking_delta', thinking: 'Look at ' } } },
    { type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'thinking_delta', thinking: 'audit_log.' } } },
    { type: 'assistant', message: { content: [{ type: 'thinking', thinking: 'Look at audit_log.' }, { type: 'text', text: 'Hi' }] } },
    { type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'text_delta', text: 'Hi' } } },
    { type: 'result', is_error: false, result: 'Hi' },
  ];
  const fakeSpawn = () => {
    const child = new EventEmitter();
    child.pid = 0;
    child.stdin = new PassThrough();
    child.stdout = new PassThrough();
    child.stderr = new PassThrough();
    child.kill = () => {};
    queueMicrotask(() => {
      for (const line of lines) child.stdout.write(JSON.stringify(line) + '\n');
      child.stdout.end();
      child.emit('close', 0);
    });
    return child;
  };
  const events = [];
  const result = await runClaudeSideAsk({
    executable: '/usr/local/bin/claude',
    sessionId: '11111111-2222-3333-4444-555555555555',
    question: 'Which table?',
    onEvent: event => events.push(event),
    spawnFn: fakeSpawn,
  });
  assert.deepEqual(result, { text: 'Hi', thinking: 'Look at audit_log.' });
  assert.deepEqual(events, [
    { type: 'meta', harness: 'claude' },
    { type: 'thinking', text: 'Look at ' },
    { type: 'thinking', text: 'audit_log.' },
    { type: 'delta', text: 'Hi' },
    { type: 'done', text: 'Hi', thinking: 'Look at audit_log.' },
  ]);
});

test('runClaudeSideAsk emits a whole thinking block when the CLI sends no partial events', async () => {
  const fakeSpawn = () => {
    const child = new EventEmitter();
    child.pid = 0;
    child.stdin = new PassThrough();
    child.stdout = new PassThrough();
    child.stderr = new PassThrough();
    child.kill = () => {};
    queueMicrotask(() => {
      child.stdout.write(JSON.stringify({
        type: 'assistant', message: { content: [{ type: 'thinking', thinking: 'Reasoned once.' }] },
      }) + '\n');
      child.stdout.write(JSON.stringify({
        type: 'assistant', message: { content: [{ type: 'text', text: 'Plain answer' }] },
      }) + '\n');
      child.stdout.end();
      child.emit('close', 0);
    });
    return child;
  };
  const events = [];
  const result = await runClaudeSideAsk({
    executable: '/usr/local/bin/claude',
    sessionId: '11111111-2222-3333-4444-555555555555',
    question: 'Which table?',
    onEvent: event => events.push(event),
    spawnFn: fakeSpawn,
  });
  assert.deepEqual(result, { text: 'Plain answer', thinking: 'Reasoned once.' });
  assert.deepEqual(events.map(event => event.type), ['meta', 'thinking', 'delta', 'done']);
});

test('runClaudeSideAsk spawns fork-session without persistence or tools and streams deltas', async () => {
  let captured = null;
  const fakeSpawn = (executable, args, options) => {
    const child = new EventEmitter();
    child.pid = 0;
    child.stdin = new PassThrough();
    child.stdout = new PassThrough();
    child.stderr = new PassThrough();
    child.kill = () => {};
    let stdinText = '';
    child.stdin.on('data', chunk => { stdinText += chunk.toString('utf8'); });
    captured = { executable, args, options, getStdin: () => stdinText };
    queueMicrotask(() => {
      child.stdout.write(JSON.stringify({
        type: 'stream_event',
        event: { type: 'content_block_delta', delta: { type: 'text_delta', text: 'Part 1 ' } },
      }) + '\n');
      child.stdout.write(JSON.stringify({
        type: 'stream_event',
        event: { type: 'content_block_delta', delta: { type: 'text_delta', text: 'Part 2' } },
      }) + '\n');
      child.stdout.write(JSON.stringify({ type: 'result', is_error: false, result: 'Part 1 Part 2' }) + '\n');
      child.stdout.end();
      child.emit('close', 0);
    });
    return child;
  };

  const events = [];
  const result = await runClaudeSideAsk({
    executable: '/usr/local/bin/claude',
    sessionId: '11111111-2222-3333-4444-555555555555',
    cwd: '/tmp/demo',
    quote: 'const x = 1;',
    question: 'Explain x',
    onEvent: event => events.push(event),
    spawnFn: fakeSpawn,
    baseEnv: { PATH: '/usr/bin', SUPERA_TOKEN: 'secret', CLAUDECODE: '1', ANTHROPIC_API_KEY: 'keep' },
  });

  assert.equal(result.text, 'Part 1 Part 2');
  assert.equal(captured.executable, '/usr/local/bin/claude');
  assert.deepEqual(captured.args, [
    '-p', '--resume', '11111111-2222-3333-4444-555555555555',
    '--fork-session', '--no-session-persistence', '--tools', '',
    '--output-format', 'stream-json', '--include-partial-messages', '--verbose',
  ]);
  assert.equal(captured.options.env.SUPERA_TOKEN, undefined);
  assert.equal(captured.options.env.CLAUDECODE, undefined);
  assert.equal(captured.options.env.ANTHROPIC_API_KEY, 'keep');
  assert.match(captured.getStdin(), /> const x = 1;/);
  assert.deepEqual(events, [
    { type: 'meta', harness: 'claude' },
    { type: 'delta', text: 'Part 1 ' },
    { type: 'delta', text: 'Part 2' },
    { type: 'done', text: 'Part 1 Part 2' },
  ]);
});

test('runCodexSideAsk forks an ephemeral read-only thread and reuses it on follow-ups', async () => {
  const primaryId = 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee';
  const sideId = '99999999-8888-7777-6666-555555555555';
  const calls = [];

  const openRpc = async (_socket, { onNotification }) => ({
    async request(method, params) {
      calls.push([method, params]);
      if (method === 'thread/loaded/list') return { data: [sideId, primaryId] };
      if (method === 'thread/read') {
        if (params.threadId === sideId) return { thread: { id: sideId, ephemeral: true, updatedAt: 200 } };
        return { thread: { id: primaryId, ephemeral: false, updatedAt: 100 } };
      }
      if (method === 'thread/fork') {
        assert.equal(params.threadId, primaryId);
        assert.equal(params.ephemeral, true);
        assert.equal(params.sandbox, 'read-only');
        assert.equal(params.approvalPolicy, 'never');
        return { thread: { id: sideId, ephemeral: true } };
      }
      if (method === 'turn/start') {
        queueMicrotask(() => {
          onNotification('item/reasoning/summaryTextDelta', { threadId: sideId, turnId: 'turn-1', itemId: 'r1', summaryIndex: 0, delta: 'Checking retry.' });
          // Reasoning from another turn on the same thread is not this answer's.
          onNotification('item/reasoning/summaryTextDelta', { threadId: sideId, turnId: 'turn-old', itemId: 'r0', summaryIndex: 0, delta: 'Stale.' });
          onNotification('item/agentMessage/delta', { threadId: sideId, turnId: 'turn-1', delta: 'Codex ' });
          onNotification('item/agentMessage/delta', { threadId: sideId, turnId: 'turn-1', delta: 'answer' });
          onNotification('turn/completed', { threadId: sideId, turnId: 'turn-1', turn: { status: 'completed' } });
        });
        return { turn: { id: 'turn-1' } };
      }
      throw new Error('unexpected rpc ' + method);
    },
    close() {},
  });

  const firstEvents = [];
  const first = await runCodexSideAsk({
    socket: '/tmp/fake.sock',
    quote: 'retry()',
    question: 'What does retry do?',
    onEvent: e => firstEvents.push(e),
    openRpc,
  });
  assert.deepEqual(first, { text: 'Codex answer', sideThreadId: sideId, thinking: 'Checking retry.' });
  assert.equal(calls.filter(([m]) => m === 'thread/fork').length, 1);
  assert.deepEqual(firstEvents, [
    { type: 'meta', harness: 'codex', sideThreadId: sideId },
    { type: 'thinking', text: 'Checking retry.' },
    { type: 'delta', text: 'Codex ' },
    { type: 'delta', text: 'answer' },
    { type: 'done', text: 'Codex answer', sideThreadId: sideId, thinking: 'Checking retry.' },
  ]);

  calls.length = 0;
  const second = await runCodexSideAsk({
    socket: '/tmp/fake.sock',
    quote: 'retry()',
    question: 'And on timeout?',
    sideThreadId: sideId,
    history: [{ role: 'user', text: 'What does retry do?' }, { role: 'assistant', text: 'Codex answer' }],
    openRpc,
  });
  assert.deepEqual(second, { text: 'Codex answer', sideThreadId: sideId, thinking: 'Checking retry.' });
  assert.equal(calls.filter(([m]) => m === 'thread/fork').length, 0, 'follow-up should reuse ephemeral thread');
  const startCall = calls.find(([m]) => m === 'turn/start');
  assert.equal(startCall[1].input[0].text, 'And on timeout?');
});

test('canSideAskSession enables Side Ask only for live Claude and Codex chat sessions', () => {
  assert.equal(canSideAskSession({ id: 't1', harness: 'claude', chat: true, state: 'working' }), true);
  assert.equal(canSideAskSession({ id: 't2', harness: 'codex', chat: true, state: 'done' }), true);
  assert.equal(canSideAskSession({ id: 't3', harness: 'antigravity', chat: true, state: 'done' }), false);
  assert.equal(canSideAskSession({ id: 't4', harness: 'pi', chat: true, state: 'done' }), false);
  assert.equal(canSideAskSession({ id: 't5', harness: 'claude', chat: true, archived: true }), false);
  assert.equal(canSideAskSession({ id: 't6', harness: 'codex', chat: true, state: 'finished' }), false);
  assert.equal(canSideAskSession({ id: 't7', harness: 'claude', chat: false, state: 'done' }), false);
});
