import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, readFile, readdir, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHandoff, handoffExcerpt } from '../src/sessions/handoff.mjs';
import { isClaudeProcess, hasEmptyClaudePrompt } from '../src/native/native-submit.mjs';

const turn = (id, text, reply) => ({
  id, status: 'completed', messages: [
    { id: id + 'u', role: 'user', text }, { id: id + 'a', role: 'assistant', text: reply },
  ], files: [{ name: 'demo.js' }], summary: 'private summary', steps: [{ detail: 'private output' }],
});

async function setup(t) {
  const home = await mkdtemp(join(tmpdir(), 'handoff-test-'));
  t.after(() => rm(home, { recursive: true, force: true }));
  const root = { address: 't1', state: 'live', cwd: '/project', created_ms: 1000, labels: {
    'supera.harness': 'codex', 'supera.chat': 'root-key', 'supera.title': 'title', 'supera.category': 'group',
  } };
  const target = { address: 't2', state: 'live', cwd: '/project', created_ms: 2000, labels: {
    'supera.harness': 'claude', 'supera.claude': 'child-key', 'supera.parent': 'root-key',
  } };
  const terminals = [root];
  const views = {
    t1: { threadId: 'original', status: 'ready', timeline: [turn('first', '初始问题 @file', '第一段')] },
    t2: { threadId: 'next', status: 'ready', timeline: [] },
  };
  const sent = [];
  let reads = 0;
  const deps = {
    home, list: async () => terminals, available: () => true, archived: t => t.archived, archiving: new Set(),
    read: async terminal => { reads++; return views[terminal.address]; },
    launch: async () => { terminals.push(target); return target; },
    send: async (dest, text, cursor, check) => {
      const view = views[dest.address];
      if (cursor) assert.equal(cursor.last, view.timeline.at(-1).id);
      await check(view.threadId);
      sent.push(text);
      view.timeline.push(turn('turn' + sent.length, text, '结果' + sent.length));
      return { sent: true };
    },
  };
  const engine = await createHandoff(deps);
  const preview = () => engine.run('t1', { action: 'preview' });
  const send = async (text, info) => engine.run('t1', { ...info || await preview(), action: 'send', text });
  return { deps, engine, sent, root, target, terminals, views, preview, send, get reads() { return reads; } };
}

test('handoff preserves the typed request and rejects terminal controls before launching', async t => {
  const s = await setup(t);
  for (const text of ['继续\n', '\t继续', '\r继续', '继续\u2028']) {
    await assert.rejects(s.send(text), /单行/);
  }
  await assert.rejects(s.send('   '), /接续消息/);
  assert.equal(s.sent.length, 0);
  assert.equal(s.terminals.length, 1);
  const requests = ['  接着检查  ', '    return value\n\n'];
  for (const request of requests) {
    await s.send(request);
    assert.ok(s.sent.at(-1).endsWith('【当前用户请求】' + request));
  }
  const history = await s.engine.history(s.engine.linkOf(s.root), s.views.t1, false);
  assert.deepEqual(history.messages.filter(m => m.handoff).map(m => m.text), requests);
});

