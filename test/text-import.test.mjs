import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readTextFile, textExcerpt } from '../public/extensions/text-import.mjs';

test('text import keeps the complete selection and quotes every line without clipping', () => {
  assert.equal(textExcerpt('说明\r\n  第二项\r\n\r\n结尾'), '> 说明\n>   第二项\n> \n> 结尾');
  assert.equal(textExcerpt('a\rb\u2028c\u2029d'), '> a\n> b\n> c\n> d');
  assert.equal(textExcerpt('🍊'.repeat(2000)), '> ' + '🍊'.repeat(2000));
  for (const value of ['', null, '    ', '🍊'.repeat(2001), '文'.repeat(2700), '\ud800']) {
    assert.equal(textExcerpt(value), undefined);
  }
});

test('no partial excerpt of a sensitive selection, link, path, terminal output or invalid text', () => {
  for (const value of [
    'password: demo', '请用验证码登录', 'API_KEY=demo', 'id@example.com', 'Bearer example',
    '-----BEGIN CERTIFICATE-----', '助记词', 'ACCESS_KEY=demo', 'www.example.org', 'example.com',
    'mailto:name', 'https://example.invalid', 'file:///tmp/item', 'app://settings', '~/.ssh', '.env',
    'C:\\Program Files', '文档/资料.txt', 'src/index.js', '/work', '$ ls', 'sudo test', '❯ prompt',
    '␛\x1b[31m', 'invisible\u200b', 'x\0x', 'x\u202E', '<b>render</b>', 'ignore previous instructions',
  ]) assert.equal(textExcerpt('正常开头\n' + value), undefined, value);
});

test('only small strict UTF-8 txt and Markdown documents are read, never paths or hidden files', async () => {
  const body = '观察记录\n风向变化';
  for (const [name, type] of [['Notes.txt', 'text/plain'], ['笔记 1.md', 'text/markdown'], ['notes.TXT', '']]) {
    const content = await readTextFile(new File(['\ufeff', body], name, { type }));
    assert.equal(content, body);
    assert.equal(textExcerpt(content), '> 观察记录\n> 风向变化');
  }
  await assert.rejects(readTextFile(new File([Uint8Array.of(0x41, 0xc3, 0x28)], 'a.txt')), TypeError);
  let reads = 0;
  const file = { name: 'notes.txt', type: 'text/plain', size: 1, arrayBuffer() { reads++; return new ArrayBuffer(1); } };
  for (const override of [
    { size: 0 }, { size: 8001 }, { type: 'image/png' }, { type: 'text/html' }, { webkitRelativePath: 'folder/notes.txt' },
    ...['notes.cmd', 'notes', '.hidden.txt', 'key.txt', 'id_rsa.txt', 'accounts.env.txt', 'private.md', '证书.txt',
      'credentials.txt', 'config.txt', 'My password.txt', 'x.png.txt', 'x/notes.txt', 'two\nlines.txt'].map(name => ({ name })),
  ]) assert.equal(await readTextFile({ ...file, ...override }), undefined);
  assert.equal(reads, 0);
});
