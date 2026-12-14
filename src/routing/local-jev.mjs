import { spawn } from 'node:child_process';
import { existsSync, lstatSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';

const script = fileURLToPath(new URL('./local-jev.py', import.meta.url));
const idleMs = 5 * 60 * 1000;

// Only an explicit opt-in can start a worker. Cached weights survive opt-out.
export function createLocalModel(home, launch = spawn) {
  const cache = join(home, 'laya-v1');
  const preference = join(home, 'edgejev.enabled');
  function optedIn() {
    try {
      const marker = lstatSync(preference, { throwIfNoEntry: false });
      return marker?.isFile() && marker.size === 0;
    } catch { return false; }
  }
  // This hint only controls the label. The worker verifies both hashes before loading.
  const off = () => ({ state: 'off', ...(existsSync(join(cache, 'edgejev.json')) && { cached: true }) });
  let state = off();
  let child;
  let pending;
  let sequence = 0;
  let timer;

  function finish(value) {
    if (!pending) return;
    const call = pending;
    pending = null;
    call.signal.removeEventListener('abort', call.cancel);
    call.resolve(value);
  }

  function stop(next = 'off', stage) {
    clearTimeout(timer);
    finish();
    const old = child;
    child = null;
    state = next === 'off' ? off() : { state: next, ...(stage && { stage }) };
    if (old?.pid && old.exitCode === null) {
      // Own process group includes pip during first-run installation.
      try { process.kill(-old.pid, 'SIGTERM'); } catch { old.kill(); }
    }
  }

  function idle() {
    clearTimeout(timer);
    timer = setTimeout(() => stop('idle'), idleMs);
    timer.unref();
  }

  function start() {
    if (child) return;
    const env = { PYTHONUTF8: '1', HF_HUB_OFFLINE: '1' };
    for (const key of ['HOME', 'PATH', 'TMPDIR', 'HTTPS_PROXY', 'HTTP_PROXY', 'NO_PROXY', 'SSL_CERT_FILE']) {
      if (process.env[key]) env[key] = process.env[key];
    }
    state = { state: 'install' };
    try {
      child = launch('python3', ['-I', '-u', script, cache], {
        env, detached: true, shell: false, stdio: ['pipe', 'pipe', 'ignore'],
      });
    } catch {
      stop('error', 'install');
      return;
    }
    const worker = child;
    const failed = () => { if (child === worker) stop('error', state.state); };
    worker.once('error', failed);
    worker.once('exit', failed);
    worker.stdin.on('error', failed);
    createInterface({ input: worker.stdout }).on('line', line => {
      if (worker !== child) return;
      let msg;
      try { msg = JSON.parse(line); } catch { return; }
      if (msg.id && msg.id === pending?.id) finish(msg.answer);
      if (['install', 'verify', 'download', 'loading', 'ready'].includes(msg.state)) {
        state = { state: msg.state };
        if (msg.state === 'download') Object.assign(state, { progress: msg.progress, received: msg.received, total: msg.total });
        if (msg.state === 'ready') idle();
      }
    });
  }

  return {
    status: () => state,
    restore() {
      if (optedIn()) start();
    },
    toggle(enabled) {
      // Commit the user's choice before starting or stopping the worker.
      if (enabled) {
        if (!optedIn()) writeFileSync(preference, '', { flag: 'wx', mode: 0o600 });
        start();
      } else {
        if (optedIn()) rmSync(preference, { force: true });
        stop();
      }
      return state;
    },
    close: () => stop(),
    async infer(text, route, signal, onLocal) {
      if (state.state === 'idle') start();
      if (signal.aborted) return;
      if (state.state !== 'ready' || pending) {
        onLocal?.(pending ? 'busy' : state.state);
        return;
      }
      onLocal?.('started');
      idle();
      return new Promise(resolve => {
        const id = ++sequence;
        const cancel = () => finish();
        pending = { id, signal, resolve, cancel };
        signal.addEventListener('abort', cancel, { once: true });
        child.stdin.write(JSON.stringify({ id, text, route }) + '\n');
      });
    },
  };
}
