import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, mkdir, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { findResumeId } from '../src/native/resume-history.mjs';
import { createResume, interrupted, projectResumes, resumeLabels } from '../src/sessions/resume.mjs';

const native = randomUUID();
function original() {
  return { address: 't1', created_ms: Date.now(), cwd: '/test/work', reason: 'stopped_by_restart', state: 'finished',
    labels: { 'supera.owner': 'native', 'supera.harness': 'claude', 'supera.title': '任务',
      'supera.lastDelivered': '投递 · 看看这里', 'supera.manualCategory': '开发', 'supera.claude': randomUUID() } };
}

test('only interrupted permanent primary sessions are eligible', () => {
  const t = original();
  assert.ok(interrupted(t));
  for (const harness of ['codex', 'pi', 'antigravity']) {
    assert.ok(interrupted({ ...t, labels: { ...t.labels, 'supera.harness': harness } }));
  }
  for (const changes of [{ state: 'live' }, { reason: 'exited' }, { reason: null }, { parent: 't2' }, { link: {} }]) {
    assert.equal(interrupted({ ...t, ...changes }), false);
  }
  for (const [key, value] of Object.entries({ archive: 'workspace', temporary: '1', harness: 'shell', parent: 't2', owner: '' })) {
    assert.equal(interrupted({ ...t, labels: { ...t.labels, ['supera.' + key]: value } }), false);
  }
  const labels = resumeLabels(t, native);
  assert.equal(labels['supera.manualCategory'], '开发');
  assert.equal(labels['supera.claude'], undefined);
});

test('Claude legacy matching requires a unique user turn and directory, saved IDs never fall back', async t => {
  const claudeHome = await realpath(await mkdtemp(join(tmpdir(), 'resume-')));
  t.after(() => rm(claudeHome, { recursive: true, force: true }));
  const dir = join(claudeHome, 'projects', '-test-work');
  await mkdir(dir, { recursive: true });
  const old = original();
  const match = () => findResumeId(old, { claudeHome });
  const file = id => join(dir, id + '.jsonl');
  const log = (id, changes = {}) => writeFile(file(id), JSON.stringify({ sessionId: id, cwd: old.cwd, type: 'user',
    timestamp: new Date().toISOString(), message: { content: [{ type: 'text', text: '看看这里' }] }, ...changes }) + '\n');
  await log(native, { cwd: '/test-work' });
  assert.equal(await match(), null);
  await log(native, { type: 'assistant' });
  assert.equal(await match(), null);
  await log(native, { timestamp: '2020-01-01T01:00:00Z' });
  assert.equal(await match(), null);
  await log(native);
  assert.equal(await match(), native);
  const other = randomUUID();
  await log(other);
  assert.equal(await match(), null);
  old.labels['supera.nativeId'] = native;
  old.created_ms -= 86400000;
  assert.equal(await match(), native);
  await rm(file(native));
  assert.equal(await match(), null);
  await symlink(file(other), file(native));
  await assert.rejects(match, { code: 'ELOOP' });
  old.labels['supera.nativeId'] = '../' + other;
  assert.equal(await match(), null);
});

function setup() {
  const old = original();
  const all = [old];
  const state = { active: native, launches: 0 };
  const api = createResume({
    find: async () => native, list: async () => all, get: async address => all.find(t => t.address === address),
    unavailable: () => false, probe: async target => state.probe ? state.probe(target) : state.active,
    readScreen: async address => {
      assert.equal(address, all.at(-1).address);
      return state.screen;
    },
    discard: async address => { all.find(item => item.address === address).state = 'finished'; },
    label: async (address, labels) => {
      const t = all.find(item => item.address === address);
      Object.assign(t.labels, labels);
      return t;
    },
    launch: async source => {
      state.launches++;
      const labels = { ...source.labels, ...resumeLabels(source, native) };
      delete labels['supera.resumeVerified'];
      const target = { ...source, labels, address: 't' + (all.length + 1), state: 'live', pid: 10, turn: 0 };
      all.push(target);
      return target;
    },
  });
  return { api, old, state, all, resume: t => api.resume(t.address, t.created_ms) };
}

test('concurrent clicks and a lost receipt use a single verified replacement across restarts', async () => {
  const { old, state, all, resume } = setup();
  const [a, b] = await Promise.all([resume(old), resume(old)]);
  assert.equal(a, b);
  assert.equal(await resume(old), a);
  assert.equal(state.launches, 1);
  assert.deepEqual(projectResumes(all), [a]);
  a.state = 'finished';
  const c = await resume(a);
  assert.deepEqual(projectResumes(all), [c]);
  c.state = 'finished';
  c.reason = 'exited';
  assert.deepEqual(projectResumes(all), [c]);
  await assert.rejects(resume(old), { status: 409 });
});

