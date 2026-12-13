import test from 'node:test';
import assert from 'node:assert/strict';
import { collect, eligible, finalAnswers } from '../public/extensions/deliverables.mjs';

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
