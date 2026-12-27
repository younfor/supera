import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { coreEnvironment, createSuperA } from '../server.mjs';
import { HerdrClient } from '../src/native/herdr.mjs';
import { agyEffortCatalog, agyModelRows, alternateModels, catalogRows, matchingModels, modelSource, modelChoices, modelGroups, unavailableConfigured } from '../public/controls.mjs';

const catalog = [
  { id: 'lab/luna-large', label: 'Luna Large' },
  { id: 'lab/luna', label: 'Luna' },
  { id: 'other/luna', label: 'Luna' },
  { id: 'gpt-5.4-mini', label: 'GPT 5.4 Mini' },
  { id: 'gpt-5.4', label: 'GPT 5.4' },
];

test('Antigravity groups only actual effort variants, preferring the live level and preserving exact IDs', () => {
  const items = [
    ['opaque-a', 'Gemini Neon (XHigh)'], ['opaque-b', 'Gemini Neon (High)'],
    ['carbon-low', 'Carbon (Low)'], ['carbon-high', 'Carbon (High)'],
    ['fixed', 'Orchestrator (Neon)'], ['other', 'Gemini Neon (Medium)', 'other'],
    ['dup', 'D (Low)'], ['dup2', 'D (Low)'],
  ].map(([id, label, provider = 'Antigravity CLI']) =>
    ({ id, label, provider, source: modelSource({ harness: 'antigravity', provider }, { label }) }));
  const catalog = agyEffortCatalog(new Map(items.map(item => [item.id, item])));
  const neon = catalog.get('opaque-b');
  assert.equal(neon.source.title, 'Gemini Neon');
  assert.deepEqual(neon.efforts, ['high', 'xhigh']);
  assert.equal(neon.variants.get('xhigh').id, 'opaque-a');
  assert.equal(neon.variants.get('medium'), undefined);
  assert.equal(catalog.get('fixed').source.title, 'Orchestrator (Neon)');
  assert.equal(catalog.get('dup').variants, undefined);
  const rows = (query, model, effort) => agyModelRows([...catalog.values()], query, [], model, effort).map(m => m.id);
  assert.deepEqual(rows('', 'Gemini Neon', 'high'), ['opaque-b', 'carbon-high', 'fixed', 'other', 'dup', 'dup2']);
  assert.deepEqual(rows('opaque-a', 'opaque-b', 'high'), ['opaque-a']);
  assert.deepEqual(rows('carbon', 'opaque-a', 'xhigh'), ['carbon-low']);

  // Channel-qualified Magpie/Antigravity labels place `(High)` after ` · <channel>`.
  // Strip effort from the channel segment and collapse variants cleanly.
  const qualified = [
    ['flux-1-low', 'gemini-4-neon-fast 261118 · AI治理-控制面&平台 (Low)'],
    ['flux-1-high', 'gemini-4-neon-fast 261118 · AI治理-控制面&平台 (High)'],
    ['flux-2-low', 'GPT-6.1 Sol · AgentPlan (Low)'],
    ['flux-2-max', 'GPT-6.1 Sol · AgentPlan (Max)'],
    ['flux-3-high', 'DeepSeek V4.1 · Ark Beijing · cn76t (High)'],
    ['flux-3-low', 'DeepSeek V4.1 · Ark Beijing · cn76t (Low)'],
  ].map(([id, label]) =>
    ({ id, label, provider: 'Antigravity CLI', source: modelSource({ harness: 'antigravity', provider: 'Antigravity CLI' }, { label }) }));
  const qCatalog = agyEffortCatalog(new Map(qualified.map(item => [item.id, item])));
  assert.equal(qCatalog.get('flux-1-high').source.title, 'gemini-4-neon-fast 261118');
  assert.equal(qCatalog.get('flux-1-high').source.name, 'AI治理-控制面&平台');
  assert.deepEqual(qCatalog.get('flux-1-high').efforts, ['low', 'high']);
  assert.equal(qCatalog.get('flux-2-max').source.name, 'AgentPlan');
  assert.deepEqual(qCatalog.get('flux-2-max').efforts, ['low', 'max']);
  assert.equal(qCatalog.get('flux-3-high').source.detail, 'cn76t');
  assert.deepEqual(qCatalog.get('flux-3-high').efforts, ['low', 'high']);
  assert.deepEqual(agyModelRows([...qCatalog.values()], '', [], null, 'high').map(m => m.id), ['flux-1-high', 'flux-2-low', 'flux-3-high']);
});

