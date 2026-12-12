import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { copyFile, mkdir, mkdtemp, realpath, rename, rm, stat } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { test } from 'node:test';
import { promisify } from 'node:util';
import { HerdrClient } from '../src/native/herdr.mjs';
import { coreEnvironment, createSuperA } from '../server.mjs';

const execute = promisify(execFile);

test('first Shell survives a Mac helper replacement with a warm core and no holder', {
  skip: process.platform !== 'darwin' || process.env.SUPERA_TEST_NATIVE !== '1',
  timeout: 45_000,
}, async t => {
  const source = await realpath(process.env.SUPERA_HC || (await execute('/usr/bin/which', ['hc'])).stdout.trim());
  const bundle = dirname(dirname(dirname(source)));
  const bundled = basename(bundle) === 'Herdr Core.app' && source === join(bundle, 'Contents/MacOS/herdr-core');
  const cwd = await mkdtemp('/private/tmp/supera-upgrade-');
  const home = join(cwd, 'workspace');
  const installed = join(cwd, 'SuperA.app');
  const replacement = join(cwd, 'replacement.app');
  const backup = join(cwd, 'previous.app');
  const helper = path => join(path, 'Contents/Helpers', bundled ? 'Herdr Core.app/Contents/MacOS/herdr-core' : 'hc');
  const executable = helper(installed);
  const previous = { ...process.env };
  let env, app, cleanup;

  async function copy(path) {
    const dir = join(path, 'Contents/Helpers');
    await mkdir(dir, { recursive: true });
    // Keep the signed helper bundle intact. An unpacked hc CLI also works.
    if (bundled) await execute('/usr/bin/ditto', [bundle, join(dir, 'Herdr Core.app')], { cwd, env });
    else await copyFile(source, helper(path));
  }

  async function status() {
    const client = new HerdrClient({ executable, env, cwd });
    try {
      await client.connect();
      return await client.request('server.status');
    } finally { client.close(); }
  }

  try {
    // Only the copied executable, this test's home and its private runtime
    // may reach the daemon, including during cleanup or failure recovery.
    for (const key of Object.keys(process.env)) delete process.env[key];
    Object.assign(process.env, {
      HOME: cwd, TMPDIR: cwd, PATH: '/usr/bin:/bin:/usr/sbin:/sbin', SHELL: '/bin/sh',
      SUPERA_HC: executable, SUPERA_ROUTE_PROVIDER: 'http', SUPERA_ROUTE_ALTERNATES: '',
    });
    env = await coreEnvironment(home);
    await copy(installed);
    await copy(replacement);
    assert.notEqual((await stat(executable)).ino, (await stat(helper(replacement))).ino);
    const options = { home, defaultCwd: cwd, port: 0 };
    app = await createSuperA(options);
    cleanup = executable;
    await app.warmup();
    const before = await status();
    assert.equal(before.live, 0);
    assert.equal(before.holder, null);
    assert.deepEqual(before.holders, []);
    await app.close();
    app = null;

    // Reuse the daemon and launch path exactly as an in-place app update does.
    await rename(installed, backup);
    cleanup = helper(backup);
    await rename(replacement, installed);
    cleanup = executable;
    const stale = await status();
    assert.equal(stale.pid, before.pid);
    assert.equal(stale.holder, null);
    assert.deepEqual(stale.holders, []);

    // Observe the real RPC responses, including the rejection before spawn.
    const runs = [];
    const request = HerdrClient.prototype.request;
    t.mock.method(HerdrClient.prototype, 'request', async function (method, ...args) {
      try {
        const result = await request.call(this, method, ...args);
        if (method === 'terminal.run') runs.push(result.address);
        return result;
      } catch (error) {
        if (method === 'terminal.run') runs.push({ kind: error.kind, staleCore: error.staleCore });
        throw error;
      }
    });
    app = await createSuperA(options);
    await app.warmup();
    const response = await fetch(app.url + '/api/sessions', {
      method: 'POST', headers: { Origin: app.url, 'Content-Type': 'application/json' },
      body: JSON.stringify({ harness: 'shell', title: '升级后首次启动' }),
    });
    const body = await response.json();
    assert.deepEqual(runs[0], { kind: 'unavailable', staleCore: true }, 'Expected a real holder/core build mismatch');
    assert.equal(response.status, 201, JSON.stringify(body));
    assert.equal(body.session.harness, 'shell');
    assert.deepEqual(runs.slice(1), [body.session.id]);
    const after = await status();
    assert.notEqual(after.pid, before.pid);
    assert.equal(after.live, 1);
    assert.equal(after.finished, 0);
    const { sessions } = await (await fetch(app.url + '/api/sessions')).json();
    assert.deepEqual(sessions.map(s => s.id), [body.session.id]);
  } finally {
    try {
      await app?.close();
    } finally {
      try {
        if (cleanup) await execute(cleanup, ['server', 'stop'], { cwd, env, timeout: 8000 });
      } finally {
        for (const key of Object.keys(process.env)) delete process.env[key];
        Object.assign(process.env, previous);
        if (env) await rm(env.XDG_RUNTIME_DIR, { recursive: true, force: true });
        await rm(cwd, { recursive: true, force: true });
      }
    }
  }
});
