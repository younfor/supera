import assert from 'node:assert/strict';
import { test } from 'node:test';
import xterm from '@xterm/xterm';
import { subscribe } from '../public/extensions/dev-address.mjs';
import { returnToTerminal, serviceHistory } from '../public/extensions/services.mjs';

const a = { id: 't1', createdAt: 1234, cwd: '/demo', harness: 'shell', state: 'idle' };
const b = { ...a, id: 't2', harness: 'codex' };
const base = 'http://localhost:5173/';

test('two features share one xterm scan and listeners, stopping only after the last consumer leaves', async t => {
  const terminal = new xterm.Terminal({ cols: 34, rows: 10 });
  t.after(() => terminal.dispose());
  const location = Object.getOwnPropertyDescriptor(globalThis, 'location');
  Object.defineProperty(globalThis, 'location', { value: { port: '4318' }, configurable: true });
  t.after(() => {
    if (location) Object.defineProperty(globalThis, 'location', location);
    else delete globalThis.location;
  });
  let listeners = 0;
  const source = { get buffer() { return terminal.buffer; }, rows: terminal.rows };
  for (const key of ['onWriteParsed', 'onScroll', 'onResize']) source[key] = callback => {
    listeners++;
    const handle = terminal[key](callback);
    return { dispose() { listeners--; handle.dispose(); } };
  };
  await new Promise(done => terminal.write([
    'Local: ' + base, 'Server running at http://127.0.0.1:8000/demo/',
    'Local: http://localhost:4318', 'Local: http://localhost:8000/?token=secret', 'Local: ' + base,
    'Local: http://localhost:8040',
  ].join('\r\n'), done));
  const first = Promise.withResolvers();
  const second = Promise.withResolvers();
  const one = subscribe(source, read => first.resolve(read()));
  const two = subscribe(source, read => second.resolve(read()));
  assert.equal(listeners, 3);
  const addresses = await first.promise;
  assert.equal(await second.promise, addresses);
  assert.deepEqual(addresses, ['http://127.0.0.1:8000/demo/', base]);
  one();
  assert.equal(listeners, 3);
  two();
  assert.equal(listeners, 0);
});

test('record sightings by native owner and avoid re-adding a cleared row on unrelated output', () => {
  const history = serviceHistory();
  assert.ok(history.observe(a, [base], 10));
  assert.equal(history.observe(a, [base], 20), false);
  assert.equal([...history.records.values()][0].seen, 10);
  history.records.clear();
  history.observe(a, [base], 30);
  assert.equal(history.records.size, 0);
  history.observe(a, [], 40);
  history.observe(a, [base], 50);
  history.observe(b, [base], 60);
  assert.equal(history.records.size, 2);
  assert.ok(history.retain([b]));
  assert.deepEqual([...history.records.values()].map(item => item.id), [b.id]);
  history.observe(b, Array.from({ length: 30 }, (_, i) => 'http://localhost:' + (4000 + i) + '/'));
  assert.equal(history.records.size, 24);
  assert.equal([...history.records.values()][0].address, 'http://localhost:4006/');
});

test('drop stale identities, handoffs, finished, archived and temporary sessions', async () => {
  for (const changed of [
    { id: 't9' }, { createdAt: 1235 }, { cwd: '/other' }, { harness: 'claude' }, { revision: 'v2' },
    { temporary: true }, { archived: true }, { stale: true }, { state: 'finished' },
  ]) {
    const history = serviceHistory();
    history.observe(a, [base]);
    const [record] = history.records.values();
    const sessions = [{ ...a, ...changed }];
    const result = await returnToTerminal(record, { sessions: () => [a], open: assert.fail },
      async () => ({ sessions }), new AbortController().signal);
    assert.equal(result, 'gone');
    assert.ok(history.retain(sessions));
    assert.equal(history.records.size, 0);
  }
  const history = serviceHistory();
  for (const changed of [{ createdAt: undefined }, { archived: true }, { temporary: true }, { revision: 'v2' }]) {
    assert.equal(history.observe({ ...a, ...changed }, [base]), false);
  }
});

test('a fresh inventory cannot bypass an in-window switch, cancellation or an unsent draft', async () => {
  const history = serviceHistory();
  history.observe(a, [base]);
  const [record] = history.records.values();
  const controller = new AbortController();
  let current = a;
  const host = { sessions: () => [current], open: assert.fail };
  const inventory = async () => ({ sessions: [a, b] });
  const jump = () => returnToTerminal(record, host, inventory, controller.signal);
  const late = jump();
  current = b;
  assert.equal(await late, 'gone');
  current = a;
  host.open = () => false;
  assert.equal(await jump(), 'busy');
  host.open = session => session === a;
  assert.equal(await jump(), 'opened');
  host.open = assert.fail;
  const cancelled = jump();
  controller.abort();
  await assert.rejects(cancelled, { name: 'AbortError' });
});
