import assert from 'node:assert/strict';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { terminalListReader } from '../src/native/terminal-list.mjs';

function fixture(opts = {}) {
  const calls = [];
  const clients = [];
  const reader = terminalListReader(() => {
    const client = {
      connected: false,
      async connect() {
        await opts.connect?.(client);
        this.connected = true;
      },
      async request(method, params, timeout) {
        calls.push([method, params, timeout]);
        return opts.request ? opts.request(this) : calls.length;
      },
      close() {
        this.connected = false;
        this.closed = true;
      },
    };
    clients.push(client);
    return client;
  }, opts.idle);
  return { reader, calls, clients };
}

test('warmup connects once, concurrent list calls keep their own parameters and fresh results', async () => {
  const { reader, calls, clients } = fixture();
  assert.equal(clients.length, 0);
  await Promise.all([reader.warmup(), reader.warmup()]);
  assert.equal(calls.length, 0);
  const params = [{ all: true }, { labels: { group: 'native' } }];
  assert.deepEqual(await Promise.all(params.map(p => reader.list(p, 100))), [1, 2]);
  assert.deepEqual(calls, params.map(p => ['terminal.list', p, 100]));
  assert.equal(await reader.list(params[0]), 3);
  assert.equal(clients.length, 1);
  reader.close();
  assert.ok(clients[0].closed);
  await assert.rejects(reader.list(), /closed/);
  await reader.warmup();
  assert.equal(clients.length, 1);
});

test('a failed warmup is disposable and only a broken reused transport can replay one read', async () => {
  let attempts = 0;
  const { reader, calls, clients } = fixture({
    connect() { if (++attempts === 1) throw new Error('offline'); },
    request(client) {
      if (attempts === 2) { client.connected = false; throw new Error('closed'); }
      return 'fresh';
    },
  });
  await reader.warmup();
  await reader.warmup();
  assert.equal(await reader.list(), 'fresh');
  assert.equal(clients.length, 3);
  assert.equal(calls.length, 2);
  clients.at(-1).connected = false;
  assert.equal(await reader.list(), 'fresh');
  assert.equal(clients.length, 4);
  reader.close();
});

test('a timeout or server RPC error is not replayed', async () => {
  for (const error of [new Error('Timed out waiting for herdr-core terminal.list'), Object.assign(new Error('RPC'), { kind: 'rpc_error' })]) {
    const { reader, calls } = fixture({ request(client) { client.connected = false; throw error; } });
    await reader.warmup();
    await assert.rejects(reader.list(), error);
    assert.equal(calls.length, 1);
    reader.close();
  }
});

test('the idle clock starts only after the last outstanding query settles', async () => {
  const pending = Promise.withResolvers();
  const { reader, clients } = fixture({ idle: 10, request: () => pending.promise });
  const list = reader.list();
  await delay(30);
  assert.ok(clients[0].connected);
  pending.resolve('done');
  assert.equal(await list, 'done');
  await delay(30);
  assert.ok(clients[0].closed);
  await reader.list();
  assert.equal(clients.length, 2);
  reader.close();
});
