import assert from 'node:assert/strict';
import { test } from 'node:test';
import { chatSocket, createChat } from '../chat.mjs';

const threadId = '01901234-1234-789a-8cde-123456789abc';
const otherId = '01901234-2222-789a-8cde-123456789abc';

function fixture({ threads = [threadId], status = { type: 'idle' }, metadata = {}, empty = false } = {}) {
  const calls = [];
  let closed = 0;
  return {
    calls,
    get closed() { return closed; },
    chat: createChat({
      async open() {
        return {
          async request(method, params) {
            calls.push({ method, params });
            if (method === 'thread/loaded/list') return { data: threads };
            if (method === 'thread/read') return { thread: { id: params.threadId, status, source: 'cli', ...metadata[params.threadId] } };
            if (method === 'thread/turns/list' && empty) throw Object.assign(new Error('Not yet stored'), { reason: 'unmaterialized' });
            if (method === 'thread/turns/list') return { data: [
              { items: [{ type: 'agentMessage', id: 'a', text: '第二条' }, { type: 'hookPrompt', id: 'hidden' }] },
              { items: [{ type: 'userMessage', id: 'u', content: [{ type: 'text', text: '第一条' }] }] },
            ] };
            if (method === 'turn/start') return { turn: { id: 'turn' } };
            throw new Error('unexpected RPC ' + method);
          },
          close() { closed += 1; },
        };
      },
    }),
  };
}

test('the chat view chooses the only primary thread and reads native messages', async () => {
  const { chat } = fixture({ threads: [threadId, otherId], metadata: { [otherId]: { source: { subAgent: 'review' } } } });
  assert.deepEqual(await chat.read('/managed.sock'), {
    status: 'ready', threadId,
    messages: [{ id: 'u', role: 'user', text: '第一条' }, { id: 'a', role: 'assistant', text: '第二条' }],
  });
});

test('an unmaterialized user thread is ready and the internal title thread is ignored', async () => {
  const { chat } = fixture({
    threads: [threadId, otherId], empty: true,
    metadata: { [threadId]: { threadSource: 'user' }, [otherId]: { threadSource: 'thread_title', ephemeral: true } },
  });
  assert.deepEqual(await chat.read('/managed.sock'), { status: 'ready', threadId, messages: [] });
});

test('the original submitted text is the only input to the matching native thread', async () => {
  const state = fixture();
  const text = '  请继续。\n保留换行。  ';
  assert.deepEqual(await state.chat.send('/managed.sock', threadId, text), { accepted: true });
  assert.deepEqual(state.calls.at(-1), { method: 'turn/start', params: { threadId, input: [{ type: 'text', text }] } });
  assert.equal(state.closed, 1);
  await assert.rejects(state.chat.send('/managed.sock', otherId, 'wrong thread'), { status: 409 });
  assert.equal(state.calls.filter(call => call.method === 'turn/start').length, 1);
});

test('raw, starting, ambiguous and approval states cannot dispatch a turn', async () => {
  assert.equal((await fixture().chat.read(null)).status, 'unavailable');
  const situations = [
    [fixture({ threads: [] }), 'starting'],
    [fixture({ threads: [threadId, otherId] }), 'unavailable'],
    [fixture({ status: { type: 'active', activeFlags: ['waitingOnApproval'] } }), 'approval'],
    [fixture({ status: { type: 'active', activeFlags: [] } }), 'busy'],
  ];
  for (const [state, expected] of situations) {
    assert.equal((await state.chat.read('/managed.sock')).status, expected);
    await assert.rejects(state.chat.send('/managed.sock', threadId, 'still a draft'), { status: 409 });
    assert.equal(state.calls.some(call => call.method === 'turn/start'), false);
  }
  assert.equal(chatSocket('/owned', { 'supera.chat': '../../elsewhere' }), null);
  assert.equal(chatSocket('/owned', { 'supera.chat': 'a'.repeat(20) }), '/owned/codex-' + 'a'.repeat(20) + '.sock');
});