test('Antigravity groups channel-suffixed and colon-suffixed effort variants cleanly', () => {
  const items = [
    ['flux-low', 'gemini-4-neon 261118 · AI治理-控制面&平台 (Low)'],
    ['flux-high', 'gemini-4-neon 261118 · AI治理-控制面&平台 (High)'],
    ['flux-xhigh', 'gemini-4-neon 261118 · AI治理-控制面&平台 (XHigh)'],
    ['magpie/codex/gpt-6.3-astra', 'magpie/codex/gpt-6.3-astra'],
    ['magpie/codex/gpt-6.3-astra:low', 'magpie/codex/gpt-6.3-astra:low'],
    ['magpie/codex/gpt-6.3-astra:high', 'magpie/codex/gpt-6.3-astra:high'],
    ['magpie/codex/gpt-6.3-astra:max', 'magpie/codex/gpt-6.3-astra:max'],
    ['magpie/ark/ep-1', 'magpie/ark/ep-1'],
  ].map(([id, label]) => ({ id, label, source: modelSource({ harness: 'antigravity' }, { label }) }));
  const catalog = agyEffortCatalog(new Map(items.map(item => [item.id, item])));
  const flux = catalog.get('flux-high');
  assert.equal(flux.source.title, 'gemini-4-neon 261118');
  assert.equal(flux.source.name, 'AI治理-控制面&平台');
  assert.deepEqual(flux.efforts, ['low', 'high', 'xhigh']);
  assert.equal(flux.variants.get('xhigh').id, 'flux-xhigh');
  const magpie = catalog.get('magpie/codex/gpt-6.3-astra:high');
  assert.equal(magpie.source.title, 'magpie/codex/gpt-6.3-astra');
  assert.deepEqual(magpie.efforts, ['default', 'low', 'high', 'max']);
  assert.equal(magpie.variants.get('default').id, 'magpie/codex/gpt-6.3-astra');
  assert.equal(catalog.get('magpie/ark/ep-1').variants, undefined);
  assert.deepEqual(agyModelRows([...catalog.values()], '', [], null, 'high').map(m => m.id), [
    'flux-high', 'magpie/codex/gpt-6.3-astra:high', 'magpie/ark/ep-1',
  ]);
});

test('quick selection pins current, favorite and recent IDs once, ignoring stale history', () => {
  const priority = ['other/luna', 'missing', 'gpt-5.4-mini', 'other/luna', 'lab/luna'];
  const result = matchingModels(catalog, '', priority);
  assert.deepEqual(result, [catalog[2], catalog[3], catalog[1], catalog[0], catalog[4]]);
  assert.equal(catalog[0].id, 'lab/luna-large');
  assert.deepEqual(matchingModels([], '', priority), []);
});

test('search keeps native order and checks both displayed names and exact model IDs', () => {
  assert.deepEqual(matchingModels(catalog, ' Luna ', ['other/luna']), catalog.slice(0, 3));
  assert.deepEqual(matchingModels(catalog, '54 GPT-Mini'), [catalog[3]]);
  assert.deepEqual(matchingModels(catalog, 'other lu'), [catalog[2]]);
  assert.deepEqual(matchingModels(catalog, 'unknown'), []);
  assert.deepEqual(matchingModels(catalog, ' lab/luna '), [catalog[1], catalog[0]]);
  assert.deepEqual(matchingModels(catalog, 'gpt-5.4'), [catalog[4], catalog[3]]);
});

