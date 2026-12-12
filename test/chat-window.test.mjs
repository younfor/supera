import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readingAnchor, restoreReadingAnchor, trimChatRows } from '../public/controls.mjs';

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

test('a new width restores the same message even if earlier replies reflow', () => {
  const scroll = { scrollTop: 163, getBoundingClientRect: () => ({ top: 44 }) };
  const row = (start, height) => ({ getBoundingClientRect() {
    const top = 44 + start - scroll.scrollTop;
    return { top, bottom: top + height, height };
  } });
  const before = new Map([['first', row(0, 108)], ['reading', row(113, 200)], ['end', row(330, 800)]]);
  const anchor = readingAnchor(scroll, before);
  assert.deepEqual(anchor, { id: 'reading', offset: 50, height: 200 });
  scroll.scrollTop = 870;
  const after = new Map([['first', row(0, 360)], ['reading', row(365, 440)], ['end', row(809, 800)]]);
  restoreReadingAnchor(scroll, after, anchor);
  assert.equal(scroll.scrollTop, 475);
  assert.equal(readingAnchor(scroll, after).id, 'reading');
  after.delete('reading');
  restoreReadingAnchor(scroll, after, anchor);
  assert.equal(scroll.scrollTop, 0);
});

test('chat anchors preserve whitespace above the first visible row and use few geometry reads', () => {
  const scroll = { scrollTop: 0, getBoundingClientRect: () => ({ top: 90 }) };
  let reads = 0;
  const messages = new Map(Array.from({ length: 128 }, (_, i) => [i, { getBoundingClientRect() {
    reads++;
    const top = (i - 64) * 82 + 102;
    return { top, bottom: top + 70, height: 70 };
  } }]));
  const anchor = readingAnchor(scroll, messages);
  assert.deepEqual(anchor, { id: 64, offset: -12, height: 70 });
  assert.ok(reads <= 9);
  restoreReadingAnchor(scroll, messages, anchor);
  assert.equal(scroll.scrollTop, 0);
  assert.equal(readingAnchor(scroll, new Map()), undefined);
});
