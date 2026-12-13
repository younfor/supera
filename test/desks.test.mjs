import test from 'node:test';
import assert from 'node:assert/strict';
import { checkInsert, localDesks, recover, snapshot } from '../public/extensions/desks.mjs';

const main = { id: 't1', state: 'done', createdAt: 1234567890, cwd: '/fictional/confidential', harness: 'codex',
  title: 'Unpublished draft', body: 'private prompt', chat: true, revision: 'revisionA' };
const pair = { ...main, id: 't2', harness: 'claude', chat: false, revision: undefined };
const panels = { left: 250, right: null, bottom: 0.48 };
const layout = { main, mode: 'chat', pair, pairMode: 'terminal', panels, collapsed: false };
const current = [main, pair];
const available = async () => ({ sessions: current });
const never = { paired: () => true, canRestore: () => true, sessions: () => current, restore: () => assert.fail('restored') };
const signal = new AbortController().signal;

test('storage stays on loopback origins and omits paths, app data and messages', async () => {
  for (const host of ['127.0.0.1', 'localhost', '[::1]']) assert.ok(localDesks(host));
  for (const host of ['192.168.1.5', 'localhost.other', 'remote.test']) assert.ok(!localDesks(host));
  const desk = await snapshot('发布', { ...layout, panels: { ...panels, draft: 'secret' } });
  assert.deepEqual(desk.panels, panels);
  assert.deepEqual(Object.keys(desk.main).sort(), ['hash', 'id', 'mode']);
  assert.doesNotMatch(JSON.stringify(desk), /confidential|Unpublished|prompt|revisionA|codex|secret|claude/);
  assert.notEqual(desk.main.hash, (await snapshot('Second', layout)).main.hash);
});

test('bounded names, unique even across compatibility forms, no silent eviction', async () => {
  for (const name of ['', ' anonymous ', 'a'.repeat(29), '/folder', 'C:\\User', 'sk-secret', 'abc\u202e', 'a\nb']) {
    await assert.rejects(snapshot(name, layout), /^Error: name$/);
  }
  const saved = await snapshot('ＡＰＰ', layout), next = await snapshot('Docs', layout);
  assert.throws(() => checkInsert([saved], { ...next, name: 'app' }), /duplicate/);
  assert.throws(() => checkInsert(Array(8).fill(saved), next), /full/);
  checkInsert([saved], next);
});

test('save only named ordinary native sessions, never a shell or temporary workspace', async () => {
  for (const changes of [{ temporary: true }, { archived: true }, { stale: true }, { state: 'finished' },
    { id: 't1?q' }, { createdAt: 0 }, { cwd: 'relative' }, { harness: 'shell' }, { chat: false }]) {
    await assert.rejects(snapshot('A', { ...layout, main: { ...main, ...changes } }));
  }
  await assert.rejects(snapshot('A', { ...layout, pair: main }));
  await assert.rejects(snapshot('A', { ...layout, pair: { ...pair, temporary: true } }));
  await assert.rejects(snapshot('A', { ...layout, mode: 'custom' }));
});

test('restore both modes together using current objects, regardless of title or activity', async () => {
  const desk = await snapshot('A', layout);
  const recent = { ...main, title: 'New title', state: 'running' };
  let result;
  const host = { ...never, sessions: () => [recent, pair], restore: value => { result = value; return true; } };
  await recover(desk, host, available, signal);
  assert.equal(result.main, recent);
  assert.deepEqual(result, { ...layout, main: recent });
  const solo = { ...layout, main: recent, pair: null, pairMode: null, collapsed: true };
  await recover(await snapshot('Solo', solo), { ...host, paired: () => false }, available, signal);
  assert.deepEqual(result, solo);
});

test('stale, missing, archived, duplicate and reused native addresses reject the whole layout', async () => {
  const desk = await snapshot('A', layout);
  const check = sessions => recover(desk, never, async () => ({ sessions }), signal);
  await assert.rejects(check([main]), /missing/);
  await assert.rejects(check([main, pair, pair]), /changed/);
  await assert.rejects(check([{ ...main, archived: true }, pair]), /archived/);
  await assert.rejects(check([{ ...main, chat: false }, pair]), /mode/);
  await assert.rejects(check([main, { ...pair, state: 'finished' }]), /missing/);
  for (const changes of [{ cwd: '/other' }, { createdAt: 555 }, { harness: 'pi' },
    { revision: 'linked' }, { temporary: true }, { stale: true }]) {
    const rows = [main, { ...pair, ...changes }];
    await assert.rejects(check(rows), /changed/);
    await assert.rejects(recover(desk, { ...never, sessions: () => rows }, available, signal), /changed/);
    await assert.rejects(recover(desk, { ...never, sessions: () => rows }, async () => ({ sessions: rows }), signal), /changed/);
  }
});

test('fails closed for corrupt, incompatible or replaced records', async () => {
  const desk = await snapshot('A', layout);
  for (const changes of [{ version: 0 }, { name: '' }, { panels: { ...panels, bottom: 1 } },
    { main: { ...desk.main, mode: 'custom' } }, { pair: desk.main }, { id: 'bad' }]) {
    await assert.rejects(recover({ ...desk, ...changes }, never, available, signal), /invalid/);
  }
  await assert.rejects(recover({ ...desk, pair: (await snapshot('B', layout)).pair }, never, available, signal), /changed/);
});

test('closing or changing conditions during a fresh lookup never activates a half-layout', async () => {
  const desk = await snapshot('A', layout);
  for (const [flag, error] of [['canRestore', 'busy'], ['paired', 'paired']]) {
    let active = true;
    const lookup = () => { active = false; return available(); };
    await assert.rejects(recover(desk, { ...never, [flag]: () => active }, lookup, signal), new RegExp(error));
  }
  await assert.rejects(recover(desk, never, async () => { throw new Error('network'); }, signal), /offline/);
  const close = new AbortController();
  await assert.rejects(recover(desk, never, () => { close.abort(); return available(); }, close.signal), { name: 'AbortError' });
});
