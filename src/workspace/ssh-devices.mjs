// Shared by the CLI and desktop builds. No SSH configuration, subprocess,
// network or writes are needed to inspect the private device registry.
import { constants } from 'node:fs';
import { lstat, open, readdir } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';

export class DeviceError extends Error {
  constructor(zh, en) { super(zh); this.en = en; }
}
export const invalid = () => new DeviceError('参数无效。请运行 supera ssh --help 查看用法。', 'Invalid arguments. Run supera ssh --help.');

export function validate(alias, port = 4317) {
  if (typeof alias !== 'string' || !/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,62}$/.test(alias)) {
    throw new DeviceError('请输入有效的 SSH 别名。用户名、登录端口和密钥请在 SSH 配置中设置。',
      'Use a valid SSH alias. Set the username, SSH port and identity in your SSH configuration.');
  }
  if (!Number.isInteger(port) || port < 1024 || port > 65535) {
    throw new DeviceError('远端 SuperA 端口应为 1024 到 65535 之间的整数。', 'Choose a SuperA port between 1024 and 65535.');
  }
  return { alias, port };
}

export function stateHome() {
  return process.env.SUPERA_HOME || join(process.env.XDG_STATE_HOME || join(homedir(), '.local', 'state'), 'supera');
}

export const registryPath = home => join(home, 'ssh-devices');

export async function directory(home) {
  const dir = registryPath(home);
  const stat = await lstat(dir);
  if (!stat.isDirectory() || !process.getuid || stat.uid !== process.getuid() || (stat.mode & 0o077)) {
    throw new DeviceError('SSH 设备目录须为当前用户的私有目录。请检查目录权限。', 'The SSH devices directory must be private and owned by you.');
  }
  return dir;
}

export function filename(alias) {
  return validate(alias).alias.toLowerCase() + '.json';
}

export async function readDevice(dir, name) {
  const file = await open(join(dir, name), constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const stat = await file.stat();
    if (!stat.isFile() || stat.size > 512 || stat.uid !== process.getuid() || (stat.mode & 0o077)) throw invalid();
    const bytes = Buffer.alloc(513);
    const { bytesRead } = await file.read(bytes);
    if (bytesRead !== stat.size) throw invalid();
    let saved;
    try { saved = JSON.parse(bytes.toString('utf8', 0, bytesRead)); }
    catch { throw invalid(); }
    if (filename(saved?.alias) !== name || saved.port === undefined) throw invalid();
    // Project only these two fields even if another version writes more.
    return validate(saved.alias, saved.port);
  } finally {
    await file.close();
  }
}

export async function listDevices(home = stateHome()) {
  let dir;
  try { dir = await directory(home); }
  catch (error) {
    if (error.code === 'ENOENT') return [];
    throw error;
  }
  const entries = (await readdir(dir)).filter(name => name.endsWith('.json')).sort();
  const devices = [];
  for (const name of entries) devices.push(await readDevice(dir, name));
  return devices;
}
