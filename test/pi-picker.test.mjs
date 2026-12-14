import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { filterPiPicker, readPiChoices } from '../src/native/pi-picker.mjs';

const option = { id: 'magpie/auto/demo', label: 'Demo · routing group', provider: 'magpie', magpie: true };
test('Pi exposes configured model metadata without leaking provider configuration or ambiguous IDs', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'supera-pi-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  assert.deepEqual(await readPiChoices(dir), []);
  await writeFile(join(dir, 'models.json'), JSON.stringify({ providers: {
    magpie: { apiKey: 'private', baseUrl: 'http://localhost', models: [
      { id: 'auto/demo', name: option.label }, { id: 'dup' }, { id: 'dup' }, { id: 'sk-private' }, { id: '/command' },
    ] },
    studio: { models: [{ id: 'demo[1m]' }, { id: 'bad\nvalue' }] },
  } }));
  assert.deepEqual(await readPiChoices(dir), [option,
    { id: 'studio/demo[1m]', label: 'demo[1m]', provider: 'studio', magpie: false }]);
});

test('Pi filters an empty native selector once, checks both provider and ID and never presses Enter', async () => {
  const rule = '─'.repeat(100);
  const panel = (input, selected) => ({ how: 'screen', complete: true, text: [
    rule, '', 'Only showing models from configured providers. Use /login to add providers.',
    '', '> ' + input, '', '→ auto/demo [' + selected + ']', '', 'Model Name: Demo', rule, 'path', '0%/128k',
  ].join('\n') });
  for (const provider of ['magpie', 'other']) {
    const sent = [];
    const result = await filterPiPicker({ option, read: async () => panel(sent.length ? option.id : '', provider),
      keys: keys => sent.push(keys.join('')) });
    assert.equal(result, provider === 'magpie');
    assert.deepEqual(sent, [option.id]);
  }
  for (const screen of [panel('draft', 'magpie'), { ...panel('', 'magpie'), complete: false },
    { ...panel('', 'magpie'), text: panel('', 'magpie').text + '\nconfirmation' }]) {
    assert.equal(await filterPiPicker({ option, timeout: 0, read: () => screen, keys: () => assert.fail() }), false);
  }
});
