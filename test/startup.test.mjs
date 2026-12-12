import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { bootPlan, chatImpact } from '../public/extensions.mjs';
import { desktopBridge } from '../mac/workspace.mjs';

test('startup prioritizes only registered builtins, preserving workspace and lazy boundaries', () => {
  const prefs = new Map([['supera.builtin.quote', 'on'], ['supera.builtin.approvals', 'on'],
    ['supera.builtin.unknown', 'on'], ['supera.builtin.relay', 'off']]);
  const plan = bootPlan(k => prefs.get(k));
  assert.deepEqual(plan.filter(p => p.pinned).map(p => p.entry.id), ['approvals', 'quote']);
  assert.equal(plan[0].entry.workspace, true);
  assert.ok(plan.slice(2).every(p => !p.pinned));
  assert.equal(new Set(plan.map(p => p.entry.id)).size, plan.length);
  assert.equal(chatImpact.code[0], '消息渲染');
  prefs.clear();
  assert.ok(bootPlan(k => prefs.get(k)).every(p => !p.pinned));
});

test('a Mac browser workspace opens a single guest and only sends the local URL through stdin', async () => {
  const children = [];
  const window = desktopBridge('/Applications/SuperA.app/Contents/MacOS/SuperA', (exe, args, options) => {
    assert.deepEqual(args, ['--shared-workspace']);
    assert.equal(options.env.SUPERA_ROUTE_API_KEY, undefined);
    const child = Object.assign(new EventEmitter(), { stdin: new PassThrough() });
    children.push(child);
    queueMicrotask(() => child.emit('spawn'));
    return child;
  });
  const url = 'http://127.0.0.1:4300';
  await Promise.all([window.open(url), window.open(url)]);
  assert.equal(children.length, 1);
  assert.deepEqual(JSON.parse(children[0].stdin.read()), { type: 'ready', url });
  await window.open(url);
  assert.deepEqual(JSON.parse(children[0].stdin.read()), { type: 'focus' });
  children[0].emit('exit');
  await window.open(url);
  assert.equal(children.length, 2);
  window.close();
  assert.ok(children[1].stdin.writableEnded);
});
