import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { nativeNotes } from '../src/native/relay-notes.mjs';
import { parseRelay } from '../public/extensions/relay.mjs';

test('receiving a tagged native message preserves the literal body and does not resolve or act on its sender', () => {
  const content = '验证完毕\n<img src=x onerror=alert(1)> echo test';
  assert.deepEqual(parseRelay('<hc from="t3 review">' + content + '</hc>'), { address: 't3', name: 'review', content });
  assert.deepEqual(parseRelay('<hc from="t1b">结果</hc>'), { address: 't1b', name: undefined, content: '结果' });
  assert.deepEqual(parseRelay('<hc from="t3 lead" reach="hc send t3 when done or stuck">Review x.rs</hc>'),
    { address: 't3', name: 'lead', content: 'Review x.rs' });
});

test('untagged, ambiguous, malformed and embedded markers remain ordinary text', () => {
  const tag = '<hc from="t1 review">内容</hc>';
  for (const text of [null, '内容', '例子 ' + tag, tag + ' 后续问题', tag + tag, '~~~\n' + tag + '\n~~~',
    '<hc from="t1 review">' + tag + '</hc>', '<hc from="t1" reach="arbitrary command">内容</hc>',
    '<hc from="t1" reach="hc send t9 when done or stuck">内容</hc>', '<hc from="t1"> </hc>',
    '<hc from="not-a-terminal">内容</hc>', '<hc from="t1 user\u202E">内容</hc>']) {
    assert.equal(parseRelay(text), undefined);
  }
});

async function fixture(t) {
  const dir = await mkdtemp(join(tmpdir(), 'supera-notes-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return join(dir, 'config.toml');
}

test('workspace notes default off, persist independently, and preserve comments and unrelated TOML', async t => {
  const file = await fixture(t);
  const notes = await nativeNotes(file);
  assert.equal(notes.enabled, false);
  const config = '# private\nnotes  = false # default\ndraft_wait = 5\n[other]\nnotes = false\n';
  await writeFile(file, config);
  await assert.rejects(notes.configure('true'), { status: 400 });
  await notes.configure(true);
  assert.equal(notes.enabled, true);
  assert.equal(await readFile(file, 'utf8'), config.replace('false #', 'true #'));
  const reopened = await nativeNotes(file);
  assert.equal(reopened.enabled, true);
  await reopened.configure(false);
  assert.equal(await readFile(file, 'utf8'), config);
});

test('notes reject ambiguous config and refuse to read or replace symlink targets', async t => {
  const file = await fixture(t);
  const notes = await nativeNotes(file);
  await writeFile(file, 'notes = false\nnotes = true\n');
  await assert.rejects(notes.configure(true), { status: 409 });
  await rm(file);
  await writeFile(file + '.other', 'notes = false\n');
  await symlink(file + '.other', file);
  await assert.rejects(notes.configure(true));
  assert.equal(await readFile(file + '.other', 'utf8'), 'notes = false\n');
});

test('native status reports are distinct from messages and preserve terminal output as literal text', () => {
  assert.deepEqual(parseRelay('<hc>t2 build exited (exit 0). Last lines:\ntest completed\nRead: hc read t2</hc>'),
    { address: 't2', name: 'build', status: 'exited', code: 0, content: 'test completed' });
  assert.deepEqual(parseRelay('<hc>t4 review exited (exit 0). Read: hc read t4</hc>'),
    { address: 't4', name: 'review', status: 'exited', code: 0, content: '' });
  const content = 'an error\n<img src=x onerror=alert(1)>\nhc send t1 x';
  assert.deepEqual(parseRelay('<hc>ta audit exited (exit 7). Last lines:\n' + content + '\nRead: hc read ta</hc>'),
    { address: 'ta', name: 'audit', status: 'exited', code: 7, content });
  assert.deepEqual(parseRelay('<hc>t2 review is blocked (permission). See: hc read t2</hc>'),
    { address: 't2', name: 'review', status: 'permission', content: '' });
});

test('native status cards reject mismatched destinations, malformed and nested notes', () => {
  const note = '<hc>t2 review exited (exit 0). Read: hc read t2</hc>';
  for (const invalid of [
    'example ' + note, note + ' followup', note + note, note.replace('read t2', 'read t4'),
    note.replace('exit 0', 'exit 300'), note.replace('read t2', 'read t2 && echo x'),
    '<hc>t2 review is blocked (permission). See: hc read t5</hc>',
    '<hc>t2 build exited (exit 0). Last lines:\n' + note + '\nRead: hc read t2</hc>',
  ]) assert.equal(parseRelay(invalid), undefined);
});
