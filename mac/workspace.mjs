import { access, readFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import { once } from 'node:events';

// Only a local CLI service owns this bridge. The browser never supplies a URL,
// executable name, environment, or a path to a workspace.
export async function findDesktop() {
  for (const dir of [join(homedir(), 'Applications'), '/Applications']) {
    const bundle = join(dir, 'SuperA.app/Contents');
    try {
      const exe = join(bundle, 'MacOS/SuperA');
      await access(exe);
      const info = await readFile(join(bundle, 'Info.plist'), 'utf8');
      if (info.includes('<key>SuperASharedWorkspace</key><true/>')) return desktopBridge(exe);
    } catch { /* Not installed here. */ }
  }
}

export function desktopBridge(executable, launch = spawn) {
  let child, pending;
  function close() {
    child?.stdin.end();
    child = undefined;
  }
  async function start(url) {
    const target = child = launch(executable, ['--shared-workspace'], {
      cwd: homedir(), stdio: ['pipe', 'ignore', 'ignore'],
      env: { HOME: homedir(), PATH: '/usr/bin:/bin', LANG: process.env.LANG || 'en_US.UTF-8' },
    });
    const clear = () => { if (child === target) child = undefined; };
    target.once('exit', clear);
    target.stdin.on('error', clear);
    try {
      await once(target, 'spawn');
      target.stdin.write(JSON.stringify({ type: 'ready', url }) + '\n');
    } catch (error) { clear(); throw error; }
  }
  return {
    open(url) {
      if (pending) return pending;
      if (child?.stdin.writable) return child.stdin.write('{"type":"focus"}\n');
      return pending = start(url).finally(() => { pending = undefined; });
    },
    close,
  };
}
