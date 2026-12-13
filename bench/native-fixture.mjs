import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { access, mkdtemp, rm } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { HerdrClient } from '../src/native/herdr.mjs';
import { coreEnvironment, createSuperA } from '../server.mjs';

const run = promisify(execFile);
export const samples = 45;
const abort = new AbortController();

export async function measure(fn) {
  const elapsed = [];
  for (let n = 0; n < samples; n++) {
    abort.signal.throwIfAborted();
    const start = performance.now();
    await fn(n);
    elapsed.push(performance.now() - start);
  }
  elapsed.sort((a, b) => a - b);
  const percentile = p => Number(elapsed[Math.ceil(samples * p) - 1].toFixed(2));
  return { p50: percentile(.5), p95: percentile(.95) };
}

export async function nativeFixture(benchmark, { stubCodex = false } = {}) {
  if (!process.env.SUPERA_HC) throw new Error('Set SUPERA_HC to the path of a local hc executable.');
  const executable = resolve(process.env.SUPERA_HC);
  await access(executable);
  const previous = { cwd: process.cwd(), env: { ...process.env } };
  const cwd = await mkdtemp(process.platform === 'darwin' ? '/private/tmp/supera-list-' : '/tmp/supera-list-');
  const home = join(cwd, 'state');
  let env, app, shared;
  try {
    // No inherited HC_SOCKET, agent profiles, shell startup files or user workspace.
    process.chdir(cwd);
    // Mutate the native environment too: os.homedir() uses it directly.
    for (const key of Object.keys(process.env)) delete process.env[key];
    Object.assign(process.env, {
      HOME: cwd, TMPDIR: cwd, PATH: '/usr/bin:/bin:/usr/sbin:/sbin', SHELL: '/bin/sh',
      SUPERA_HC: executable, SUPERA_ROUTE_PROVIDER: 'http', SUPERA_ROUTE_ALTERNATES: '',
    });
    // Register an idle PTY for routing fixtures. No CLI login or agent runs.
    if (stubCodex) process.env.SUPERA_CODEX = '/bin/cat';
    env = await coreEnvironment(home);
    const client = () => new HerdrClient({ executable, env, cwd });
    app = await createSuperA({ port: 0, defaultCwd: cwd, home });
    const request = async (path, body, { method = 'POST', status = body && path === 'sessions' ? 201 : 200 } = {}) => {
      abort.signal.throwIfAborted();
      const response = await fetch(app.url + '/api/' + path, {
        signal: abort.signal, redirect: 'error',
        ...(body && {
          method, headers: { Origin: app.url, 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        }),
      });
      assert.equal(response.status, status, path);
      return response.json();
    };
    const start = performance.now();
    await app.warmup();
    const warmupMs = Number((performance.now() - start).toFixed(2));
    const snapshot = await request('sessions');
    assert.deepEqual(snapshot.sessions, [], 'Expected a fresh, isolated session');
    assert.equal(snapshot.router.configured, false);
    assert.deepEqual(snapshot.router.alternatives, []);
    shared = client();
    await shared.connect();
    await benchmark({ request, cwd, client, shared, warmupMs, url: app.url });
  } finally {
    shared?.close();
    try {
      await app?.close();
    } finally {
      try {
        if (app) await run(executable, ['server', 'stop'], { cwd, env, timeout: 8000 });
      } finally {
        for (const key of Object.keys(process.env)) delete process.env[key];
        Object.assign(process.env, previous.env);
        process.chdir(previous.cwd);
        if (env) await rm(env.XDG_RUNTIME_DIR, { recursive: true, force: true });
        await rm(cwd, { recursive: true, force: true });
      }
    }
  }
}

for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => abort.abort());
