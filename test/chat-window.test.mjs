import assert from 'node:assert/strict';
import { test } from 'node:test';
import { trimChatRows } from '../public/controls.mjs';

const records = (...ids) => ids.map(id => ({ id }));

test('a rolling transcript removes only expired rows and preserves the first visible retained row', () => {
  for (const autoScroll of [0, 30, 60]) {
    const scroll = { scrollTop: 120, getBoundingClientRect: () => ({ top: 70 }) };
    const removed = [];
    let shift = 0;
    const rows = new Map([
      ['expired', { remove() { removed.push('expired'); shift = 60; scroll.scrollTop -= autoScroll; } }],
      ['above', { getBoundingClientRect: () => ({ top: 50, bottom: 68 }) }],
      ['reading', {
        getBoundingClientRect() {
          return { top: 210 - shift - scroll.scrollTop, bottom: 270 - shift - scroll.scrollTop };
        },
        remove() { assert.fail('detaching the reader clears selection and focus'); },
      }],
    ]);
    const restore = trimChatRows(rows, records('above', 'reading', 'new'), scroll);
    assert.deepEqual(removed, ['expired']);
    restore();
    assert.equal(scroll.scrollTop, 60);
    assert.equal(rows.get('reading').getBoundingClientRect().top, 90);
  }
});

test('appending or staying pinned needs no layout reads while trimming history', () => {
  let expired = false;
  const rows = new Map([['first', { remove: () => { expired = true; } }], ['second', {}]]);
  const scroll = { getBoundingClientRect() { assert.fail('append should not measure'); } };
  assert.equal(trimChatRows(rows, records('first', 'second', 'new'), scroll), undefined);
  assert.equal(expired, false);
  assert.equal(trimChatRows(rows, records('second', 'new'), null), undefined);
  assert.equal(expired, true);
});
