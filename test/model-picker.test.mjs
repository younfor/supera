import assert from 'node:assert/strict';
import { test } from 'node:test';
import { matchingModels } from '../public/controls.mjs';

const catalog = [
  { id: 'lab/luna-large', label: 'Luna Large' },
  { id: 'lab/luna', label: 'Luna' },
  { id: 'other/luna', label: 'Luna' },
  { id: 'gpt-5.4-mini', label: 'GPT 5.4 Mini' },
  { id: 'gpt-5.4', label: 'GPT 5.4' },
];

test('quick selection pins current, favorite and recent IDs once, ignoring stale history', () => {
  const priority = ['other/luna', 'missing', 'gpt-5.4-mini', 'other/luna', 'lab/luna'];
  const result = matchingModels(catalog, '', priority);
  assert.deepEqual(result, [catalog[2], catalog[3], catalog[1], catalog[0], catalog[4]]);
  assert.equal(catalog[0].id, 'lab/luna-large');
  assert.deepEqual(matchingModels([], '', priority), []);
});

test('search keeps native order and checks both displayed names and exact model IDs', () => {
  assert.deepEqual(matchingModels(catalog, ' Luna ', ['other/luna']), catalog.slice(0, 3));
  assert.deepEqual(matchingModels(catalog, '54 GPT-Mini'), [catalog[3]]);
  assert.deepEqual(matchingModels(catalog, 'other lu'), [catalog[2]]);
  assert.deepEqual(matchingModels(catalog, 'unknown'), []);
  assert.deepEqual(matchingModels(catalog, ' lab/luna '), [catalog[1], catalog[0]]);
  assert.deepEqual(matchingModels(catalog, 'gpt-5.4'), [catalog[4], catalog[3]]);
});
