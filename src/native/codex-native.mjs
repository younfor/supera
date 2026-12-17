import { spawn } from 'node:child_process';
import { constants } from 'node:os';
import { isAbsolute } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { checkCodexSocketDirectory, openCodex, readPrivateCodexSocket } from './codex-rpc.mjs';

const STARTUP_TIMEOUT_MS = 15_000;
const STOP_TIMEOUT_MS = 2_000;
const SIGNALS = ['SIGINT', 'SIGTERM', 'SIGHUP'];

class StartupError extends Error {}

function launch(executable, args, stdio) {
  const child = spawn(executable, args, { shell: false, stdio });
  const done = new Promise(resolve => {
    child.once('error', () => resolve({ failed: true }));
    child.once('exit', (code, signal) => resolve({ code, signal }));
  });
  return { child, done };
}

function running(entry) {
  const child = entry?.child;
  return child?.pid && child.exitCode === null && child.signalCode === null;
}

function signalExitCode(signal) {
  return 128 + (constants.signals[signal] ?? constants.signals.SIGTERM);
}

async function stopServer(server) {
  if (!running(server)) return;
  server.child.kill('SIGTERM');
  const timer = setTimeout(() => {
    if (running(server)) server.child.kill('SIGKILL');
  }, STOP_TIMEOUT_MS);
  try {
    await server.done;
  } finally {
    clearTimeout(timer);
  }
}

async function main(executable, socketPath) {
  if (!executable || !isAbsolute(executable)) throw new StartupError('An absolute Codex executable path is required');
  await checkCodexSocketDirectory(socketPath);
  if (await readPrivateCodexSocket(socketPath)) throw new StartupError('Codex control socket already exists');

  let signal;
  let terminal;
  let server;
  const forwardSignal = received => {
    signal = received;
    const active = terminal ?? server;
    if (running(active)) active.child.kill(received);
  };
  for (const name of SIGNALS) process.on(name, forwardSignal);

  try {
    const endpoint = `unix://${socketPath}`;
    const http = process.argv[4] === '--openai-http' ? await import('./codex-http.mjs') : null;
    const autoReview = process.argv[http ? 5 : 4] === '--auto-review';
    const args = ['app-server', '--listen', endpoint];
    // The remote TUI selects the model. Its app-server owns the thread defaults.
    const settings = {};
    let index = 4 + Number(Boolean(http)) + Number(autoReview);
    while (process.argv[index] === '-c') {
      const arg = process.argv[index + 1];
      const match = /^(model_reasoning_effort|service_tier)="([a-z][a-z0-9_-]{0,31})"$/.exec(arg);
      if (!match) throw new StartupError('Invalid Codex launch preference');
      settings[match[1]] = match[2];
      args.push('-c', arg);
      index += 2;
    }
    // Only choose the reviewer. --approve-for-me would also replace the sandbox.
    if (autoReview) args.push('-c', 'approvals_reviewer="auto_review"');
    // The terminal daemon can have inherited a different environment.
    if (http) args.push(...http.httpServerArgs());
    server = launch(executable, args, 'ignore');
    let serverExited = false;
    server.done.then(() => { serverExited = true; });
    const deadline = Date.now() + STARTUP_TIMEOUT_MS;
    while (!await readPrivateCodexSocket(socketPath)) {
      if (signal) return signalExitCode(signal);
      if (serverExited) throw new StartupError('Codex app server exited before creating its control socket');
      if (Date.now() >= deadline) throw new StartupError('Timed out waiting for the Codex control socket');
      await delay(50);
    }
    if (signal) return signalExitCode(signal);
    if (serverExited) throw new StartupError('Codex app server exited during startup');

    if (http) {
      // Validate the actual app server before allowing the TUI to start a thread.
      const client = await openCodex(socketPath);
      try {
        const snapshot = await client.request('config/read', { includeLayers: true, cwd: process.cwd() });
        await http.verifyHttpConfig(snapshot, await client.request('configRequirements/read', {}), true, autoReview, settings);
      } finally { client.close(); }
      if (signal) return signalExitCode(signal);
    }
    const model = process.argv.at(-2) === '--model' ? process.argv.slice(-2) : [];
    const resume = process.argv[index] === '--resume' ? process.argv[index + 1] : null;
    if (resume !== null && !/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(resume)) {
      throw new StartupError('Invalid Codex resume id');
    }
    // The TUI can block on an update before it connects to the app server.
    // A provisional terminal is hidden until SuperA verifies its thread ID.
    terminal = launch(executable, [
      '--remote', endpoint, '-c', 'check_for_update_on_startup=false',
      ...(resume ? ['resume', resume] : model),
    ], 'inherit');
    const outcome = await terminal.done;
    if (outcome.failed) throw new StartupError('Could not start the native Codex terminal');
    return outcome.signal ? signalExitCode(outcome.signal) : (outcome.code ?? 1);
  } finally {
    await stopServer(server);
    for (const name of SIGNALS) process.removeListener(name, forwardSignal);
  }
}

try {
  process.exitCode = await main(process.argv[2], process.argv[3]);
} catch (error) {
  const message = error instanceof StartupError || error.status === 409 || error?.code?.startsWith?.('CODEX_SOCKET_')
    ? error.message : 'Could not start native Codex';
  console.error(`SuperA: ${message}`);
  process.exitCode = 1;
}
