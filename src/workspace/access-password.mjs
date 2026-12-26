import { randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import { open, rename, writeFile } from 'node:fs/promises';
import { constants } from 'node:fs';
import { join } from 'node:path';

// scrypt cost. A single guess takes long enough that an online attacker
// cannot brute force the password, while a correct login stays instant.
const COST = { N: 16384, r: 8, p: 1 };
const KEY_LENGTH = 64;

function derive(password, salt) {
  return scryptSync(password, salt, KEY_LENGTH, COST);
}

function validPassword(password) {
  return typeof password === 'string' && password.length >= 8 && password.length <= 128 &&
    !/[\u0000-\u001f\u007f]/u.test(password);
}

async function read(path) {
  try {
    const file = await open(path, constants.O_RDONLY | (constants.O_NOFOLLOW || 0));
    try {
      const info = await file.stat();
      if (!info.isFile() || info.size > 4096 || info.nlink !== 1 ||
          (process.getuid && (info.uid !== process.getuid() || info.mode & 0o077))) return null;
      const bytes = Buffer.alloc(info.size);
      await file.read(bytes, 0, bytes.length, 0);
      const data = JSON.parse(bytes.toString('utf8'));
      return typeof data.salt === 'string' && typeof data.hash === 'string' ? data : null;
    } finally {
      await file.close();
    }
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
}

export function accessPassword(home) {
  const path = join(home, 'access-password.json');
  let cached;
  async function load() {
    return cached ??= read(path);
  }
  return {
    async configured() {
      return Boolean(await load());
    },
    // Call only from the loopback settings page. The gateway never sees it.
    async set(password) {
      if (!validPassword(password)) throw new Error('密码需要 8 到 128 个字符，且不含控制字符。');
      const salt = randomBytes(16).toString('hex');
      const data = { salt, hash: derive(password, salt).toString('hex') };
      const temp = path + '.' + process.pid + '.tmp';
      await writeFile(temp, JSON.stringify(data), { mode: 0o600, flag: 'wx' });
      await rename(temp, path);
      cached = data;
    },
    async clear() {
      const { rm } = await import('node:fs/promises');
      await rm(path, { force: true });
      cached = null;
    },
    // Always run the derivation so a wrong password costs the same as a
    // right one. Callers compare the salt separately to rotate on change.
    async verify(password) {
      const data = await load();
      if (!data || typeof password !== 'string' || password.length > 128) return false;
      const expected = Buffer.from(data.hash, 'hex');
      const actual = derive(password, data.salt);
      return expected.length === actual.length && timingSafeEqual(expected, actual);
    },
    salt: async () => (await load())?.salt ?? null,
  };
}
