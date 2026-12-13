import assert from 'node:assert/strict';
import { test } from 'node:test';
import xterm from '@xterm/xterm';
import { previewAddress, subscribe, visiblePreview } from '../public/extensions/dev-address.mjs';

test('run preview accepts complete local dev server announcements and static paths', () => {
  const cases = [
    ['  ➜  Local:   http://localhost:5173/  ', 'http://localhost:5173/'],
    ['- Local: http://localhost:3000', 'http://localhost:3000/'],
    [' * Running on http://127.0.0.1:5000', 'http://127.0.0.1:5000/'],
    ['Server listening at https://127.0.0.1:65535/docs/zh-CN/guide/index.html', 'https://127.0.0.1:65535/docs/zh-CN/guide/index.html'],
    ['Listening on http://localhost:1024/demo/', 'http://localhost:1024/demo/'],
    ['Starting development server at http://127.0.0.1:8000/', 'http://127.0.0.1:8000/'],
    ['Server running at http://localhost:8080/app', 'http://localhost:8080/app'],
  ];
  for (const [line, expected] of cases) assert.equal(previewAddress(line, '4318'), expected);
});

test('run preview rejects external, ambiguous, credentialed and app URLs without rewriting', () => {
  const local = 'http://localhost:5173';
  for (const url of [
    'http://example.org:5173', 'https://localhost.localdomain:5173', 'http://localhost.:5173',
    'http://192.168.1.10:3000', 'http://0.0.0.0:8080', 'http://[::1]:3000',
    'http://127.1:5000', 'http://127.0.0.01:5173', 'http://2130706433:5173',
    'http://localhost:5173@example.org', 'http://alice:pass@localhost:5173', 'http://@localhost:5173',
    'https://localhost:4318', 'http://127.0.0.1:4318', 'http://localhost:08080', 'http://localhost:65536',
    'http://localhost', 'http://localhost:1023', 'localhost:5173', '//localhost:5173', 'ws://localhost:5173',
    ...['?', '#', '/?token=hello', '/docs/#pair=abc', '/.env', '/docs/%2f', '/login', '/api', '/secret',
      '/docs/0123abc', '/../app', '/app/./', '/app//docs', '/app//', '/app\\docs', '/index.html/guide',
      '/index.html/', '/app/docs/guide/en/index.html', '/foo\n'].map(v => local + v),
  ]) assert.equal(previewAddress('Local: ' + url, 4318), null, url);
});

test('run preview ignores commands, partial matches and unrelated log lines', () => {
  const url = 'http://localhost:3000/';
  for (const line of [
    url, 'GET ' + url, 'curl ' + url, 'echo Local: ' + url, 'failed listening on ' + url,
    'Open this link: ' + url, 'Network: ' + url, 'Local: ' + url + ' (error)',
    'Local: ' + url + '\n', 'Local: ' + url + '\u200b', 'Local: ' + url + ' http://example.com',
    'Local: ' + url + '.', 'Local: ' + url + '\x1b[0m', ' '.repeat(200) + 'Local: ' + url,
  ]) assert.equal(previewAddress(line, '4318'), null, line);
});

function screen(t, cols = 20, rows = 5) {
  const terminal = new xterm.Terminal({ cols, rows });
  t.after(() => terminal.dispose());
  return {
    terminal,
    write: text => new Promise(done => terminal.write(text, done)),
    address: () => visiblePreview(terminal, '4318'),
  };
}

test('run preview follows the actual xterm viewport, not scrollback or unparsed bytes', async t => {
  const { terminal, write, address } = screen(t);
  await write('\x1b[32m➜ Local:\x1b[0m http://localhost:3000/docs/\r\n');
  assert.equal(address(), 'http://localhost:3000/docs/');
  await write('Local: http://127.0.0.1:5000/\r\n');
  assert.equal(address(), 'http://127.0.0.1:5000/');
  await write('idle\r\n'.repeat(5));
  assert.equal(address(), null);
  terminal.scrollToTop();
  assert.equal(address(), 'http://127.0.0.1:5000/');
  terminal.scrollToBottom();
  assert.equal(address(), null);
});

test('run preview rejects partial, concealed and clipped announcements', async t => {
  const { terminal, write, address } = screen(t, 30, 3);
  await write('Local: http://localhost:3000/');
  assert.equal(address(), null);
  await write('?secret=123\r\n');
  assert.equal(address(), null);
  await write('\x1b[8mLocal: http://localhost:4000/\x1b[0m\r\n');
  assert.equal(address(), null);
  await write('x'.repeat(30) + 'Local: http://localhost:5000/\r\n');
  assert.equal(address(), null);
  await write('first\r\nsecond\r\nLocal: http://localhost:8080/docs/?token=abc\r\n');
  terminal.scrollLines(-2);
  assert.equal(address(), null);
});

test('run preview finds the first output at the top of a tall terminal', async t => {
  const { write, address } = screen(t, 39, 100);
  await write('Server running at http://127.0.0.1:4040/\r\n');
  assert.equal(address(), 'http://127.0.0.1:4040/');
  await write('another line\r\n'.repeat(32));
  assert.equal(address(), null);
});

test('preview observers share an xterm scan and detach after the last listener leaves', async t => {
  const base = 'http://localhost:5173/';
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
