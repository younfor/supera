import assert from 'node:assert/strict';
import { test } from 'node:test';
import { matchingModels, modelSource, modelGroups } from '../public/controls.mjs';

const catalog = [
  { id: 'lab/luna-large', label: 'Luna Large' },
  { id: 'lab/luna', label: 'Luna' },
  { id: 'other/luna', label: 'Luna' },
  { id: 'gpt-5.4-mini', label: 'GPT 5.4 Mini' },
  { id: 'gpt-5.4', label: 'GPT 5.4' },
];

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
