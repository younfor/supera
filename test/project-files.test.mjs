import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { link, mkdir, mkdtemp, readFile, realpath, rename, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { projectFiles } from '../src/workspace/project-files.mjs';
import { workspaceExtensions } from '../src/workspace/workspace-extensions.mjs';

const execute = promisify(execFile);
async function fixture(t, nested = false) {
  const base = await realpath(await mkdtemp(join(tmpdir(), 'supera-tree-')));
  t.after(() => rm(base, { recursive: true, force: true }));
  const repo = join(base, 'repo');
  const cwd = nested ? join(repo, 'sub') : repo;
  await mkdir(cwd, { recursive: true });
  const git = (...args) => execute('git', ['-c', 'core.hooksPath=/dev/null', ...args], {
    cwd: repo, env: { PATH: process.env.PATH, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null' },
  });
  await git('init', '-q');
  const terminal = { address: 't1', cwd, labels: { 'supera.harness': 'codex' }, created_ms: 11 };
  const identity = { createdAt: 11, cwd, harness: 'codex', revision: '' };
  const signal = new AbortController().signal;
  const session = async () => terminal;
  const read = (item, params = {}, current = session) => projectFiles(terminal, { ...identity, item, ...params }, signal, current);
  const write = (name, text = 'text') => writeFile(join(cwd, name), text);
  const track = () => git('add', '-Af', '--', '.');
  return { base, repo, cwd, git, terminal, identity, signal, session, read, write, track };
}

test('browse one level of the session subtree and preview live text without mutating Git or running hooks', async t => {
  const { base, repo, cwd, git, write, track, read } = await fixture(t, true);
  await mkdir(join(cwd, 'src'));
  await write('../outside');
  await write('README.md');
  const path = 'src/-[foo] 中文.js';
  await write(path, 'index');
  await track();
  await write(path, '<code>新内容</code>\n');
  const marker = join(base, 'unexpected');
  await git('config', 'core.fsmonitor', 'touch ' + marker);
  const index = join(repo, '.git/index');
  const original = await readFile(index);
  const root = await read();
  assert.deepEqual(root.items.map(x => [x.name, x.directory]), [['src', true], ['README.md', false]]);
  assert.doesNotMatch(JSON.stringify(root), /新内容|outside|中文/);
  const folder = await read(root.items[0].id);
  assert.deepEqual(folder.items.map(x => x.name), ['-[foo] 中文.js']);
  assert.deepEqual(await read(folder.items[0].id), { text: '<code>新内容</code>\n' });
  assert.deepEqual(await readFile(index), original);
  await assert.rejects(stat(marker), { code: 'ENOENT' });
});

test('exclude hidden, ignored, untracked, sensitive, symlink, hard link and control paths from listings', async t => {
  const { cwd, write, track, read } = await fixture(t);
  await mkdir(join(cwd, 'private'));
  await write('.gitignore', 'ignored.txt\n');
  for (const path of ['.env', 'ignored.txt', 'private/source', 'password.txt', 'id_rsa', 'cert.p12',
    'config.json', 'secret.yaml', 'credentials.json', 'strange\nname', 'hard', 'allowed']) await write(path);
  await symlink('allowed', join(cwd, 'alias'));
  await link(join(cwd, 'hard'), join(cwd, 'copy'));
  await track();
  await write('extra');
  const { items } = await read();
  assert.deepEqual(items.map(x => x.name), ['allowed']);
  await write('.gitignore', 'allowed\n');
  await assert.rejects(read(items[0].id), { status: 409 });
});

test('reject client paths, forged IDs, wrong session generation and ownership changes before returning data', async t => {
  const { cwd, terminal, identity, signal, write, track, read, git } = await fixture(t);
  await write('code.js');
  await track();
  const { id } = (await read()).items[0];
  for (const item of ['code.js', '..', cwd, null, [], 'a'.repeat(10000), id.slice(0, -1) + '!']) {
    await assert.rejects(read(item), { status: 409 });
  }
  const tampered = id.slice(0, 44) + Buffer.from(JSON.stringify([false, '../../etc/hosts'])).toString('base64url');
  await assert.rejects(read(tampered), { status: 409 });
  await assert.rejects(read(undefined, { path: 'code.js' }), { status: 400 });
  for (const change of [{ revision: 'v2' }, { cwd: '/' }, { createdAt: 100 }, { harness: 'claude' }]) {
    await assert.rejects(read(id, change), { status: 409 });
  }
  const next = async () => ({ ...terminal, address: 't2' });
  const temporary = async () => ({ ...terminal, labels: { ...terminal.labels, 'supera.temporary': '1' } });
  await assert.rejects(projectFiles(await temporary(), identity, signal, temporary), { status: 403 });
  await assert.rejects(read(id, {}, temporary), { status: 403 });
  await assert.rejects(projectFiles(await next(), { ...identity, item: id }, signal, next), { status: 409 });
  await assert.rejects(read(id, {}, next), { status: 409 });
  await assert.rejects(read(id, {}, async () => ({ ...terminal, created_ms: 14 })), { status: 409 });
  await git('rm', '--cached', '-f', '--', 'code.js');
  await assert.rejects(read(id), { status: 409 });
});

test('replace tracked contents with links or a named pipe after listing and never follow or block', async t => {
  const { cwd, write, track, read } = await fixture(t);
  await mkdir(join(cwd, 'src'));
  await write('src/module');
  await track();
  const folder = (await read()).items[0];
  const file = (await read(folder.id)).items[0];
  const path = join(cwd, 'src', 'module');
  await rm(path);
  await execute('mkfifo', [path]);
  await assert.rejects(read(file.id), { status: 409 });
  await rm(path);
  await write('../other');
  await symlink('../../other', path);
  await assert.rejects(read(file.id), { status: 409 });
  await rm(path);
  await link(join(cwd, '../other'), path);
  await assert.rejects(read(file.id), { status: 409 });
  await rename(join(cwd, 'src'), join(cwd, '../moved'));
  await symlink('../moved', join(cwd, 'src'));
  await assert.rejects(read(folder.id), { status: 409 });
  await assert.rejects(read(file.id), { status: 409 });
  assert.equal((await read()).items.length, 0);
});

test('preview rejects binary, malformed, secret-looking and oversized contents', async t => {
  const { write, track, read } = await fixture(t);
  await write('a');
  await track();
  const { id } = (await read()).items[0];
  for (const data of ['a\0b', Buffer.from([255]), '-----BEGIN RSA PRIVATE KEY-----', 'password = "example"', 'url://name:pass@example.test']) {
    await write('a', data);
    await assert.rejects(read(id), { status: 409 });
  }
  for (const data of ['\n'.repeat(3001), Buffer.alloc(128 * 1024 + 1, 65)]) {
    await write('a', data);
    await assert.rejects(read(id), { status: 413 });
  }
  await write('a', '');
  assert.deepEqual(await read(id), { text: '' });
});

test('oversized folders are bounded even when all names are tracked', async t => {
  const { write, track, read } = await fixture(t);
  for (let i = 0; i < 510; i += 30) await Promise.all(Array.from({ length: 30 }, (_, j) => write('file' + (i + j))));
  await track();
  await assert.rejects(read(), { status: 413 });
});

test('workspace extension is opt-in and disabling it cancels outstanding work', async t => {
  const { base, identity, session, signal } = await fixture(t);
  const workspace = await workspaceExtensions(base);
  assert.equal(workspace.preferences()['project-files'], false);
  const invoke = target => workspace.invoke('project-files', target, identity, signal);
  await assert.rejects(invoke(assert.fail), { status: 403 });
  await workspace.configure('project-files', true);
  assert.deepEqual(await invoke(session), { items: [] });
  const wait = Promise.withResolvers();
  const pending = invoke(() => wait.promise);
  await workspace.configure('project-files', false);
  wait.resolve(await session());
  await assert.rejects(pending, { name: 'AbortError' });
});
