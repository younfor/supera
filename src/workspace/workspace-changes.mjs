// An explicit, local, read-only view of a session's working directory.
// File selection uses a key from the server's status list, never a client path.
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { basename } from 'node:path';
import { realpath } from 'node:fs/promises';
import { promisify } from 'node:util';

const execute = promisify(execFile);
const maxEntries = 250;
const maxPatchBytes = 256 * 1024;
const flags = ['--no-pager', '--no-optional-locks', '--literal-pathspecs',
  '-c', 'core.fsmonitor=false', '-c', 'core.hooksPath=/dev/null', '-c', 'core.attributesFile=/dev/null',
  '-c', 'color.ui=false', '-c', 'submodule.recurse=false', '-c', 'diff.suppressBlankEmpty=false'];
const fail = (message, status = 409) => { throw Object.assign(new Error(message), { status }); };

async function git(cwd, args, signal, maxBuffer = 512 * 1024) {
  signal?.throwIfAborted();
  try {
    const { stdout } = await execute('git', [...flags, ...args], {
      cwd, timeout: 3500, signal, maxBuffer, killSignal: 'SIGKILL',
      env: {
        PATH: process.env.PATH, LC_ALL: 'C', GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null',
        GIT_TERMINAL_PROMPT: '0', GIT_ALLOW_PROTOCOL: '', GIT_NO_LAZY_FETCH: '1', GIT_NO_REPLACE_OBJECTS: '1',
      },
    });
    return stdout;
  } catch (error) {
    signal?.throwIfAborted();
    if (args[0] === 'config' && error.code === 1) return '';
    if (error.code === 'ENOENT') fail('未找到 Git 或工作目录已移动。');
    if (error.code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER') fail(maxBuffer === maxPatchBytes
      ? '差异超过 256 KiB，请在终端查看。' : '工作区改动过多，请在终端查看。', 413);
    if (/not a git repository/.test(error.stderr)) fail('此工作目录不在 Git 仓库内。');
    if (error.killed) fail('读取较慢，已停止。可以稍后刷新。', 504);
    fail('无法读取 Git 状态，请检查工作目录和仓库权限。');
  }
}

function entries(output, cwd, prefix) {
  const [heading, ...records] = output.split('\0');
  const branch = heading.replace(/^## (?:No commits yet on |Initial commit on )?/, '').split('...')[0];
  const files = [];
  let skipped = 0;
  for (const record of records) {
    if (!record) continue;
    const path = record.slice(3);
    const name = path.slice(prefix.length);
    if (!path.startsWith(prefix) || !name || name.startsWith('/') || name.split('/').some(s => s === '..' || s === '.git') ||
        /[\u0000-\u001f\u007f-\u009f\ufffd]/u.test(name)) { skipped++; continue; }
    const add = (group, state) => {
      if (state === ' ') return;
      if (files.length >= maxEntries) { skipped++; return; }
      const id = createHash('sha256').update(JSON.stringify([cwd, group, state, name])).digest('hex');
      files.push({ id, name, state, group });
    };
    const pair = record.slice(0, 2);
    if (pair === '??') add('untracked', '?');
    else if (pair.includes('U') || ['AA', 'DD'].includes(pair)) add('conflict', 'U');
    else { add('staged', pair[0]); add('working', pair[1]); }
  }
  return { directory: basename(cwd), branch, files, skipped };
}

// The session ID in the route can survive a handoff or be reused. Check
// the original target for every read, including explicit refreshes.
export async function reviewChanges(terminal, body, signal) {
  if (!body || !Number.isSafeInteger(body.createdAt) || body.createdAt !== terminal.created_ms ||
      typeof body.harness !== 'string' || body.harness !== terminal.labels?.['supera.harness'] ||
      body.revision !== (terminal.link?.info.stamp || '')) fail('会话已变化，请重新预览。');
  if (body.cwd !== terminal.cwd) fail('工作目录已变化，请重新打开会话。');
  return readChanges(terminal.cwd, body.file, signal, body.resume);
}

export async function readChanges(cwd, file, signal, resume) {
  if (resume !== undefined && (file !== undefined || typeof resume !== 'string' || !/^[a-f0-9]{64}$/.test(resume))) fail('请从改动列表选择文件。', 400);
  if (file !== undefined && (typeof file !== 'string' || !/^[a-f0-9]{64}$/.test(file))) fail('请从改动列表选择文件。', 400);
  if (await realpath(cwd).catch(() => null) !== cwd) fail('工作目录已变化，请重新打开会话。');
  // A repository may define external clean filters even for status. Do not
  // launch repository-provided programs on behalf of the viewer.
  const [prefixLine, filters] = await Promise.all([
    git(cwd, ['rev-parse', '--show-prefix'], signal),
    git(cwd, ['config', '-z', '--name-only', '--get-regexp', '^filter[.].*[.](clean|process)$'], signal),
  ]);
  if (filters) fail('仓库配置了外部文件过滤器，请在原生终端查看改动。');
  const prefix = prefixLine.replace(/\n$/, '');
  const output = await git(cwd, ['status', '--porcelain=v1', '-z', '--branch', '--no-renames',
    '--ignore-submodules=all', '--untracked-files=normal', '--', '.'], signal);
  const snapshot = entries(output, cwd, prefix);
  // A user refresh with an open diff needs just one status snapshot.
  if (resume) {
    const previous = snapshot.files.find(item => item.id === resume);
    if (previous && ['staged', 'working'].includes(previous.group)) {
      try {
        snapshot.preview = await diff(cwd, previous, signal);
      } catch (error) {
        if (signal?.aborted || !error.status) throw error;
        snapshot.preview = { error: error.message };
      }
    }
  }
  if (file === undefined) return snapshot;
  const entry = snapshot.files.find(item => item.id === file);
  if (!entry) fail('改动列表已变化，请刷新后重新选择。');
  if (!['staged', 'working'].includes(entry.group)) fail('仅可预览已跟踪且没有冲突的文件。');
  return diff(cwd, entry, signal);
}

async function diff(cwd, entry, signal) {
  const patch = await git(cwd, ['diff', ...(entry.group === 'staged' ? ['--cached'] : []),
    '--no-ext-diff', '--no-textconv', '--no-color', '--no-renames', '--ignore-submodules=all',
    '--relative', '--unified=3', '--', entry.name], signal, maxPatchBytes);
  if (!patch) fail('文件已变化，请刷新改动列表。');
  if (/^Binary files .* differ$/m.test(patch)) return { binary: true };
  return { patch };
}
