import assert from 'node:assert/strict';
import { appendFile, mkdir, mkdtemp, realpath, rename, rm, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import test from 'node:test';
import { createChat } from '../src/native/chat.mjs';
import { agySample, agyUsage, codexSample, readCodexSample, turnUsage } from '../src/native/chat-usage.mjs';
import { replyTime, usageLabels } from '../public/chat-usage.mjs';
import { sameTrace } from '../public/activity-view.mjs';

const threadId = '01901234-1234-789a-8cde-123456789abc';
const turnId = '01901234-2222-789a-8cde-123456789abc';
const turn = { id: turnId, status: 'completed', startedAt: 1700000000, completedAt: 1700000012, durationMs: 10000,
  items: [{ type: 'agentMessage', id: 'answer', text: 'done' }] };

test('reply time prefers the native clock, falls back to elapsed time and excludes pending work', () => {
  const trace = { ...turn, startedAt: 1700000000000, completedAt: 1700000012000 };
  assert.equal(replyTime(trace), trace.completedAt);
  assert.equal(replyTime({ ...trace, completedAt: null }), 1700000010000);
  assert.equal(replyTime({ ...trace, status: 'inProgress' }), undefined);
  assert.equal(replyTime({ ...trace, startedAt: null, completedAt: null }), undefined);
  assert.equal(sameTrace(trace, { ...trace, completedAt: trace.completedAt + 1000 }), false);
});

test('rate and context render independently without inventing capacity or a speed for a new turn', () => {
  assert.deepEqual(usageLabels(), { speed: '— token/s', percent: null, context: '—' });
  assert.deepEqual(usageLabels({ rate: 3.456, used: 32400, limit: 200000 }),
    { speed: '≈3.5 token/s', percent: 16, context: '32.4K / 200K · 16%' });
  assert.equal(usageLabels({ used: 7000 }).context, '7K tokens');
  const live = { status: 'inProgress', startedAt: 10000 };
  assert.equal(usageLabels({ output: 300, rate: 20 }, live).speed, '— token/s');
  assert.equal(usageLabels({ output: 300 }, live).speed, '— token/s');
  const timing = { kind: 'message', tokens: 240, ms: 2000 };
  const usage = turnUsage({ timing, output: 300 }, turn);
  assert.equal(usageLabels(usage, live).speed, '≈120 token/s');
  assert.equal(usageLabels(usage, turn).speed, '≈120 token/s');
  assert.equal(usage.rate, 30);
  assert.equal(turnUsage({ timing: { ...timing, ms: -1 } }, live), undefined);
  assert.equal(turnUsage({ timing: { ...timing, tokens: 0 } }, live), undefined);
  assert.equal(usageLabels({ rate: 0.01 }).speed, '<0.1 token/s');
  assert.equal(turnUsage({ output: 10 }, { ...turn, durationMs: 0 }).rate, undefined);
});

test('live counts deduplicate repeated notifications without mixing cumulative and last usage', () => {
  const event = { total: { totalTokens: 4000 }, last: { totalTokens: 600, outputTokens: 30 }, modelContextWindow: 1000 };
  const sample = codexSample(null, turnId, event);
  assert.equal(codexSample(sample, turnId, event), sample);
  assert.equal(codexSample(sample, turnId, { ...event, last: { totalTokens: 60, outputTokens: -1 } }), sample);
  const next = codexSample(sample, turnId, { ...event, total: { totalTokens: 4600 } });
  assert.deepEqual(turnUsage(next, turn), { used: 600, limit: 1000, output: 60, rate: 6 });
  assert.equal(codexSample(next, 'other', event).output, 30);
});

test('Codex history restores only the verified latest turn, never raw data or a previous request', async t => {
  const home = await realpath(await mkdtemp(join(tmpdir(), 'supera-stats-')));
  const original = process.env.CODEX_HOME;
  process.env.CODEX_HOME = home;
  t.after(async () => {
    if (original === undefined) delete process.env.CODEX_HOME;
    else process.env.CODEX_HOME = original;
    await rm(home, { force: true, recursive: true });
  });
  const dir = join(home, 'sessions', '2026', '12', '15');
  await mkdir(dir, { recursive: true });
  const path = join(dir, 'rollout-2026-12-15T15-03-21-' + threadId + '.jsonl');
  const thread = { path, id: threadId, cwd: '/fixture', status: { type: 'idle' } };
  const event = (type, fields) => JSON.stringify({ type: 'event_msg', payload: { type, ...fields } }) + '\n';
  const counts = (n, out) => event('token_count', { info: { last_token_usage: { output_tokens: out, total_tokens: n },
    total_token_usage: { total_tokens: 1000 + n }, model_context_window: 4000 } });
  const header = JSON.stringify({ type: 'session_meta', payload: { id: threadId, cwd: thread.cwd, extra: 'private' } }) + '\n';
  await writeFile(path, header + event('task_started', { turn_id: 'prior' }) + counts(50, 88) +
    event('task_started', { turn_id: turnId }) + counts(600, 30) + counts(600, 30) +
    event('token_count', { thread_id: 'foreign', info: {} }) + counts(820, 40) +
    event('task_complete', { turn_id: turnId, last_agent_message: 'private' }));
  let latest = turn;
  const chat = createChat({ open: async () => ({ close() {}, request(method) {
    if (method === 'thread/loaded/list') return { data: [threadId] };
    if (method === 'thread/read') return { thread };
    if (method === 'thread/turns/list') return { data: [latest] };
    assert.fail(method);
  } }) });
  const result = await chat.read('test');
  assert.deepEqual(result.usage, { used: 820, limit: 4000, output: 70, rate: 7 });
  assert.equal(result.trace[0].completedAt, turn.completedAt * 1000);
  assert.doesNotMatch(JSON.stringify(result), /private|fixture|rollout/);
  assert.equal((await chat.read('test', { inbox: true })).timeline[0].completedAt, turn.completedAt * 1000);
  assert.equal(await readCodexSample({ ...thread, cwd: '/other' }, turnId), undefined);
  latest = { ...turn, id: 'new' };
  assert.equal((await chat.read('test')).usage, undefined);
  await appendFile(path, event('task_started', { turn_id: 'new' }) + counts(1000, 199));
  assert.equal((await chat.read('test')).usage.output, 199);
  const item = (id, tokens, start, end, extra) => event('item_completed', {
    turn_id: 'new', thread_id: threadId, item: { id, type: 'AgentMessage', text: 'private' },
    content_token_count: tokens, started_at_ms: start, completed_at_ms: end, ...extra,
  });
  // One 20 tok/s item and one 60 tok/s item separated by 8s of tool time.
  // Weight by duration and use only the 100 measured tokens, not all 199.
  await appendFile(path, item('first', 10, 1000, 1500) + item('first', 10, 1000, 1500) +
    item('other', 600, 1, 1000, { turn_id: turnId }) + item('foreign', 600, 1, 1000, { thread_id: 'foreign' }) +
    item('bad', 400, 1000, 1000) + item('missing', null, 1, 1000) +
    item('tool', 900, 1500, 9500, { item: { type: 'CommandExecution', id: 'tool' } }));
  latest = { ...latest, status: 'inProgress' };
  assert.deepEqual((await chat.read('test')).usage, {
    used: 1000, limit: 4000, output: 199, timing: { kind: 'message', tokens: 10, ms: 500 },
  });
  await appendFile(path, item('last', 90, 9500, 11000) + event('task_complete', { turn_id: 'new' }));
  latest = { ...latest, status: 'completed' };
  const completed = await chat.read('test');
  assert.deepEqual(completed.usage, {
    used: 1000, limit: 4000, output: 199, rate: 19.9, timing: { kind: 'message', tokens: 100, ms: 2000 },
  });
  assert.equal(usageLabels(completed.usage, latest).speed, '≈50 token/s');
  assert.doesNotMatch(JSON.stringify(completed.usage), /first|private|last/);
  await rename(path, path + '.real');
  await symlink(path + '.real', path);
  assert.equal((await chat.read('test')).usage, undefined);
  assert.equal((await chat.read('test')).messages[0].text, 'done');
});

test('Antigravity reports only latest call counters, with an explicitly separate model maximum', () => {
  const sample = { type: 'PLANNER_RESPONSE', source: 'MODEL', model: 'gemini-4-neon-high',
    input_tokens: 50, cache_read_tokens: 500, output_tokens: 40, content: 'private' };
  const result = agyUsage(agySample([{ ...sample, input_tokens: 900 }, sample, { type: 'USER_INPUT', input_tokens: 1200 }]));
  assert.deepEqual(result, { used: 590, reference: 512000,
    parts: { input: 50, cached: 500, written: 0, generated: 40 } });
  const routed = agySample([{ ...sample, model: 'route-high-effort' }]);
  assert.equal(agyUsage(routed).reference, undefined);
  const models = [{ id: 'route-high', label: 'gemini-4-neon 261118 · Test (High)' }];
  assert.deepEqual(agyUsage(routed, models), result);
  assert.equal(agyUsage({ ...routed, model: 'other-route-high-effort' }, models).reference, undefined);
  assert.equal(agyUsage(agySample([{ ...sample, context_window: 350000 }])).limit, 350000);
  assert.equal(agySample([{ ...sample, cache_read_tokens: -1 }]), undefined);
  assert.equal(agySample([{ ...sample, source: 'TOOL' }]), undefined);
});

test('Codex cached input is a subset of input and invalid breakdowns are not exposed', () => {
  const last = { inputTokens: 70, cachedInputTokens: 50, outputTokens: 30, totalTokens: 100 };
  const sample = codexSample(null, 't', { last, total: { totalTokens: 800 } });
  assert.deepEqual(turnUsage(sample, {}).parts, { input: 20, cached: 50, written: 0, generated: 30 });
  assert.equal(turnUsage({ ...sample, used: 99 }, {}).parts, undefined);
});
