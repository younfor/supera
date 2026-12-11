import assert from 'node:assert/strict';
import { test } from 'node:test';
import { chatSocket, createChat } from '../chat.mjs';

const threadId = '01901234-1234-789a-8cde-123456789abc';
const otherId = '01901234-2222-789a-8cde-123456789abc';

function fixture({ threads = [threadId], status = { type: 'idle' }, metadata = {}, empty = false, turns, items = [], itemError } = {}) {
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
            if (method === 'thread/turns/list' && turns) return { data: turns };
            if (method === 'thread/turns/list') return { data: [
              { items: [{ type: 'agentMessage', id: 'a', text: '第二条' }, { type: 'hookPrompt', id: 'hidden' }] },
              { items: [{ type: 'userMessage', id: 'u', content: [{ type: 'text', text: '第一条' }] }] },
            ] };
            if (method === 'thread/items/list') {
              if (itemError) throw itemError;
              return typeof items === 'function' ? items(params) : { data: items };
            }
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

test('title clues read the user task and only the published reasoning summary', async () => {
  const state = fixture({
    threads: [threadId, otherId],
    metadata: { [otherId]: { threadSource: 'thread_title', ephemeral: true } },
    turns: [{ id: 'active', status: 'inProgress' }, { id: 'complete', status: 'completed' }, { id: 'older', status: 'completed' }],
    items: [
      { turnId: 'older', item: { type: 'reasoning', summary: ['Unrelated turn'] } },
      { turnId: 'complete', item: { type: 'agentMessage', text: 'Transcript', summary: ['Not reasoning'] } },
      { turnId: 'complete', item: { type: 'reasoning', summary: [], content: ['Internal reasoning'] } },
      { turnId: 'complete', item: { type: 'reasoning', summary: [' 检查\n 流水线 ', '回归失败'], content: ['Internal reasoning'] } },
      { turnId: 'complete', item: { type: 'userMessage', content: [
        { type: 'text', text: ' 检查\n 回归 ' }, { type: 'image', text: 'Not user text' },
      ] } },
    ],
  });
  assert.deepEqual(await state.chat.readTitleClues('/managed.sock'), { task: '检查 回归', reasoning: '检查 流水线 回归失败' });
  assert.deepEqual(state.calls.slice(-3), [
    { method: 'thread/turns/list', params: { threadId, limit: 3, itemsView: 'notLoaded', sortDirection: 'desc' } },
    { method: 'thread/items/list', params: { threadId, turnId: 'complete', limit: 24, sortDirection: 'desc', deferOutput: { commandExecution: true, mcpToolCall: true } } },
    { method: 'thread/items/list', params: { threadId, turnId: 'older', limit: 24, sortDirection: 'desc', deferOutput: { commandExecution: true, mcpToolCall: true } } },
  ]);
  assert.equal(state.closed, 1);
});

test('title clues bound Unicode length and skip reasoning outside the item window', async () => {
  const turns = [{ id: 'complete', status: 'completed' }];
  const reasoning = { turnId: 'complete', item: { type: 'reasoning', summary: ['🧪'.repeat(200)] } };
  const task = { turnId: 'complete', item: { type: 'userMessage', content: [{ type: 'text', text: '🍋'.repeat(200) }] } };
  assert.deepEqual(await fixture({ turns, items: [reasoning, task] }).chat.readTitleClues('/managed.sock'), {
    task: '🍋'.repeat(160), reasoning: '🧪'.repeat(160),
  });
  const items = [task, ...Array.from({ length: 23 }, () => ({ turnId: 'complete', item: { type: 'agentMessage' } })), reasoning];
  assert.deepEqual(await fixture({ turns, items }).chat.readTitleClues('/managed.sock'), { task: '🍋'.repeat(160), reasoning: '' });
});

test('title clues prefer the most recent completed user request over an acknowledgement', async () => {
  const turns = ['active', 'ack', 'latest-task', 'unqueried'].map(id => ({ id, status: id === 'active' ? 'inProgress' : 'completed' }));
  const state = fixture({ turns, items: ({ turnId }) => ({ data: [
    { turnId, item: { type: 'reasoning', summary: turnId === 'ack' ? ['Conversation ended'] : [], content: ['Hidden'] } },
    { turnId, item: { type: 'userMessage', content: [{ type: 'text', text: turnId === 'ack' ? '好吧。' : '图片画得怎么样了？' }] } },
  ] }) });
  assert.deepEqual(await state.chat.readTitleClues('/managed.sock'), { task: '图片画得怎么样了？', reasoning: '' });
  assert.deepEqual(state.calls.filter(call => call.method === 'thread/items/list').map(call => call.params.turnId), ['ack', 'latest-task']);
});

test('title clues retain the preceding task when the latest request needs context', async () => {
  const turns = ['latest', 'prior'].map(id => ({ id, status: 'completed' }));
  const state = fixture({ turns, items: ({ turnId }) => ({ data: [
    { turnId, item: { type: 'userMessage', content: [{ type: 'text', text: turnId === 'latest' ? '图画得咋样？' : '运行 whoami' }] } },
  ] }) });
  assert.deepEqual(await state.chat.readTitleClues('/managed.sock'), {
    task: '图画得咋样？', reasoning: '', previousTask: '运行 whoami',
  });
});

test('title clues use a bounded first page for the request in a tool-heavy turn', async () => {
  const turns = [{ id: 'complete', status: 'completed' }];
  const state = fixture({ turns, items: ({ turnId, sortDirection }) => sortDirection === 'desc' ? {
    nextCursor: 'previous-items', data: [{ turnId, item: { type: 'reasoning', summary: ['图片已经导出'] } }],
  } : {
    data: [{ turnId, item: { type: 'userMessage', content: [{ type: 'text', text: '画一张草图' }] } }],
  } });
  assert.deepEqual(await state.chat.readTitleClues('/managed.sock'), { task: '画一张草图', reasoning: '图片已经导出' });
  assert.deepEqual(state.calls.filter(call => call.method === 'thread/items/list').map(call => [call.params.sortDirection, call.params.limit]), [
    ['desc', 24], ['asc', 4],
  ]);
});

test('title clues are optional for older servers, missing summaries, and cancelled work', async () => {
  const turns = [{ id: 'complete', status: 'completed' }];
  const states = [
    fixture({ threads: [threadId, otherId] }),
    fixture({ empty: true }),
    fixture({ turns, itemError: Object.assign(new Error('Unsupported'), { code: -32601 }) }),
    fixture({ turns, items: [{ turnId: 'complete', item: { type: 'reasoning', content: ['Internal reasoning'] } }] }),
  ];
  for (const state of states) {
    assert.deepEqual(await state.chat.readTitleClues('/managed.sock'), { task: '', reasoning: '' });
    assert.equal(state.closed, 1);
  }
  const state = fixture();
  assert.deepEqual(await state.chat.readTitleClues('/managed.sock', { signal: AbortSignal.abort() }), { task: '', reasoning: '' });
  assert.equal(state.calls.length, 0);
});
