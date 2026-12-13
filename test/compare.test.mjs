import { test } from 'node:test';
import assert from 'node:assert/strict';
import { answers, comparisonState, initialPair } from '../public/extensions/compare.mjs';
import { bootPlan } from '../public/extensions.mjs';

function sides() {
  const session = { id: 't1', harness: 'codex', title: 'Login', cwd: '/demo/app', state: 'done',
    chat: true, createdAt: 140, updatedAt: 250, model: 'never-use-current' };
  const right = { ...session, id: 't2', harness: 'claude' };
  const one = { status: 'ready', threadId: '01901234-1234-789a-8cde-123456789abc',
    messages: [
      { id: 'q', role: 'user', text: 'Check the login' },
      { id: 'c', role: 'assistant', text: 'Progress' },
      { id: 'a', role: 'assistant', text: 'Login works.' },
    ],
    trace: [{ promptId: 'q', answerId: 'a', status: 'completed', durationMs: 2150, summary: 'not public here' }],
  };
  const two = { status: 'ready', threadId: '01901234-2222-789a-8cde-123456789abc', timeline: [
    { id: 'one', status: 'completed', messages: [...one.messages.slice(0, 2),
      { id: 'b', role: 'assistant', text: 'Test it again.', model: 'verified-model' }] },
  ] };
  const rendered = new Map(one.messages.map(m => [m.id, {
    isConnected: true, parentNode: { id: 'chat-history' }, querySelector: () => ({ dataset: { source: m.text } }),
  }]));
  return [
    { session, checked: { ...session }, snapshot: one, rendered },
    { session: right, checked: { ...right }, snapshot: two, mounted: () => true },
  ];
}

test('comparison is a browser-only opt-in and only accepts distinct verified native replies', async () => {
  const { entry } = bootPlan(() => null).find(item => item.entry.id === 'compare');
  assert.equal(entry.defaultOn, false);
  assert.ok(!entry.workspace);
  assert.equal((await entry.load()).apiVersion, 1);
  const [main, pair] = sides();
  assert.equal(comparisonState(main, pair), 'ready');
  assert.equal(comparisonState(main, undefined), null);
  assert.equal(comparisonState(main, main), null);
  pair.snapshot.threadId = main.snapshot.threadId.toUpperCase();
  assert.equal(comparisonState(main, pair), null);
});

test('a temporary, archived, switched, stale or unreachable side blocks comparison', () => {
  for (const i of [0, 1]) {
    for (const patch of [
      { temporary: true }, { archived: true }, { state: 'finished' }, { revision: 4 }, { chat: false },
      { harness: 'shell' }, { stale: true }, { id: 't9' }, { cwd: '/moved' }, { updatedAt: 251 }, { createdAt: 4 },
    ]) {
      const pair = sides();
      Object.assign(pair[i].session, patch);
      assert.notEqual(comparisonState(...pair), 'ready');
    }
    for (const patch of [{ status: 'approval' }, { status: 'busy' }, { status: 'unavailable' }, { threadId: '' }]) {
      const pair = sides();
      Object.assign(pair[i].snapshot, patch);
      assert.equal(comparisonState(...pair), i ? 'right' : 'left');
    }
    const pair = sides();
    pair[i].checked = undefined;
    assert.equal(comparisonState(...pair), i ? 'right' : 'left');
  }
});

test('trace and timeline shapes both yield only the displayed final answer and per-answer metadata', () => {
  const [main, pair] = sides();
  assert.deepEqual(answers(main), [{ question: 'Check the login', answer: 'Login works.', model: null, durationMs: 2150 }]);
  assert.deepEqual(answers(pair), [{ question: 'Check the login', answer: 'Test it again.', model: 'verified-model', durationMs: undefined }]);
  pair.snapshot.timeline[0].messages.at(-1).model = '<uncertain>';
  assert.equal(answers(pair)[0].model, null);
  main.rendered.get('a').isConnected = false;
  assert.deepEqual(answers(main), []);
  pair.mounted = () => false;
  assert.deepEqual(answers(pair), []);
});

test('other windows, replaced message bodies and non-user or incomplete entries are excluded', () => {
  for (const change of [
    a => a.rendered.delete('q'),
    a => { a.rendered.get('q').parentNode.id = 'another-window'; },
    a => { a.rendered.get('a').querySelector = () => ({ dataset: { source: 'other' } }); },
    a => { a.snapshot.trace[0].status = 'inProgress'; },
    a => { a.snapshot.trace[0].handoff = true; },
    a => { a.snapshot.messages[0].text = '<hc from="t5">Message</hc>'; },
    a => { a.snapshot.messages[0].referenced = true; },
    a => { a.snapshot.messages.at(-1).phase = 'commentary'; },
    a => { a.snapshot.messages.at(-1).role = 'system'; },
  ]) {
    const [main] = sides();
    change(main);
    assert.deepEqual(answers(main), []);
  }
});

test('initial selection aligns latest exact questions, or offers two different latest replies', () => {
  const items = (...questions) => questions.map(question => ({ question }));
  assert.deepEqual(initialPair(items('a', 'b', 'c', 'd'), items('b', 'a', 'b', 'unknown')), [1, 2]);
  assert.deepEqual(initialPair(items('a', 'b'), items('B', 'b ', 'c')), [1, 2]);
});