test('explicit handoff, return to original, and cold restore use native IDs, never transcript copies on disk', async t => {
  const s = await setup(t);
  const { engine, root, target, terminals, views, sent, deps } = s;
  const first = await s.preview();
  assert.equal(terminals.length, 1);
  assert.deepEqual(await readdir(deps.home), []);
  assert.equal(first.from, 'codex');
  assert.equal(first.resume, false);
  assert.match(first.excerpt, /第一段/);
  assert.match(first.excerpt, /demo.js/);
  assert.doesNotMatch(first.excerpt, /private/);
  await s.send('第二步', first);
  assert.doesNotMatch(sent[0], /@file|\n/);
  assert.equal((await engine.resolve(root, async () => target)).address, 't2');
  const active = engine.linkOf(root);
  assert.equal(engine.isActive(active, target), true);
  assert.equal(engine.isActive(active, root), false);
  assert.equal(engine.isActive(active, { ...target, labels: {} }), false);
  const projected = engine.project(terminals);
  assert.equal(projected.length, 1);
  assert.equal(projected[0].address, 't1');
  assert.equal(projected[0].labels['supera.harness'], 'claude');
  assert.equal(projected[0].labels['supera.category'], 'group');
  const second = await s.preview();
  assert.equal(second.resume, true);
  assert.equal(second.count, 1);
  assert.match(second.excerpt, /第二步/);
  assert.doesNotMatch(second.excerpt, /第一段|SuperA/);
  await s.send('第三步', second);
  assert.equal(engine.isActive(active, target), false);
  assert.equal(terminals.length, 2);
  assert.equal((await engine.resolve(root)).address, 't1');
  assert.doesNotMatch(sent[1], /第一段/);
  const files = await readdir(deps.home);
  assert.equal(files.length, 1);
  const mapping = join(deps.home, files[0]);
  assert.equal((await stat(mapping)).mode & 0o777, 0o600);
  assert.doesNotMatch(await readFile(mapping, 'utf8'), /初始问题|第一段|第二步|第三步|结果|private|demo.js/);
  const restarted = await createHandoff(deps);
  const reads = s.reads;
  const link = restarted.linkOf(root);
  const detail = await restarted.history(link, views.t1, true);
  assert.deepEqual(detail.timeline.map(r => r.id), ['first', 'turn1', 'turn2']);
  const chat = await restarted.history(link, views.t1, false);
  assert.equal(chat.threadId, 'original');
  assert.deepEqual(chat.messages.map(m => m.text), ['初始问题 @file', '第一段', '第二步', '结果1', '第三步', '结果2']);
  assert.equal(chat.messages.filter(m => m.handoff).length, 2);
  assert.equal(s.reads, reads + 1);
});

test('disabling survives a restart, blocks preview and dispatch, preserves active tool and history', async t => {
  const s = await setup(t);
  await s.send('继续');
  const p = await s.preview();
  await s.engine.configure(false);
  const restored = await createHandoff(s.deps);
  assert.equal(restored.enabled, false);
  assert.equal(restored.project(s.terminals).length, 1);
  assert.equal((await restored.history(restored.linkOf(s.root), s.views.t2, false)).messages.length, 4);
  await assert.rejects(restored.run('t1', { action: 'preview' }), /开启/);
  await assert.rejects(restored.run('t1', { ...p, action: 'send', text: '不发送' }), /开启/);
  await restored.configure(true);
  assert.equal((await createHandoff(s.deps)).enabled, true);
  assert.equal(s.sent.length, 1);
});

test('stale, concurrent, blocked and reused terminals fail closed', async t => {
  const s = await setup(t);
  const old = await s.preview();
  s.views.t1.status = 'approval';
  await assert.rejects(s.preview(), /确认/);
  s.views.t1.status = 'ready';
  s.views.t1.timeline.push(turn('updated', '新消息', '新结果'));
  await assert.rejects(s.send('拒绝', old), /新内容/);
  await assert.rejects(s.send('多行\n输入'), /单行/);
  assert.equal(s.terminals.length, 1);
  const p = await s.preview();
  const outcomes = await Promise.allSettled([s.send('一次', p), s.send('一次', p)]);
  assert.equal(outcomes.filter(o => o.status === 'fulfilled').length, 1);
  assert.equal(s.sent.length, 1);
  s.target.labels['supera.claude'] = 'different';
  assert.equal(s.engine.project(s.terminals)[0].state, 'finished');
  await assert.rejects(s.engine.resolve(s.root, async () => s.target), /变化/);
  await assert.rejects(s.preview());
});

test('a failed Codex thread still hands off its recent context', async t => {
  const s = await setup(t);
  const original = structuredClone(s.views.t1);
  s.views.t1.status = 'busy';
  await assert.rejects(s.preview(), /请等当前任务结束/);
  s.views.t1.status = 'unavailable';
  s.views.t1.timeline = [{ id: 'live', status: 'inProgress', messages: [] }];
  await assert.rejects(s.preview(), /请等当前任务结束/);
  delete s.views.t1.threadId;
  await assert.rejects(s.preview(), /请等当前任务结束/);
  s.views.t1 = { ...original, status: 'unavailable', message: '当前 Codex 会话还不能接收聊天消息。' };
  const info = await s.preview();
  assert.match(info.excerpt, /初始问题 @file/);
  assert.match(info.excerpt, /第一段/);
  await s.send('接着处理', info);
  assert.ok(s.sent[0].endsWith('【当前用户请求】接着处理'));
});

