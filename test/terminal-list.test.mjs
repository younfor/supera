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
        return opts.request ? opts.request(this, method, params) : calls.length;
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

test('list and get reuse one idle connection, never cached terminal state', async () => {
  let revision = 1;
  const { reader, clients, calls } = fixture({
    request: (_, method, params) => ({ revision, terminal: params.terminal, method }),
  });
  await reader.warmup();
  await reader.list({ all: true });
  const params = { terminal: 't1' };
  assert.deepEqual(await reader.get(params, 1000), { terminal: 't1', revision: 1, method: 'terminal.get' });
  revision++;
  assert.equal((await reader.get(params, 2000)).revision, 2);
  await reader.list({ all: true });
  assert.equal(clients.length, 1);
  assert.deepEqual(calls.slice(1, 3), [['terminal.get', params, 1000], ['terminal.get', params, 2000]]);
  reader.close();
  assert.ok(clients[0].closed);
  await assert.rejects(reader.get(params), /closed/);
});

test('a get timeout cannot close a concurrent list or another get', async () => {
  const hold = Promise.withResolvers();
  const entered = Promise.withResolvers();
  const { reader, clients, calls } = fixture({
    async request(client, method, params) {
      if (params.terminal !== 'slow') return params.terminal || method;
      entered.resolve();
      await hold.promise;
      client.connected = false;
      throw new Error('Timed out waiting for herdr-core terminal.get');
    },
  });
  await reader.warmup();
  const slow = reader.get({ terminal: 'slow' });
  await entered.promise;
  const reads = await Promise.all([reader.list({ all: true }), reader.get({ terminal: 'quick' })]);
  assert.deepEqual(reads, ['terminal.list', 'quick']);
  assert.equal(clients.length, 3);
  hold.resolve();
  await assert.rejects(slow, /Timed out/);
  assert.equal(calls.length, 3, 'do not replay a timed-out get');
  assert.ok(clients[0].closed && clients[2].closed);
  assert.equal(await reader.get({ terminal: 'next' }), 'next');
  assert.equal(clients.length, 3, 'the list connection is still available');
  reader.close();
  assert.ok(clients.every(client => client.closed));
});

test('a broken borrowed connection retries only a disconnected read, once', async () => {
  let attempt = 0;
  const { reader, clients, calls } = fixture({
    request(client) {
      client.connected = false;
      if (++attempt === 3) throw Object.assign(new Error('missing'), { kind: 'not_found' });
      throw new Error('disconnected');
    },
  });
  await reader.warmup();
  const params = { terminal: 't1' };
  await assert.rejects(reader.get(params, 123), /disconnected/);
  assert.deepEqual(calls, [['terminal.get', params, 123], ['terminal.get', params, 123]]);
  await reader.warmup();
  await assert.rejects(reader.get(params), { kind: 'not_found' });
  assert.equal(calls.length, 3);
  assert.ok(clients.every(client => client.closed));
  reader.close();
});

test('closing the reader releases each pending get and list and prevents retries', async () => {
  const release = Promise.withResolvers();
  const { reader, clients, calls } = fixture({ request: () => release.promise });
  await reader.warmup();
  const pending = [reader.get({ terminal: 'a' }), reader.list({ all: true }), reader.get({ terminal: 'b' })];
  await new Promise(resolve => setImmediate(resolve));
  reader.close();
  assert.equal(clients.length, 3);
  assert.ok(clients.every(client => client.closed));
  release.reject(new Error('connection closed'));
  for (const operation of pending) await assert.rejects(operation, /closed/);
  assert.equal(calls.length, 3);
});
