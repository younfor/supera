import assert from 'node:assert/strict';
import test from 'node:test';
import { insertImages, withoutImages } from '../public/image-composer.mjs';

const file = { size: 45, type: 'image/png' };
const images = Array.from({ length: 4 }, () => ({ ...file }));
const markers = images.map((_, i) => '［图片 ' + (i + 1) + '］');
const draft = { value: '看🖼这里', images: [], start: 3, end: 3 };

test('all attachment entry points insert at the caret and preserve UTF-16 offsets', () => {
  for (const plain of ['', undefined]) {
    const { draft: inserted } = insertImages(draft, [file, file], plain, 100);
    assert.equal(inserted.value, '看🖼［图片 1］［图片 2］这里');
    assert.equal(inserted.start, inserted.end);
    assert.equal(inserted.value.slice(inserted.end), '这里');
    assert.deepEqual(withoutImages(inserted, inserted.images), draft);
  }
});

test('a paste over a selection frees the selected files before checking limits', () => {
  const before = { value: markers.join(''), images, start: 0, end: markers[0].length };
  const { draft: next } = insertImages(before, [file], '新', 100);
  assert.equal(next.value, '新［图片 4］［图片 1］［图片 2］［图片 3］');
  assert.equal(next.images.length, 4);
  assert.equal(next.images[0], images[1]);
  assert.ok(!next.images.includes(images[0]));
  for (const bad of [{ ...file, type: 'text/html' }, { ...file, size: 12000000 }]) {
    assert.equal(insertImages(before, [bad], '', 100).draft, undefined);
    assert.equal(before.value, markers.join(''));
    assert.equal(before.images.length, 4);
  }
});

test('removal keeps text, unrelated markers and selection around multiple images', () => {
  const before = { images, value: '［图片 9］a' + markers.join('') + 'b', start: 7, end: 31 };
  assert.deepEqual(withoutImages(before, [images[2], images[0]]), {
    value: '［图片 9］a［图片 1］［图片 2］b', start: 7, end: 19, images: [images[1], images[3]],
  });
});
