// Loose-coupled local IPC bridge between SuperA and an independently installed
// SkyDive / Lightfield runtime (keeps all code repositories completely separate).
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';

export const ALLOWED_ACTIONS = new Set([
  'start',
  'stop',
  'restart',
  'clear',
  'note',
  'preview',
  'card',
  'run',
]);

// A CLI launched by a terminal can provide the PID chain of its own parents.
// Never guess from a session title, active tab, cwd or last-used time.
export function sourceTerminal(terminals, { parents, issuedAt } = {}) {
  if (!Array.isArray(parents) || parents.length > 16 ||
      !parents.every(pid => Number.isSafeInteger(pid) && pid > 1) ||
      !Number.isSafeInteger(issuedAt) || issuedAt > Date.now()) return null;
  for (const pid of parents) {
    const matches = terminals.filter(t => t.state === 'live' && t.created_ms <= issuedAt &&
      (t.pid === pid || t.foreground?.pid === pid));
    if (matches.length) return matches.length === 1 ? matches[0] : null;
  }
  return null;
}

export function defaultSockets(home = os.homedir()) {
  return {
    controlSock: path.join(home, '.local', 'state', 'skydive', 'control.sock'),
    overlaySock: path.join(home, '.local', 'state', 'lightfield', 'overlay.sock'),
    skydiveOverlaySock: path.join(home, '.local', 'state', 'skydive', 'overlay.sock'),
  };
}

function isExecutable(filePath) {
  try {
    fs.accessSync(filePath, fs.constants.X_OK);
    return fs.statSync(filePath).isFile();
  } catch {
    return false;
  }
}

export function findLocalInstall({ home = os.homedir(), env = process.env } = {}) {
  const repoCandidates = [];
  if (env.SKYDIVE_REPO_DIR) repoCandidates.push(env.SKYDIVE_REPO_DIR);
  repoCandidates.push(
    path.join(home, 'personal', 'skydive'),
    path.join(home, 'nera', 'skydive'),
    path.join(home, 'skydive'),
  );
  let launcherPath = null;
  for (const dir of repoCandidates) {
    const cand = path.join(dir, 'SkyDive-Desktop.command');
    if (isExecutable(cand)) {
      launcherPath = cand;
      break;
    }
  }
  const cliCandidates = [
    path.join(home, '.local', 'bin', 'lightfield-cli'),
    path.join(home, '.local', 'bin', 'skydive-cli'),
  ];
  const cliPath = cliCandidates.find(isExecutable) || null;
  return {
    installed: Boolean(launcherPath || cliPath),
    launcherPath,
    cliPath,
  };
}

export function sendUnixJson(socketPath, payload, timeoutMs = 1500) {
  return new Promise(resolve => {
    if (!socketPath || !fs.existsSync(socketPath)) {
      resolve(null);
      return;
    }
    let settled = false;
    const finish = value => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      socket.destroy();
      resolve(value);
    };
    const socket = net.createConnection(socketPath);
    let buffer = '';
    const timer = setTimeout(() => finish(null), timeoutMs);
    socket.on('error', () => finish(null));
    socket.on('connect', () => {
      try {
        socket.write(JSON.stringify(payload) + '\n');
      } catch {
        finish(null);
      }
    });
    socket.on('data', chunk => {
      buffer += chunk.toString('utf8');
      const nl = buffer.indexOf('\n');
      if (nl !== -1) {
        try {
          finish(JSON.parse(buffer.slice(0, nl)));
        } catch {
          finish(null);
        }
      } else if (buffer.length > 256 * 1024) {
        finish(null);
      }
    });
    socket.on('end', () => {
      if (!buffer.trim()) {
        finish(null);
        return;
      }
      try {
        finish(JSON.parse(buffer.trim().split('\n')[0]));
      } catch {
        finish(null);
      }
    });
  });
}

