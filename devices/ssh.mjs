#!/usr/bin/env node
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { constants } from 'node:fs';
import { chmod, link, lstat, mkdir, mkdtemp, open, readdir, rm, unlink, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { setTimeout as delay } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import { probeSsh, startSshBridge } from '../mac/lan.mjs';

const usage = [
  'SuperA · SSH 设备',
  '  supera ssh add <别名> [--port 4317]   保存 SSH 别名和远端 SuperA 端口',
  '  supera ssh list                      列出已保存的设备',
  '  supera ssh connect <别名>             连接并生成本机一次性链接',
  '  supera ssh remove <别名>              移除本机记录，保留正在运行的连接',
  '',
  '仅连接你信任的设备。使用系统 OpenSSH 和已验证的主机密钥，远端需先启动 SuperA。',
  '配对后浏览器可读写远端工作区、操作终端。按回车或 Ctrl+C 断开。',
].join('\n');

const usageEn = [
  'SuperA · SSH devices',
  '  supera ssh add <alias> [--port 4317]   Save an SSH alias and remote SuperA port',
  '  supera ssh list                        List saved devices',
  '  supera ssh connect <alias>             Connect and show a one-time local link',
  '  supera ssh remove <alias>              Forget the alias and keep current connections',
  '',
  'Use trusted devices with verified OpenSSH host keys. Start SuperA on the remote computer first.',
  'A paired browser can read and change the remote workspace and use its terminal. Press Enter or Ctrl+C to disconnect.',
].join('\n');

class DeviceError extends Error {
  constructor(zh, en) { super(zh); this.en = en; }
}
const invalid = () => new DeviceError('参数无效。请运行 supera ssh --help 查看用法。', 'Invalid arguments. Run supera ssh --help.');
const failed = () => new DeviceError('SSH 连接失败。请检查 OpenSSH、主机密钥、免交互登录和转发权限。',
  'SSH failed. Check OpenSSH, the host key, noninteractive login and forwarding permissions.');
const cleanupError = () => new DeviceError('未能完整清理 SSH 连接。请检查本机 SSH 进程和临时目录。',
  'SSH cleanup was incomplete. Check local SSH processes and the temporary directory.');

function validate(alias, port = 4317) {
  if (typeof alias !== 'string' || !/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,62}$/.test(alias)) {
    throw new DeviceError('请输入有效的 SSH 别名。用户名、登录端口和密钥请在 SSH 配置中设置。',
      'Use a valid SSH alias. Set the username, SSH port and identity in your SSH configuration.');
  }
  if (!Number.isInteger(port) || port < 1024 || port > 65535) {
    throw new DeviceError('远端 SuperA 端口应为 1024 到 65535 之间的整数。', 'Choose a SuperA port between 1024 and 65535.');
  }
  return { alias, port };
}

function stateHome() {
  return process.env.SUPERA_HOME || join(process.env.XDG_STATE_HOME || join(homedir(), '.local', 'state'), 'supera');
}

async function directory(home, create = false) {
  const dir = join(home, 'ssh-devices');
  if (create) await mkdir(dir, { recursive: true, mode: 0o700 });
  const stat = await lstat(dir);
  if (!stat.isDirectory() || stat.uid !== process.getuid() || (stat.mode & 0o077)) {
    throw new DeviceError('SSH 设备目录须为当前用户的私有目录。请检查目录权限。', 'The SSH devices directory must be private and owned by you.');
  }
  return dir;
}

function filename(alias) {
  return validate(alias).alias.toLowerCase() + '.json';
}

async function readDevice(dir, name) {
  const file = await open(join(dir, name), constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const stat = await file.stat();
    if (!stat.isFile() || stat.size > 512 || stat.uid !== process.getuid() || (stat.mode & 0o077)) throw invalid();
    const { alias, port } = JSON.parse(await file.readFile('utf8'));
    if (filename(alias) !== name || port === undefined) throw invalid();
    return validate(alias, port);
  } finally {
    await file.close();
  }
}

