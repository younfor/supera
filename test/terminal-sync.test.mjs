import { test } from 'node:test';
import assert from 'node:assert/strict';
import { terminalListReader } from '../src/native/terminal-list.mjs';

async function fixture(t, request) {
  const clients = [];
  const reader = terminalListReader(() => {
    const client = {
      connected: false,
      async connect() { this.connected = true; },
      async request(method, params, timeout) {
        assert.equal(this.connected, true);
        return request(this, method, params, timeout);
      },
      close() { this.connected = false; },
    };
    clients.push(client);
    return client;
  });
  t.after(() => reader.close());
  await reader.warmup();
  return { reader, clients };
}

test('three-way inbox polling issues fresh, exclusive reads on a warm connection', async t => {
  let revision = 0;
  const { reader, clients } = await fixture(t, async (client, method, { terminal }, timeout) => {
    assert.equal(method, 'terminal.get');
    assert.equal(timeout, 1000);
    assert.ok(!client.reading);
    client.reading = true;
    await Promise.resolve();
    client.reading = false;
    return { terminal, revision: ++revision };
  });
  for (let first = 0; first < 24; first += 3) {
    const ids = ['t1', 't2', 't1'];
    const states = await Promise.all(ids.map(terminal => reader.get({ terminal }, 1000)));
    assert.deepEqual(states, ids.map((terminal, i) => ({ terminal, revision: first + i + 1 })));
  }
  assert.equal(clients.length, 1);
});

test('a slow status query cannot hold back its peers or close their connection', async t => {
  const slow = Promise.withResolvers();
  const { reader, clients } = await fixture(t, async (client, method, { terminal }) => {
    if (terminal !== 'slow') return terminal;
    await slow.promise;
    client.close();
    throw new Error('Timed out waiting for herdr-core terminal.get');
  });
  const pending = reader.get({ terminal: 'slow' });
  assert.equal(await reader.get({ terminal: 'other' }), 'other');
  assert.equal(clients.length, 2);
  slow.resolve();
  await assert.rejects(pending, /Timed out/);
  assert.equal(await reader.get({ terminal: 'next' }), 'next');
  assert.equal(clients.length, 2);
  assert.ok(clients[1].connected);
});

test('closing the workspace cancels queued status reads before they reach the daemon', async t => {
  const slow = Promise.withResolvers();
  const started = Promise.withResolvers();
  const calls = [];
  const { reader, clients } = await fixture(t, (_, method, { terminal }) => {
    calls.push(terminal);
    started.resolve();
    return slow.promise;
  });
  const reads = ['t1', 't2', 't3'].map(terminal => reader.get({ terminal }));
  await started.promise;
  reader.close();
  slow.reject(new Error('connection closed'));
  await Promise.all(reads.map(read => assert.rejects(read, /closed/)));
  assert.deepEqual(calls, ['t1']);
  assert.equal(clients.length, 1);
  assert.ok(!clients[0].connected);
});