test('model titles merge without merging targets, origin or effort variants', () => {
  const options = [
    { id: 'studio/fast', label: 'Alpha · Studio', targetId: 'studio/fast' },
    { id: 'codex/alpha', label: 'ALPHA · ChatGPT', magpie: true, targetId: 'codex/alpha[1m]' },
    { id: 'codex/alpha', label: 'Alpha', origin: 'profile', targetId: null },
    { id: 'alpha-max', label: 'Alpha (High)', targetId: null },
  ].map(item => ({ ...item, source: modelSource({ harness: 'claude' }, item) }));
  const grouped = modelChoices(options, '', ['codex/alpha']);
  assert.deepEqual(grouped.map(item => item.key), ['alpha', 'alpha (high)']);
  assert.deepEqual(grouped[0].options, [options[1], options[0], options[2]]);
  assert.deepEqual(modelChoices(options, 'studio/fast')[0].options, [options[0]]);
  assert.deepEqual(modelChoices(options, 'ChatGPT')[0].options, [options[1]]);
  assert.equal(modelChoices(options, 'missing').length, 0);
});

test('grouping keeps plan, gateway, route, and custom provenance separate', () => {
  const scope = { harness: 'claude' };
  const models = [
    { id: 'auto/x', label: 'X · routing group', magpie: true },
    { id: 'vps/y', label: 'Y · Claude Code · Remote 1', magpie: true },
    { id: 'lab/x', label: 'X · ChatGPT' },
    { id: 'codex/x', label: 'X · ChatGPT', magpie: true },
    { id: 'custom', label: 'GPT-6.1 Sol' },
    { id: 'codex/xl', label: 'XL · ChatGPT', magpie: true },
  ].map(model => ({ ...model, source: modelSource(scope, model) }));
  const groups = modelGroups(models, '', ['codex/xl', 'stale']);
  assert.deepEqual(groups.map(g => g.source.kind), ['plan', 'plan', 'route', 'configured', 'configured']);
  assert.deepEqual(groups[0].models.map(m => m.id), ['codex/xl', 'codex/x']);
  assert.equal(groups[1].source.name, 'Claude Code');
  assert.equal(groups[1].source.detail, 'Remote 1');
  assert.equal(groups.flatMap(g => g.models).length, models.length);
  assert.equal(new Set(groups.flatMap(g => g.models.map(m => m.id))).size, models.length);
  assert.equal(modelGroups(models, 'magpie', [], 'configured').length, 0);
  assert.equal(modelGroups(models, 'ChatGPT', [], 'plan').length, 1);
  assert.equal(modelGroups(models, 'lab/x', [])[0].models[0].id, 'lab/x');
  assert.equal(modelGroups(models, 'codex/x', [])[0].models[0].id, 'codex/x');
  assert.equal(modelSource({ harness: 'codex', provider: 'openai' }, { label: 'GPT' }).kind, 'configured');
  assert.equal(modelSource({ harness: 'codex', provider: 'openai', subscription: 'ChatGPT' }, { label: 'GPT' }).kind, 'plan');
});

test('third-party catalogs stay searchable alongside plans, routes and unattributed entries', () => {
  const models = [
    { id: 'first', label: 'Alpha · Studio', magpie: true },
    { id: 'second', label: 'Alpha · Studio' },
    { id: 'third', label: 'Alpha', magpie: true },
    { id: 'fourth', label: 'Alpha · Claude Code', magpie: true },
  ].map(model => ({ ...model, source: modelSource({ harness: 'claude' }, model) }));
  assert.deepEqual(modelGroups(models, '', []).map(g => g.source.kind), ['plan', 'third', 'third', 'configured']);
  assert.deepEqual(modelGroups(models, 'studio', [], 'third').map(g => g.source.magpie), [true, false]);
  assert.equal(modelGroups(models, 'alpha', [], 'plan')[0].models[0].id, 'fourth');
  assert.equal(modelSource({ harness: 'pi' }, { label: 'Alpha', provider: 'local-lab' }).kind, 'third');
  assert.equal(modelSource({ harness: 'pi' }, { label: 'Alpha', provider: 'magpie', magpie: true }).kind, 'configured');
});

