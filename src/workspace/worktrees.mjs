// A read-only Git inventory. Only the active terminal supplies a working path.
// Choosing an entry re-reads Git and the directory identities before navigation.
import { execFile } from 'node:child_process';
import { createHmac, randomBytes } from 'node:crypto';
import { constants } from 'node:fs';
import { lstat, open, realpath } from 'node:fs/promises';
import { homedir } from 'node:os';
import { delimiter, dirname, isAbsolute, join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { isTemporary } from '../sessions/temporary.mjs';

const execute = promisify(execFile);
const key = randomBytes(32);
const invalid = '工作树已变化，请刷新后重新选择。';
const changed = '会话已变化，请重新打开工作树。';
const oversized = '工作树过多，请在终端中查看。';
const fail = (message, status = 409) => { throw Object.assign(new Error(message), { status }); };

function verify(terminal, body) {
  if (!terminal || terminal.state !== 'live' || isTemporary(terminal) || terminal.labels?.['supera.archive'] ||
      !Number.isSafeInteger(body.createdAt) || body.createdAt <= 0 || body.createdAt !== terminal.created_ms ||
      typeof body.harness !== 'string' || body.harness !== terminal.labels?.['supera.harness'] ||
      body.revision !== (terminal.link?.info.stamp || '') || body.cwd !== terminal.cwd) fail(changed);
}

function safe(path) {
  return typeof path === 'string' && isAbsolute(path) && resolve(path) === path && path.length <= 4096 &&
    !/[\p{C}\ufffd]/u.test(path) && path !== '/' && path !== homedir();
}

async function git(cwd, args, signal) {
  signal.throwIfAborted();
  try {
    const { stdout } = await execute('git', [
      '--no-pager', '--no-optional-locks', '-c', 'core.fsmonitor=false', '-c', 'core.hooksPath=/dev/null',
      '-c', 'submodule.recurse=false', '-c', 'color.ui=false', ...args,
    ], {
      cwd, signal, timeout: 3000, killSignal: 'SIGKILL', maxBuffer: 512 * 1024,
      env: {
        PATH: (process.env.PATH || '/usr/bin:/bin').split(delimiter).filter(isAbsolute).join(delimiter),
        LC_ALL: 'C', GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null', GIT_TERMINAL_PROMPT: '0',
        GIT_ALLOW_PROTOCOL: '', GIT_NO_LAZY_FETCH: '1', GIT_NO_REPLACE_OBJECTS: '1',
      },
    });
    return stdout;
  } catch (error) {
    signal.throwIfAborted();
    if (error.code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER') fail(oversized, 413);
    if (/not a git repository|must be run in a work tree/.test(error.stderr)) fail('此工作目录不在 Git 工作树内。');
    if (error.killed) fail('读取较慢，已停止。可以稍后刷新。', 504);
    fail('无法列出工作树，请检查 Git 版本和目录权限。');
  }
}

// A linked directory must also point back to this worktree. Read only
// the bounded Git administrative pointer, never an arbitrary project file.
async function pointsBack(admin, root) {
  const handle = await open(join(admin, 'gitdir'), constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const info = await handle.stat();
    if (!info.isFile() || info.nlink !== 1 || info.size > 4100) return false;
    const bytes = Buffer.alloc(info.size + 1);
    const { bytesRead } = await handle.read(bytes);
    const path = bytes.toString('utf8', 0, bytesRead).replace(/\n$/, '');
    return bytesRead === info.size && resolve(admin, path) === join(root, '.git');
  } finally { await handle.close(); }
}

async function project(cwd, signal) {
  const result = await git(cwd, ['rev-parse', '--show-toplevel', '--path-format=absolute', '--git-common-dir', '--absolute-git-dir'], signal);
  const [root, common, admin, end, extra] = result.split('\n');
  if (end !== '' || extra !== undefined || !safe(root) || !safe(common) ||
      (root !== cwd && !cwd.startsWith(root + '/')) || await realpath(common).catch(() => null) !== common) fail(invalid);
  // A stale .git file can still point at the right repository but the
  // wrong worktree. Accept only canonical Git administrative directories.
  if (!safe(admin) || (admin === common ? admin !== join(root, '.git') :
      dirname(admin) !== join(common, 'worktrees') || await realpath(admin).catch(() => null) !== admin ||
      !await pointsBack(admin, root).catch(() => false))) fail(invalid);
  return { root, common };
}

function parse(output, root) {
  if (!output.endsWith('\0\0')) fail(invalid);
  const records = output.slice(0, -2).split('\0\0');
  if (records.length > 128) fail(oversized, 413);
  const seen = new Set();
  const items = [];
  for (const record of records) {
    const [first, ...fields] = record.split('\0');
    const path = first.startsWith('worktree ') && first.slice(9);
    if (!safe(path) || seen.has(path)) fail(invalid);
    seen.add(path);
    const field = name => fields.find(value => value.startsWith(name + ' '))?.slice(name.length + 1);
    const flag = name => fields.includes(name) || field(name) !== undefined;
    const branch = field('branch')?.replace(/^refs\/heads\//, '') || '';
    const head = field('HEAD') || '';
    if (branch.length > 512 || /[\p{C}\ufffd]/u.test(branch) ||
        (head && !/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(head))) fail(invalid);
    // Do not return arbitrary lock or prune reasons, Git config or commit messages.
    const unavailable = flag('bare') ? 'bare' : flag('prunable') || !head || (!branch && !flag('detached')) ? 'missing' : '';
    items.push({ path, branch, head, current: root === path, locked: flag('locked'), unavailable });
  }
  if (!seen.has(root)) fail(invalid);
  return items;
}

async function identify(item, terminal, common) {
  if (item.unavailable) return;
  const folder = await lstat(item.path).catch(() => null);
  if (folder?.isDirectory() && await realpath(item.path).catch(() => null) === item.path) {
    const metadata = await lstat(join(item.path, '.git')).catch(() => null);
    if (metadata?.isDirectory() || metadata?.isFile()) {
      item.choice = createHmac('sha256', key).update(JSON.stringify([
        terminal.address, terminal.created_ms, terminal.cwd, terminal.labels['supera.harness'],
        terminal.link?.info.stamp || '', common, item, folder.dev, folder.ino, metadata.dev, metadata.ino,
        metadata.isFile() ? metadata.ctimeMs : null,
      ])).digest('base64url');
      return;
    }
  }
  item.unavailable = 'missing';
}

export async function reviewWorktrees(terminal, body, signal, read) {
  if (!body || typeof body !== 'object' || Array.isArray(body) ||
      Object.keys(body).some(k => !['cwd', 'harness', 'createdAt', 'revision', 'choice'].includes(k)) ||
      (body.choice !== undefined && (typeof body.choice !== 'string' || !/^[\w-]{43}$/.test(body.choice)))) {
    fail('请从工作树列表中选择。', 400);
  }
  verify(terminal, body);
  const { cwd } = terminal;
  signal.throwIfAborted();
  if (!safe(cwd) || await realpath(cwd).catch(() => null) !== cwd) fail(changed);
  const [{ root, common }, output] = await Promise.all([
    project(cwd, signal), git(cwd, ['worktree', 'list', '--porcelain', '-z'], signal),
  ]);
  const items = parse(output, root);
  for (let i = 0; i < items.length; i += 12) {
    signal.throwIfAborted();
    await Promise.all(items.slice(i, i + 12).map(item => identify(item, terminal, common)));
  }
  let result = { items };
  if (body.choice) {
    const item = items.find(item => item.choice === body.choice);
    if (!item) fail(invalid);
    const resolved = await project(item.path, signal);
    if (resolved.root !== item.path || resolved.common !== common) fail(invalid);
    result = { cwd: item.path };
  }
  signal.throwIfAborted();
  const latest = await read();
  verify(latest, body);
  if (latest.address !== terminal.address) fail(changed);
  signal.throwIfAborted();
  return result;
}
