import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import xterm from '@xterm/xterm';
import { attachTerminalLinks, terminalHref } from '../public/terminal-links.mjs';

const osc = (href, label) => '\x1b]8;;' + href + '\x1b\\' + label + '\x1b]8;;\x1b\\';

// Exercise the installed xterm parser, buffer and both providers without a DOM.
function screen(t, cols = 80, rows = 8) {
  const terminal = new xterm.Terminal({ cols, rows, scrollback: 100 });
  const opened = [], listeners = new Map();
  const element = {
    ownerDocument: { documentElement: { dataset: {} }, defaultView: { open: (...args) => opened.push(args) } },
    dataset: {}, title: '',
    removeAttribute(name) {
      if (name === 'data-supera-terminal-href') delete this.dataset.superaTerminalHref;
      else this[name] = '';
    },
    addEventListener(name, fn, { signal }) {
      listeners.set(name, fn);
      signal.addEventListener('abort', () => listeners.delete(name));
    },
  };
  Object.defineProperty(terminal, 'element', { value: element });
  const detach = attachTerminalLinks(terminal);
  t.after(() => { detach(); terminal.dispose(); });
  const providers = terminal._core._linkProviderService.linkProviders;
  function links(y = 1) {
    const result = [];
    for (const provider of providers) provider.provideLinks(y, list => result.push(...(list || [])));
    return result;
  }
  function click(link, overrides = {}) {
    const event = { isTrusted: true, button: 0, clientX: 10, clientY: 10 };
    listeners.get('mousedown')({ ...event, type: 'mousedown' });
    link.activate({ ...event, type: 'mouseup', ...overrides }, link.text);
    listeners.get('mouseup')();
  }
  const write = text => new Promise(resolve => terminal.write(text, resolve));
  return { terminal, element, opened, links, write, click, detach, providers, listeners };
}

test('only absolute HTTP(S) destinations without controls or credentials are allowed', () => {
  assert.equal(terminalHref('HTTP://localhost:3000'), 'http://localhost:3000/');
  assert.equal(terminalHref('https://[::1]/a?b=@c#d'), 'https://[::1]/a?b=@c#d');
  for (const value of [
    null, '', '/path', '//host', 'https:host', 'http:///host', 'http://?x', 'https://:443', 'https://a:99999',
    'file:///tmp/a', 'data:text/html,a', 'javascript:alert(1)', 'https://me@example.org', 'http://@host',
    'https://user:pass@host/', 'https://host\\@other', 'http://a b', ' http://a', 'http://a\n',
    'https://ex\tample.org', 'http://x/\x00', 'http://x/\x7f', 'https://a/\u202efoo',
  ]) assert.equal(terminalHref(value), null, value);
});

test('wrapped ranges count cells across wide glyph padding and combining marks', async t => {
  const { write, links } = screen(t, 15);
  // Four cells of prefix + ten of URL leave just one cell before the CJK glyph.
  const url = 'https://a/界e\u0301文';
  await write('中e\u0301 ' + url + '。');
  for (const y of [1, 2]) {
    const [link] = links(y);
    assert.equal(link.text, url);
    assert.deepEqual(link.range, { start: { x: 5, y: 1 }, end: { x: 5, y: 2 } });
  }
  assert.deepEqual(links(3), []);
});

test('trim prose and enclosing brackets, preserve balanced paths, IPv6, queries and fragments', async t => {
  const { write, links } = screen(t, 120);
  await write('见（https://a.org/wiki/A_(B)）。 [http://[::1]:8888/p?q=x&n=1#top], “HTTPS://b.dev/x!”');
  assert.deepEqual(links().map(link => link.text), [
    'https://a.org/wiki/A_(B)', 'http://[::1]:8888/p?q=x&n=1#top', 'HTTPS://b.dev/x',
  ]);
  await write('\r\nxhttps://bad http://user:pass@host https://a/\x1b[8mhidden\x1b[0m http:///bad');
  assert.deepEqual(links(2), []);
});

test('never return a prefix or suffix of an over-budget wrapped line', async t => {
  const { write, links } = screen(t, 12);
  await write('https://a/' + 'x'.repeat(800) + ' https://b/');
  for (const y of [1, 20, 55, 69]) assert.deepEqual(links(y), []);
});

