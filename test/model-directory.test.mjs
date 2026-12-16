import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm, writeFile, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { claudeDefaultLabel, claudeDirectory, codexDirectory, codexDiscovery } from '../src/native/model-directory.mjs';
import { matchingModels, modelSource, catalogRows } from '../public/controls.mjs';

async function fixture(t) {
  const home = await mkdtemp(join(tmpdir(), 'supera-model-directory-'));
  t.after(() => rm(home, { recursive: true, force: true }));
  const cwd = join(home, 'project');
  await mkdir(join(cwd, '.claude'), { recursive: true });
  await mkdir(join(home, '.claude'));
  const env = { HOME: home, CODEX_HOME: home };
  const write = (name, data) => writeFile(join(home, name), JSON.stringify(data));
  return { home, cwd, env, write };
}

test('Claude without Magpie discovers settings, project overrides, aliases and cached options independently', async t => {
  const { cwd, env, write } = await fixture(t);
  const basic = await claudeDirectory(cwd, env);
  assert.deepEqual(basic.discovered.map(m => m.id), ['sonnet', 'opus', 'haiku']);
  assert.ok(basic.discovered.every(m => !m.magpie && !m.subscription));
  await write('.claude/settings.json', {
    model: 'sonnet', env: { ANTHROPIC_DEFAULT_SONNET_MODEL: 'custom-sonnet', ANTHROPIC_AUTH_TOKEN: 'private',
      ANTHROPIC_CUSTOM_MODEL_OPTION: 'lab/one', ANTHROPIC_CUSTOM_MODEL_OPTION_NAME: 'Local' },
    modelOverrides: { 'claude-opus': 'lab/two' }, availableModels: ['sonnet', 'opus', '--no', 'sk-private'],
  });
  await write('.claude.json', { additionalModelOptionsCache: [
    { value: 'claude-demo', label: 'Demo', description: 'private' }, { value: 'skip', disabled: true },
  ] });
  await write('project/.claude/settings.json', { model: 'project-old', modelPicker: { options: [{ model: 'unexpected' }] } });
  await write('project/.claude/settings.local.json', { model: 'project-new', env: { ANTHROPIC_MODEL: 'other' } });
  const result = await claudeDirectory(cwd, env);
  assert.deepEqual(result.models, []);
  assert.deepEqual(result.discovered.map(m => m.id), ['other', 'project-new', 'lab/one', 'custom-sonnet', 'lab/two', 'opus', 'claude-demo']);
  assert.doesNotMatch(JSON.stringify(result), /private|unexpected|project-old|skip|--no/);
});

test('Claude keeps local choices and Magpie distinct and never forwards unsafe labels, links or diagnostics', async t => {
  const { cwd, env, home, write } = await fixture(t);
  await write('.claude/settings.json', { model: 'x', modelPicker: { replaceBuiltInOptions: true, options: [
    { model: 'x', label: 'Native' }, { model: 'codex/demo[1m]', label: 'Demo · ChatGPT', description: 'via Magpie' },
    { model: 'invalid', label: {} },
  ] }, modelSettings: { 'codex/demo': {}, example: {} }, env: { ANTHROPIC_CUSTOM_MODEL_OPTION: 'x',
    ANTHROPIC_MODEL: 'https://private', ANTHROPIC_SMALL_FAST_MODEL: 'sk-private' } });
  await write('bad', { model: 'private' });
  await symlink(join(home, 'bad'), join(cwd, '.claude', 'settings.json'));
  const result = await claudeDirectory(cwd, env);
  assert.deepEqual(result.models.map(m => [m.id, !!m.magpie]), [['x', false], ['codex/demo[1m]', true]]);
  assert.deepEqual(result.discovered.map(m => m.id), ['example']);
  assert.doesNotMatch(JSON.stringify(result), /private/);
});

test('Claude attributes a native plan only with recent account usage, never over a proxy', async t => {
  const { cwd, env, write } = await fixture(t);
  await write('.claude.json', { oauthAccount: { accountUuid: 'private' }, cachedUsageUtilization: {
    accountUuid: 'private', fetchedAtMs: Date.now(), utilization: { five_hour: { utilization: 12, resets_at: new Date(Date.now() + 3600000).toISOString() } },
  } });
  const direct = await claudeDirectory(cwd, env);
  assert.equal(direct.discovered[0].subscription, 'Claude Code');
  assert.doesNotMatch(JSON.stringify(direct), /private/);
  const proxied = await claudeDirectory(cwd, { ...env, ANTHROPIC_MODEL: 'claude-demo', ANTHROPIC_BASE_URL: 'http://private' });
  assert.equal(proxied.discovered[0].subscription, undefined);
});

