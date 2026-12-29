import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { findLocalInstall } from '../src/workspace/skydive.mjs';
import { createSuperA } from '../server.mjs';

test('desktop serves SkyDive separately from the required session startup modules', async t => {
  const home = await mkdtemp(join(tmpdir(), 'supera-skydive-ui-'));
  t.after(() => rm(home, { recursive: true, force: true }));
  // Static requests never need to start a real terminal.
  const previous = process.env.SUPERA_HC;
  process.env.SUPERA_HC = process.execPath;
  t.after(() => {
    if (previous == null) delete process.env.SUPERA_HC;
    else process.env.SUPERA_HC = previous;
  });
  const app = await createSuperA({ port: 0, home, defaultCwd: home });
  t.after(() => app.close());

  const seen = new Set();
  async function visit(url) {
    if (seen.has(url)) return;
    seen.add(url);
    const response = await fetch(url);
    assert.equal(response.status, 200, url);
    assert.match(response.headers.get('content-type'), /javascript/, url);
    const source = await response.text();
    // Follow static module dependencies only, including multiline named imports.
    for (const [, relative] of source.matchAll(/^(?:import|export)\s+(?:[^;'"]*?\s+from\s+)?['"](\.[^'"]+\.mjs)['"]/gm)) {
      await visit(new URL(relative, url).href);
    }
    return source;
  }
  const main = await visit(app.url + '/app.mjs');
  const sky = app.url + '/skydive.mjs';
  assert.equal(seen.has(sky), false, 'A missing SkyDive must not block app.mjs');
  assert.match(main, /import\(['"]\.\/skydive\.mjs['"]\)/);
  const integration = await visit(sky);
  assert.match(integration, /export function installSkyDive/);
  for (const name of ['status', 'action']) {
    const route = '/api/skydive/' + name;
    const method = name === 'status' ? 'GET' : 'POST';
    const denied = await fetch(app.url + route, { method, headers: { Origin: app.url } });
    assert.equal(denied.status, 403);
    const call = integration.split("request('" + route + "'")[1]?.split(');')[0];
    assert.match(call, /'X-SuperA-Local': '1'/);
  }
});

test('an explicit SkyDive checkout wins, then the personal installation', async t => {
  const home = await mkdtemp(join(tmpdir(), 'supera-skydive-install-'));
  t.after(() => rm(home, { recursive: true, force: true }));
  for (const parent of ['personal', 'nera', 'explicit']) {
    const folder = join(home, parent, 'skydive');
    await mkdir(folder, { recursive: true });
    await writeFile(join(folder, 'SkyDive-Desktop.command'), '', { mode: 0o700 });
  }
  const personal = findLocalInstall({ home, env: {} });
  assert.equal(personal.launcherPath, join(home, 'personal', 'skydive', 'SkyDive-Desktop.command'));
  const override = join(home, 'explicit', 'skydive');
  const selected = findLocalInstall({ home, env: { SKYDIVE_REPO_DIR: override } });
  assert.equal(selected.launcherPath, join(override, 'SkyDive-Desktop.command'));
});

test('direct dictation requires the same Agent, terminal generation, view and untouched composer', async () => {
  const { voiceTargetMatches, draftRecipient } = await import('../public/inbox.mjs');
  const agent = { id: 't1', createdAt: 201, revision: 'r', cwd: '/example', harness: 'codex' };
  const held = { target: draftRecipient(agent), viewRevision: 8, editor: 9 };
  assert.equal(voiceTargetMatches(held, agent, 8, 9), true);
  for (const change of [{ id: 't2' }, { createdAt: 202 }, { revision: 's' }, { harness: 'claude' }]) {
    assert.equal(voiceTargetMatches(held, { ...agent, ...change }, 8, 9), false);
  }
  assert.equal(voiceTargetMatches(held, agent, 9, 9), false);
  assert.equal(voiceTargetMatches(held, agent, 8, 10), false);
  assert.equal(voiceTargetMatches(held, null, 8, 9), false);
});
