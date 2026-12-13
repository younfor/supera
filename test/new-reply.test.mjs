import assert from 'node:assert/strict';
import { test } from 'node:test';
import { completedReply } from '../public/extensions/new-reply.mjs';
import { bootPlan, chatImpact } from '../public/extensions.mjs';

const turn = (id, status = 'completed') => ({ id, status, messages: [{ role: 'assistant', text: 'Result' }] });
const grouped = (...timeline) => ({ threadId: 'thread', timeline });
const chat = (...trace) => ({ threadId: 'thread', trace });

test('new replies exclude initial loads, backfill, disconnected histories and reused sessions', () => {
  const last = turn('last');
  const before = grouped(last);
  const after = grouped(last, turn('new'));
  assert.equal(completedReply(undefined, after), undefined);
  assert.equal(completedReply(grouped(), after), undefined);
  assert.equal(completedReply(before, grouped(turn('earlier'), last)), undefined);
  assert.equal(completedReply(before, grouped(turn('other'))), undefined);
  assert.equal(completedReply(before, { ...after, threadId: 'replacement' }), undefined);
  assert.equal(completedReply(before, after), 'new');
});

test('only a completed answer qualifies, including the end of a stream', () => {
  const before = grouped(turn('x', 'inProgress'));
  for (const status of ['inProgress', 'failed', 'interrupted', 'declined']) {
    assert.equal(completedReply(before, grouped(turn('x', status))), undefined);
  }
  const empty = { ...turn('x'), messages: [{ role: 'user', text: 'Hello' }] };
  assert.equal(completedReply(before, grouped(empty)), undefined);
  assert.equal(completedReply(before, grouped(turn('x'))), 'x');
  const prompt = { promptId: 'q', status: 'inProgress' };
  const answer = { ...prompt, status: 'completed', answerId: 'a' };
  assert.equal(completedReply(chat(prompt), chat(answer)), 'a');
  assert.equal(completedReply(chat(answer), chat(answer)), undefined);
  assert.equal(completedReply(chat(answer), chat(answer, { ...answer, promptId: 'q2', answerId: 'a2' })), 'a2');
});

test('new reply indicators are local and independently switchable', async () => {
  const { entry } = bootPlan(() => null).find(item => item.entry.id === 'new-reply');
  assert.equal(entry.defaultOn, true);
  assert.ok(!entry.workspace);
  assert.equal((await entry.load()).apiVersion, entry.apiVersion);
  assert.ok(chatImpact[entry.id]);
});