export async function readSkyDiveStatus(opts = {}) {
  const home = opts.home || os.homedir();
  const sockets = { ...defaultSockets(home), ...opts };
  const install = opts.install || findLocalInstall({ home, env: opts.env || process.env });
  const [live, lfStandalone, sdStandalone] = await Promise.all([
    sendUnixJson(sockets.controlSock, { op: 'status' }, 1200),
    sendUnixJson(sockets.overlaySock, { op: 'status' }, 800),
    sendUnixJson(sockets.skydiveOverlaySock, { op: 'status' }, 800),
  ]);
  const standalone = lfStandalone || sdStandalone;
  const running = Boolean(live && live.ok);
  const standaloneRunning = Boolean(standalone && standalone.ok);
  const activeMode = running ? 'skydive' : (standaloneRunning ? 'standalone' : 'idle');
  return {
    installed: Boolean(install.installed || running || standaloneRunning),
    launcherAvailable: Boolean(install.launcherPath),
    cliAvailable: Boolean(install.cliPath),
    running,
    standaloneRunning,
    activeMode,
    pid: running ? live.pid : (standaloneRunning ? standalone.pid : null),
    toolMode: running ? Boolean(live.toolMode) : false,
    speakEnabled: running ? Boolean(live.speakEnabled) : false,
    overlayVisible: running ? Boolean(live.overlayVisible) : (standaloneRunning ? Boolean(standalone.overlayVisible) : false),
    lightfieldActive: standaloneRunning ? Boolean(standalone.lightfieldActive) : false,
  };
}

function runCommand(cmd, args, timeoutMs = 6000, input) {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { stdio: [input == null ? 'ignore' : 'pipe', 'pipe', 'pipe'] });
    if (input != null) {
      child.stdin.on('error', () => {}); // child exit is handled below
      child.stdin.end(input);
    }
    let stdout = '';
    let stderr = '';
    const timer = setTimeout(() => {
      child.kill('SIGTERM');
      reject(new Error('Command timed out'));
    }, timeoutMs);
    child.stdout.on('data', d => { stdout += d.toString('utf8'); });
    child.stderr.on('data', d => { stderr += d.toString('utf8'); });
    child.on('error', err => {
      clearTimeout(timer);
      reject(err);
    });
    child.on('close', code => {
      clearTimeout(timer);
      resolve({ code, stdout: stdout.trim(), stderr: stderr.trim() });
    });
  });
}

async function waitForSocket(socketPath, timeoutMs = 8000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const res = await sendUnixJson(socketPath, { op: 'status' }, 400);
    if (res && res.ok) return res;
    await new Promise(r => setTimeout(r, 250));
  }
  return null;
}

