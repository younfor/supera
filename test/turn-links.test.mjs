import { test } from 'node:test';
import assert from 'node:assert/strict';
import { revealExchange } from '../public/extensions/turn-links.mjs';
import { bootPlan, chatImpact } from '../public/extensions.mjs';

test('linking to an exchange scrolls only its detail container, including in narrow layouts', () => {
  const thread = { clientHeight: 180, scrollTop: 700, getBoundingClientRect: () => ({ top: 433 }) };
  const row = { parentElement: thread, getBoundingClientRect: () => ({ top: 433 + 50 - thread.scrollTop }),
    scrollIntoView: () => assert.fail('the overview must stay in place') };
  assert.ok(revealExchange(thread, row));
  assert.equal(thread.scrollTop, 36);
  thread.clientHeight = 650;
  assert.ok(revealExchange(thread, row));
  assert.equal(thread.scrollTop, 32);
  assert.ok(revealExchange(thread, row));
  assert.equal(thread.scrollTop, 32);
});

test('hidden panes and stale turns are ignored without measuring the stale row', () => {
  const thread = { clientHeight: 500, scrollTop: 900 };
  const row = { parentElement: null, getBoundingClientRect: assert.fail };
  assert.equal(revealExchange(thread, row), false);
  thread.clientHeight = 0;
  row.parentElement = thread;
  assert.equal(revealExchange(thread, row), false);
  assert.equal(thread.scrollTop, 900);
});

test('turn links participate in the local extension lifecycle', async () => {
  const entry = bootPlan(() => null).find(item => item.entry.id === 'turn-links')?.entry;
  assert.equal(entry.defaultOn, true);
  assert.ok(!entry.workspace);
  assert.equal((await entry.load()).apiVersion, entry.apiVersion);
  assert.ok(chatImpact[entry.id]);
});