test('wrong native ID discards only the unused provisional terminal and keeps the original', async () => {
  const { api, old, state, all, resume } = setup();
  state.active = randomUUID();
  await assert.rejects(resume(old), { status: 409 });
  assert.deepEqual(projectResumes(all), [old]);
  assert.equal(api.busy(old.address), false);
  assert.equal(all[1].state, 'finished');
  state.active = native;
  const target = await resume(old);
  assert.equal(state.launches, 2);
  assert.deepEqual(projectResumes(all), [target]);
});

test('two addresses cannot launch the same history in parallel or adopt a different live thread', async () => {
  const { old, state, all, resume } = setup();
  const other = { ...old, address: 't9' };
  all.push(other);
  const results = await Promise.allSettled([resume(old), resume(other)]);
  assert.equal(results.filter(r => r.status === 'fulfilled').length, 1);
  await assert.rejects(resume(other), { status: 409 });
  assert.equal(state.launches, 1);
});

test('a late receipt reuses a live replacement and never stops a pre-existing process', async () => {
  const { old, state, all, resume } = setup();
  const previous = { ...old, address: 't8', state: 'live', turn: 0, pid: 8,
    labels: { ...old.labels, ...resumeLabels(old, native) } };
  all.push(previous);
  state.active = randomUUID();
  await assert.rejects(resume(old), { status: 409 });
  assert.equal(previous.state, 'live');
  state.active = native;
  assert.equal(await resume(old), previous);
  assert.equal(state.launches, 0);
});

test('a timeout preserves the original and never stops a terminal with a turn in progress', async t => {
  const { old, state, all, resume } = setup();
  const now = Date.now();
  let clock = now;
  t.mock.method(Date, 'now', () => clock);
  state.probe = target => {
    target.turn = 1;
    clock += 17000;
    return null;
  };
  await assert.rejects(resume(old), /尚未就绪/);
  assert.equal(all[1].state, 'live');
  assert.deepEqual(projectResumes(all), [old]);
});

test('a live Codex lock preserves the original and allows a fresh resume after release', async t => {
  const { old, state, all, resume } = setup();
  old.labels['supera.harness'] = 'codex';
  let now = Date.now();
  t.mock.method(Date, 'now', () => now);
  const footer = ' 🔒  This conversation is open in another app        r to retry\n Close it there and press R to continue here.';
  const shortcuts = '   r retry   f fork   ←/esc command center   ⌃c/q exit   ⌃t transcript';
  state.probe = () => { now += 1100; return null; };
  for (const suffix of ['', shortcuts]) {
    state.screen = { how: 'screen', complete: true, text: 'private history\n' + footer + '\n\n' + suffix };
    await assert.rejects(resume(old), { status: 409, message: '其他应用正在使用这条 Codex 会话。请先在那里关闭该会话，再点恢复。' });
    assert.equal(all.at(-1).state, 'finished');
    assert.deepEqual(projectResumes(all), [old]);
  }
  state.probe = () => native;
  const replacement = await resume(old);
  assert.equal(replacement.labels['supera.resumeVerified'], '1');
  assert.deepEqual(projectResumes(all), [replacement]);
});

test('stale Codex lock text cannot replace thread verification or cancel a normal startup', async t => {
  const { old, state, resume } = setup();
  old.labels['supera.harness'] = 'codex';
  let now = Date.now();
  t.mock.method(Date, 'now', () => now);
  const text = '🔒 This conversation is open in another app   r to retry\nClose it there and press R to continue here.';
  const screens = [
    { text, complete: true, how: 'history' },
    { text, complete: false, how: 'screen' },
    { text: text + '\n› ', complete: true, how: 'screen' },
  ];
  state.probe = () => { now += 1100; state.screen = screens.shift(); return state.screen ? null : native; };
  assert.equal((await resume(old)).labels['supera.resumeVerified'], '1');
});

test('remember binds only an observed live thread from the same terminal incarnation', async () => {
  const { api, old } = setup();
  old.state = 'live';
  old.pid = 10;
  await api.remember({ ...old, pid: 11 }, native);
  await api.remember({ ...old, created_ms: old.created_ms - 1 }, native);
  await api.remember(old, 'bad');
  assert.equal(old.labels['supera.nativeId'], undefined);
  await api.remember(old, native);
  assert.equal(old.labels['supera.nativeId'], native);
});

