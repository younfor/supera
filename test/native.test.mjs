import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { once } from 'node:events';
import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { promisify } from 'node:util';
import WebSocket from 'ws';
import { coreEnvironment, createSuperA } from '../server.mjs';

const execute = promisify(execFile);

async function openTerminal(url, id, cols = 93, rows = 27, child) {
  const address = new URL(child ? '/child-terminal' : '/terminal', url);
  address.protocol = 'ws:';
  address.search = new URLSearchParams({ sessionId: id, cols, rows, ...(child && { child: child.id, created: child.created, revision: '' }) });
  const socket = new WebSocket(address, { origin: url });
  const chunks = [];
  let attached = false;
  let failure;
  socket.on('error', error => { failure = error; });
  socket.on('message', (data, binary) => {
    if (binary) {
      chunks.push(data);
      socket.send(JSON.stringify({ type: 'credit', bytes: data.length }));
    } else {
      const event = JSON.parse(data);
      // Replay can finish and emit 'hydrated' between two waitUntil polls.
      if (event.type === 'status' && event.status === 'attached') attached = true;
      if (event.type === 'error') failure = new Error(event.error);
    }
  });
  async function waitUntil(condition) {
    for (let attempt = 0; attempt < 120; ++attempt) {
      if (failure) throw failure;
      if (condition()) return;
      await delay(50);
    }
    throw new Error('Timed out waiting for PTY output or acknowledgment');
  }
  try {
    await waitUntil(() => attached);
  } catch (error) {
    socket.terminate();
    throw error;
  }
  return {
    send: text => socket.send(Buffer.from(text)),
    resize: (cols, rows) => socket.send(JSON.stringify({ type: 'resize', cols, rows })),
    wait: pattern => waitUntil(() => pattern.test(Buffer.concat(chunks).toString('utf8'))),
    async close() {
      if (socket.readyState === WebSocket.CLOSED) return;
      const closed = once(socket, 'close');
      socket.close();
      await closed;
    },
  };
}

