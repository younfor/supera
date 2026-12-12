import { test } from 'node:test';
import assert from 'node:assert/strict';
import { processLabel, sameSteps, sameTrace, stepCountLabel, turnSummary } from '../public/activity-view.mjs';

test('activity labels follow the native step and retain grouped call counts', () => {
  const steps = [{ kind: 'search', status: 'completed', count: 3 }, { kind: 'command', status: 'inProgress', count: 1 }];
  assert.equal(processLabel(steps, true), '正在执行命令');
  assert.equal(stepCountLabel(steps), ' · 4 步');
  assert.equal(processLabel([], true), '正在回复');
  assert.equal(processLabel(undefined), '正在处理');
  assert.equal(processLabel([{ kind: 'unknown', status: 'inProgress' }]), '正在处理');
  assert.equal(turnSummary({ steps, status: 'completed', durationMs: 2000 }), '已完成，用时 2 秒 · 4 步');
});

test('equivalent snapshots preserve disclosure content but visible changes always invalidate it', () => {
  const trace = { steps: [{ kind: 'read', detail: 'a.js', count: 2, status: 'completed' }], answerId: 'a',
    startedAt: 3, durationMs: 4, status: 'completed', summary: 'ready' };
  assert.ok(sameTrace(trace, structuredClone(trace)));
  assert.ok(sameTrace(null, null));
  assert.ok(!sameTrace(null, trace));
  for (const key of ['answerId', 'durationMs', 'status', 'summary', 'startedAt']) {
    assert.ok(!sameTrace(trace, { ...trace, [key]: 'changed' }));
  }
  for (const key of ['kind', 'detail', 'count', 'status']) {
    const next = structuredClone(trace);
    next.steps[0][key] = 'changed';
    assert.ok(!sameSteps(trace.steps, next.steps));
    assert.ok(!sameTrace(trace, next));
  }
  assert.ok(!sameSteps(trace.steps, []));
  assert.ok(!sameSteps([], undefined));
});
