import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { nativeFixture } from './native-fixture.mjs';

// Uses real terminal labels and the HTTP layer. The fixture isolates all
// paths and replaces the Codex executable with an idle PTY running cat.
await nativeFixture(async ({ request, cwd }) => {
  const configure = (id, enabled) => request('settings/extensions/' + id, { enabled }, { method: 'PATCH' });
  const create = async (title, fields = {}) => (await request('sessions', {
    harness: 'codex', cwd, title, category: '待整理', ...fields,
  })).session;
  const other = join(cwd, 'other');
  await mkdir(other);
  await configure('temporary', true);
  const anchor = await create('SuperA 登录回归', { category: '客户端' });
  const sibling = await create('SuperA 登录界面');
  const outside = await create('SuperA 登录界面', { cwd: other });
  const scratch = await create('SuperA 登录界面', { temporary: true });
  const endpoint = 'sessions/' + anchor.id + '/extensions/related';
  const preview = { action: 'preview', title: anchor.title, category: anchor.category,
    createdAt: anchor.createdAt, cwd: anchor.cwd, harness: anchor.harness };
  await request(endpoint, preview, { status: 403 });
  await configure('related', true);
  const { rows } = await request(endpoint, preview);
  assert.deepEqual(rows.map(item => item.id), [sibling.id]);
  assert.ok(rows[0].suggested);
  const { id, proof, expires } = rows[0];
  const move = { action: 'apply', id, proof, expires };
  await request(endpoint, { ...move, id: outside.id }, { status: 409 });
  await configure('related', false);
  await request(endpoint, move, { status: 403 });
  await configure('related', true);
  assert.ok((await request(endpoint, move)).applied);
  await request(endpoint, move, { status: 409 });
  const { sessions } = await request('sessions');
  const current = item => sessions.find(s => s.id === item.id);
  for (const item of [anchor, sibling, outside, scratch]) {
    assert.equal(current(item).createdAt, item.createdAt);
    assert.equal(current(item).title, item.title);
    assert.equal(current(item).state, item.state);
  }
  assert.equal(current(sibling).category, anchor.category);
  assert.equal(current(outside).category, outside.category);
  assert.ok(current(scratch).temporary && !current(scratch).category);
  console.log('Verified native grouping, isolated folders, temporary chats and stale selections.');
}, { stubCodex: true });