test('the default list omits models that are only named in local settings', () => {
  const scope = { harness: 'claude' };
  const discovered = [
    { id: 'vps2/claude/claude-opus-5-5[1m]', label: 'vps2/claude/claude-opus-5-5[1m]', origin: 'settings', targetId: null },
    { id: 're-o-48', label: 're-o-48', origin: 'custom', targetId: null },
  ].map(model => ({ ...model, source: modelSource(scope, model) }));
  const offered = { id: 'flux/demo', label: 'Demo', targetId: 'flux/demo',
    source: modelSource(scope, { label: 'Demo · Claude Code', magpie: true }) };
  const entries = [discovered[0], offered, discovered[1]];

  assert.equal(unavailableConfigured(discovered[0]), true);
  assert.equal(unavailableConfigured(discovered[1]), false);
  assert.equal(unavailableConfigured(offered), false);
  assert.deepEqual(modelGroups(entries, '', []).flatMap(g => g.models.map(m => m.id)), ['flux/demo', 're-o-48']);
  assert.deepEqual(modelGroups(entries, '', [], 'configured').flatMap(g => g.models.map(m => m.id)), ['vps2/claude/claude-opus-5-5[1m]']);
  assert.deepEqual(modelChoices(entries, 're-o-48').flatMap(c => c.options).map(m => m.id), ['re-o-48']);
});

test('directory filtering resolves only the original session IDs, preserving provider, window size and Pi prefix', () => {
  const magpie = { name: 'ChatGPT', magpie: true };
  const claude = [
    { id: 'codex/gpt-one[1m]', source: magpie },
    { id: 'studio/gpt-one', source: { name: 'Studio', magpie: true } },
  ];
  const pi = [{ id: 'magpie/codex/gpt-one', source: magpie }];
  const codex = [
    { id: 'gpt-one', cached: true, source: { name: 'Unknown' } },
    { id: 'gpt-two', cached: true, source: { name: 'Unknown' } },
  ];
  const rows = catalogRows('claude', claude, 'codex', codex);
  assert.deepEqual(rows.map(m => m.targetId), ['codex/gpt-one[1m]', null]);
  assert.equal(rows[0].source, magpie);
  assert.equal(rows[1].source.name, 'Unknown');
  assert.equal(catalogRows('pi', pi, 'claude', claude)[0].targetId, 'magpie/codex/gpt-one');
  assert.equal(catalogRows('claude', claude, 'pi', pi)[0].targetId, 'codex/gpt-one[1m]');
  assert.equal(catalogRows('codex', [{ id: 'gpt-one', source: { name: 'ChatGPT' } }], 'pi', pi)[0].targetId, 'gpt-one');
  assert.equal(catalogRows('claude', claude, 'claude')[0].targetId, claude[0].id);
  assert.equal(Object.hasOwn(claude[0], 'targetId'), false);
});

test('no selection by similar display names, unrelated providers or ambiguous aliases', () => {
  const plan = { name: 'ChatGPT', magpie: true, title: 'GPT' };
  const base = { id: 'codex/gpt', source: plan };
  const cache = [{ id: 'gpt', cached: true, source: { name: 'Unknown', title: 'GPT' } }];
  const direct = { id: 'same/model', source: { name: 'Studio' } };
  const other = { ...direct, source: { name: 'Other' } };
  assert.equal(catalogRows('claude', [direct], 'pi', [other])[0].targetId, null);
  assert.equal(catalogRows('claude', [direct], 'pi', [direct])[0].targetId, direct.id);
  const candidates = [
    [{ ...base, id: 'other/gpt' }],
    [{ ...base, source: { name: 'ChatGPT', magpie: false } }],
    [{ ...base, source: { name: 'Studio', magpie: true } }],
    [base, { ...base, id: 'codex/gpt[1m]' }],
  ];
  for (const models of candidates) assert.equal(catalogRows('claude', models, 'codex', cache)[0].targetId, null);
  assert.equal(catalogRows('claude', [base], 'antigravity', [{ ...base, source: { name: 'Other' } }])[0].targetId, null);
});

