import test from 'node:test';
import assert from 'node:assert/strict';
import { bootPlan, chatImpact } from '../public/extensions.mjs';
import { uncertainWrites } from '../public/extensions/delivery-review.mjs';
import { draftRecipient, sameRecipient } from '../public/inbox.mjs';
import { translateLabel } from '../public/i18n.mjs';

test('a recovered draft identifies a native recipient without keeping any credentials or transcript', () => {
  const original = { id: 't2', harness: 'codex', cwd: '/work', revision: '1', createdAt: 124,
    title: 'Read', category: 'Book', token: 'omit', transcript: ['omit'] };
  const binding = draftRecipient(original);
  assert.equal('token' in binding || 'transcript' in binding, false);
  assert.equal(sameRecipient(null, undefined), true);
  assert.equal(sameRecipient(binding, null), false);
  assert.equal(sameRecipient(null, original), false);
  assert.equal(sameRecipient(binding, { ...original, title: 'Renamed' }), true);
  for (const change of [{ id: 't3' }, { harness: 'claude' }, { revision: '2' }, { cwd: '/new' }, { createdAt: 125 }]) {
    assert.equal(sameRecipient(binding, { ...original, ...change }), false);
  }
  original.createdAt++;
  assert.equal(sameRecipient(binding, original), false);
});

test('an ambiguous send matches its destination or automatic routing, never an unrelated direct follow-up', () => {
  const pending = uncertainWrites();
  const target = { id: 't1', title: 'Contracts' };
  pending.remember('  check invoice ', target);
  const intent = pending.match('check invoice', target);
  assert.equal(intent.title, target.title);
  assert.equal(pending.match('check invoice', null), intent);
  assert.equal(pending.match('check invoice', { id: 't2' }), undefined);
  assert.equal(pending.match('different', target), undefined);
  pending.checked(intent);
  assert.equal(pending.match('check invoice', target), undefined);
  pending.remember('new topic', { title: 'New' });
  assert.ok(pending.match('new topic', target));
  pending.clear();
  assert.equal(pending.match('new topic'), undefined);
});

test('only matching attachments are guarded and old entries are evicted', () => {
  const pending = uncertainWrites();
  const image = { data: 'image-data' };
  pending.remember('', null, [image]);
  assert.equal(pending.match('', null), undefined);
  assert.equal(pending.match('', null, [{ ...image }]), undefined);
  const match = pending.match('', null, [image]);
  assert.ok(match);
  assert.ok(!JSON.stringify(match).includes(image.data));
  for (let i = 0; i < 12; i++) pending.remember(String(i));
  assert.equal(pending.match('', null, [image]), undefined);
  pending.checked(match);
  assert.ok(pending.match('11'));
});

test('the page-local resend check can be disabled, and has a translated impact label', async () => {
  const { entry } = bootPlan(() => null).find(({ entry }) => entry.id === 'delivery-review');
  assert.equal(entry.defaultOn, true);
  assert.ok(!entry.workspace);
  assert.equal((await entry.load()).apiVersion, entry.apiVersion);
  for (const text of [entry.title, entry.note, ...chatImpact[entry.id], '目标会话', '上一条可能已经送达',
    '请先检查目标会话。核对后，原文仍留在输入框里。', '已核对', '返回查看']) {
    assert.doesNotMatch(translateLabel(text), /\p{Script=Han}/u);
  }
});
