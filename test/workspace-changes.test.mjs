import assert from 'node:assert/strict';
import { test } from 'node:test';
import { promisify } from 'node:util';
import { execFile } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { mkdtemp, mkdir, realpath, rm, writeFile, readFile, stat, symlink } from 'node:fs/promises';
import { readChanges, reviewChanges } from '../src/workspace/workspace-changes.mjs';
import { workspaceExtensions } from '../src/workspace/workspace-extensions.mjs';
import { patchLines, visibleFiles } from '../public/extensions/changes.mjs';

const execute = promisify(execFile);
async function fixture(t) {
  const base = await realpath(await mkdtemp(join(tmpdir(), 'supera-review-')));
  t.after(() => rm(base, { recursive: true, force: true }));
  const cwd = join(base, 'repo');
  await mkdir(cwd);
  const git = async (...args) => execute('git', [
    '-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.com', '-c', 'commit.gpgSign=false',
    '-c', 'core.hooksPath=/dev/null', ...args,
  ], { cwd, env: { PATH: process.env.PATH, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null' } });
  await git('init', '-q');
  const write = (path, content) => writeFile(join(cwd, path), content);
  const commit = async () => {
    await git('add', '--all');
    await git('commit', '-qm', 'sample');
  };
  return { cwd, base, git, write, commit };
}

test('working and staged patches stay separate, literal filenames and subdirectory scope are preserved', async t => {
  const { cwd, write, commit, git } = await fixture(t);
  const dir = join(cwd, 'src');
  await mkdir(dir);
  const path = 'src/-[foo] 中文.js';
  await write(path, 'old\n');
  await write('outside', 'before\n');
  await commit();
  assert.deepEqual((await readChanges(dir)).files, []);
  await write(path, 'staged\n');
  await git('add', '--', path);
  await write(path, 'pending\n');
  await write('outside', 'private\n');
  await write('src/notes', 'do not expose this text');
  const index = join(cwd, '.git/index');
  const before = await readFile(index);
  const result = await readChanges(dir);
  assert.equal(result.directory, 'src');
  assert.deepEqual(result.files.map(f => [f.name, f.group]), [
    ['-[foo] 中文.js', 'staged'], ['-[foo] 中文.js', 'working'], ['notes', 'untracked'],
  ]);
  assert.doesNotMatch(JSON.stringify(result), /private|do not expose|outside/);
  const [staged, working, untracked] = result.files;
  const cached = await readChanges(dir, staged.id);
  const work = await readChanges(dir, working.id);
  assert.match(cached.patch, /-old\n\+staged/);
  assert.match(work.patch, /-staged\n\+pending/);
  assert.doesNotMatch(work.patch, /private/);
  await assert.rejects(readChanges(dir, untracked.id), /已跟踪/);
  await assert.rejects(readChanges(dir, '../outside'), { status: 400 });
  assert.deepEqual(await readFile(index), before);
  await write(path, 'staged\n');
  await assert.rejects(readChanges(dir, working.id), /刷新/);
});

test('binary, oversized, moved and unsupported files fail without dumping raw data', async t => {
  const { cwd, base, write, commit, git } = await fixture(t);
  await write('binary', Buffer.from([0, 1, 2, 3]));
  await write('long', 'a\n');
  await write('before', 'first\n');
  await commit();
  await write('binary', Buffer.from([0, 4, 5, 6]));
  await write('long', 'z'.repeat(275000));
  await git('mv', 'before', 'after');
  const entries = (await readChanges(cwd)).files;
  const file = name => entries.find(f => f.name === name);
  assert.equal(file('before').state, 'D');
  assert.equal(file('after').state, 'A');
  assert.deepEqual(await readChanges(cwd, file('binary').id), { binary: true });
  await assert.rejects(readChanges(cwd, file('long').id), { status: 413 });
  const link = join(base, 'alias');
  await symlink(cwd, link);
  await assert.rejects(readChanges(link), /目录已变化/);
  await assert.rejects(readChanges(base), /Git 仓库/);
});

test('merge conflicts appear only once and cannot be read as a normal staged or working patch', async t => {
  const { cwd, write, git, commit } = await fixture(t);
  await write('both', 'start\n');
  await commit();
  await git('checkout', '-qb', 'other');
  await write('both', 'incoming\n');
  await commit();
  await git('checkout', '-q', '-');
  await write('both', 'current\n');
  await commit();
  await assert.rejects(git('merge', '--no-edit', 'other'), { code: 1 });
  const { files } = await readChanges(cwd);
  assert.deepEqual(files.map(f => [f.name, f.group]), [['both', 'conflict']]);
  await assert.rejects(readChanges(cwd, files[0].id), { status: 409 });
});

test('repository external commands are not run by the viewer', async t => {
  const { cwd, base, write, git, commit } = await fixture(t);
  await write('test', 'first');
  await commit();
  const marker = join(base, 'unexpected');
  await git('config', 'core.fsmonitor', 'touch ' + marker);
  await git('config', 'diff.external', 'touch ' + marker);
  await write('test', 'second');
  const item = (await readChanges(cwd)).files.find(f => f.name === 'test');
  assert.match((await readChanges(cwd, item.id)).patch, /second/);
  await git('config', 'filter.check.clean', 'touch ' + marker);
  await write('.gitattributes', 'test filter=check');
  await assert.rejects(readChanges(cwd), /过滤器/);
  await assert.rejects(stat(marker), { code: 'ENOENT' });
});

test('workspace opt-in persists, disable cancels pending requests and rejects stale tabs', async t => {
  const { base, cwd } = await fixture(t);
  const init = await workspaceExtensions(base);
  const signal = new AbortController().signal;
  assert.equal(init.preferences().changes, false);
  await assert.rejects(init.invoke('changes', assert.fail, {}, signal), { status: 403 });
  await assert.rejects(init.configure('other', true), { status: 404 });
  await assert.rejects(init.configure('changes', 'true'), { status: 400 });
  await init.configure('changes', true);
  const next = await workspaceExtensions(base);
  assert.equal(next.preferences().changes, true);
  const terminal = { cwd, labels: { 'supera.harness': 'codex' }, created_ms: 120 };
  const body = { cwd, harness: 'codex', createdAt: 120, revision: '' };
  const invoke = data => next.invoke('changes', async () => terminal, data, signal);
  await assert.rejects(invoke({ ...body, cwd: base }), { status: 409 });
  const data = await invoke(body);
  assert.equal(data.directory, 'repo');
  const wait = Promise.withResolvers();
  const pending = next.invoke('changes', () => wait.promise, {}, signal);
  await next.configure('changes', false);
  wait.resolve({ cwd });
  await assert.rejects(pending, { name: 'AbortError' });
  await assert.rejects(next.invoke('changes', assert.fail, {}, signal), { status: 403 });
  assert.equal((await workspaceExtensions(base)).preferences().changes, false);
});

test('path filtering keeps duplicate filenames and staged versions separate in navigation order', () => {
  const files = [
    { name: 'src/Café.js', group: 'staged' }, { name: 'src/Café.js', group: 'working' },
    { name: 'other/Café.js', group: 'working' }, { name: 'notes', group: 'untracked' },
  ];
  assert.deepEqual(visibleFiles(files, '  cafe\u0301.js '), [files[1], files[2], files[0]]);
  assert.deepEqual(visibleFiles(files, 'src/'), [files[1], files[0]]);
  assert.deepEqual(visibleFiles(files, '['), []);
  assert.deepEqual(visibleFiles(files, ''), [files[1], files[2], files[0], files[3]]);
});

test('refresh binds the preview to the exact live session, working folder and index side', async t => {
  const { cwd, git, write, commit } = await fixture(t);
  const terminal = { cwd, labels: { 'supera.harness': 'codex' }, created_ms: 12, link: { info: { stamp: 'v2' } } };
  const identity = { cwd, createdAt: 12, harness: 'codex', revision: 'v2' };
  const inspect = body => reviewChanges(terminal, { ...identity, ...body });
  await write('example', 'original\n');
  await commit();
  await write('example', 'staged\n');
  await git('add', 'example');
  await write('example', 'later\n');
  const [staged, working] = (await inspect()).files;
  for (const change of [{ revision: '' }, { createdAt: 11 }, { harness: 'claude' }, { cwd: '/' }]) {
    await assert.rejects(inspect({ ...change, file: working.id }), { status: 409 });
    await assert.rejects(inspect({ ...change, resume: working.id }), { status: 409 });
  }
  await assert.rejects(inspect({ resume: 'example' }), { status: 400 });
  await assert.rejects(inspect({ file: staged.id, resume: working.id }), { status: 400 });
  await write('example', 'newest\n');
  assert.match((await inspect({ resume: working.id })).preview.patch, /-staged\n\+newest/);
  assert.match((await inspect({ resume: staged.id })).preview.patch, /-original\n\+staged/);
  await write('example', 'staged\n');
  const updated = await inspect({ resume: working.id });
  assert.equal(updated.preview, undefined);
  assert.deepEqual(updated.files, [staged]);
});

test('patch gutter advances independent line counters across hunks and ignores header signs', () => {
  const view = patchLines('--- a/foo\n+++ b/foo\n@@ -4,2 +4,2 @@\n-before\n+after\n retained\n@@ -12,0 +13 @@\n+tail\n');
  assert.equal(view.additions, 2);
  assert.equal(view.removals, 1);
  assert.deepEqual(view.rows.filter(r => r.kind !== 'hunk').map(r => [r.oldLine, r.newLine]), [
    [4, null], [null, 4], [5, 5], [null, 13],
  ]);
});
