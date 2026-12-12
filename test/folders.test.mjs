import { test } from 'node:test';
import assert from 'node:assert/strict';
import { splitFolder, matchFolders } from '../public/extensions/folders.mjs';

test('workspace path completion keeps a stable parent while typing', () => {
  for (const [path, parent, query] of [['/Users/a/nfff','/Users/a','nfff'],['~/Foo/', '~/Foo',''],['/', '/', ''],['doc', '/home/a','doc'], ['proj/中文','/home/a/proj','中文']]) {
    assert.deepEqual(splitFolder(path, '/home/a'), { parent, query });
  }
});

test('folder ranking favors exact matches then prefix, substring and abbreviation', () => {
  const entries = ['MyNewFolderForFun', 'newFolderForFun', 'Nfff2', 'Nfff', 'aNfff', '小说文档', 'Café'].map(name=>({name}));
  const names = q => matchFolders(entries,q).map(e=>e.name);
  assert.deepEqual(names('nfff'), ['Nfff','Nfff2','aNfff','newFolderForFun','MyNewFolderForFun']);
  assert.deepEqual(names('小文'), ['小说文档']);
  assert.deepEqual(names('cafe'), ['Café']);
  assert.deepEqual(names('<.*>'), []);
  assert.equal(matchFolders(entries,''), entries);
});
