import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { mkdir, mkdtemp, readFile, realpath, rename, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { reviewWorktrees } from '../src/workspace/worktrees.mjs';

const execute = promisify(execFile);

async function fixture(t) {
  const base = await realpath(await mkdtemp(join(tmpdir(), 'supera-worktrees-')));
  t.after(() => rm(base, { recursive: true, force: true }));
  const root = join(base, 'Project');
  const cwd = join(root, 'src');
  await mkdir(cwd, { recursive: true });
  const git = (...args) => execute('git', ['-c', 'core.hooksPath=/dev/null', ...args], {
    cwd: root, env: { PATH: process.env.PATH, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null' },
  });
  await git('init', '-q', '-b', 'main');
  const terminal = { address: 't1', state: 'live', created_ms: 1000, cwd, labels: { 'supera.harness': 'codex' } };
  const target = { createdAt: 1000, cwd, harness: 'codex', revision: '' };
  const signal = new AbortController().signal;
  const read = (body = {}, next = terminal) => reviewWorktrees(terminal, { ...target, ...body }, signal, async () => next);
  // Synthetic Git metadata in this disposable repository only. No checkout,
  // branch changes, commits, worktree add/remove or user's Git configuration.
  async function linked(name, { locked, missing, detached } = {}) {
    const path = join(base, name);
    const admin = join(root, '.git/worktrees', name);
    await mkdir(admin, { recursive: true });
    await writeFile(join(admin, 'HEAD'), detached ? 'a'.repeat(40) + '\n' : 'ref: refs/heads/task/ui\n');
    await writeFile(join(admin, 'commondir'), '../..\n');
    await writeFile(join(admin, 'gitdir'), join(path, '.git') + '\n');
    if (locked) await writeFile(join(admin, 'locked'), 'Do not expose me\n');
    if (!missing) {
      await mkdir(path);
      await writeFile(join(path, '.git'), 'gitdir: ' + admin + '\n');
    }
    return { path, admin };
  }
  return { root, base, terminal, read, target, signal, linked, git };
}

test('worktrees: native porcelain, nested cwd, Unicode, locked, missing and detached', async t => {
  const { root, base, read, linked, git } = await fixture(t);
  const marker = join(base, 'unexpected');
  await git('config', 'core.fsmonitor', 'touch ' + marker);
  const { path } = await linked('QA 中文', { locked: true });
  const missing = await linked('old', { missing: true });
  const detached = await linked('snapshot', { detached: true });
  const { items } = await read();
  assert.equal(items.length, 4);
  const at = name => items.find(i => i.path === name);
  assert.equal(at(root).current, true);
  assert.equal(at(root).branch, 'main');
  assert.equal(at(path).branch, 'task/ui');
  assert.equal(at(path).locked, true);
  assert.equal(at(missing.path).unavailable, 'missing');
  assert.equal(at(missing.path).choice, undefined);
  assert.equal(at(detached.path).branch, '');
  assert.equal(at(detached.path).head, 'a'.repeat(40));
  assert.doesNotMatch(JSON.stringify(items), /Do not expose me/);
  assert.deepEqual(await read({ choice: at(path).choice }), { cwd: path });
  assert.deepEqual(await read({ choice: at(root).choice }), { cwd: root });
  await assert.rejects(stat(marker), { code: 'ENOENT' });
  assert.equal(await readFile(join(root, '.git/HEAD'), 'utf8'), 'ref: refs/heads/main\n');
  assert.equal(await readFile(join(missing.admin, 'HEAD'), 'utf8'), 'ref: refs/heads/task/ui\n');
});

test('worktrees: stale sessions and arbitrary paths are rejected before and after reads', async t => {
  const { terminal, read, target, signal } = await fixture(t);
  const { choice } = (await read()).items[0];
  for (const body of [{ path: '/tmp' }, { choice: '../' }, { choice: null }, { command: 'status' }]) {
    await assert.rejects(read(body), { status: 400 });
  }
  for (const body of [{ choice: 'z'.repeat(43) }, { cwd: '/' }, { harness: 'shell' }, { revision: 'a' }, { createdAt: 2 }]) {
    await assert.rejects(read(body), { status: 409 });
  }
  for (const change of [{ address: 't2' }, { created_ms: 33 }, { cwd: '/tmp' }, { state: 'finished' },
    { labels: { ...terminal.labels, 'supera.temporary': '1' } }, { link: { info: { stamp: 'after' } } }]) {
    await assert.rejects(read({ choice }, { ...terminal, ...change }), { status: 409 });
  }
  const other = { ...terminal, address: 't2' };
  await assert.rejects(reviewWorktrees(other, { ...target, choice }, signal, async () => other), { status: 409 });
  await assert.rejects(reviewWorktrees(terminal, target, AbortSignal.abort(), assert.fail), { name: 'AbortError' });
});

test('worktrees: stale branch, another repository or redirected directory cannot reuse a choice', async t => {
  const { read, linked, root } = await fixture(t);
  const { path, admin } = await linked('review');
  const entry = async () => (await read()).items.find(i => i.path === path);
  const { choice } = await entry();
  await writeFile(join(admin, 'HEAD'), 'ref: refs/heads/now-different\n');
  await assert.rejects(read({ choice }), { status: 409 });
  const current = (await entry()).choice;
  await writeFile(join(path, '.git'), 'gitdir: ' + join(root, '.git') + '\n');
  await assert.rejects(read({ choice: current }), { status: 409 });
  await rename(path, path + '-moved');
  await symlink(path + '-moved', path);
  assert.equal((await entry()).choice, undefined);
  await assert.rejects(read({ choice: current }), { status: 409 });
});

test('worktrees: directory boundary matching excludes archived, temporary, invalid and recycled sessions', async () => {
  const { groupSessions } = await import('../public/extensions/worktrees.mjs');
  const items = [{ path: '/web' }, { path: '/web/qa' }, { path: '/web/old', unavailable: 'missing' }];
  const session = { cwd: '/web', id: 't1', createdAt: 1, title: 'A' };
  const nested = { ...session, id: 't2', cwd: '/web/qa/src' };
  const groups = groupSessions(items, [
    session, nested, { ...session, id: 't3', cwd: '/web-old' }, { ...session, id: 't4', cwd: '/web/old/docs' },
    { ...session, id: 't5', archived: true }, { ...session, id: 't6', temporary: true },
    { ...session, id: 't7', state: 'finished' }, { ...session, id: 't8', createdAt: 0 },
  ]);
  assert.deepEqual([...groups.values()], [[session], [nested], []]);
});

test('worktrees: linked administrative metadata must name the selected directory', async t => {
  const { read, linked, terminal, target, signal } = await fixture(t);
  const a = await linked('one');
  const b = await linked('two');
  const source = { ...terminal, cwd: a.path };
  const list = () => reviewWorktrees(source, { ...target, cwd: a.path }, signal, async () => source);
  assert.equal((await list()).items.find(item => item.current).path, a.path);
  await writeFile(join(a.path, '.git'), 'gitdir: ' + b.admin + '\n');
  const stale = (await read()).items.find(item => item.path === a.path);
  await assert.rejects(read({ choice: stale.choice }), { status: 409 });
  await assert.rejects(list(), { status: 409 });
});

test('worktrees: disabled by default and disabling cancels in-flight navigation', async t => {
  const { workspaceExtensions } = await import('../src/workspace/workspace-extensions.mjs');
  const { base, terminal, target, signal } = await fixture(t);
  const manager = await workspaceExtensions(base);
  const list = read => manager.invoke('worktrees', read, target, signal);
  assert.equal(manager.preferences().worktrees, false);
  await assert.rejects(list(assert.fail), { status: 403 });
  await manager.configure('worktrees', true);
  let reads = 0;
  const result = await list(async () => { reads++; return terminal; });
  assert.equal(reads, 2);
  assert.equal(result.items.length, 1);
  const waiting = Promise.withResolvers();
  const pending = list(() => waiting.promise);
  await manager.configure('worktrees', false);
  waiting.resolve(terminal);
  await assert.rejects(pending, { name: 'AbortError' });
  await assert.rejects(list(assert.fail), { status: 403 });
});
