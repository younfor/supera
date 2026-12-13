import assert from 'node:assert/strict';
import { test } from 'node:test';
import { matchWorkspace } from '../src/routing/workspace-match.mjs';

const inventory = (...paths) => paths.map((cwd, i) => Object.freeze({ id: 't' + i, cwd, title: '登录问题' }));
const sessions = Object.freeze(inventory('/work/supera', '/home/demo/Fjord', '/work/青舟', '/work/my-app'));
const match = (name, ...paths) => ({ name, paths });

test('project names are case-insensitive, bounded and independent of titles', () => {
  for (const text of ['帮我看看 SuperA 的登录问题', '修复supera的报错', '帮我看看 SuperA', 'Review SuperA.']) {
    assert.deepEqual(matchWorkspace(text, sessions), match('supera', '/work/supera'), text);
  }
  assert.deepEqual(matchWorkspace('open my-app', sessions), match('my-app', '/work/my-app'));
  assert.deepEqual(matchWorkspace('回到 fjord 项目', sessions), match('Fjord', '/home/demo/Fjord'));
  for (const text of ['修复 SuperApp', '检查 old-SuperA', 'review SuperA.js', '检查 my-app-v2', '检查登录问题']) {
    assert.equal(matchWorkspace(text, sessions), null, text);
  }
});

test('recognizes Chinese project names with or without spaces and preserves original path spelling', () => {
  for (const text of ['青舟项目发布', '打开青舟', '在青舟里改一下', '帮我看看「青舟」的登录问题', '帮我升级青舟登录']) {
    assert.deepEqual(matchWorkspace(text, sessions), match('青舟', '/work/青舟'), text);
  }
  assert.equal(matchWorkspace('检查小青舟商城的登录问题', sessions), null);
  const cwd = '/Users/demo/开发/Cafe\u0301';
  assert.deepEqual(matchWorkspace('检查 Café 项目', inventory(cwd)), match('Cafe\u0301', cwd));
});

test('deduplicates in caller order without guessing between identically named workspaces', () => {
  const local = '/Users/demo/My Projects/SuperA', old = '/opt/archive/supera', copy = '/work/archive/supera';
  const options = inventory(old, local, old, copy, local);
  assert.deepEqual(matchWorkspace('继续 SuperA 项目', options), match('supera', old, local, copy));
  assert.deepEqual(matchWorkspace('进入 archive/supera', options), match('supera', old, copy));
  assert.deepEqual(matchWorkspace('在 /work/archive/supera/ 里修复登录', options), match('supera', copy));
  assert.deepEqual(matchWorkspace('打开 ~/My Projects/SuperA', options), match('SuperA', local));
  assert.deepEqual(matchWorkspace('检查 /Users/demo/My Projects/SuperA', options), match('SuperA', local));
  assert.deepEqual(matchWorkspace('进入 /work/青舟', sessions), match('青舟', '/work/青舟'));
  assert.deepEqual(matchWorkspace('进入 ~/Fjord', sessions), match('Fjord', '/home/demo/Fjord'));
  assert.deepEqual(matchWorkspace('进入 ~/work/supera', inventory('/work/supera', '/Users/demo/work/supera')),
    match('supera', '/Users/demo/work/supera'));
  assert.equal(matchWorkspace('进入 ~/work/supera', sessions), null);
  for (const text of ['打开 /archive/supera', '检查 unknown/supera', '打开 ../supera', '检查 /work/supera/log.txt']) {
    assert.equal(matchWorkspace(text, options), null, text);
  }
});

test('common terms and home directories do not accidentally select an agent', () => {
  const words = ['app', 'web', 'test', 'home', 'user', '工作区', '测试', '登录', 'Codex', 'claude', '123', 'a', '你好', 'hello'];
  const choices = inventory(...words.map(word => '/work/' + word), '/Users/skyler', '/home/someone');
  for (const word of [...words, 'skyler', 'someone']) {
    assert.equal(matchWorkspace('检查 ' + word + ' 的登录问题', choices), null, word);
  }
  assert.deepEqual(matchWorkspace('进入 /work/app', choices), match('app', '/work/app'));
  assert.equal(matchWorkspace('青舟咖啡好喝吗', sessions), null);
  assert.equal(matchWorkspace('今天在 SuperA 喝咖啡', sessions), null);
});

test('declines mixed projects, negations, links, pasted logs and code', () => {
  for (const text of [
    '帮我看看 SuperA 和青舟的登录问题', 'compare SuperA vs Fjord', '先别动 SuperA 的登录', '别改 SuperA 代码',
    '打开 /work/supera，检查 Fjord 的分支', '在 /work/supera 和 /work/青舟 做测试',
    '检查 https://github.com/example/SuperA', '修改 www.example.com/supera', 'open user@supera.com',
    '检查 SuperA\n    at login.js:5', '检查 \x60\x60\x60js superA\x60\x60\x60', 'check(SuperA)',
    'const repo = "SuperA"', 'git clone /work/supera', '[INFO] SuperA login failed',
    '2026-12-12 WARN SuperA login timeout', '11:42:00 ERROR /work/supera', 'invalid content /work/supera:22:3',
    '检查 SuperA' + ' '.repeat(600),
  ]) assert.equal(matchWorkspace(text, sessions), null, text);
});

test('only absolute, clean inventory paths may become destinations', () => {
  const invalid = [null, {}, { cwd: 3 }, ...inventory('/', './supera', 'supera', '/a/../supera', '/b//supera',
    '/tmp/\n/supera', 'C:\\work\\supera', '/tmp/logs')];
  for (const [text, list] of [[null, sessions], ['检查 SuperA', null], ['检查 SuperA', invalid], ['', sessions]]) {
    assert.equal(matchWorkspace(text, list), null);
  }
});
