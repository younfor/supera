import assert from 'node:assert/strict';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { sourceTerminal, ALLOWED_ACTIONS, readSkyDiveStatus, runSkyDiveAction, sendUnixJson } from '../src/workspace/skydive.mjs';

function startMockUnixServer(sockPath, handler) {
  return new Promise((resolve, reject) => {
    const server = net.createServer(conn => {
      let buf = '';
      conn.on('data', chunk => {
        buf += chunk.toString('utf8');
        const nl = buf.indexOf('\n');
        if (nl === -1) return;
        const req = JSON.parse(buf.slice(0, nl));
        const res = handler(req);
        conn.end(JSON.stringify(res) + '\n');
      });
    });
    server.on('error', reject);
    server.listen(sockPath, () => resolve(server));
  });
}

test('readSkyDiveStatus and runSkyDiveAction communicate cleanly over Unix control.sock', async () => {
  const dir = fs.mkdtempSync(path.join('/tmp', 'sup-sd-'));
  const controlSock = path.join(dir, 'control.sock');
  const overlaySock = path.join(dir, 'overlay.sock');
  const seen = [];
  const server = await startMockUnixServer(controlSock, req => {
    seen.push(req);
    if (req.op === 'status') {
      return { ok: true, mode: 'skydive', pid: 4242, toolMode: true, speakEnabled: true, overlayVisible: false };
    }
    if (req.op === 'card') return { ok: true, op: 'card', mode: 'skydive' };
    if (req.op === 'note') return { ok: true, op: 'note', mode: 'skydive' };
    if (req.op === 'clear') return { ok: true, op: 'clear', mode: 'skydive' };
    if (req.op === 'run') return { ok: true, op: 'run', handled: 'agent', mode: 'skydive' };
    return { ok: false, error: 'unknown' };
  });

  try {
    const opts = {
      controlSock,
      overlaySock,
      skydiveOverlaySock: path.join(dir, 'sd-ov.sock'),
      install: { installed: true, launcherPath: '/tmp/fake.command', cliPath: '/tmp/fake-cli' },
    };

    const st = await readSkyDiveStatus(opts);
    assert.equal(st.running, true);
    assert.equal(st.activeMode, 'skydive');
    assert.equal(st.pid, 4242);
    assert.equal(st.toolMode, true);
    assert.equal(st.speakEnabled, true);

    const rCard = await runSkyDiveAction('card', { title: 'SuperA · Architecture', text: '### 结论\n- ok' }, opts);
    assert.equal(rCard.ok, true);
    assert.equal(seen.at(-1).op, 'card');
    assert.equal(seen.at(-1).title, 'SuperA · Architecture');

    const rNote = await runSkyDiveAction('note', {}, opts);
    assert.equal(rNote.ok, true);
    assert.equal(seen.at(-1).op, 'note');

    const rRun = await runSkyDiveAction('run', { text: '查一下状态' }, opts);
    assert.equal(rRun.ok, true);
    assert.equal(seen.at(-1).op, 'run');

    const rClear = await runSkyDiveAction('clear', {}, opts);
    assert.equal(rClear.ok, true);
    assert.equal(rClear.cleared, true);

    const rBad = await runSkyDiveAction('exec_arbitrary_shell', {}, opts);
    assert.equal(rBad.ok, false);
    assert.equal(rBad.error, 'unsupported_action');

    const rEmptyCard = await runSkyDiveAction('card', { text: '   ' }, opts);
    assert.equal(rEmptyCard.ok, false);
    assert.equal(rEmptyCard.error, 'empty_text');
  } finally {
    await new Promise(r => server.close(r));
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('readSkyDiveStatus falls back to standalone Lightfield host and idle cleanly', async () => {
  const dir = fs.mkdtempSync(path.join('/tmp', 'sup-lf-'));
  const controlSock = path.join(dir, 'missing-control.sock');
  const overlaySock = path.join(dir, 'overlay.sock');
  const server = await startMockUnixServer(overlaySock, () => ({
    ok: true,
    mode: 'standalone',
    pid: 9001,
    lightfieldActive: true,
    overlayVisible: false,
  }));

  try {
    const st = await readSkyDiveStatus({
      controlSock,
      overlaySock,
      skydiveOverlaySock: path.join(dir, 'missing-sd.sock'),
      install: { installed: true, launcherPath: null, cliPath: '/tmp/lightfield-cli' },
    });
    assert.equal(st.running, false);
    assert.equal(st.standaloneRunning, true);
    assert.equal(st.activeMode, 'standalone');
    assert.equal(st.lightfieldActive, true);
    assert.equal(st.pid, 9001);
  } finally {
    await new Promise(r => server.close(r));
    fs.rmSync(dir, { recursive: true, force: true });
  }

  const missing = await sendUnixJson(path.join(os.tmpdir(), 'definitely-missing-skydive.sock'), { op: 'status' }, 200);
  assert.equal(missing, null);
  assert.equal(ALLOWED_ACTIONS.has('start'), true);
});

test('SuperA rail-footer and popover markup wire SkyDive controls', () => {
  const html = fs.readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');
  assert.match(html, /id="skydive-toggle"/);
  assert.match(html, /popovertarget="skydive-panel"/);
  assert.match(html, /id="skydive-panel"/);
  assert.match(html, /id="skydive-pin-reply"/);
  const serverSource = fs.readFileSync(new URL('../server.mjs', import.meta.url), 'utf8');
  assert.match(serverSource, /readSkyDiveStatus\(\{ home: homedir\(\) \}\)/);
  assert.match(serverSource, /runSkyDiveAction\(body\.action, body, \{ home: homedir\(\), port: server\.address\(\)\.port \}\)/);
});


test('pinned card binds the actual session generation and the local desktop port', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lf-pin-'));
  const overlaySock = path.join(dir, 'overlay.sock');
  let packet;
  const server = await startMockUnixServer(overlaySock, req => { packet = req; return { ok: true }; });
  t.after(() => { server.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  const source = { id: 't21', createdAt: 762, harness: 'codex', revision: 'a' };
  const opts = { home: dir, overlaySock, port: 45678 };
  const res = await runSkyDiveAction('card', { text: 'test', source: { ...source, port: 7, cwd: '/unused' } }, opts);
  assert.ok(res.ok);
  assert.deepEqual(packet.superaSource, { ...source, port: 45678 });
  assert.equal((await runSkyDiveAction('card', { text: 'test', source: { id: 'latest' } }, opts)).ok, false);
});

test('identify only an unambiguous ancestor that existed when the card appeared', () => {
  const outer = { state: 'live', pid: 42, created_ms: 10 };
  const inner = { state: 'live', pid: 82, created_ms: 11, foreground: { pid: 83 } };
  const source = { parents: [83, 82, 42], issuedAt: 15 };
  assert.equal(sourceTerminal([outer, inner], source), inner);
  assert.equal(sourceTerminal([inner, { ...inner }], source), null);
  assert.equal(sourceTerminal([{ ...inner, created_ms: 18 }], source), null);
  assert.equal(sourceTerminal([outer], { ...source, parents: [1] }), null);
  assert.equal(sourceTerminal([{ ...inner, state: 'finished' }], source), null);
});