test('a setup prompt keeps the old session selected and reuses the prepared terminal', async t => {
  const s = await setup(t);
  const send = s.deps.send;
  let ready = false;
  const engine = await createHandoff({ ...s.deps, send: (...args) => ready ? send(...args) : { sent: false, message: 'login' } });
  const body = { ...await s.preview(), action: 'send', text: '下一条' };
  assert.deepEqual(await engine.run('t1', body), { setup: 't2', message: 'login' });
  assert.equal(engine.linkOf(s.root), undefined);
  assert.equal(s.sent.length, 0);
  assert.equal(s.terminals.length, 2);
  assert.deepEqual(await readdir(s.deps.home), []);
  ready = true;
  await engine.run('t1', body);
  assert.equal(s.terminals.length, 2);
  assert.equal(s.sent.length, 1);
});

test('excerpt is bounded and marks omitted content, newest turns win', () => {
  const rows = Array.from({ length: 25 }, (_, i) => turn('id' + i, '问题' + i, '答'.repeat(2000)));
  const value = handoffExcerpt(rows);
  assert.ok(value.excerpt.length <= 6000);
  assert.ok(value.partial);
  assert.match(value.excerpt, /问题24/);
  assert.doesNotMatch(value.excerpt, /问题0/);
});

const scopeRequest = { action: 'preview', from: 'codex', currentRevision: '', createdAt: 1000, cwd: '/project', scope: 'recent' };

test('an explicit scope sends exactly the displayed excerpt and keeps unselected history local', async t => {
  const { engine, views, sent, root, terminals, deps } = await setup(t);
  const row = turn('second', '继续 @app', '第二段\u2028完成');
  row.messages.splice(1, 0, { role: 'assistant', text: 'progress only' });
  views.t1.timeline.push(row);
  const recent = await engine.run('t1', scopeRequest);
  const last = { ...scopeRequest, scope: 'last' };
  const single = await engine.run('t1', last);
  assert.equal(recent.count, 2);
  assert.equal(single.count, 1);
  assert.equal(single.scope, 'last');
  assert.equal(single.cwd, '/project');
  assert.equal(single.prepared, false);
  assert.equal(single.resume, false);
  assert.equal(single.excerpt, '用户 · 继续 @app\n回复 · 第二段 完成\n变更文件 · demo.js');
  assert.equal(terminals.length, 1);
  assert.deepEqual(await readdir(deps.home), []);
  await engine.run('t1', { ...last, action: 'send', token: single.token, text: '只用最新的' });
  assert.equal(sent.length, 1);
  const encoded = sent[0].split('【当前用户请求】')[0].slice(sent[0].indexOf('"'));
  assert.equal(JSON.parse(encoded), single.excerpt);
  assert.doesNotMatch(sent[0], /progress only|private|第一段/);
  const link = engine.linkOf(root);
  const back = { ...last, from: 'claude', createdAt: 2000, currentRevision: link.info.stamp };
  const preview = await engine.run('t1', back);
  assert.equal(preview.resume, true);
  assert.match(preview.excerpt, /只用最新的/);
  assert.doesNotMatch(preview.excerpt, /第一段|第二段|SuperA/);
  await engine.run('t1', { ...back, action: 'send', text: '再继续', token: preview.token });
  assert.equal(terminals.length, 2);
  const timeline = await engine.history(engine.linkOf(root), views.t1, true);
  assert.deepEqual(timeline.timeline.map(r => r.id), ['first', 'second', 'turn1', 'turn2']);
});

test('last turn never silently falls back to an earlier answer, raw reference, or tool output', async t => {
  const { engine, views, terminals } = await setup(t);
  for (const modify of [
    row => { row.status = 'interrupted'; },
    row => { row.approval = true; },
    row => { row.messages.pop(); },
    row => { row.messages[0].referenced = true; },
    row => { row.messages[0].text = '问题\n\n[SuperA · context]\n> reserved'; },
    row => { row.messages[0].text = '【SuperA test】reserved'; },
  ]) {
    const row = turn('reserved', 'reserved', 'reserved');
    modify(row);
    views.t1.timeline[1] = row;
    await assert.rejects(engine.run('t1', { ...scopeRequest, scope: 'last' }), /没有可交接/);
    const recent = await engine.run('t1', scopeRequest);
    assert.equal(recent.count, 1);
    assert.equal(recent.partial, true);
    assert.doesNotMatch(recent.excerpt, /reserved/);
  }
  assert.equal(terminals.length, 1);
});

