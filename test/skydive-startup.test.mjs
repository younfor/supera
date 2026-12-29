import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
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
  assert.match(await visit(sky), /export function installSkyDive/);
});