test('real herdr-core preserves isolated PTYs and manual titles through a server restart', {
  skip: process.env.SUPERA_TEST_NATIVE !== '1',
  timeout: 45_000,
}, async () => {
  const home = await mkdtemp(join(tmpdir(), 'supera-test-'));
  const work = join(home, 'project with spaces');
  const picked = join(work, '项目 A');
  const hidden = join(work, '.隐藏');
  const file = join(work, 'notes.txt');
  await mkdir(picked, { recursive: true });
  await Promise.all([
    mkdir(hidden),
    mkdir(join(work, 'b-folder')),
    mkdir(join(work, 'A-folder')),
    writeFile(file, 'not a directory'),
    symlink(picked, join(work, 'linked folder')),
    symlink(join(work, 'does-not-exist'), join(work, 'broken link')),
  ]);
  const env = await coreEnvironment(home);
  const originalShell = process.env.SHELL;
  process.env.SHELL = '/bin/sh';
  let app;
  let first;
  let second;
  try {
    const opened = [];
    // An upgrade may leave an opt-in marker from the old terminal picker.
    await writeFile(join(home, 'extension-available-terminals.enabled'), '');
    app = await createSuperA({ port: 0, home, defaultCwd: work, desktopWindow: { open: url => opened.push(url), close() {} } });
    const openWindow = (origin, args) => fetch(app.url + '/api/desktop/open', {
      method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/json' }, body: JSON.stringify(args),
    });
    assert.equal((await openWindow('https://example.invalid', {})).status, 403);
    assert.equal((await openWindow(app.url, { url: 'http://localhost:1' })).status, 400);
    assert.equal((await openWindow(app.url, {})).status, 200);
    assert.deepEqual(opened, [app.url]);
    async function launch(title, cwd) {
      const response = await fetch(app.url + '/api/sessions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: app.url },
        body: JSON.stringify({ harness: 'shell', title, cwd, category: '初始分类' }),
      });
      const result = await response.json();
      assert.equal(response.status, 201, JSON.stringify(result));
      return result.session;
    }
    const blocked = await fetch(app.url + '/api/sessions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: 'https://example.invalid' },
      body: '{"harness":"shell"}',
    });
    assert.equal(blocked.status, 403);
    assert.equal((await fetch(app.url + '/api/sessions/tzzzzzz/model')).status, 404);
    function directories(body, origin = app.url) {
      return fetch(app.url + '/api/directories', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: origin },
        body: JSON.stringify(body),
      });
    }
    assert.equal((await directories({}, 'https://example.invalid')).status, 403);
    assert.equal((await directories({ path: 'relative' })).status, 400);
    assert.equal((await directories({ path: file })).status, 404);
    assert.equal((await (await directories({ path: '~' })).json()).path, await realpath(homedir()));
    for (const cwd of [file, 'relative', join(work, 'missing')]) {
      const invalid = await fetch(app.url + '/api/route/plan', {
        method: 'POST', headers: { 'Content-Type': 'application/json', Origin: app.url },
        body: JSON.stringify({ text: '继续', cwd, createOnly: true, inbox: true, defaultHarness: 'codex' }),
      });
      assert.equal(invalid.status, 400);
      assert.match((await invalid.json()).error, /工作目录/);
    }
    const directory = await (await directories({})).json();
    assert.equal(directory.path, await realpath(work));
    assert.equal(directory.parent, await realpath(home));
    assert.equal(directory.home, homedir());
    const names = directory.entries.map(entry => entry.name);
    assert.equal(names.length, 4);
    assert.deepEqual(new Set(names), new Set(['A-folder', 'b-folder', 'linked folder', '项目 A']));
    assert.ok(names.indexOf('A-folder') < names.indexOf('b-folder'));
    const withHidden = await (await directories({ path: work, showHidden: true })).json();
    assert.ok(withHidden.entries.some(entry => entry.name === '.隐藏'));
    const followed = await (await directories({ path: join(work, 'linked folder') })).json();
    assert.equal(followed.path, await realpath(picked));
    assert.equal(followed.parent, directory.path);
    const rootDirectory = await (await directories({ path: '/' })).json();
    assert.equal(rootDirectory.path, '/');
    assert.equal(rootDirectory.parent, null);

    const alpha = await launch('终端甲');
    const beta = await launch('终端乙', directory.entries.find(entry => entry.name === '项目 A').path);
    assert.notEqual(alpha.id, beta.id);
    assert.equal(alpha.title, '终端甲');
    assert.equal(alpha.cwd, await realpath(work));
    assert.equal(beta.cwd, await realpath(picked));
    const initialList = await (await fetch(app.url + '/api/sessions')).json();
    assert.equal(initialList.sessions.length, 2);
    // An outdated client must not receive the full inventory in place of the retired layout view.
    const legacy = await fetch(app.url + '/api/sessions?view=desks', { headers: { 'X-SuperA-Local': '1' } });
    assert.equal(legacy.status, 400);
    assert.equal((await legacy.json()).sessions, undefined);
    for (const id of ['desks', 'collaboration', 'available-terminals', 'changes']) {
      assert.equal(Object.hasOwn(initialList.extensions, id), false);
      for (const suffix of ['css', 'mjs']) {
        assert.equal((await fetch(app.url + '/extensions/' + id + '.' + suffix)).status, 404);
      }
      const response = await fetch(app.url + '/api/settings/extensions/' + id, {
        method: 'PATCH', headers: { Origin: app.url, 'Content-Type': 'application/json', 'X-SuperA-Local': '1' },
        body: JSON.stringify({ enabled: true }),
      });
      assert.equal(response.status, 404);
    }
    const retired = new WebSocket(app.url.replace(/^http/, 'ws') + '/local-terminal', { origin: app.url });
    await assert.rejects(once(retired, 'open'));
    const background = await (await fetch(app.url + '/api/sessions?view=activity')).json();
    assert.deepEqual(Object.keys(background), ['sessions']);
    assert.equal(background.sessions.length, 2);
    for (const session of background.sessions) {
      assert.deepEqual(Object.keys(session).sort(), ['id', 'state', 'updatedAt']);
      assert.ok([alpha.id, beta.id].includes(session.id));
    }
    const renameFolder = (previous, name, origin = app.url) => fetch(app.url + '/api/categories', {
      method: 'PATCH', headers: { 'Content-Type': 'application/json', Origin: origin },
      body: JSON.stringify({ previous, name }),
    });
    assert.equal((await renameFolder('初始分类', '出行', 'https://example.invalid')).status, 403);
    assert.equal((await renameFolder('初始分类', '已归档')).status, 400);
    const folder = await (await renameFolder('初始分类', '出行')).json();
    assert.deepEqual(new Set(folder.ids), new Set([alpha.id, beta.id]));
    const listAfter = await (await fetch(app.url + '/api/sessions')).json();
    assert.ok(listAfter.sessions.every(s => s.category === '出行'));
    assert.equal((await renameFolder('出行', '初始分类')).status, 200);
    for (const method of ['GET', 'POST']) {
      const old = await fetch(app.url + '/api/route/local', { method, headers: { Origin: app.url } });
      assert.equal(old.status, 404);
    }

    const path = app.url + '/api/sessions/' + alpha.id + '/chat';
    const history = await fetch(path);
    const etag = history.headers.get('etag');
    assert.equal(history.status, 200);
    assert.match(etag, /^"[a-zA-Z0-9_-]+"$/);
    assert.equal(history.headers.get('cache-control'), 'no-store');
    const same = await fetch(path, { headers: { 'If-None-Match': etag } });
    assert.equal(same.status, 304);
    assert.equal(same.headers.get('cache-control'), 'no-store');
    assert.equal(await same.text(), '');
    const fresh = await fetch(path, { headers: { 'If-None-Match': '"stale"' } });
    assert.equal(fresh.status, 200);
    assert.deepEqual(await fresh.json(), await history.json());

    first = await openTerminal(app.url, alpha.id);
    first.send('stty -echo; printf "SIZE:%s\\n" "$(stty size)"\r');
    await first.wait(/SIZE:27 93/);
    first.resize(102, 34);
    first.send('printf "RESIZED:%s\\n" "$(stty size)"\r');
    await first.wait(/RESIZED:34 102/);
    first.send('export SUPERA_MARKER="终端还在"; printf "SCOPED:%s\\n" "$SUPERA_MARKER"\r');
    await first.wait(/SCOPED:终端还在/);
    function rename(id, title, origin = app.url) {
      return fetch(app.url + '/api/sessions/' + id, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Origin: origin },
        body: JSON.stringify({ title }),
      });
    }
    assert.equal((await rename(alpha.id, '外部改名', 'https://example.invalid')).status, 403);
    assert.equal((await rename(alpha.id, '  ')).status, 400);
    assert.equal((await rename(alpha.id, 42)).status, 400);
    assert.equal((await rename(alpha.id, '🪴'.repeat(81))).status, 400);
    assert.equal((await rename('tzzzzzz', '找不到的会话')).status, 404);
    const renameResponse = await rename(alpha.id, '  终端甲 🪴  ');
    const renamed = await renameResponse.json();
    assert.equal(renameResponse.status, 200, JSON.stringify(renamed));
    assert.deepEqual(renamed.session, { ...alpha, title: '终端甲 🪴' });
    await execute(process.env.SUPERA_HC || 'hc', [
      'label', alpha.id, 'supera.title=过时的自动标题', 'supera.titleSource=generated',
    ], { env, timeout: 8000 });
    first.send('sleep 40\r');
    await delay(150);
    first.send('\x03');
    first.send('printf "INTERRUPTED:%s\\n" "$SUPERA_MARKER"\r');
    await first.wait(/INTERRUPTED:终端还在/);
    function archive(id, archived, origin = app.url) {
      return fetch(app.url + '/api/sessions/' + id + '/archive', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Origin: origin },
        body: JSON.stringify({ archived }),
      });
    }
    assert.equal((await archive(alpha.id, true, 'https://example.invalid')).status, 403);
    const shellModel = await fetch(app.url + '/api/sessions/' + alpha.id + '/model');
    assert.equal(shellModel.status, 200);
    assert.deepEqual(await shellModel.json(), { model: null });
    const modelOperation = (path, method, origin = app.url) => fetch(app.url + '/api/sessions/' + alpha.id + path, {
      method,
      headers: { 'Content-Type': 'application/json', Origin: origin },
      ...(method === 'PATCH' && { body: JSON.stringify({ model: 'test-model' }) }),
    });
    assert.equal((await modelOperation('/models', 'GET')).status, 409);
    assert.equal((await modelOperation('/claude-models', 'GET')).status, 409);
    assert.equal((await modelOperation('/claude-models', 'PATCH')).status, 409);
    assert.equal((await modelOperation('/claude-models', 'PATCH', 'https://example.invalid')).status, 403);
    assert.equal((await modelOperation('/model', 'PATCH')).status, 409);
    assert.equal((await modelOperation('/model', 'PATCH', 'https://example.invalid')).status, 403);
    assert.equal((await modelOperation('/model-picker', 'POST')).status, 409);
    assert.equal((await modelOperation('/model-picker', 'POST', 'https://example.invalid')).status, 403);
    assert.equal((await archive(alpha.id, 'yes')).status, 400);
    assert.equal((await archive('tzzzzzz', true)).status, 404);
    const archiveResponse = await archive(alpha.id, true);
    const archived = await archiveResponse.json();
    assert.equal(archiveResponse.status, 200, JSON.stringify(archived));
    assert.deepEqual(archived.session, { ...renamed.session, archived: true, archiveScope: 'workspace' });
    assert.deepEqual(await (await archive(alpha.id, true)).json(), archived);
    const afterArchive = await (await fetch(app.url + '/api/sessions?view=activity')).json();
    assert.deepEqual(afterArchive.sessions.map(s => s.id), [beta.id]);
    await assert.rejects(openTerminal(app.url, alpha.id), /会话不可连接/);
    first.send('printf "ARCHIVED:%s\\n" "$SUPERA_MARKER"\r');
    await first.wait(/ARCHIVED:终端还在/);
    await first.close();
    first = null;

    second = await openTerminal(app.url, beta.id);
    second.send('printf "CWD:%s\\n" "${PWD##*/}"\r');
    await second.wait(/CWD:项目 A/);
    second.send('printf "OTHER:[%s]\\n" "$SUPERA_MARKER"\r');
    await second.wait(/OTHER:\[\]/);
    await second.close();
    second = null;

    // A nested PTY stays owned by its parent and cannot be reached via a
    // different session, a stale handle or the normal terminal URL.
    const core = process.env.SUPERA_HC || 'hc';
    const spawned = await execute(core, ['run', '--json', '--bg', '--parent', beta.id,
      '--name', 'nested-check', '--', '/bin/sh', '-c', 'read value; echo "NESTED-$value"'], { env, timeout: 8000 });
    const childId = JSON.parse(spawned.stdout).address;
    const inventory = await (await fetch(app.url + '/api/sessions')).json();
    const child = inventory.sessions.find(s => s.id === beta.id).subtasks.find(t => t.id === childId);
    assert.ok(child && !child.finished);
    assert.equal(inventory.sessions.length, 2);
    await assert.rejects(openTerminal(app.url, childId));
    await assert.rejects(openTerminal(app.url, beta.id, 80, 25, { ...child, created: child.created + 1 }));
    await assert.rejects(openTerminal(app.url, alpha.id, 80, 25, child));
    const nested = await openTerminal(app.url, beta.id, 80, 25, child);
    try {
      nested.send('QUIET-42\r');
      await nested.wait(/NESTED-QUIET-42/);
    } finally { await nested.close(); }
    const inspect = () => fetch(app.url + '/api/sessions/' + beta.id + '/extensions/subtasks', {
      method: 'POST', headers: { Origin: app.url, 'Content-Type': 'application/json' },
      body: JSON.stringify({ child: child.id, created: child.created }),
    });
    for (let i = 0; i < 30; i++) {
      if ((await (await inspect()).json()).finished) break;
      await delay(40);
    }
    assert.match((await (await inspect()).json()).text, /NESTED-QUIET-42/);
    await assert.rejects(openTerminal(app.url, beta.id, 80, 25, child));
    for (const enabled of [false, true]) {
      const response = await fetch(app.url + '/api/settings/extensions/subtasks', {
        method: 'PATCH', headers: { Origin: app.url, 'Content-Type': 'application/json' },
        body: JSON.stringify({ enabled }),
      });
      assert.equal(response.status, 200);
      assert.equal((await inspect()).status, enabled ? 200 : 403);
    }
    await app.close();
    app = await createSuperA({ port: 0, home, defaultCwd: work });
    const resumed = await (await fetch(app.url + '/api/sessions')).json();
    assert.deepEqual(new Set(resumed.sessions.map(session => session.id)), new Set([alpha.id, beta.id]));
    assert.deepEqual(resumed.sessions.find(session => session.id === alpha.id), archived.session);
    assert.equal(resumed.sessions.find(session => session.id === beta.id).title, '终端乙');
    const restore = await archive(alpha.id, false);
    assert.equal(restore.status, 200);
    assert.deepEqual(await restore.json(), renamed);
    first = await openTerminal(app.url, alpha.id);
    first.send('printf "RESUMED:%s\\n" "$SUPERA_MARKER"\r');
    await first.wait(/RESUMED:终端还在/);
    first.send('exit\r');
    let finished;
    for (let attempt = 0; attempt < 20; ++attempt) {
      const { sessions } = await (await fetch(app.url + '/api/sessions')).json();
      finished = sessions.find(session => session.id === alpha.id);
      if (finished?.state === 'finished') break;
      await delay(50);
    }
    assert.equal(finished?.state, 'finished');
    const finishedRename = await rename(alpha.id, '已完成的终端');
    const updated = await finishedRename.json();
    assert.equal(finishedRename.status, 200, JSON.stringify(updated));
    assert.deepEqual(updated.session, { ...finished, title: '已完成的终端' });
  } finally {
    await first?.close();
    await second?.close();
    await app?.close();
    if (originalShell === undefined) delete process.env.SHELL;
    else process.env.SHELL = originalShell;
    await execute(process.env.SUPERA_HC || 'hc', ['server', 'stop'], { env, timeout: 8000 }).catch(() => {});
    await rm(env.XDG_RUNTIME_DIR, { recursive: true, force: true });
    await rm(home, { recursive: true, force: true });
  }
});