test('the last buffer line never joins a clipped first line in full scrollback', async t => {
  const { terminal, write, links } = screen(t, 19, 2);
  await write('x'.repeat(19) + 'suffix' + '\r\n'.repeat(101) + 'https://example.io/');
  assert.ok(terminal.buffer.active.getLine(0).isWrapped);
  assert.deepEqual(links(terminal.buffer.active.length).map(link => link.text), ['https://example.io/']);
});

test('OSC 8 hover shows the target, keeps copyable label text and suppresses bare aliases', async t => {
  const { terminal, element, write, links, click, opened } = screen(t);
  const href = 'https://actual.example/docs', label = 'https://label.example';
  await write(osc(href, label) + ' http://localhost:3000');
  const [explicit, bare, extra] = links();
  assert.equal(extra, undefined);
  explicit.hover({}, explicit.text);
  assert.equal(element.title, href);
  click(explicit);
  explicit.leave({}, explicit.text);
  assert.equal(element.title, '');
  bare.hover({}, bare.text);
  assert.equal(element.title, 'http://localhost:3000/');
  click(bare);
  assert.deepEqual(opened, [href, element.title].map(url => [url, '_blank', 'noopener,noreferrer']));
  assert.equal(terminal.buffer.active.getLine(0).translateToString(true), label + ' http://localhost:3000');
});

test('reject unsafe OSC links, synthetic mouseup, right-click, drag and selection', async t => {
  const { terminal, element, write, links, click, opened } = screen(t);
  await write(osc('https://me@host', 'bad') + ' https://ok.test/');
  const [bad, good] = links();
  bad.hover({}, bad.text);
  assert.equal(element.title, '');
  click(bad);
  good.hover({}, good.text);
  for (const event of [{ isTrusted: false }, { button: 2 }, { ctrlKey: true }, { clientX: 24 }, { defaultPrevented: true }]) {
    click(good, event);
  }
  terminal.hasSelection = () => true;
  click(good);
  assert.deepEqual(opened, []);
});

test('cached OSC and bare links cannot open after the underlying cells change', async t => {
  const { element, write, links, click, opened } = screen(t);
  for (const [before, after] of [
    ['https://a.org/', 'https://a.org/longer'],
    [osc('https://a.org/', 'docs'), osc('https://b.org/', 'docs')],
  ]) {
    await write('\r\x1b[2K' + before);
    const [old] = links();
    old.hover({}, old.text);
    assert.equal(element.title, 'https://a.org/');
    await write('\r\x1b[2K' + after);
    click(old);
    old.hover({}, old.text);
    assert.equal(element.title, '');
  }
  assert.deepEqual(opened, []);
});

test('Mac publishes only a transient mouseup marker and terminal teardown removes hooks', async t => {
  const { terminal, element, write, links, click, opened, providers, listeners, detach } = screen(t);
  element.ownerDocument.documentElement.dataset.superaMac = 'true';
  await write('https://example.org/');
  const [link] = links();
  link.hover({}, link.text);
  click(link, { isTrusted: false });
  assert.equal(element.dataset.superaTerminalHref, undefined);
  click(link);
  assert.equal(element.dataset.superaTerminalHref, link.text);
  assert.deepEqual(opened, []);
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.equal(element.dataset.superaTerminalHref, undefined);

  const posted = [], mouseup = [];
  const document = {
    ...element.ownerDocument,
    querySelector: () => ({ insertBefore() {} }), head: { append() {} },
    createElement: () => ({ setAttribute() {} }), getElementById: () => null,
    addEventListener(name, callback, capture) {
      if (name === 'mouseup') mouseup[capture ? 0 : 1] = callback;
    },
  };
  const window = { addEventListener() {}, webkit: { messageHandlers: { terminalLink: { postMessage: url => posted.push(url) } } } };
  runInNewContext(readFileSync(new URL('../mac/window.js', import.meta.url), 'utf8'), { document, window });
  const event = { target: { closest: () => element }, isTrusted: true, button: 0 };
  element.dataset.superaTerminalHref = link.text;
  mouseup[0](event);
  mouseup[1](event);
  assert.deepEqual(posted, []);
  mouseup[0](event);
  click(link);
  mouseup[1]({ ...event, isTrusted: false });
  assert.deepEqual(posted, []);
  mouseup[1](event);
  assert.deepEqual(posted, [link.text]);
  assert.equal(element.dataset.superaTerminalHref, undefined);
  detach();
  assert.equal(element.title, '');
  assert.equal(providers.length, 1);
  assert.equal(terminal.options.linkHandler, null);
  assert.equal(listeners.size, 0);
});