test('Pi matching validates its reserved transcript, directory, user turn and rejects symlinks', async t => {
  const piHome = await realpath(await mkdtemp(join(tmpdir(), 'resume-pi-')));
  t.after(() => rm(piHome, { recursive: true, force: true }));
  const dir = join(piHome, 'sessions', '--test-work--');
  await mkdir(dir, { recursive: true });
  const transcript = randomUUID();
  const old = {
    ...original(),
    labels: { 'supera.owner': 'native', 'supera.harness': 'pi', 'supera.title': '智能路由', 'supera.transcript': transcript },
  };
  const file = id => join(dir, 'supera-' + id + '.jsonl');
  const match = (entry = old) => findResumeId(entry, { piHome });
  assert.equal(await match(), null);
  await writeFile(file(transcript), JSON.stringify({ type: 'session', cwd: '/other' }) + '\n' +
    JSON.stringify({ type: 'message', message: { role: 'user', content: [{ type: 'text', text: 'hello' }] } }) + '\n');
  assert.equal(await match(), null);
  await writeFile(file(transcript), JSON.stringify({ type: 'session', cwd: old.cwd }) + '\n');
  assert.equal(await match(), null);
  await writeFile(file(transcript), JSON.stringify({ type: 'session', cwd: old.cwd }) + '\n' +
    JSON.stringify({ type: 'message', message: { role: 'user', content: [{ type: 'text', text: 'hello' }] } }) + '\n{"truncated":');
  assert.equal(await match(), transcript);
  assert.equal(await match({ ...old, labels: { ...old.labels, 'supera.nativeId': randomUUID() } }), null);
  assert.equal(await match({ ...old, labels: { ...old.labels, 'supera.nativeId': transcript } }), transcript);
  assert.equal(await match({ ...old, labels: { ...old.labels, 'supera.transcript': '../' + transcript } }), null);
  const other = randomUUID();
  await writeFile(file(other), JSON.stringify({ type: 'session', cwd: old.cwd }) + '\n');
  await rm(file(transcript));
  await symlink(file(other), file(transcript));
  await assert.rejects(match, { code: 'ELOOP' });
});

test('Antigravity legacy and pinned matching verify transcript, database, uniqueness and reject symlinks', async t => {
  const agyHome = await realpath(await mkdtemp(join(tmpdir(), 'resume-agy-')));
  t.after(() => rm(agyHome, { recursive: true, force: true }));
  await mkdir(join(agyHome, 'conversations'), { recursive: true });
  const old = {
    ...original(),
    labels: { 'supera.owner': 'native', 'supera.harness': 'antigravity',
      'supera.title': 'skydive 架构调研', 'supera.lastDelivered': '你知道业界是怎么实现 skydive 的吗' },
  };
  const match = () => findResumeId(old, { agyHome });
  const writeConv = async (id, { text = '你知道业界是怎么实现 skydive 的吗', createdAt = new Date().toISOString(), db = true } = {}) => {
    const logs = join(agyHome, 'brain', id, '.system_generated', 'logs');
    await mkdir(logs, { recursive: true });
    await writeFile(join(logs, 'transcript.jsonl'), JSON.stringify({
      step_index: 0, source: 'USER_EXPLICIT', type: 'USER_INPUT', created_at: createdAt,
      content: `<USER_REQUEST>\n${text}\n</USER_REQUEST>`,
    }) + '\n');
    if (db) await writeFile(join(agyHome, 'conversations', id + '.db'), 'sqlite');
    else await rm(join(agyHome, 'conversations', id + '.db'), { force: true });
  };
  await writeConv(native, { db: false });
  assert.equal(await match(), null);
  await writeConv(native, { createdAt: '2020-01-01T01:00:00Z' });
  assert.equal(await match(), null);
  await writeConv(native, { text: '完全不同的问题' });
  assert.equal(await match(), null);
  await writeConv(native);
  assert.equal(await match(), native);
  const other = randomUUID();
  await writeConv(other);
  assert.equal(await match(), null);
  old.labels['supera.nativeId'] = native;
  old.created_ms -= 86400000;
  assert.equal(await match(), native);
  const targetLog = join(agyHome, 'brain', native, '.system_generated', 'logs', 'transcript.jsonl');
  await rm(targetLog);
  assert.equal(await match(), null);
  await symlink(join(agyHome, 'brain', other, '.system_generated', 'logs', 'transcript.jsonl'), targetLog);
  await assert.rejects(match, { code: 'ELOOP' });
  old.labels['supera.nativeId'] = '../' + other;
  assert.equal(await match(), null);
});

test('Pi resume refuses to launch if another live terminal holds the same transcript', async () => {
  const { old, all, resume } = setup();
  old.labels['supera.harness'] = 'pi';
  old.labels['supera.transcript'] = native;
  all.push({
    address: 't9', created_ms: Date.now(), cwd: old.cwd, state: 'live', pid: 99,
    labels: { 'supera.owner': 'native', 'supera.harness': 'pi', 'supera.transcript': native },
  });
  await assert.rejects(resume(old), /已在其他终端打开/);
});
