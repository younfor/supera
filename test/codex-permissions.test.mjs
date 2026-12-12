import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createChat } from '../src/native/chat.mjs';

const id = '01901234-1234-789a-8cde-123456789abc';
const other = '01901234-2222-789a-8cde-123456789abc';
const readOnly = { type: 'readOnly', networkAccess: false };
const unrestricted = { type: 'dangerFullAccess' };

function fixture() {
  const state = {
    thread: { id }, approvalPolicy: 'on-request', approvalsReviewer: 'user',
    sandbox: structuredClone(readOnly), cwd: '/tmp/fixture',
  };
  const calls = [];
  const options = { ids: [id], status: { type: 'idle' }, verify: async () => true };
  const chat = createChat({
    async open() {
      return {
        close() {},
        async request(method, params) {
          if (method === 'thread/loaded/list') return { data: options.ids };
          if (method === 'thread/read') return { thread: { id: params.threadId, status: options.status, ...options[params.threadId] } };
          if (method === 'thread/resume') {
            assert.deepEqual(params, { threadId: id, excludeTurns: true });
            return structuredClone(state);
          }
          assert.equal(method, 'thread/settings/update');
          calls.push(params);
          if (!options.ignore) {
            state.approvalPolicy = params.approvalPolicy;
            state.approvalsReviewer = params.approvalsReviewer;
            if (params.sandboxPolicy) state.sandbox = params.sandboxPolicy;
          }
          return {};
        },
      };
    },
  });
  const run = (body, socket = '/test.sock') => chat.sessionPermissions(socket, { revision: 'first', ...body }, options);
  return { state, options, calls, run, inspect: () => run({ action: 'inspect' }) };
}

test('permission menu reads native settings, preserves sandbox and does not grant anything on inspection', async () => {
  const { inspect, run, calls } = fixture();
  const before = await inspect();
  assert.equal(before.mode, 'manual');
  assert.equal(before.scope, 'readOnly');
  assert.deepEqual(calls, []);
  const auto = await run({ action: 'set', mode: 'auto', token: before.token });
  assert.equal(auto.mode, 'auto');
  assert.equal((await run({ action: 'set', mode: 'manual', token: auto.token })).mode, 'manual');
  await assert.rejects(run({ action: 'set', token: before.token, mode: 'full', confirmFull: true }), { status: 409 });
  assert.deepEqual(calls, ['auto_review', 'user'].map(approvalsReviewer =>
    ({ threadId: id, approvalPolicy: 'on-request', approvalsReviewer })));
});

test('full access requires explicit confirmation; exiting restores prior restrictions', async () => {
  const { inspect, run, calls, state } = fixture();
  const grant = { action: 'set', mode: 'full', token: (await inspect()).token };
  for (const confirmFull of [false, undefined, 1, 'true']) {
    await assert.rejects(run({ ...grant, confirmFull }), { status: 400 });
  }
  assert.deepEqual(calls, []);
  const full = await run({ ...grant, confirmFull: true });
  assert.equal(full.mode, 'full');
  assert.equal(full.restricted, 'readOnly');
  assert.deepEqual(calls[0], { threadId: id, approvalPolicy: 'never', approvalsReviewer: 'user', sandboxPolicy: unrestricted });
  await run({ action: 'set', mode: 'auto', token: full.token });
  assert.deepEqual(state.sandbox, readOnly);
  assert.equal(state.approvalPolicy, 'on-request');
  assert.equal(state.approvalsReviewer, 'auto_review');
});

test('existing unrestricted native sessions return to a network-restricted workspace', async () => {
  const { inspect, run, state } = fixture();
  state.sandbox = unrestricted;
  state.approvalPolicy = 'never';
  const full = await inspect();
  assert.equal(full.restricted, 'workspaceWrite');
  await run({ action: 'set', mode: 'manual', token: full.token });
  assert.equal(state.sandbox.type, 'workspaceWrite');
  assert.equal(state.sandbox.networkAccess, false);
  assert.deepEqual(state.sandbox.writableRoots, []);
});

test('changes reject stale settings, session swaps, mismatched sockets, busy agents and unverified targets', async () => {
  const { inspect, run, options, calls, state } = fixture();
  const change = { action: 'set', mode: 'auto', token: (await inspect()).token };
  await assert.rejects(run({ ...change, mode: 'never' }), { status: 400 });
  await assert.rejects(run({ ...change, revision: 'swapped' }), { status: 409 });
  await assert.rejects(run(change, '/other.sock'), { status: 409 });
  state.sandbox.networkAccess = true;
  await assert.rejects(run(change), { status: 409 });
  state.sandbox.networkAccess = false;
  state.thread.id = other;
  await assert.rejects(run(change), { status: 409 });
  state.thread.id = id;
  options.status = { type: 'active', activeFlags: ['waitingOnApproval'] };
  await assert.rejects(run(change), { status: 409 });
  options.status = { type: 'idle' };
  options.ids = [id, other];
  await assert.rejects(run(change), { status: 409 });
  options[other] = { source: { subAgent: {} }, status: { type: 'active' } };
  await assert.rejects(run(change), { status: 409 });
  options.ids = [id];
  options.verify = async () => false;
  await assert.rejects(run(change), { status: 409 });
  options.verify = async () => { options.status = { type: 'active' }; return true; };
  await assert.rejects(run(change), { status: 409 });
  assert.deepEqual(calls, []);
});

test('native readback must confirm the selected permission mode', async () => {
  const { inspect, run, options } = fixture();
  options.ignore = true;
  await assert.rejects(run({ action: 'set', mode: 'auto', token: (await inspect()).token }), { status: 409 });
});