test('scoped tokens bind the range, native recipient, workspace and displayed content', async t => {
  const { engine, target, root, views, terminals, sent } = await setup(t);
  const recent = await engine.run('t1', scopeRequest);
  const send = { ...scopeRequest, action: 'send', token: recent.token, text: '继续' };
  // Both ranges contain the exact same turn. They still require distinct tokens.
  for (const changes of [{ scope: 'last' }, { scope: undefined }, { scope: 'all' }, { scope: null },
    { currentRevision: 'changed' }, { cwd: '/other' }, { createdAt: 1001 }, { createdAt: undefined }]) {
    await assert.rejects(engine.run('t1', { ...send, ...changes }));
  }
  root.cwd = '/other';
  await assert.rejects(engine.run('t1', { ...send, cwd: root.cwd }));
  root.cwd = '/project';
  views.t1.timeline[0].messages[1].text = '新答复';
  await assert.rejects(engine.run('t1', send));
  views.t1.timeline[0].messages[1].text = '第一段';
  views.t1.threadId = 'replaced';
  await assert.rejects(engine.run('t1', send));
  views.t1.threadId = 'original';
  assert.equal(terminals.length, 1);
  terminals.push(target);
  await assert.rejects(engine.run('t1', send));
  const prepared = await engine.run('t1', scopeRequest);
  assert.ok(prepared.prepared);
  target.created_ms++;
  await assert.rejects(engine.run('t1', { ...send, token: prepared.token }));
  target.cwd = '/other';
  await assert.rejects(engine.run('t1', scopeRequest));
  assert.equal(sent.length, 0);
});

test('a scoped setup retry is bound to the prepared terminal and unchanged excerpt', async t => {
  const { deps, terminals, sent } = await setup(t);
  let ready = false;
  const engine = await createHandoff({ ...deps, send: (...args) => ready ? deps.send(...args) : { sent: false, message: 'login' } });
  const first = await engine.run('t1', scopeRequest);
  const body = { ...scopeRequest, action: 'send', token: first.token, text: '继续' };
  const setupResult = await engine.run('t1', body);
  assert.equal(setupResult.setup, 't2');
  assert.ok(setupResult.preview.prepared);
  assert.equal(setupResult.preview.excerpt, first.excerpt);
  assert.notEqual(setupResult.preview.token, first.token);
  assert.equal(sent.length, 0);
  ready = true;
  await assert.rejects(engine.run('t1', body));
  await engine.run('t1', { ...body, token: setupResult.preview.token });
  assert.equal(sent.length, 1);
  assert.equal(terminals.length, 2);
});

test('changed source content during native setup blocks dispatch and mapping', async t => {
  const { deps, views, sent } = await setup(t);
  const engine = await createHandoff({ ...deps, launch: async () => {
    views.t1.timeline.push(turn('late', 'new question', 'new answer'));
    return deps.launch();
  } });
  const info = await engine.run('t1', scopeRequest);
  await assert.rejects(engine.run('t1', { ...scopeRequest, token: info.token, action: 'send', text: '继续' }));
  assert.deepEqual(await readdir(deps.home), []);
  assert.equal(sent.length, 0);
});

test('version-titled Claude requires matching PID, argv and app, and an empty composer', () => {
  const t = { pid: 5, cols: 6, status: { app: 'claude-code', state: 'idle' },
    foreground: { pid: 5, name: '2.1.346', argv: ['/opt/bin/claude'] } };
  assert.ok(isClaudeProcess(t));
  assert.ok(!isClaudeProcess({ ...t, pid: 6 }));
  assert.ok(!isClaudeProcess({ ...t, status: { app: 'shell' } }));
  assert.ok(!isClaudeProcess({ ...t, foreground: { ...t.foreground, argv: ['/opt/bin/not-claude'] } }));
  const screen = { complete: true, how: 'screen', text: '──────\n❯ \n──────\n  ⏵⏵ auto mode on (shift+tab to cycle) · ← for agents    ◐ medium · /effort' };
  assert.ok(hasEmptyClaudePrompt(t, screen));
  assert.ok(!hasEmptyClaudePrompt(t, { ...screen, text: screen.text.replace('❯', '❯ draft') }));
});
