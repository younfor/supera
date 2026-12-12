#!/usr/bin/env node
import { once } from 'node:events';
import { networkInterfaces } from 'node:os';
import { createInterface } from 'node:readline/promises';
import { pathToFileURL } from 'node:url';
import { lanPeers, startLan } from '../mac/lan.mjs';

const usage = `SuperA · 连接手机
  node devices/share.mjs                      选择网卡并确认共享
  node devices/share.mjs --interface en0      预选网卡，仍需确认
  node devices/share.mjs --link               显示一次性链接
  node devices/share.mjs --list               仅列出可选的私网 IPv4
  node devices/share.mjs --help               查看说明

仅限可信的同一局域网，明文 HTTP。手机可读取会话、操作终端及访问文件。
2 分钟内配对一台设备，授权最长 1 小时。按回车或 Ctrl+C 随时撤销。
`;

export function choices(interfaces) {
  const options = [];
  for (const [name, entries] of Object.entries(interfaces)) {
    // Only conventional Ethernet/Wi-Fi adapters. Skip VPNs, containers and bridges.
    if (!/^(en|eth|wl)[\w.-]+$/.test(name)) continue;
    for (const item of entries || []) {
      if (item.family !== 'IPv4' || item.internal) continue;
      try { lanPeers(item.address, { [name]: [item] }); }
      catch { continue; }
      options.push({ name, address: item.address, cidr: item.cidr });
    }
  }
  return options;
}

async function connectLocal() {
  const { createSuperA } = await import('../server.mjs');
  return createSuperA({ port: 0, defaultCwd: process.env.SUPERA_WORKDIR || process.cwd() });
}

export async function invitation(url, output, linkOnly) {
  if (!linkOnly) {
    try {
      const { default: qr } = await import('qrcode-terminal');
      let code;
      // Never let the dependency print a code to stdout on its own.
      qr.generate(url, { small: true }, text => { code = text.trimEnd(); });
      const rows = code.split('\n');
      const border = '█'.repeat(rows[0].length + 6);
      if (output.columns >= border.length && output.rows >= rows.length + 6) {
        const tiles = [border, border, ...rows.map(row => '███' + row + '███'), border, border];
        return tiles.map(row => '\x1b[97;40m' + row + '\x1b[0m').join('\n');
      }
    } catch { /* A checkout without optional QR support can still pair. */ }
  }
  return url;
}

// Dependencies are replaceable for loopback-only tests. No CLI option can
// supply a service URL or change the network limits enforced by startLan.
export async function share({
  args = [], input = process.stdin, output = process.stdout, signal,
  interfaces = networkInterfaces, create = connectLocal, listen = startLan,
  render = invitation, interval = 1000,
} = {}) {
  const write = text => output.write(text + '\n');
  if (args.includes('--help') || args.includes('-h')) {
    write(usage);
    return 0;
  }
  let adapter, linkOnly = false, list = false;
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--list') list = true;
    else if (args[i] === '--link') linkOnly = true;
    else if (args[i] === '--interface' && !adapter && args[i + 1] && !args[i + 1].startsWith('-')) adapter = args[++i];
    else {
      write('参数无效。请运行 node devices/share.mjs --help。');
      return 1;
    }
  }
  if (!list && (!input.isTTY || !output.isTTY)) {
    write('请在交互式终端运行。配对信息不能通过管道或重定向输出。');
    return 1;
  }
  const options = choices(interfaces()).filter(item => !adapter || adapter === item.name);
  if (!options.length) {
    write('没有可用的局域网地址。请检查 Wi-Fi 或以太网连接。');
    return 1;
  }
  options.forEach(({ name, address }, i) => write((i + 1) + '. ' + name + '  ' + address));
  if (list || signal?.aborted) return 0;

  const lines = createInterface({ input, output, terminal: false });
  const controller = new AbortController();
  const stop = () => controller.abort();
  const question = prompt => lines.question(prompt, { signal: controller.signal });
  lines.once('close', stop);
  signal?.addEventListener('abort', stop, { once: true });
  let app, session, timer, alternate = false;
  try {
    const index = options.length === 1 ? 0 : Number(await question('选择网卡编号（回车取消） › ')) - 1;
    const selected = options[index];
    if (!selected) return 0;
    const available = () => choices(interfaces()).some(item => item.name === selected.name && item.cidr === selected.cidr);
    write('仅在可信的同一局域网内使用。明文 HTTP 可能被监听。请勿录屏、转发或在公共网络开启。');
    write('配对手机可查看会话、操作终端及访问文件。2 分钟内仅限一台设备配对，授权最长 1 小时。');
    const answer = await question('在 ' + selected.address + ' 开启共享？输入 yes 确认，回车取消 › ');
    if (answer.trim().toLowerCase() !== 'yes' || controller.signal.aborted) return 0;
    lines.once('line', stop);
    app = await create();
    if (controller.signal.aborted) return 0;
    if (!available()) throw Error('network changed');
    session = await listen({ origin: app.url, address: selected.address });
    const display = await render(session.url, output, linkOnly);
    if (controller.signal.aborted || !available()) return 0;

    // Use the alternate screen so an expired QR/link is not left in
    // scrollback after pairing or exit. Never print errors containing a URL.
    alternate = true;
    output.write('\x1b[?1049h\x1b[H\x1b[2J');
    write(display);
    write('请在 2 分钟内扫码或打开配对链接。按回车停止共享。');
    let paired = false;
    let previous = Date.now();
    timer = setInterval(() => {
      const now = Date.now();
      try {
        if (now >= session.expiresAt || now - previous > 15000 || !available()) return stop();
        previous = now;
        if (!paired && session.paired()) {
          paired = true;
          output.write('\x1b[H\x1b[2J');
          write('已连接一台设备。按回车或 Ctrl+C 停止共享。');
          write('本机浏览器可打开 ' + app.url);
          write('自动断开时间 ' + new Date(session.expiresAt).toLocaleTimeString());
        }
      } catch { stop(); }
    }, interval);
    if (!controller.signal.aborted) await once(controller.signal, 'abort');
    return 0;
  } catch {
    if (controller.signal.aborted) return 0;
    write('共享未能启动。请检查网络、依赖和工作区权限。');
    return 1;
  } finally {
    clearInterval(timer);
    signal?.removeEventListener('abort', stop);
    lines.close();
    if (alternate) output.write('\x1b[H\x1b[2J\x1b[?1049l');
    await session?.close();
    if (session) write('已停止共享，配对链接已失效。');
    await app?.close();
  }
}

export async function main(args = process.argv.slice(2)) {
  const controller = new AbortController();
  const stop = () => controller.abort();
  const signals = ['SIGINT', 'SIGTERM', 'SIGHUP', 'SIGTSTP'];
  for (const name of signals) process.once(name, stop);
  process.stdout.on('error', stop);
  try {
    process.exitCode = await share({ args, signal: controller.signal });
  } catch {
    console.error('无法完成共享。请检查终端和网络状态。');
    process.exitCode = 1;
  } finally {
    for (const name of signals) process.off(name, stop);
    process.stdout.off('error', stop);
  }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) await main();
