import assert from 'node:assert/strict';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { ALLOWED_ACTIONS, readSkyDiveStatus, runSkyDiveAction, sendUnixJson } from '../src/workspace/skydive.mjs';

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

    const source = { id: 't7', createdAt: 53, revision: 'a', harness: 'codex', port: 999 };
    const cliPath = path.join(dir, 'lightfield-cli');
    fs.writeFileSync(cliPath, `#!/bin/sh
printf '%s\n' "$@" > "${dir}/args"
cat > "${dir}/content"
`, { mode: 0o700 });
    const cardOpts = { ...opts, port: 1234, install: { cliPath } };
    const card = { title: 'A <title>', text: '测试 <script> {{answer}}', source };
    assert.equal((await runSkyDiveAction('card', card, cardOpts)).ok, true);
    const args = fs.readFileSync(path.join(dir, 'args'), 'utf8').trim().split('\n');
    assert.deepEqual(JSON.parse(args[1]), { ...source, port: 1234 });
    assert.equal(args[0], '--supera-source');
    assert.equal(args[2], 'render');
    assert.ok(!args.join(' ').includes('测试'));
    assert.match(fs.readFileSync(path.join(dir, 'content'), 'utf8'), /测试 &lt;script&gt; &#123;&#123;answer/);
    assert.ok(!seen.some(req => req.op === 'card'));
    assert.equal((await runSkyDiveAction('card', { ...card, source: null }, cardOpts)).ok, false);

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
  assert.match(serverSource, /\['\/skydive\.mjs',\s*\['public\/skydive\.mjs'/);
  assert.match(serverSource, /readSkyDiveStatus\(\{ home: homedir\(\) \}\)/);
  assert.match(serverSource, /runSkyDiveAction\(body\.action, body, \{ home: homedir\(\), port: server\.address\(\)\.port \}\)/);
  const clientSource = fs.readFileSync(new URL('../public/skydive.mjs', import.meta.url), 'utf8');
  assert.match(clientSource, /'X-SuperA-Local':\s*'1'/);
});
