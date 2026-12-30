import assert from 'node:assert/strict';
import test from 'node:test';
import { cardSession } from '../public/skydive.mjs';

const original = { id: 't2', createdAt: 57, title: 'test' };
const sessions = [{ id: 't3', createdAt: 90, title: 'test' }, original];
const link = '#session=t2&createdAt=57';

test('card link matches exact identity regardless of titles and recency', () => {
  assert.equal(cardSession(link, sessions), original);
  assert.equal(cardSession('', sessions), undefined);
  assert.equal(cardSession('#unrelated', sessions), undefined);
});

test('unavailable, ambiguous or recycled targets cannot fall back to another task', () => {
  for (const hash of ['#session=t2', '#session=t2&createdAt=0', '#session=t2&createdAt=99',
    '#session=t1&createdAt=57', link + '&session=t3', link + '&send=yes']) {
    assert.equal(cardSession(hash, sessions), null);
  }
  for (const patch of [{ archived: true }, { temporary: true }, { createdAt: 90 }]) {
    assert.equal(cardSession(link, [{ ...original, ...patch }]), null);
  }
  assert.equal(cardSession(link, [original, original]), null);
});