export async function runSkyDiveAction(action, body = {}, opts = {}) {
  if (typeof action !== 'string' || !ALLOWED_ACTIONS.has(action)) {
    return { ok: false, error: 'unsupported_action' };
  }
  const home = opts.home || os.homedir();
  const sockets = { ...defaultSockets(home), ...opts };
  const install = opts.install || findLocalInstall({ home, env: opts.env || process.env });

  if (action === 'start' || action === 'restart') {
    if (!install.launcherPath) {
      return { ok: false, error: 'launcher_not_found' };
    }
    if (action === 'restart') {
      try {
        await runCommand('/usr/bin/pkill', ['-f', 'pipeline_lab/desktop.py'], 3000);
      } catch { /* ignore if not running */ }
      await new Promise(r => setTimeout(r, 600));
    }
    // Launch via macOS `open` so Terminal.app owns the process and retains Screen Recording permission.
    await runCommand('/usr/bin/open', [install.launcherPath], 5000);
    const live = await waitForSocket(sockets.controlSock, 8000);
    return { ok: true, action, running: Boolean(live && live.ok), status: await readSkyDiveStatus(opts) };
  }

  if (action === 'stop') {
    let stopped = false;
    try {
      const res = await runCommand('/usr/bin/pkill', ['-f', 'pipeline_lab/desktop.py'], 3000);
      if (res.code === 0) stopped = true;
    } catch { /* ignore */ }
    for (const sock of [sockets.overlaySock, sockets.skydiveOverlaySock]) {
      const res = await sendUnixJson(sock, { op: 'quit' }, 1000);
      if (res && res.ok) stopped = true;
    }
    await new Promise(r => setTimeout(r, 350));
    return { ok: true, action, stopped, status: await readSkyDiveStatus(opts) };
  }

  if (action === 'clear') {
    let cleared = false;
    for (const sock of [sockets.controlSock, sockets.overlaySock, sockets.skydiveOverlaySock]) {
      const res = await sendUnixJson(sock, { op: 'clear', all: true, animated: true }, 1200);
      if (res && res.ok) cleared = true;
    }
    return { ok: true, action, cleared };
  }

  if (action === 'note') {
    const payload = { op: 'note', action: 'toggle', keepOnTop: true };
    const direct = await sendUnixJson(sockets.controlSock, payload, 1500)
      || await sendUnixJson(sockets.overlaySock, payload, 1500);
    if (direct && direct.ok) return { ok: true, action, result: direct };
    if (install.cliPath) {
      const r = await runCommand(install.cliPath, ['note', '--action', 'toggle'], 8000);
      return { ok: r.code === 0, action, output: r.stdout || r.stderr };
    }
    return { ok: false, error: 'no_running_host' };
  }

  if (action === 'preview') {
    if (!install.cliPath) {
      return { ok: false, error: 'cli_not_found' };
    }
    const sub = path.basename(install.cliPath) === 'skydive-cli' ? 'lightfield' : 'render';
    const r = await runCommand(install.cliPath, [sub, '--preview', '--slow', '--duration', '10'], 10000);
    return { ok: r.code === 0, action, output: r.stdout || r.stderr };
  }

  if (action === 'card') {
    const text = String(body.text || '').trim().slice(0, 2400);
    if (!text) return { ok: false, error: 'empty_text' };
    const title = String(body.title || 'SuperA').trim().slice(0, 80);
    // The local server owns the port. Pass only the identity of the displayed
    // terminal, never a cached title, a working directory or an arbitrary URL.
    const { id, createdAt, harness, revision = '' } = body.source || {};
    if (body.source && (!/^t[0-9a-z]+$/.test(id) || !Number.isSafeInteger(createdAt) ||
        createdAt < 1 || typeof harness !== 'string' || !harness || typeof revision !== 'string')) {
      return { ok: false, error: 'invalid_card_source' };
    }
    const source = { ...(body.source && { id, createdAt, harness, revision }), port: opts.port };
    const payload = {
      op: 'card',
      superaSource: source,
      title,
      text,
      position: 'top_right',
      color: 'cyan',
      duration: 45,
      replace: true,
      animate: true,
    };
    const direct = await sendUnixJson(sockets.controlSock, payload, 1500)
      || await sendUnixJson(sockets.overlaySock, payload, 1500);
    if (direct && direct.ok) return { ok: true, action, result: direct };
    if (install.cliPath) {
      const origin = path.basename(install.cliPath) === 'lightfield-cli'
        ? ['--supera-source', JSON.stringify(source)] : [];
      const r = await runCommand(install.cliPath, [...origin, 'card', '--title', title, '--duration', '45', '--stdin'], 30000, text);
      return { ok: r.code === 0, action, output: r.stdout || r.stderr };
    }
    return { ok: false, error: 'no_running_host' };
  }

  if (action === 'run') {
    const text = String(body.text || '').trim().slice(0, 800);
    if (!text) return { ok: false, error: 'empty_text' };
    const res = await sendUnixJson(sockets.controlSock, { op: 'run', text }, 4000);
    if (!res) return { ok: false, error: 'skydive_not_running' };
    return { ok: Boolean(res.ok), action, result: res };
  }

  return { ok: false, error: 'unsupported_action' };
}
