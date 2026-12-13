import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { draftKeyFor } from '../public/inbox.mjs';
import { recipientKey, recoverRecipient } from '../public/extensions/drafts.mjs';

const target = { id: 't3', title: 'A', cwd: '/demo/app', harness: 'codex', createdAt: 1024 };

test('a directed draft stores just a fingerprint and resolves the current title', async () => {
  const key = await recipientKey(target);
  assert.equal(key, 'main:' + createHash('sha256').update(draftKeyFor(target)).digest('hex'));
  const renamed = { ...target, title: '新标题', category: 'B', updatedAt: 2048 };
  assert.equal(await recipientKey(renamed), key);
  assert.equal(await recoverRecipient(key, () => [{ ...target, id: 't2' }, renamed]), renamed);
  assert.equal(await recipientKey(null), 'main');
  assert.equal(await recoverRecipient('main', assert.fail), null);
});

test('missing, replaced and ambiguous recipients remain blocked instead of dropping the pin', async () => {
  const key = await recipientKey(target);
  for (const change of [{ id: 't2' }, { cwd: '/demo/other' }, { harness: 'claude' },
    { createdAt: 1025 }, { revision: 'handoff' }]) {
    assert.deepEqual(await recoverRecipient(key, () => [{ ...target, ...change }]), { stale: true });
  }
  for (const list of [[], [target, target]]) {
    assert.deepEqual(await recoverRecipient(key, () => list), { stale: true });
  }
  for (const invalid of ['main:stale', 'main:', 'main:0123']) {
    assert.deepEqual(await recoverRecipient(invalid, assert.fail), { stale: true });
  }
  assert.equal(await recipientKey({ ...target, stale: true }), 'main:stale');
  assert.equal(await recipientKey({ ...target, createdAt: undefined }), 'main:stale');
});

test('a refresh during matching cannot replace the native session behind a draft', async () => {
  const key = await recipientKey(target);
  const active = { ...target };
  const resolving = recoverRecipient(key, () => [active]);
  active.revision = 'new thread';
  assert.deepEqual(await resolving, { stale: true });
});

test('digest failures keep a stale marker without leaking session metadata', async t => {
  const key = await recipientKey(target);
  t.mock.method(crypto.subtle, 'digest', async () => { throw new Error('unavailable'); });
  assert.equal(await recipientKey(target), 'main:stale');
  assert.deepEqual(await recoverRecipient(key, () => [target]), { stale: true });
});
