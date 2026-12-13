import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fillTemplate, parseTemplate, readTemplateFile } from '../public/extensions/native-templates.mjs';

test('native Markdown templates discard all launch metadata and never read a command as a field', async () => {
  const file = new File([
    '\ufeff---\r\nname: reviewer\r\ndescription: {{skip me}}\r\ncommand: unused\r\nmodel: hidden\r\n---\r\nReview {{Scope}}.',
  ], 'Reviewer.md', { type: 'text/markdown' });
  assert.deepEqual(await readTemplateFile(file), { body: 'Review {{Scope}}.', fields: ['Scope'] });
  assert.deepEqual(parseTemplate('Review changes.', true), { body: 'Review changes.\n\n{{Task}}', fields: ['Task'] });
  assert.deepEqual(parseTemplate('审阅改动。'), { body: '审阅改动。\n\n{{任务}}', fields: ['任务'] });
});

test('fields are unique and substituted literally once with no expression evaluation', () => {
  const template = parseTemplate('检查{{范围}}，解释 {{ 范围 }}。Expected {{Result}}.');
  assert.deepEqual(template.fields, ['范围', 'Result']);
  const values = new Map([['范围', ' {{Result}} $& '], ['Result', '']]);
  assert.equal(fillTemplate(template, values).complete, false);
  values.set('Result', 'a < b');
  assert.deepEqual(fillTemplate(template, values), {
    text: '检查{{Result}} $&，解释 {{Result}} $&。Expected a < b.', complete: true,
  });
  for (const invalid of ['   ', 'x\u202Ey', 'x'.repeat(501)]) {
    values.set('Result', invalid);
    assert.equal(fillTemplate(template, values).complete, false);
  }
});

test('unsupported bodies, invalid frontmatter, expressions and hidden instructions fail closed', () => {
  for (const input of [null, ' ', '---\nname: reviewer', '---\ncommand: x\n---', 'command: demo',
    'bash demo', '$(something)', '{{x.y}}', '{{x + 1}}', 'Review {{scope}', 'Review {{{x}}}',
    '<b>hidden</b>', 'A\u200bB', 'a\x1bb', '\ud800', 'password: hello', 'x'.repeat(8001),
    '🍊'.repeat(2001), Array.from({ length: 9 }, (_, i) => '{{field' + i + '}}').join(' ')]) {
    assert.equal(parseTemplate(input), undefined, String(input).slice(0, 50));
  }
});

test('only small user-selected Markdown files are read; reject unknown encodings', async () => {
  let reads = 0;
  const file = { name: 'task.md', type: 'text/markdown', size: 8, arrayBuffer() { reads++; return new ArrayBuffer(8); } };
  for (const patch of [{ name: 'task.txt' }, { name: '../task.md' }, { name: '.hidden.md' },
    { name: 'config.md' }, { type: 'text/html' }, { size: 8001 }, { webkitRelativePath: 'folder/task.md' }]) {
    assert.equal(await readTemplateFile({ ...file, ...patch }), undefined);
  }
  assert.equal(reads, 0);
  await assert.rejects(readTemplateFile(new File([Uint8Array.of(0xff)], 'task.md')), TypeError);
});
