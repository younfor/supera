import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { access, mkdtemp, rm } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { HerdrClient } from '../herdr.mjs';
import { coreEnvironment, createSuperA } from '../server.mjs';

const run = promisify(execFile);
const samples = 45;
const abort = new AbortController();

async function measure(fn) {
  const elapsed = [];
  for (let n = 0; n < samples; n++) {
    abort.signal.throwIfAborted();
    const start = performance.now();
    await fn();
    elapsed.push(performance.now() - start);
  }
  elapsed.sort((a, b) => a - b);
  const percentile = p => Number(elapsed[Math.ceil(samples * p) - 1].toFixed(2));
  return { p50: percentile(.5), p95: percentile(.95) };
}

async function benchmark() {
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
    env = await coreEnvironment(home);
    const client = () => new HerdrClient({ executable, env, cwd });
    app = await createSuperA({ port: 0, defaultCwd: cwd, home });
    const sessions = async init => {
      const response = await fetch(app.url + '/api/sessions', { ...init, signal: abort.signal });
      assert.equal(response.status, init ? 201 : 200);
      return response.json();
    };
    const start = performance.now();
    await app.warmup();
    const warmupMs = Number((performance.now() - start).toFixed(2));
    assert.deepEqual((await sessions()).sessions, [], 'Expected a fresh, isolated session');
    for (let n = 0; n < 3; n++) {
      await sessions({
        method: 'POST', headers: { Origin: app.url, 'Content-Type': 'application/json' },
        body: JSON.stringify({ harness: 'shell', cwd }),
      });
    }
    const list = async client => assert.equal((await client.request('terminal.list', { all: true })).terminals.length, 3);
    shared = client();
    await shared.connect();
    const fresh = await measure(async () => {
      const one = client();
      try { await one.connect(); await list(one); } finally { one.close(); }
    });
    const reused = await measure(() => list(shared));
    const http = await measure(async () => assert.equal((await sessions()).sessions.length, 3));
    console.log({ samples, unit: 'ms', warmupMs, fresh, reused, http });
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
await benchmark();
