import { test } from 'node:test';
import assert from 'node:assert/strict';
import { commandApproval } from '../src/native/command-approval.mjs';

const threadId = '00000000-0000-0000-1111-000000000000';
function fixture() {
  const prompt = {
    kind: 'command', threadId, turnId: 'turn', itemId: 'tool', environmentId: 'local',
    startedAtMs: 123456789, command: 'printf hi', reason: '本机检查', cwd: '/tmp',
    availableDecisions: ['accept', 'acceptForSession', { acceptWithExecpolicyAmendment: {} }, 'cancel'],
  };
  const responses = [];
  const state = { prompt, responses, flags: ['waitingOnApproval'], verify: async () => true };
  const request = body => commandApproval('/local', body, {
    signal: AbortSignal.timeout(2500), verify: state.verify,
    open: async (socket, events) => {
      state.resolve = () => events.onNotification('serverRequest/resolved', { threadId, requestId: 0 });
      return {
        async request(method) {
          if (method === 'thread/loaded/list') return { data: [threadId] };
          if (method === 'thread/read') return { thread: { id: threadId, status: { type: 'active', activeFlags: state.flags } } };
          assert.equal(method, 'thread/resume');
          events.onRequest('item/commandExecution/requestApproval', prompt, 0);
          return { thread: { id: threadId } };
        },
        respond(id, result) {
          responses.push({ id, ...result });
          state.resolve();
          state.flags = [];
        },
        close() { events.onDisconnect(); },
      };
    },
  });
  return Object.assign(state, { request, inspect: async () => (await request({ action: 'inspect' })).approval });
}

test('only a replayed one-time choice is sent, including request id zero', async () => {
  const a = fixture();
  const info = await a.inspect();
  assert.deepEqual(info.decisions, ['accept', 'cancel']);
  assert.equal(info.command, a.prompt.command);
  assert.equal(info.token, (await a.inspect()).token);
  const body = { action: 'decide', token: info.token };
  await assert.rejects(a.request({ ...body, decision: 'acceptForSession' }), { status: 400 });
  await assert.rejects(a.request({ ...body, decision: 'decline' }), { status: 409 });
  assert.equal(a.responses.length, 0);
  const answer = a.request({ ...body, decision: 'accept' });
  await assert.rejects(a.request({ ...body, decision: 'cancel' }), { status: 409 });
  assert.deepEqual(await answer, { resolved: true });
  await assert.rejects(a.request({ ...body, decision: 'accept' }), { status: 409 });
  assert.deepEqual(a.responses, [{ id: 0, decision: 'accept' }]);
});

test('native decisions, stale tokens and changed destinations never target another prompt', async () => {
  const a = fixture();
  const { token } = await a.inspect();
  const body = { action: 'decide', token, decision: 'accept' };
  a.verify = async () => false;
  await assert.rejects(a.request(body), { status: 409 });
  a.verify = async () => { a.resolve(); return true; };
  await assert.rejects(a.request(body), { status: 409 });
  a.verify = async () => true;
  a.prompt.command = 'printf changed';
  await assert.rejects(a.request(body), { status: 409 });
  assert.equal(a.responses.length, 0);
});

test('unsupported prompts stay in the terminal without a response', async () => {
  const a = fixture();
  a.flags = ['waitingOnUserInput'];
  assert.equal(await a.inspect(), null);
  a.flags = ['waitingOnApproval'];
  a.prompt.additionalPermissions = { network: true };
  assert.equal(await a.inspect(), null);
  assert.equal(a.responses.length, 0);
});
