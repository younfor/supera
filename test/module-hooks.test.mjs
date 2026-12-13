import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bootPlan, moduleHooks } from '../public/extensions.mjs';

const entries = bootPlan(() => null).map(item => item.entry);
const byName = name => entries.find(entry => entry.id === name);
const guard = f => f;

test('only declared consumers get rendering hooks, session state or workspace operations', () => {
  const owners = new Map();
  const signal = new AbortController().signal;
  for (const entry of entries) {
    const hooks = moduleHooks(entry, { guard, signal, activeSession: () => null });
    for (const key of Object.keys(hooks)) {
      assert.equal(typeof hooks[key], 'function');
      if (!owners.has(key)) owners.set(key, []);
      owners.get(key).push(entry.id);
    }
  }
  assert.deepEqual(owners.get('onMarkdown'), ['code']);
  assert.deepEqual(owners.get('onSuggestions'), ['suggestions']);
  assert.deepEqual(owners.get('activeSession').sort(), ['changes', 'project-files', 'related', 'worktrees']);
  assert.deepEqual(owners.get('invoke').sort(), [
    'approvals', 'category-review', 'changes', 'permissions', 'project-files', 'related', 'session-message', 'subtasks', 'worktrees',
  ]);
});

test('disabling a module cancels its pending operation and refuses calls by stale listeners', async () => {
  const lifetime = new AbortController();
  const reader = new AbortController();
  const calls = [];
  const { invoke } = moduleHooks(byName('worktrees'), {
    signal: lifetime.signal, guard,
    request(path, opts) { calls.push({ path, opts }); return Promise.resolve('stale'); },
  });
  const session = { id: 't1' };
  const result = invoke(session, { value: 1 }, reader.signal);
  assert.equal(calls[0].path, '/api/sessions/t1/extensions/worktrees');
  assert.equal(calls[0].opts.headers['X-SuperA-Local'], '1');
  lifetime.abort();
  assert.equal(calls[0].opts.signal.aborted, true);
  assert.equal(reader.signal.aborted, false);
  await assert.rejects(result, { name: 'AbortError' });
  await assert.rejects(invoke(session, {}), { name: 'AbortError' });
  assert.equal(calls.length, 1);
});

test('one cancelled operation leaves future operations usable', async () => {
  const controller = new AbortController();
  const reader = new AbortController();
  const observed = [];
  const { invoke } = moduleHooks(byName('category-review'), {
    signal: controller.signal, guard, request(path, opts, timeout) {
      observed.push({ opts, timeout });
      return 'done';
    },
  });
  const session = { id: 't4' };
  const cancelled = invoke(session, {}, reader.signal);
  reader.abort();
  await assert.rejects(cancelled, { name: 'AbortError' });
  assert.equal(await invoke(session, {}), 'done');
  assert.equal(observed[1].timeout, 23000);
  assert.equal(observed[1].opts.headers['X-SuperA-Local'], undefined);
  assert.equal(observed[1].opts.signal.aborted, false);
});
