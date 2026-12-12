import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createRouteProfiles } from '../src/routing/route-profiles.mjs';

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
  assert.ok(Number.isSafeInteger(first.detectedAt));
  assert.equal(profiles.current().detectedAt, first.detectedAt);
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

test('DeepSeek menu reads only the local catalog and falls back to the alias if the bundle changes', async t => {
  const home = await fixture(t);
  const resources = join(home, 'Client.app', 'Contents', 'Resources');
  const cli = join(resources, 'runtime/cli/bin/dsh');
  await mkdir(join(resources, 'runtime/cli/bin'), { recursive: true });
  await writeFile(cli, '');
  await mkdir(join(home, '.dsh'));
  await writeFile(join(home, '.dsh/.credentials.yaml'), 'private');
  const source = Buffer.from(`[{id: "deepseek-flash", name: "DeepSeek-V4.1-Flash"},
    {id: 'deepseek-v4-pro', name: 'DeepSeek-V4-Pro'}, {id:'private',name:'invalid'}]`);
  const root = 'dsh/node_modules/@deepseek-ai/dsh-llm-deepseek/src/models.ts'.split('/')
    .reduceRight((file, name) => ({ files: { [name]: file } }), { size: source.length, offset: '0' });
  const json = Buffer.from(JSON.stringify(root));
  const header = Buffer.alloc(16);
  header.writeUInt32LE(4, 0);
  header.writeUInt32LE(json.length + 8, 4);
  header.writeUInt32LE(json.length + 4, 8);
  header.writeUInt32LE(json.length, 12);
  const archive = join(resources, 'app.asar');
  await writeFile(archive, Buffer.concat([header, json, source]));
  const routes = createRouteProfiles({ home,
    environment: { SUPERA_ROUTE_PROVIDER: 'dsh', SUPERA_ROUTE_ALTERNATES: 'dsh' },
    findExecutable: name => name === 'dsh' && cli, fetchImpl: assert.fail });
  const profile = await routes.refresh();
  assert.equal(profile.displayName, 'DeepSeek-V4.1-Flash');
  assert.equal(profile.model, 'deepseek-flash');
  assert.deepEqual(profile.alternatives, [{ provider: 'dsh:deepseek-v4-pro', model: 'deepseek-v4-pro', displayName: 'DeepSeek-V4-Pro' }]);
  assert.doesNotMatch(JSON.stringify(profile), /private/);
  await writeFile(archive, Buffer.alloc(16, 255));
  const fallback = await routes.refresh();
  assert.equal(fallback.model, 'deepseek-flash');
  assert.equal(fallback.displayName, undefined);
  assert.deepEqual(fallback.alternatives, []);
});

test('overlapping detection reuses one set of native checks, manual rescan replaces the snapshot', async t => {
  const home = await fixture(t);
  let calls = 0;
  const profiles = createRouteProfiles({
    home, environment: { SUPERA_ROUTE_PROVIDER: 'codex', SUPERA_ROUTE_ALTERNATES: '' },
    findExecutable: name => name, login: async () => ++calls === 1, fetchImpl: assert.fail,
  });
  const [one, two] = await Promise.all([profiles.refresh(), profiles.refresh()]);
  assert.equal(one, two);
  assert.equal(calls, 1);
  assert.equal(one.configured, true);
  assert.equal(profiles.current(), one);
  const next = await profiles.refresh();
  assert.equal(calls, 2);
  assert.equal(next.configured, false);
  assert.ok(next.detectedAt >= one.detectedAt);
  assert.equal(profiles.current(), next);
});
