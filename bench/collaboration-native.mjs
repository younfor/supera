import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';
import { nativeFixture } from './native-fixture.mjs';
import { collaborationSnapshot, resolveChild } from '../public/extensions/collaboration.mjs';

// Real native parent/child links and exit events. No agent or model.
await nativeFixture(async ({ request, shared, cwd }) => {
  const { session } = await request('sessions', { cwd, harness: 'codex', title: 'Review' });
  const run = async (parent, name, argv) => shared.request('terminal.run', {
    parent, name, argv, cwd, no_notify: true, size: { cols: 90, rows: 24 },
  });
  const live = await run(session.id, 'active-check', ['/bin/cat']);
  const done = await run(live.address, 'finished-check', ['/bin/echo', 'done']);
  await run(session.id, 'failed-check', ['/usr/bin/false']);
  const read = async () => (await request('sessions')).sessions;
  let owner;
  for (let i = 0; i < 50; i++) {
    [owner] = collaborationSnapshot(await read()).groups;
    if (owner?.children.some(c => c.state === 'completed') && owner.children.some(c => c.state === 'exited')) break;
    await delay(40);
  }
  assert.equal(owner?.id, session.id);
  assert.equal(owner.children.length, 3);
  assert.deepEqual(owner.children.map(c => c.state), ['working', 'completed', 'exited']);
  const [active, finished] = owner.children;
  assert.equal(active.id, live.address);
  assert.equal(finished.id, done.address);
  const endpoint = 'sessions/' + owner.id + '/extensions/subtasks';
  const selected = resolveChild(await read(), owner, finished);
  assert.equal(selected.task.id, finished.id);
  const ref = { child: finished.id, created: finished.created };
  assert.equal((await request(endpoint, ref)).state, 'completed');
  await request(endpoint, { ...ref, action: 'archive', archived: true });
  assert.equal(resolveChild(await read(), owner, finished), undefined);
  assert.equal(resolveChild(await read(), owner, active).task.id, live.address);
  await request('settings/extensions/subtasks', { enabled: false }, { method: 'PATCH' });
  assert.deepEqual(collaborationSnapshot(await read()).groups, []);
  assert.equal((await shared.request('terminal.get', { terminal: live.address })).state, 'live');
  console.log('Verified native descendants, live and ended tasks, archive and disable.');
}, { stubCodex: true });