const list = { data: [{ model: 'demo', displayName: 'Demo', description: 'private' },
  { model: 'demo' }, { model: 'hidden', hidden: true }, { model: 'sk-private' }] };
const account = { type: 'chatgpt', email: 'private' };

test('Codex distinguishes the native CLI, explicit profiles and providers sharing the same ID', () => {
  const config = { model: 'demo', model_provider: 'openai', profiles: {
    lab: { model_provider: 'studio', model: 'demo' }, second: { model_provider: 'studio', model: 'demo' },
    invalid: { model: 'https://private' }, plugin: { model_provider: 'gateway', model: 'beta' },
  }, model_providers: { studio: { base_url: 'https://private' }, gateway: { name: 'Magpie' } } };
  const directory = codexDirectory({ config, account, list });
  assert.equal(directory.subscription, 'ChatGPT');
  assert.deepEqual(directory.models, [{ id: 'demo', label: 'Demo' }]);
  assert.deepEqual(directory.discovered.map(m => [m.id, m.provider, !!m.magpie]), [['demo', 'studio', false], ['beta', 'gateway', true]]);
  assert.doesNotMatch(JSON.stringify(directory), /private|hidden/);
  assert.equal(codexDirectory({ config, account: { type: 'apiKey' }, list }).subscription, undefined);
  assert.equal(codexDirectory({ config: { openai_base_url: 'https://private' }, account, list }).subscription, undefined);
  const merged = matchingModels([...directory.discovered, ...directory.models], '', ['demo']);
  assert.equal(merged[0].label, 'Demo');
  assert.equal(merged.length, 3);
  assert.equal(modelSource({ harness: 'codex', subscription: 'ChatGPT' }, directory.discovered[0]).kind, 'third');
  const native = { id: 'demo', source: { name: 'ChatGPT', title: 'demo' } };
  const gateway = { id: 'codex/demo', source: { name: 'ChatGPT', magpie: true, title: 'Demo' } };
  assert.equal(catalogRows('claude', [gateway], 'codex', [native])[0].source.magpie, true);
});

test('Claude launch only labels a default resolved inside the launch catalog', async t => {
  const { cwd, env, write } = await fixture(t);
  await write('.claude/settings.json', { model: 'opus', env: { ANTHROPIC_DEFAULT_OPUS_MODEL: 'studio/opus' },
    modelPicker: { options: [{ model: 'studio/opus', label: 'Opus' }] } });
  const launch = () => claudeDirectory(cwd, env, { launch: true });
  assert.equal((await launch()).defaultModel, 'studio/opus');
  await write('project/.claude/settings.json', { deniedModels: ['studio/opus'] });
  assert.equal((await launch()).defaultModel, undefined);
});

test('Codex launch defaults use only visible workspace options and advertised settings', () => {
  const entry = { model: 'demo', isDefault: true, supportedReasoningEfforts: [
    { reasoningEffort: 'high' }, { reasoningEffort: 'xhigh' }, { reasoningEffort: 'bad flag' },
  ], defaultReasoningEffort: 'high', serviceTiers: [{ id: 'priority', description: 'private' }] };
  const catalog = { data: [entry, { model: 'hidden', hidden: true }] };
  const result = codexDirectory({ config: { model_reasoning_effort: 'xhigh', service_tier: 'priority' }, list: catalog });
  assert.equal(result.defaultModel, 'demo');
  assert.equal(result.defaultFast, true);
  assert.deepEqual(result.models, [{ id: 'demo', label: 'demo', efforts: ['high', 'xhigh'], defaultEffort: 'xhigh', supportsFast: true }]);
  assert.equal(codexDirectory({ config: { model: 'hidden' }, list: catalog }).defaultModel, undefined);
  assert.equal(codexDirectory({ config: { model_provider: 'custom' }, list: catalog }).defaultModel, undefined);
});