export async function addDevice(alias, port, home = stateHome()) {
  const device = validate(alias, port);
  const dir = await directory(home, true);
  // Publish without overwriting a record concurrently created in another terminal.
  const temp = await mkdtemp(join(dir, '.add-'));
  try {
    await writeFile(join(temp, 'device'), JSON.stringify(device) + '\n', { mode: 0o600, flag: 'wx' });
    await link(join(temp, 'device'), join(dir, filename(alias)));
  } finally {
    await rm(temp, { recursive: true, force: true });
  }
  return device;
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

export async function removeDevice(alias, home = stateHome()) {
  const name = filename(alias);
  await unlink(join(await directory(home), name));
}

// Keep all forwards from ~/.ssh/config disabled. A separate control request
// adds just one stream-local listener to this private, non-persistent master.
function masterArgs(control, alias) {
  return [
    '-M', '-N', '-T', '-S', control, '-oClearAllForwardings=yes', '-oTunnel=no',
    '-oRemoteCommand=none', '-oPermitLocalCommand=no', '-oControlPersist=no',
    '-oForwardAgent=no', '-oForwardX11=no', '-oForkAfterAuthentication=no',
    '-oBatchMode=yes', '-oStrictHostKeyChecking=yes', '-oUpdateHostKeys=no',
    '-oConnectTimeout=10', '-oServerAliveInterval=15', '-oServerAliveCountMax=3', '--', alias,
  ];
}

function sshProcess(launch, args) {
  const child = launch('/usr/bin/ssh', args, { shell: false, stdio: 'ignore' });
  const done = new Promise(resolve => {
    child.on('error', () => resolve(false));
    child.once('exit', code => resolve(code === 0));
  });
  async function stop() {
    const running = () => child.pid && child.exitCode == null && child.signalCode == null;
    for (const signal of ['SIGTERM', 'SIGKILL']) {
      if (!running()) return;
      try { child.kill(signal); } catch { continue; }
      let timer;
      const timeout = new Promise(resolve => { timer = setTimeout(resolve, 1500); });
      try { await Promise.race([done, timeout]); } finally { clearTimeout(timer); }
    }
    if (running()) throw cleanupError();
  }
  return { done, stop };
}

async function waitSocket(path, signal) {
  while (!signal.aborted) {
    try {
      if ((await lstat(path)).isSocket()) return;
      throw failed();
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
    await delay(40, undefined, { signal });
  }
  signal.throwIfAborted();
}

export async function connectDevice(alias, { home = stateHome(), signal, launch = spawn } = {}) {
  const name = filename(alias);
  const device = await readDevice(await directory(home), name);
  signal?.throwIfAborted();
  const temp = await mkdtemp('/tmp/supera-ssh-');
  const control = join(temp, 'master');
  const socketPath = join(temp, 'web');
  const stopped = new AbortController();
  const startup = AbortSignal.any([stopped.signal, AbortSignal.timeout(20_000), ...(signal ? [signal] : [])]);
  let master, forward, bridge, closing;
  const { promise: closed, resolve: finish } = Promise.withResolvers();
  const cancel = () => close('manual');

  // An event handler must never leak a rejected promise. Revoke the browser
  // and stop both processes independently, then remove only our own directory.
  async function cleanup() {
    const results = await Promise.allSettled([bridge?.close(), forward?.stop(), master?.stop()]);
    await rm(temp, { recursive: true, force: true, maxRetries: 2 });
    return results.some(result => result.status === 'rejected');
  }
  function close(reason = 'manual') {
    if (closing) return closed;
    closing = true;
    stopped.abort();
    signal?.removeEventListener('abort', cancel);
    cleanup().then(cleanupFailed => finish({ reason, cleanupFailed }), () => finish({ reason, cleanupFailed: true }));
    return closed;
  }

  try {
    await chmod(temp, 0o700);
    startup.throwIfAborted();
    master = sshProcess(launch, masterArgs(control, device.alias));
    master.done.then(() => stopped.abort());
    await waitSocket(control, startup);
    startup.throwIfAborted();
    forward = sshProcess(launch, ['-F', '/dev/null', '-S', control, '-O', 'forward',
      '-L', socketPath + ':127.0.0.1:' + device.port, '--', device.alias]);
    startup.throwIfAborted();
    const forwarded = await Promise.race([forward.done, once(startup, 'abort')]);
    startup.throwIfAborted();
    if (!forwarded) throw failed();
    await waitSocket(socketPath, startup);
    if (!await probeSsh(socketPath, device.port, startup).catch(() => false)) {
      throw new DeviceError('未能打开远端 SuperA。请检查工作区是否已启动、端口和 SSH 转发权限。',
        'Could not reach SuperA. Check the remote workspace, port and SSH forwarding permissions.');
    }
    startup.throwIfAborted();
    bridge = await startSshBridge({ socketPath, remotePort: device.port, alias: device.alias });
    startup.throwIfAborted();
    master.done.then(() => close('lost'));
    bridge.closed.then(() => close('expired'));
    signal?.addEventListener('abort', cancel, { once: true });
    return { url: bridge.url, paired: bridge.paired, get expiresAt() { return bridge.expiresAt; }, close, closed };
  } catch (error) {
    if ((await close()).cleanupFailed) throw cleanupError();
    signal?.throwIfAborted();
    throw error instanceof DeviceError ? error : failed();
  }
}

async function interactive(alias, { input, output, home, signal, launch, write }) {
  if (!input.isTTY || !output.isTTY) throw new DeviceError('请在交互式终端连接，配对链接不能重定向或通过管道输出。',
    'Use an interactive terminal. Pairing links cannot be redirected or piped.');
  const lines = createInterface({ input, output, terminal: false });
  const controller = new AbortController();
  const stop = () => controller.abort();
  lines.once('close', stop);
  lines.once('line', stop);
  lines.once('error', stop);
  const until = signal ? AbortSignal.any([signal, controller.signal]) : controller.signal;
  const clear = '\x1b[H\x1b[2J';
  let connection, timer, outcome;
  try {
    write('正在连接 ' + alias + '。按回车取消。', 'Connecting to ' + alias + '. Press Enter to cancel.');
    connection = await connectDevice(alias, { home, launch, signal: until });
    output.write('\x1b[?1049h' + clear + 'SuperA · ' + alias + '\n');
    write('仅在本机浏览器打开。链接限用一次，2 分钟内有效，请勿分享。',
      'Open in a trusted browser on this computer. This private, single-use link expires in 2 minutes.');
    output.write(connection.url + '\n');
    write('按回车或 Ctrl+C 断开。', 'Press Enter or Ctrl+C to disconnect.');
    let paired = false;
    let last = Date.now();
    timer = setInterval(() => {
      const now = Date.now();
      if (now - last > 15_000) return void connection.close('sleep');
      if (now >= connection.expiresAt) return void connection.close('expired');
      last = now;
      if (!paired && connection.paired()) {
        paired = true;
        const end = new Date(connection.expiresAt).toLocaleTimeString();
        output.write(clear);
        write('已连接 ' + alias + '，授权至 ' + end + '。按回车或 Ctrl+C 断开。',
          'Connected to ' + alias + ' until ' + end + '. Press Enter or Ctrl+C to disconnect.');
      }
    }, 500);
    outcome = await connection.closed;
  } catch (error) {
    if (!until.aborted || error instanceof DeviceError) throw error;
  } finally {
    clearInterval(timer);
    lines.close();
    if (connection) {
      outcome = await connection.close();
      output.write(clear + '\x1b[?1049l');
    }
  }
  if (!outcome) return;
  if (outcome.cleanupFailed) throw cleanupError();
  const reconnect = 'supera ssh connect ' + alias;
  if (outcome.reason === 'lost') throw new DeviceError('SSH 连接意外中断。请重新运行 ' + reconnect + '。',
    'SSH connection lost. Run ' + reconnect + ' again.');
  if (outcome.reason === 'expired') write('授权已到期。请重新运行 ' + reconnect + '。',
    'The link or session expired. Run ' + reconnect + ' again.');
  else if (outcome.reason === 'sleep') write('检测到电脑休眠，SSH 已断开。请重新运行 ' + reconnect + '。',
    'SSH disconnected after a system pause. Run ' + reconnect + ' again.');
  else write('SSH 已断开，链接已失效。', 'SSH disconnected. The link is no longer valid.');
}

export async function ssh({ args = [], input = process.stdin, output = process.stdout, home, signal, launch, english = false } = {}) {
  const write = (zh, en) => output.write((english && en ? en : zh) + '\n');
  const [command, alias, flag, value] = args;
  try {
    if (!args.length || (args.length === 1 && ['-h', '--help'].includes(command))) {
      write(usage, usageEn);
      return 0;
    }
    if (process.platform === 'win32') throw new DeviceError('请在 WSL2 中运行 SSH 设备管理。', 'Use WSL2 to manage SSH devices on Windows.');
    if (command === 'list' && args.length === 1) {
      const devices = await listDevices(home);
      if (!devices.length) write('尚无设备。运行 supera ssh add <别名> 添加。', 'No devices yet. Run supera ssh add <alias>.');
      for (const device of devices) write(device.alias + '\t127.0.0.1:' + device.port);
    } else if (command === 'add' && (args.length === 2 ||
        (args.length === 4 && flag === '--port' && /^\d{1,5}$/.test(value)))) {
      const device = await addDevice(alias, value === undefined ? 4317 : Number(value), home);
      write('已保存 ' + device.alias + '。运行 supera ssh connect ' + device.alias + ' 连接。',
        'Saved ' + device.alias + '. Run supera ssh connect ' + device.alias + '.');
    } else if (command === 'remove' && args.length === 2) {
      await removeDevice(alias, home);
      write('已移除 ' + alias + ' 的本机记录。', 'Removed the local record for ' + alias + '.');
    } else if (command === 'connect' && args.length === 2) {
      validate(alias);
      await interactive(alias, { input, output, home, signal, launch, write });
    } else throw invalid();
    return 0;
  } catch (error) {
    if (error instanceof DeviceError) write(error.message, error.en);
    else if (error.code === 'EEXIST') write('别名已存在。如需更改端口，请先移除再添加。',
      'Alias already exists. Remove and re-add it to change the port.');
    else if (error.code === 'ENOENT') write('未找到设备。运行 supera ssh list 查看已保存的别名。',
      'Device not found. Run supera ssh list to see saved aliases.');
    else write('无法读取或更新 SSH 设备。请检查记录格式和目录权限。',
      'Could not read or update SSH devices. Check the records and directory permissions.');
    return 1;
  }
}

export async function main(args = process.argv.slice(2)) {
  const controller = new AbortController();
  const stop = () => controller.abort();
  const signals = ['SIGINT', 'SIGTERM', 'SIGHUP', 'SIGTSTP'];
  for (const name of signals) process.on(name, stop);
  process.stdout.on('error', stop);
  try {
    const locale = process.env.LC_ALL || process.env.LC_MESSAGES || process.env.LANG || '';
    process.exitCode = await ssh({ args, signal: controller.signal, english: /^en\b|^en_/i.test(locale) });
  } finally {
    for (const name of signals) process.off(name, stop);
    process.stdout.off('error', stop);
  }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) await main();