test('Antigravity resolves unique session routes including the native effort and original wrappers', () => {
  const native = [{ id: 'neon-high', source: { name: 'Antigravity CLI', title: 'Neon (High)' } },
    { id: 'neon-low', source: { name: 'Antigravity CLI', title: 'Neon (Low)' } }];
  const channel = { name: 'Antigravity CLI', magpie: true, detail: 'Remote 1', title: 'Neon' };
  for (const [owner, model] of [
    ['claude', { id: 'agy-cli/neon-high[1m]', source: channel }],
    ['pi', { id: 'magpie/remote/agy-cli/neon-high', source: channel }],
    ['pi', { id: 'google-antigravity/neon-high', provider: 'google-antigravity', source: { name: 'google-antigravity' } }],
    ['codex', { id: 'antigravity/neon-high', source: { name: 'Magpie', magpie: true } }],
    ['codex', { id: 'neon-high', provider: 'agy-cli', source: { name: 'agy-cli' } }],
  ]) {
    const rows = catalogRows(owner, [model], 'antigravity', native);
    assert.deepEqual(rows.map(m => m.targetId), [model.id, null]);
    assert.equal(rows[0].source.title, 'Neon (High)');
    assert.equal(rows[0].source.magpie, !!model.source.magpie);
    assert.equal(rows[0].source.detail, model.source.detail || '');
  }
  const duplicate = ['one', 'two'].map(host => ({ id: host + '/agy-cli/neon-high', source: channel }));
  const ambiguous = catalogRows('claude', duplicate, 'antigravity', native);
  assert.equal(ambiguous[0].targetId, null);
  assert.equal(ambiguous[0].ambiguous, true);
});

test('same-name plans and routing groups require a separate choice and never impersonate a native route', () => {
  const native = [{ id: 'opus-low', source: { name: 'Antigravity CLI', title: 'Opus (Low)' } }];
  const models = [
    { id: 'auto/opus-low', label: 'Opus · routing group', magpie: true },
    { id: 'remote/claude/opus-low[1m]', label: 'Opus · Claude Code', magpie: true },
    { id: 'agy-cli/opus-low', label: 'Different · Studio', magpie: true },
    { id: 'other/opus-low', label: 'Other · Antigravity CLI', magpie: true },
    { id: 'opus-low', label: 'Opus (Low) · Antigravity CLI', cached: true },
    { id: 'agy-cli/opus-high', label: 'Opus (High) · Antigravity CLI', magpie: true },
    { id: 'opus-low', label: 'Other' },
  ].map(model => ({ ...model, source: modelSource({ harness: 'claude' }, model) }));
  for (const model of models) {
    assert.equal(catalogRows('claude', [model], 'antigravity', native)[0].targetId, null);
  }
  const options = alternateModels('claude', models, native);
  assert.deepEqual(options.map(m => m.targetId), ['auto/opus-low', 'remote/claude/opus-low[1m]']);
  assert.deepEqual(options.map(m => m.source.kind), ['route', 'plan']);
});

