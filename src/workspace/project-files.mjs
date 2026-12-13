// Explicit, local reads only. The client may select a previously listed
// entry, never supply a path. Its token is valid only in this process for
// the same native session. Recheck Git and the filesystem on every read.
import { execFile } from 'node:child_process';
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { constants } from 'node:fs';
import { lstat, open, realpath } from 'node:fs/promises';
import { homedir } from 'node:os';
import { basename, isAbsolute, join } from 'node:path';
import { promisify } from 'node:util';
import { isTemporary } from '../sessions/temporary.mjs';

const execute = promisify(execFile);
const key = randomBytes(32);
const maxBytes = 128 * 1024;
const maxEntries = 500;
const invalid = '文件列表已变化，请重新打开项目文件。';
const oversized = '目录过大，请在终端中查看。';
const unavailable = '此文件不支持预览。';
const fail = (message, status = 409) => { throw Object.assign(new Error(message), { status }); };
const sensitive = /(?:^|[-._ ])(?:env|private|secrets?|tokens?|credentials?|passwords?|passwds?|shadow|api[-_]?keys?|netrc|npmrc|auth|cookies?|id_(?:rsa|dsa|ecdsa|ed25519)|keystore|kubeconfig|ssh|keychain|service[-_]?account|local)(?:$|[-._ ])/iu;
const config = /^(?:config|appsettings|settings|database|application|production|prod|development)(?:$|[.-].*\b(?:json5?|ya?ml|toml|ini|xml|conf|properties)$)/iu;
const blocked = /\.(?:pem|key|der|crt|pfx|cer|p12|jks|gpg|asc|kdbx|ovpn|db|sqlite3?|log|bak|sql|map|tfstate|tfvars)$/iu;

function visible(path) {
  return path.length <= 1024 && !/[\p{C}\ufffd\\:]/u.test(path) && path.split('/').every(part =>
    part && part.length <= 255 && part[0] !== '.' && part.trim() === part &&
    !sensitive.test(part) && !config.test(part) && !blocked.test(part));
}

function checkTarget(terminal, body) {
  if (isTemporary(terminal)) fail('临时会话不支持浏览项目文件。', 403);
  if (!body || body.cwd !== terminal.cwd || !Number.isSafeInteger(body.createdAt) ||
      body.createdAt !== terminal.created_ms || typeof body.harness !== 'string' ||
      body.harness !== terminal.labels?.['supera.harness'] ||
      body.revision !== (terminal.link?.info.stamp || '')) fail('会话已变化，请重新预览。');
}

function ticket(terminal, encoded) {
  const signature = createHmac('sha256', key).update(JSON.stringify([
    terminal.address, terminal.created_ms, terminal.cwd, terminal.labels['supera.harness'],
    terminal.link?.info.stamp || '', encoded,
  ])).digest('base64url');
  return signature + '.' + encoded;
}

function choice(terminal, id) {
  if (id === undefined) return { directory: true, path: '' };
  if (typeof id !== 'string' || id.length > 6000 || !/^[\w-]{43}\.[\w-]+$/.test(id)) fail(invalid);
  const encoded = id.slice(44);
  if (!timingSafeEqual(Buffer.from(ticket(terminal, encoded)), Buffer.from(id))) fail(invalid);
  const [directory, path] = JSON.parse(Buffer.from(encoded, 'base64url'));
  if (!visible(path)) fail(invalid);
  return { directory, path };
}

