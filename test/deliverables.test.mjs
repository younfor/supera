import test from 'node:test';
import assert from 'node:assert/strict';
import { collect, collectHistory, eligible, finalAnswers } from '../public/extensions/deliverables.mjs';

test('ordinary web targets survive intact, signed or ambiguous targets are not copied', () => {
  for (const url of ['https://docs.example/test#install', 'https://example.org/search?q=setup&page=2',
    'https://example.org/project/commit/' + 'a'.repeat(40),
    'http://127.0.0.1:3000/', 'https://example.org/%E8%AF%B4%E6%98%8E']) assert.ok(eligible('link', url), url);
  for (const url of ['ftp://local/', 'javascript:alert(1)', 'https://user:pass@example.org',
    'https://example.org/#access_token=dummy', 'https://example.org/?%73ignature=hidden',
    'https://example.org/?q=foo%26token%3Dbar', 'https://example.org/?q=foo%2526token%253Dbar',
    'https://example.org/?q=Bearer+example', 'https://example.org/?X-Amz-Signature=stub',
    'https://example.org/?code=secret', 'https://example.org/#key=secret', 'https://example.org/#a\u202e',
    'https://example.org/?unknown=opaque', 'https://example.org/%0aInjected']) assert.ok(!eligible('link', url), url);
});

test('recognizes quoted references, not arbitrary code, slash commands or private files', () => {
  for (const path of ['~/Docs/计划 v2.pdf', '/opt/project/docs', 'README.md', 'src/views/chat.ts:12:5',
    'docs/guide.md#L14-L21', 'Dockerfile', 'Manual.PDF', 'x-测试.png']) assert.ok(eligible('path', path), path);
  for (const path of ['a + b', '2.5', 'src/math', 'npm run build', '--flag', '/fast', '/help', 'https://example.org',
    '../private.md', '/tmp/keys/.env', '~/.ssh/config', 'test.key', '/etc/creds/private.pem', 'test.md\nmalicious',
    'git checkout -- src/path.ts', 'x\u200b.md']) assert.ok(!eligible('path', path), path);
});

test('code must remain complete and omit apparent secrets, even inside a link', () => {
  for (const code of ['const count = 2;\n', '  assert.equal(a, b);', 'echo "<script>hello</script>"']) {
    assert.ok(eligible('code', code));
  }
  for (const code of [' ', 'x'.repeat(32769), 'API_KEY=dummy', 'Authorization: secret',
    'wget https://example.org/?auth=dummy', 'cat .env', 'cat ".env"', 'let token = "dummy"', '-----BEGIN PRIVATE KEY-----',
    'first\u0000line', 'first\u202eline']) assert.ok(!eligible('code', code));
});

function fixture() {
  const session = { id: 't1', state: 'done', createdAt: 1000, chat: true, cwd: '/sample', harness: 'claude' };
  const snapshot = { status: 'ready', threadId: 'local', messages: [], trace: [] };
  const rendered = new Map();
  const bodies = [];
  for (const i of [1, 2]) {
    const promptId = 'q' + i, answerId = 'a' + i;
    snapshot.trace.push({ status: 'completed', promptId, answerId });
    snapshot.messages.push({ id: promptId, role: 'user', text: 'Request' },
      { id: 'note' + i, role: 'assistant', text: 'Intermediate' },
      { id: answerId, role: 'assistant', text: 'Final ' + i });
    const body = { dataset: { source: 'Final ' + i }, nodes: [], querySelectorAll() { return this.nodes; } };
    bodies.push(body);
    rendered.set(answerId, {
      parentNode: { id: 'chat-history' }, isConnected: true, matches: () => true, querySelector: () => body,
    });
  }
  return { session, checked: { ...session }, snapshot, rendered, bodies };
}

test('only completed final messages that match the exact visible text and generation qualify', () => {
  const view = fixture();
  assert.deepEqual(finalAnswers(view), [view.bodies[1], view.bodies[0]]);
  view.snapshot.status = 'busy';
  view.snapshot.trace[1].status = 'inProgress';
  assert.deepEqual(finalAnswers(view), [view.bodies[0]]);
  view.bodies[0].dataset.source = 'Replaced';
  assert.deepEqual(finalAnswers(view), []);
  for (const mutate of [
    v => { v.checked.createdAt++; },
    v => { v.session.temporary = true; },
    v => { v.session.archived = true; },
    v => { v.session.revision = v.checked.revision = 'handoff'; },
    v => { v.session.stale = true; },
    v => { v.session.state = 'finished'; },
    v => { v.snapshot.threadId = null; },
    v => { v.snapshot.messages.forEach(m => { m.phase = 'commentary'; }); },
    v => { v.snapshot.messages.forEach(m => { m.referenced = true; }); },
    v => { v.snapshot.trace.forEach(turn => { turn.status = 'interrupted'; }); },
    v => { v.snapshot.trace.forEach(turn => { turn.handoff = {}; }); },
    v => { v.rendered.forEach(row => { row.isConnected = false; }); },
    v => { v.rendered.forEach(row => { row.parentNode.id = 'hub-thread'; }); },
  ]) {
    const bad = fixture();
    mutate(bad);
    assert.deepEqual(finalAnswers(bad), []);
  }
});

