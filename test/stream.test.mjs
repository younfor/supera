import test from 'node:test';
import assert from 'node:assert/strict';
import { marked } from 'marked';
import { streamPrefix } from '../public/workspace.mjs';

function plan(text, previous) {
  return streamPrefix(previous, marked.lexer(text, { gfm: true, breaks: true }));
}

test('incremental markdown preserves completed blocks but respects retroactive GFM changes', () => {
  const text = '## Heading\n\nFirst paragraph\n\nIncomplete';
  const initial = plan(text);
  const next = plan(text + '…', initial);
  assert.equal(next.keep, initial.blocks.length - 1);
  assert.equal(plan(text + '\n---\n', initial).keep, next.keep);
  assert.equal(plan('Replaced from native history', initial).keep, 0);
  const reference = '[docs][ref]\n\nFirst paragraph\n\n';
  const before = plan(reference);
  const after = plan(reference + '[ref]: https://example.org', before);
  assert.equal(after.keep, 0);
  assert.equal(plan(reference, after).keep, 0);
  assert.equal(plan('## Heading', initial).keep, 1);
});

test('append-only table plans preserve completed rows and reparse the last unfinished line', () => {
  const table = '| A | B |\n|---|---|\n|one|two|\n|three|';
  const before = plan(table);
  assert.equal(plan(table + 'four|', before).tableRows, 1);
  assert.equal(plan(table + '\n|five|six|', before).tableRows, 2);
  assert.equal(plan(table + '\n\nAfter', plan(table + '\n')).tableRows, 2);
  assert.equal(plan(table.replace('one', 'changed'), before).tableRows, 0);
  assert.equal(plan(table.replace('---|', '--:|'), before).tableRows, 0);
  assert.equal(plan(table + '\n\n[ref]: https://example.com', before).tableRows, 0);
});

test('streamed lists retain only equivalent items, including nested and checked items', () => {
  const text = '## Results\n\n- [x] done\n  - nested\n- [ ] run';
  const before = plan(text);
  assert.equal(plan(text + 'ning', before).listItems, 1);
  assert.equal(plan(text + '\n- more', before).listItems, 2);
  assert.equal(plan(text.replace('nested', 'edited'), before).listItems, 0);
  assert.equal(plan(text.replace('[x]', '[ ]'), before).listItems, 0);
  assert.equal(plan(text + '\n\n- loose', before).listItems, 0);
  assert.equal(plan(text + '\n\n[ref]: https://example.org', before).listItems, 0);
  const numbered = plan('3. one\n4. two');
  assert.equal(plan('3. one\n4. two\n5. three', numbered).listItems, 2);
  assert.equal(plan('1. one\n2. two', numbered).listItems, 0);
  assert.equal(plan('- one\n- two', numbered).listItems, 0);
});