async function git(cwd, path, ignored, signal) {
  try {
    const { stdout } = await execute('git', [
      '--no-pager', '--no-optional-locks', '--literal-pathspecs',
      '-c', 'core.fsmonitor=false', '-c', 'core.hooksPath=/dev/null', '-c', 'submodule.recurse=false',
      'ls-files', '--cached', '-z', ...(ignored ? ['--ignored', '--exclude-standard'] : ['--stage']),
      '--', path || '.',
    ], {
      cwd, timeout: 3000, signal, killSignal: 'SIGKILL', maxBuffer: 1536 * 1024,
      env: { PATH: process.env.PATH, LC_ALL: 'C', GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null',
        GIT_TERMINAL_PROMPT: '0', GIT_ALLOW_PROTOCOL: '', GIT_NO_LAZY_FETCH: '1', GIT_NO_REPLACE_OBJECTS: '1' },
    });
    return stdout.split('\0');
  } catch (error) {
    signal.throwIfAborted();
    if (error.code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER') fail(oversized, 413);
    if (/not a git repository/.test(error.stderr)) fail('此工作目录不在 Git 仓库内。');
    if (error.killed) fail('读取较慢，已停止。可以稍后刷新。', 504);
    fail('无法读取 Git 状态，请检查工作目录和仓库权限。');
  }
}

async function tracked(cwd, target, signal) {
  const [records, ignored] = await Promise.all([
    git(cwd, target.path, false, signal), git(cwd, target.path, true, signal),
  ]);
  const omit = new Set(ignored);
  const prefix = target.path ? target.path + '/' : '';
  const entries = new Map();
  for (const record of records) {
    // Stage zero regular files only. No symbolic links, submodules, conflicts or sparse directories.
    const path = /^100(?:644|755) [0-9a-f]+ 0\t(.+)$/u.exec(record)?.[1];
    if (!path || omit.has(path) || !visible(path)) continue;
    if (!target.directory) {
      if (path === target.path) return;
      continue;
    }
    if (!path.startsWith(prefix)) continue;
    const rest = path.slice(prefix.length);
    const slash = rest.indexOf('/');
    const name = slash < 0 ? rest : rest.slice(0, slash);
    entries.set(name, slash >= 0);
    if (entries.size > maxEntries) fail(oversized, 413);
  }
  if (!target.directory) fail(invalid);
  return [...entries];
}

const regular = info => info?.isFile() && info.nlink === 1;

// Bound the number of outstanding metadata requests, even for a large tree.
async function listing(terminal, folder, entries, signal) {
  const items = [];
  for (let i = 0; i < entries.length; i += 16) {
    signal.throwIfAborted();
    await Promise.all(entries.slice(i, i + 16).map(async ([name, directory]) => {
      const path = folder ? folder + '/' + name : name;
      const info = await lstat(join(terminal.cwd, path)).catch(() => null);
      if (directory ? info?.isDirectory() : regular(info)) {
        const id = ticket(terminal, Buffer.from(JSON.stringify([directory, path])).toString('base64url'));
        items.push({ name, directory, id });
      }
    }));
  }
  return { items: items.sort((a, b) => Number(b.directory) - Number(a.directory) ||
    a.name.localeCompare(b.name, 'en', { numeric: true })) };
}

function plainText(bytes) {
  let text;
  try { text = new TextDecoder('utf-8', { fatal: true }).decode(bytes); }
  catch { fail(unavailable); }
  if (/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/u.test(text) ||
      /-----BEGIN [^-\n]{0,60}PRIVATE KEY-----|\b(?:sk-|github_pat_|gh[pousr]_|xox[baprs]-)[\w-]{12,}|AKIA[A-Z0-9]{16}/u.test(text) ||
      /(?:password|passwd|passphrase|secret|private[_-]?key|api[_-]?key|token|authorization|bearer|cookie)["']?\s*[:=]\s*["']?[\w+/=-]{4,}|:\/\/[^\s/:]+:[^\s/]+@/iu.test(text)) fail(unavailable);
  if (text.split(/\r\n?|\n/).length > 3000) fail('文件过大，请在终端中查看。', 413);
  return { text };
}

async function preview(path, signal) {
  if (!constants.O_NOFOLLOW || !constants.O_NONBLOCK) fail(unavailable);
  const before = await lstat(path);
  if (!regular(before)) fail(invalid);
  if (before.size > maxBytes) fail('文件过大，请在终端中查看。', 413);
  const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const matches = async () => {
      const now = await file.stat();
      if (!regular(now) || now.dev !== before.dev || now.ino !== before.ino || now.size !== before.size ||
          now.ctimeMs !== before.ctimeMs || await realpath(path) !== path) fail(invalid);
      signal.throwIfAborted();
    };
    await matches();
    const bytes = Buffer.alloc(before.size);
    const result = await file.read(bytes, 0, bytes.length, 0);
    if (result.bytesRead !== bytes.length) fail(invalid);
    await matches();
    return plainText(bytes);
  } finally {
    await file.close();
  }
}

export async function projectFiles(terminal, body, signal, activeSession) {
  signal.throwIfAborted();
  checkTarget(terminal, body);
  if (Object.keys(body).some(k => !['cwd', 'harness', 'createdAt', 'revision', 'item'].includes(k))) fail(invalid, 400);
  const { cwd } = terminal;
  if (!isAbsolute(cwd) || cwd === '/' || cwd === homedir() || !visible(basename(cwd))) fail('工作目录已变化，请重新打开会话。');
  const target = choice(terminal, body.item);
  const path = join(cwd, target.path);
  try {
    if (await realpath(cwd) !== cwd || await realpath(path) !== path) fail(invalid);
    const entries = await tracked(cwd, target, signal);
    signal.throwIfAborted();
    const result = target.directory
      ? await listing(terminal, target.path, entries, signal) : await preview(path, signal);
    if (await realpath(path) !== path) fail(invalid);
    const latest = await activeSession();
    signal.throwIfAborted();
    if (latest.address !== terminal.address) fail(invalid);
    checkTarget(latest, body);
    return result;
  } catch (error) {
    signal.throwIfAborted();
    if (error.status) throw error;
    fail(invalid);
  }
}