test('browsing is read-only and new terminals only accept a current catalog ID for their harness', async t => {
  const home = await realpath(await mkdtemp(join(tmpdir(), 'supera-picker-')));
  const saved = process.env;
  const env = await coreEnvironment(home);
  let app;
  t.after(async () => {
    process.env = saved;
    await app?.close();
    await rm(env.XDG_RUNTIME_DIR, { recursive: true, force: true });
    await rm(home, { recursive: true, force: true });
  });
  process.env = { HOME: home, PATH: home, CODEX_HOME: home, PI_CODING_AGENT_DIR: home, CLAUDE_CONFIG_DIR: home,
    SUPERA_HC: process.execPath, SUPERA_CLAUDE_HOOKS: '0', SUPERA_ROUTE_ALTERNATES: '' };
  for (const name of ['pi', 'codex', 'claude']) {
    await writeFile(join(home, name), '#!/bin/sh\nexit 1\n', { mode: 0o700 });
  }
  await writeFile(join(home, 'settings.json'), JSON.stringify({
    model: 'local-only', availableModels: ['demo'],
    modelPicker: { options: [{ model: 'lab/chat', label: 'Chat · Studio', description: 'via Magpie' }] },
  }));
  await writeFile(join(home, 'models.json'), JSON.stringify({ providers: { local: { models: [{ id: 'alpha' }] } } }));
  await writeFile(join(home, 'models_cache.json'), JSON.stringify({ models: [{
    slug: 'codex-demo', visibility: 'list', supported_reasoning_levels: [{ effort: 'low' }, { effort: 'high' }],
    service_tiers: [{ id: 'priority' }],
  }] }));
  const runs = [];
  t.mock.method(HerdrClient.prototype, 'connect', async () => {});
  t.mock.method(HerdrClient.prototype, 'request', async (method, params) => {
    if (method === 'terminal.list') return { terminals: [] };
    assert.equal(method, 'terminal.run');
    runs.push(params.argv);
    return { address: 't' + runs.length, state: 'live', cwd: home, labels: params.labels, created_ms: 1, pid: 42 };
  });
  app = await createSuperA({ port: 0, home, defaultCwd: home });
  const api = app.url + '/api/';
  const launch = (harness, initialModel, options) => fetch(api + 'sessions', {
    method: 'POST', headers: { Origin: app.url, 'Content-Type': 'application/json' },
    body: JSON.stringify({ harness, initialModel, ...options }),
  });
  assert.equal((await fetch(api + 'pi/models')).status, 403);
  const choices = { claude: 'lab/chat', pi: 'local/alpha', codex: 'codex-demo' };
  for (const [harness, id] of Object.entries(choices)) {
    const response = await fetch(api + harness + '/models', { headers: { 'X-SuperA-Local': '1' } });
    const data = await response.json();
    assert.deepEqual(data.models.map(m => m.id), [id]);
    if (harness === 'claude') {
      assert.equal(data.models[0].magpie, true);
      assert.deepEqual(data.discovered.map(m => m.id), ['local-only', 'demo']);
    }
    if (harness === 'codex') assert.equal(data.cached, true);
  }
  const preview = cwd => fetch(api + 'claude/models?cwd=' + encodeURIComponent(cwd), { headers: { 'X-SuperA-Local': '1' } });
  assert.equal((await preview('relative')).status, 400);
  assert.deepEqual(await (await preview(home)).json(), { models: [{ id: 'lab/chat', label: 'Chat · Studio', magpie: true }] });
  assert.equal((await launch('claude', 'local-only')).status, 400);
  assert.equal((await launch('pi', 'lab/chat')).status, 400);
  assert.equal((await launch('codex', '--help')).status, 400);
  assert.equal((await launch('codex', undefined, { initialFast: false })).status, 400);
  assert.equal((await launch('codex', 'codex-demo', { initialEffort: 'xhigh' })).status, 400);
  assert.equal((await launch('claude', 'lab/chat', { initialEffort: 'low' })).status, 400);
  assert.equal((await launch('shell', 'codex-demo')).status, 400);
  assert.equal(runs.length, 0);
  for (const [harness, id] of Object.entries(choices)) {
    assert.equal((await launch(harness, id)).status, 201);
    const args = runs.at(-1);
    if (harness === 'pi') {
      assert.match(args[2], /\/sessions\/[^/]+\/supera-[0-9a-f-]{36}\.jsonl$/);
      assert.deepEqual(args, [join(home, harness), '--session', args[2], '--model', id]);
    } else assert.deepEqual(args, [join(home, harness), '--model', id]);
  }
  assert.equal((await launch('codex', 'codex-demo', { initialEffort: 'high', initialFast: false })).status, 201);
  assert.deepEqual(runs.at(-1), [join(home, 'codex'), '-c', 'model_reasoning_effort="high"', '-c', 'service_tier="default"', '--model', 'codex-demo']);
  await writeFile(join(home, 'models_cache.json'), JSON.stringify({ models: [{ slug: 'codex-demo', visibility: 'list' }] }));
  assert.equal((await launch('codex', 'codex-demo', { initialFast: true })).status, 400);
  await writeFile(join(home, 'settings.json'), '{}');
  assert.equal((await launch('claude', 'lab/chat')).status, 400);
  assert.equal(runs.length, 4);
  const native = await (await preview(home)).json();
  assert.ok(native.models.some(m => m.id === 'sonnet'));
  assert.equal((await launch('claude', 'sonnet')).status, 201);
  assert.deepEqual(runs.at(-1), [join(home, 'claude'), '--model', 'sonnet']);
  const project = join(home, 'new project');
  await mkdir(join(project, '.claude'), { recursive: true });
  await writeFile(join(project, '.claude', 'settings.json'), JSON.stringify({ deniedModels: ['sonnet'] }));
  assert.equal((await (await preview(project)).json()).models.some(m => m.id === 'sonnet'), false);
  assert.ok((await (await preview(home)).json()).models.some(m => m.id === 'sonnet'));
  await writeFile(join(home, 'settings.json'), JSON.stringify({ deniedModels: ['sonnet'] }));
  assert.equal((await launch('claude', 'sonnet')).status, 400);
  assert.equal(runs.length, 5);
});