test('Codex discovery shares reads, returns the cache first and never promotes a profile to the live picker', async t => {
  const { home, env, cwd, write } = await fixture(t);
  await write('models_cache.json', { models: [{ slug: 'old', visibility: 'list' }] });
  let count = 0, time = 1, resolve;
  const read = async (exe, root, child, requests) => {
    count++;
    assert.equal(child.SUPERA_ROUTE_API_KEY, undefined);
    assert.equal(requests[0].params.cwd, cwd);
    assert.equal(requests[1].params.refreshToken, false);
    assert.equal(requests[2].params.modelProvider, 'openai');
    assert.deepEqual(requests.map(r => r.method), ['config/read', 'account/read', 'model/list']);
    if (count > 1) throw Error('offline');
    return new Promise(done => { resolve = done; });
  };
  const browse = codexDiscovery('codex', home, { read, env: { ...env, SUPERA_ROUTE_API_KEY: 'private' }, now: () => time });
  const first = await browse(cwd, null, true);
  assert.equal(first.refreshing, true);
  assert.equal(first.models[0].id, 'old');
  const waiting = browse(cwd);
  resolve([{ config: { model: 'other' } }, { account }, list]);
  const fresh = await waiting;
  assert.equal(fresh.models[0].id, 'demo');
  const live = { provider: 'openai', models: [{ id: 'demo' }], model: 'demo' };
  const merged = await browse(cwd, live);
  assert.deepEqual(merged.models, live.models);
  assert.deepEqual(merged.discovered.map(m => m.id), ['other']);
  assert.equal(count, 1);
  time += 31000;
  assert.equal((await browse(cwd)).models[0].id, 'old');
  assert.equal(count, 2);
});

test('a third-party default does not take over the native Codex list', () => {
  const directory = codexDirectory({ config: { model_provider: 'studio', model: 'demo' }, account, list });
  assert.equal(directory.provider, 'openai');
  assert.equal(directory.subscription, 'ChatGPT');
  assert.equal(directory.discovered[0].provider, 'studio');
  assert.equal(directory.discovered[0].subscription, undefined);
});

test('the Codex stdio probe tolerates unsupported account metadata without inventing a subscription', async t => {
  const { home, env, cwd } = await fixture(t);
  const executable = join(home, 'codex');
  await writeFile(executable, '#!' + process.execPath + '\n' + `
    require('node:readline').createInterface({ input: process.stdin }).on('line', line => {
      const { id, method, optional } = JSON.parse(line);
      if (optional !== undefined) process.exit(1);
      if (!id) return;
      const result = { initialize: {}, 'config/read': { config: { model: 'explicit' } },
        'model/list': { data: [{ model: 'native' }] } }[method];
      console.log(JSON.stringify(result ? { id, result } : { id, error: { message: 'private' } }));
    });
  `, { mode: 0o700 });
  const browse = codexDiscovery(executable, home, { env });
  const result = await browse(cwd);
  assert.deepEqual(result.models.map(m => m.id), ['native']);
  assert.deepEqual(result.discovered.map(m => m.id), ['explicit']);
  assert.equal(result.subscription, undefined);
  assert.doesNotMatch(JSON.stringify(result), /private/);
});

test('Claude default labels resolve local settings and unique aliases, never the first picker item', async t => {
  const { cwd, env, write } = await fixture(t);
  const modelPicker = { options: [
    { model: 'lab/a', label: 'First' }, { model: 'lab/b[1m]', label: 'Second · Lab' },
  ] };
  await write('.claude/settings.json', { modelPicker });
  assert.equal(await claudeDefaultLabel(cwd, env), undefined);
  await write('.claude/settings.json', { modelPicker, model: 'lab/a' });
  assert.equal(await claudeDefaultLabel(cwd, env), 'First');
  await write('project/.claude/settings.json', { model: 'lab/b' });
  assert.equal(await claudeDefaultLabel(cwd, env), 'Second · Lab');
  await write('project/.claude/settings.local.json', { model: 'opus', env: { ANTHROPIC_DEFAULT_OPUS_MODEL: 'lab/a' } });
  assert.equal(await claudeDefaultLabel(cwd, env), 'First');
  assert.equal(await claudeDefaultLabel(cwd, { ...env, ANTHROPIC_MODEL: 'lab/b' }), 'Second · Lab');
  for (const model of ['sk-private', 'https://test.invalid', 'unknown', 'a\nb', 'lab/../b', 48]) {
    assert.equal(await claudeDefaultLabel(cwd, { ...env, ANTHROPIC_MODEL: model }), undefined);
  }
  await write('project/.claude/settings.local.json', { model: 'lab/b', deniedModels: ['lab/b'] });
  assert.equal(await claudeDefaultLabel(cwd, env), undefined);
});
