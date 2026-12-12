import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createRouteProfiles } from '../route-profiles.mjs';

async function fixture(t) {
  const home = await mkdtemp(join(tmpdir(), 'supera-profiles-'));
  t.after(() => rm(home, { recursive: true, force: true }));
  const models = ['gpt-6-luna', 'gpt-6.2-astra', 'gpt-reserve', '--flag'].map(slug => ({
    slug, visibility: slug === 'gpt-reserve' ? 'hide' : 'list', supported_reasoning_levels: [{ effort: 'low' }],
  }));
  await mkdir(join(home, '.codex'));
  await writeFile(join(home, '.codex', 'models_cache.json'), JSON.stringify({ identity: 'private', models }));
  return home;
}

test('detect visible routing models again after login, with no probe or account identity', async t => {
  const home = await fixture(t);
  let signedIn = false;
  const profiles = createRouteProfiles({
    home, environment: { SUPERA_ROUTE_PROVIDER: 'dsh', SUPERA_ROUTE_ALTERNATES: 'codex' },
    findExecutable: name => name, login: () => signedIn, fetchImpl: assert.fail,
  });
  const first = await profiles.refresh();
  assert.deepEqual(first.alternatives, []);
  assert.ok(first.needsLogin.includes('Codex'));
  signedIn = true;
  const second = await profiles.refresh();
  assert.deepEqual(second.alternatives, [
    { provider: 'codex:gpt-6-luna', model: 'gpt-6-luna' }, { provider: 'codex', model: 'gpt-6.2-astra' },
  ]);
  assert.equal(profiles.alternatives.get('codex:gpt-6-luna').model, 'gpt-6-luna');
  assert.doesNotMatch(JSON.stringify(second), /private|reserve|flag/);
  signedIn = false;
  await profiles.refresh();
  assert.equal(profiles.alternatives.size, 0);
});

test('local discovery reads only explicit private config and bounded loopback lists without credentials', async t => {
  const home = await fixture(t);
  const folder = join(home, '.config', 'supera');
  await mkdir(folder, { recursive: true });
  await writeFile(join(folder, '.env'), 'DEEPSEEK_API_KEY=private-key\nSUPERA_ROUTE_BASE_URL=https://example.invalid/v1\nSUPERA_ROUTE_MODEL=custom');
  const seen = [];
  const profiles = createRouteProfiles({
    home, environment: { SUPERA_ROUTE_API_KEY: 'other-private-key' }, findExecutable: () => null,
    async fetchImpl(url, options) {
      seen.push([url, options.redirect, options.headers]);
      return Response.json({ data: [{ id: 'local-small' }, { id: 'embed-1' }, { id: 'w spaces' }] });
    },
  });
  const result = await profiles.refresh();
  assert.deepEqual(seen, [['http://127.0.0.1:11434/v1/models', 'error', undefined], ['http://127.0.0.1:1234/v1/models', 'error', undefined]]);
  assert.deepEqual(result.alternatives.map(p => p.provider), ['deepseek', 'http:custom', 'ollama:local-small', 'studio:local-small']);
  assert.doesNotMatch(JSON.stringify(result), /private|\.invalid/);
});