test('read-only artifacts require the exact history host and expire with its snapshot', () => {
  const { snapshot, rendered, bodies } = fixture();
  const history = { id: 'legacy-history-messages' };
  const lifetime = new AbortController();
  const scope = { history, rendered, signal: lifetime.signal, snapshot: { ...snapshot, readOnly: true } };
  snapshot.trace[1].files = [{ kind: 'write', name: 'result.md' }, { kind: 'write', name: '/private/result.md' }];
  bodies[1].nodes = [{ textContent: 'docs/result.md', matches: s => s === 'code.chat-code-inline', closest: () => false }];
  assert.deepEqual(collectHistory(scope).items, []); // Ordinary chat rows are outside this host.
  for (const row of rendered.values()) row.parentNode = history;
  assert.deepEqual(collectHistory(scope).items.map(i => [i.kind, i.value]), [['file', 'result.md'], ['path', 'docs/result.md']]);
  assert.deepEqual(collectHistory({ ...scope, history: { ...history } }).items, []);
  assert.deepEqual(collect(scope).items, []);
  assert.deepEqual(finalAnswers(scope), []);
  lifetime.abort();
  assert.deepEqual(collectHistory(scope).items, []);
});

test('one row per exact target, newest visible source wins, with bounded work', () => {
  const view = fixture();
  const link = (href, name, hidden) => ({
    href, textContent: name, matches: selector => selector === 'a.chat-link', closest: () => hidden,
  });
  const url = 'https://docs.example/start';
  view.bodies[0].nodes = [link(url, 'Old')];
  view.bodies[1].nodes = [link(url, 'New'), link(url + '/hidden', 'Hidden', true), link(url + '?token=dummy', 'Secret')];
  const { items } = collect(view);
  assert.equal(items.length, 1);
  assert.equal(items[0].title, 'New');
  assert.equal(items[0].value, url);
  assert.equal(items[0].body, view.bodies[1]);
  view.bodies[1].nodes = Array.from({ length: 100 }, (_, i) => link(url + i, 'Example'));
  const limited = collect(view);
  assert.equal(limited.items.length, 60);
  assert.equal(limited.clipped, true);
});

test('completed native writes precede references without guessing paths from matching names', () => {
  const view = fixture();
  const [earlier, latest] = view.snapshot.trace;
  earlier.files = [{ name: 'older.md', kind: 'update' }];
  latest.files = [
    { name: 'output.html', kind: 'add' }, { name: 'output.html', kind: 'add' },
    { name: 'README', kind: 'write' }, { name: 'removed.js', kind: 'delete' },
    { name: '../report.pdf', kind: 'update' }, { name: '.env.local', kind: 'add' },
    { name: 'unsafe\u202e.txt', kind: 'write' }, { name: 'unknown', kind: 'maybe' },
  ];
  latest.steps = [
    { kind: 'generate', status: 'completed', detail: 'never mine this' },
    { kind: 'edit', status: 'completed', detail: 'possible-delete.txt' },
    { kind: 'command', status: 'completed', detail: 'touch other.txt' },
  ];
  view.bodies[1].nodes = [{
    textContent: 'docs/output.html', matches: selector => selector === 'code.chat-code-inline', closest: () => false,
  }];
  const rows = () => collect(view).items.map(({ kind, latest, value }) => [kind, latest, value]);
  assert.deepEqual(rows(), [
    ['file', true, 'output.html'], ['file', true, 'README'], ['image', true, ''],
    ['path', true, 'docs/output.html'], ['file', false, 'older.md'],
  ]);
  latest.status = 'inProgress';
  assert.deepEqual(rows(), [['file', false, 'older.md']]);
  view.checked.createdAt++;
  assert.deepEqual(rows(), []);
});

test('an image-only turn may use the visible prompt as a location but never as content', () => {
  const view = fixture();
  const turn = view.snapshot.trace.at(-1);
  delete turn.answerId;
  turn.steps = [{ kind: 'generate', status: 'completed' }];
  const body = { dataset: { source: 'Request' }, querySelectorAll() { throw new Error('read prompt'); } };
  assert.equal(collect(view).items.length, 0);
  view.rendered.set(turn.promptId, {
    isConnected: true, parentNode: { id: 'chat-history' }, matches: () => true, querySelector: () => body,
  });
  assert.deepEqual(collect(view).items.map(item => item.kind), ['image']);
  assert.deepEqual(finalAnswers(view), [view.bodies[0]]);
  turn.steps[0].status = 'failed';
  assert.equal(collect(view).items.length, 0);
});
