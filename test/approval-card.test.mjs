import { test } from 'node:test';
import assert from 'node:assert/strict';
import { activate } from '../public/extensions/approvals.mjs';

// Exercise the actual buttons with a minimal DOM. No terminal connection.
class Node {
  children = [];
  isConnected = true;
  constructor(tag) { this.tag = tag; }
  get firstElementChild() { return this.children[0]; }
  setAttribute() {}
  closest() {}
  addEventListener(type, handler) { this[type] = handler; }
  append(...nodes) { this.children.push(...nodes); }
  replaceChildren(...nodes) { this.children = nodes; }
  querySelectorAll(tag) {
    return this.children.flatMap(child => [...(child.tag === tag ? [child] : []), ...child.querySelectorAll(tag)]);
  }
}

function fixture(t) {
  const previous = globalThis.document;
  globalThis.document = { createElement: tag => new Node(tag), createElementNS: (_, tag) => new Node(tag) };
  t.after(() => { if (previous) globalThis.document = previous; else delete globalThis.document; });
  const controller = new AbortController();
  const slot = new Node('div');
  const state = {
    calls: [], controller, slot, session: { id: 't1', revision: 'one' }, updates: 0,
    respond: async () => prompt('A'),
    button: text => slot.querySelectorAll('button').find(item => item.textContent === text),
    command: () => slot.querySelectorAll('pre')[0]?.textContent,
  };
  activate({
    signal: controller.signal,
    register: render => { state.render = () => render(slot, state.session, () => {}, () => state.updates++); },
    invoke: async (session, body) => {
      state.calls.push([session.id, body]);
      return state.respond(body);
    },
  });
  return state;
}

function prompt(token) {
  return { approval: { token, command: 'printf ' + token, cwd: '/tmp', decisions: ['cancel', 'accept'] } };
}

test('a failed inspection can be refreshed, replacing stale commands without choosing a decision', async t => {
  const a = fixture(t);
  a.respond = async () => { throw new Error(); };
  await a.render();
  assert.ok(a.button('查看终端 ↗'));
  a.respond = async () => prompt('A');
  await a.button('重新读取').click();
  assert.equal(a.command(), 'printf A');
  const staleButton = a.button('仅允许这次');
  a.respond = async () => prompt('B');
  await a.button('重新读取').click();
  await staleButton.click();
  assert.equal(a.command(), 'printf B');
  assert.deepEqual(a.calls.map(([, body]) => body.action), ['inspect', 'inspect', 'inspect']);
});

test('an uncertain decision is never retried and only a fresh prompt can be selected', async t => {
  const a = fixture(t);
  await a.render();
  a.respond = async () => { throw new Error(); };
  await a.button('仅允许这次').click();
  assert.equal(a.command(), undefined);
  a.respond = async () => prompt('A');
  await a.button('重新读取').click();
  assert.equal(a.button('仅允许这次'), undefined);
  a.respond = async () => prompt('B');
  await a.button('重新读取').click();
  assert.equal(a.command(), 'printf B');
  assert.deepEqual(a.calls.filter(([, body]) => body.action === 'decide'), [
    ['t1', { action: 'decide', decision: 'accept', token: 'A', revision: 'one' }],
  ]);
});

test('late inspections and decisions cannot replace a different session or affect a disabled extension', async t => {
  const a = fixture(t);
  const stale = Promise.withResolvers();
  a.respond = () => stale.promise;
  const first = a.render();
  a.session = { id: 't2', revision: 'two' };
  a.respond = async () => prompt('B');
  await a.render();
  stale.resolve(prompt('A'));
  await first;
  assert.equal(a.command(), 'printf B');
  const pending = Promise.withResolvers();
  a.respond = () => pending.promise;
  const choice = a.button('取消本轮').click();
  a.controller.abort();
  pending.resolve({ resolved: true });
  await choice;
  assert.equal(a.updates, 0);
  assert.equal(a.command(), 'printf B');
});
