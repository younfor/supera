import assert from 'node:assert/strict';
import { chmod, mkdir, mkdtemp, readFile, realpath, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { coreEnvironment, createSuperA, deliverNative } from '../server.mjs';
import { HerdrClient } from '../src/native/herdr.mjs';
import { agyCatalog, chooseAgyModel, matchesAgyPrompt, parseAgyModels, readAgyModel, resolveLocalAgyAdapter } from '../src/native/antigravity.mjs';
import { agyModelCommand, agyModelMatches, agyQueueHint, agyTrustChoice, agyVisiblePrompt } from '../public/antigravity-prompt.mjs';
import { createChatImages } from '../src/native/chat-images.mjs';
import { terminalTurns } from '../src/native/terminal-history.mjs';

const terminal = {
  address: 't1', state: 'live', cwd: '/example', created_ms: 1, pid: 42, cols: 115, rows: 35,
  labels: { 'supera.owner': 'native', 'supera.harness': 'antigravity' },
  foreground: { name: 'agy', pid: 42 }, status: { app: 'antigravity', state: 'idle' },
};
const rule = '─'.repeat(terminal.cols);
const footer = '? for shortcuts     Gemini 4 Neon · medium';
const screen = (prompt = '>', hint = footer) => ({
  how: 'screen', complete: true, text: [rule, prompt, rule, hint, ''].join('\n'),
});
function imageScreen(count, text = '') {
  const view = text ? screen('> ' + text, '      auto · Gemini 4 Neon · high') : screen();
  const detail = count === 1 ? ' (file, 68 B, image/png)' : '';
  view.text = '  ▸ 📎 ' + count + ' media attached' + detail + '  (ctrl+o to expand)\n' + view.text;
  return view;
}

test('agy catalogs share slow lookups, refresh older previews and never launch from a stale preview', async () => {
  let time = 1;
  const reads = [];
  const catalog = agyCatalog('agy', '.', {
    now: () => time,
    run: (_, args, options) => new Promise((resolve, reject) => reads.push({ args, options, resolve, reject })),
  });
  assert.deepEqual(await catalog({ cachedOnly: true }), { models: [] });
  assert.equal(reads.length, 0);
  const first = catalog({ browse: true });
  const second = catalog();
  assert.equal(reads.length, 1);
  assert.deepEqual(reads[0].args, ['models']);
  assert.equal(reads[0].options.timeout, 30000);
  time += 11615;
  reads[0].resolve({ stdout: 'neon\tGemini Neon' });
  const models = [{ id: 'neon', label: 'Gemini Neon' }];
  assert.deepEqual(await first, { models });
  assert.deepEqual(await second, { models });
  assert.deepEqual(await catalog({ cachedOnly: true }), { models });
  time += 59000;
  assert.deepEqual(await catalog(), { models });
  assert.equal(reads.length, 1);
  time += 1001;
  assert.deepEqual(await catalog({ browse: true }), { models, cached: true });
  const launch = catalog();
  assert.equal(reads.length, 2);
  reads[1].reject(Object.assign(new Error('private'), { killed: true, signal: 'SIGKILL' }));
  assert.deepEqual(await launch, { models: [], issue: 'timeout' });
  assert.deepEqual(await catalog({ browse: true }), { models, cached: true });
  const fresh = catalog();
  reads[2].resolve({ stdout: 'new\tNew' });
  assert.deepEqual(await fresh, { models: [{ id: 'new', label: 'New' }] });
  time += 7 * 86400000;
  const expired = catalog({ browse: true });
  reads[3].reject(new Error('private'));
  assert.deepEqual(await expired, { models: [], issue: 'unavailable' });
});

test('restarting restores a private preview before the shared live lookup completes', async t => {
  const home = await mkdtemp(join(tmpdir(), 'supera-agy-preview-'));
  t.after(() => rm(home, { recursive: true, force: true }));
  const cacheFile = join(home, 'models.json');
  const now = () => 10000;
  const models = [{ id: 'neon', label: 'Gemini Neon' }];
  const first = agyCatalog('agy', home, { cacheFile, now,
    run: async () => ({ stdout: 'private diagnostic\nneon\tGemini Neon\n' }) });
  assert.deepEqual(await first(), { models });
  assert.equal((await stat(cacheFile)).mode & 0o777, 0o600);
  const saved = await readFile(cacheFile, 'utf8');
  assert.doesNotMatch(saved, /private diagnostic/);

  const reads = [];
  const restart = () => agyCatalog('agy', home, { cacheFile, now,
    run: () => new Promise(resolve => reads.push(resolve)) });
  const browse = { browse: true };
  const restored = restart();
  const fresh = restored();
  assert.deepEqual(await restored(browse), { models, cached: true });
  assert.equal(reads.length, 1);
  reads[0]({ stdout: 'empty' });
  assert.deepEqual(await fresh, { models: [], issue: 'empty' });
  assert.equal(await readFile(cacheFile, 'utf8'), saved);

  const again = restart();
  assert.deepEqual(await again(browse), { models, cached: true });
  assert.deepEqual(await again(browse), { models, cached: true });
  assert.equal(reads.length, 2);
  const launch = again();
  reads[1]({ stdout: 'carbon\tGemini Carbon' });
  const updated = [{ id: 'carbon', label: 'Gemini Carbon' }];
  assert.deepEqual(await launch, { models: updated });
  assert.deepEqual(await again(browse), { models: updated });
  assert.deepEqual(await restart()(browse), { models: updated, cached: true });
  reads[2]({ stdout: '' });
});

test('agy previews ignore expired, future, corrupt or mismatched snapshots and tolerate storage failures', async t => {
  const home = await mkdtemp(join(tmpdir(), 'supera-agy-cache-'));
  t.after(() => rm(home, { recursive: true, force: true }));
  const cacheFile = join(home, 'models.json');
  const run = async () => ({ stdout: 'neon\tNeon' });
  const at = 10000;
  const live = { models: [{ id: 'neon', label: 'Neon' }] };
  assert.deepEqual(await agyCatalog('agy', home, { cacheFile, run, now: () => at })(), live);
  const offline = (time, cli = 'agy') => agyCatalog(cli, home, { cacheFile, now: () => time,
    run: async () => { throw Error('offline'); } })({ browse: true });
  const unavailable = { models: [], issue: 'unavailable' };
  assert.deepEqual(await offline(at + 86400000), { ...live, cached: true });
  assert.deepEqual(await offline(at + 7 * 86400000), unavailable);
  assert.deepEqual(await offline(at - 1), unavailable);
  assert.deepEqual(await offline(at, 'other-agy'), unavailable);
  const saved = JSON.parse(await readFile(cacheFile, 'utf8'));
  await writeFile(cacheFile, JSON.stringify({ ...saved, rows: 'good\tGood\n--bad\tBad' }));
  assert.deepEqual(await offline(at), unavailable);
  await writeFile(cacheFile, '{');
  assert.deepEqual(await offline(at), unavailable);
  assert.deepEqual(await agyCatalog('agy', home, { cacheFile: home, run })(), live);
});

test('agy empty output is distinguishable from a failure and retryable immediately', async () => {
  let calls = 0;
  const catalog = agyCatalog('agy', '.', {
    run: async () => ({ stdout: ++calls === 1 ? 'Warning: failed' : 'valid\tModel' }),
  });
  assert.deepEqual(await catalog(), { models: [], issue: 'empty' });
  assert.deepEqual(await catalog(), { models: [{ id: 'valid', label: 'Model' }] });
});

test('agy model discovery only accepts catalog rows, and reads the active model from its footer', async () => {
  assert.deepEqual(await agyCatalog(null, '.')(), { models: [], issue: 'unavailable' });
  const output = ['m1\tGemini 4 Neon (High)', 'm1\tDuplicate', 'Warning: login', '--option\tBad',
    'm2\tone\ttwo', 'm3\ta@example.org', 'm4\t\x1b[32m',
    'flux-1-high\tgemini-4-neon-fast 261118 · AI治理-控制面&平台 (High)'].join('\r\n');
  assert.deepEqual(parseAgyModels(output), [
    { id: 'm1', label: 'Gemini 4 Neon (High)' },
    { id: 'flux-1-high', label: 'gemini-4-neon-fast 261118 · AI治理-控制面&平台 (High)' },
  ]);
  assert.deepEqual(readAgyModel(screen()), { model: 'Gemini 4 Neon', effort: 'medium' });
  assert.deepEqual(readAgyModel(screen('>', '? for shortcuts     gemini-4-neon-fast 261118 · AI治理-控制面&平台 · high')),
    { model: 'gemini-4-neon-fast 261118 · AI治理-控制面&平台', effort: 'high' });
  assert.deepEqual(readAgyModel(screen('>', '? for shortcuts     deepseek-v4-1-flash-1214 261214 · AI治理-控制面&平台 · max')),
    { model: 'deepseek-v4-1-flash-1214 261214 · AI治理-控制面&平台', effort: 'max' });
  assert.deepEqual(readAgyModel(screen('>', '? for shortcuts    auto · gemini-4-neon 261118 · AI治理-控制面&平台 · high')),
    { model: 'gemini-4-neon 261118 · AI治理-控制面&平台', effort: 'high' });
  assert.deepEqual(readAgyModel(screen('>', 'esc to cancel    auto · gemini-4-neon 261118 · AI治理-控制面&平台')),
    { model: 'gemini-4-neon 261118 · AI治理-控制面&平台' });
  assert.deepEqual(readAgyModel(screen('>', '? for shortcuts    auto · deepseek-v4-1-flash-1214 261214 · AI治理-控制面&平台 · max')),
    { model: 'deepseek-v4-1-flash-1214 261214 · AI治理-控制面&平台', effort: 'max' });
  assert.deepEqual(readAgyModel(screen('>', '? for shortcuts    auto · magpie/codex/gpt-6.3-astra:high')),
    { model: 'magpie/codex/gpt-6.3-astra:high', effort: 'high' });
  assert.equal(readAgyModel(screen('>', '? for shortcuts   login')), null);
  assert.equal(readAgyModel(screen('>', 'Gemini 4 Neon · high')), null);
  assert.equal(readAgyModel({ ...screen(), complete: false }), null);
  const trust = screen('>', 'Do you trust the contents of this project?\n  ↑/↓ Navigate · enter Confirm\n    Gemini 4 Neon · high');
  assert.deepEqual(readAgyModel(trust), { model: 'Gemini 4 Neon', effort: 'high' });
});

function trustScreen(yes = true) {
  return { how: 'screen', complete: true, text: [
    'Accessing workspace:', '/example', 'Do you trust the contents of this project?',
    'Antigravity CLI requires permission to read, edit, and execute commands.',
    yes ? '> Yes, I trust this folder' : '  Yes, I trust this folder',
    yes ? '  No, exit' : '> No, exit', '', '  ↑/↓ Navigate · enter Confirm', '     Gemini 4 Neon · high',
  ].join('\n') };
}

test('the live viewport distinguishes a trust choice from an earlier question and the actual prompt', () => {
  const visible = snapshot => {
    const lines = snapshot.text.split('\n');
    return agyVisiblePrompt({ cols: terminal.cols, rows: lines.length + 1, buffer: { active: {
      baseY: 50, getLine: index => ({ translateToString: () => lines[index - 50] || '' }),
    } } });
  };
  assert.equal(visible(trustScreen()), 'yes');
  assert.equal(visible(trustScreen(false)), 'no');
  assert.equal(agyTrustChoice({ ...trustScreen(), complete: false }), null);
  assert.equal(agyTrustChoice({ ...trustScreen(), how: 'tail' }), null);
  const history = { ...screen(), text: trustScreen().text + '\n' + screen().text };
  assert.equal(agyTrustChoice(history), null);
  assert.equal(visible(history), 'ready');
  assert.equal(visible(screen('> unsent')), null);
  assert.equal(visible(imageScreen(1)), null);
});

test('folder trust takes precedence over idle, including on image sends, without writing any keys', async () => {
  for (const state of ['idle', 'blocked']) for (const yes of [true, false]) for (const image of [true, false]) {
    const t = { ...terminal, status: { ...terminal.status, state } };
    const calls = [];
    const query = async method => {
      calls.push(method);
      return method === 'terminal.read' ? trustScreen(yes) : t;
    };
    const lock = new Set();
    const result = await deliverNative(t, image ? '' : 'hello', query, lock, image ? {
      files: ['/tmp/test.png'], available: () => true,
      newClient: () => ({ async connect() {}, request: query, close() {}, attach() { calls.push('attach'); } }),
    } : undefined);
    assert.equal(result.delivery, 'draft');
    assert.equal(result.waitingFor, 'workspace-trust');
    assert.equal(result.fillUnknown, undefined);
    assert.ok(calls.every(name => ['terminal.get', 'terminal.read'].includes(name)));
    assert.equal(lock.size, 0);
  }
});

test('Antigravity submits only to a verified empty prompt and never retries an ambiguous send', async () => {
  const sent = [];
  const deliver = (view, text = '继续', current = terminal, receipt = { started: true }) =>
    deliverNative(terminal, text, async (method, params) => {
      if (method === 'terminal.read') return view;
      if (method === 'terminal.get') return current;
      assert.equal(method, 'terminal.send');
      sent.push(params);
      return receipt;
    }, new Set());
  const placeholder = '> Auto mode: edits & safe commands auto-approved (shift+tab to cycle)';
  for (const view of [screen('> unsent'), screen('>\n>'), screen('Trust this folder?'), screen(placeholder), imageScreen(1),
    screen('>', '? for shortcuts   login'), { ...screen(), how: 'tail' }, { ...screen(), complete: false }]) {
    assert.equal((await deliver(view)).delivery, 'draft');
  }
  for (const text of [' /model', '!pwd', 'two\nlines', 'a\x1bb', '  ']) {
    assert.equal((await deliver(screen(), text)).delivery, 'draft');
  }
  for (const change of [{ pid: 99 }, { turn: 2 }, { cwd: '/' }, { foreground: { name: 'bash', pid: 42 } },
    { status: { app: 'antigravity', state: 'working' } }, { status: { app: 'antigravity', state: 'blocked' } },
    { status: { app: 'gemini', state: 'idle' } }]) {
    assert.equal((await deliver(screen(), '继续', { ...terminal, ...change })).delivery, 'draft');
  }
  assert.equal(sent.length, 0);
  assert.equal((await deliver(screen(placeholder, '? for shortcuts    auto · Gemini 4 Carbon · high'))).delivery, 'sent');
  assert.deepEqual(sent, [{ terminal: 't1', text: '继续', if: 'idle', force: false, wait: false }]);
  await assert.rejects(deliver(screen(), '进展如何', terminal, { started: false }), /Antigravity 未确认/);
  assert.equal(sent.length, 2);
});

function agyTextFrame(rows) {
  return screen(rows.join('\n'), '       auto · Gemini 4 Neon · high');
}

test('Antigravity verifies explicit newlines, blank lines, indentation and soft wraps in the pasted editor', () => {
  const text = '1. first\n\n  第二行\nwrapped words\n中文换行';
  const rows = ['> 1. first', '', '    第二行', '  wrapped', '  words', '  中文', '  换行'];
  const match = view => matchesAgyPrompt(terminal, view, 0, text);
  assert.ok(match(agyTextFrame(rows)));
  for (const invalid of [
    agyTextFrame(rows.slice(0, -1)), agyTextFrame(rows.filter(Boolean)), agyTextFrame([...rows, '  extra']),
    agyTextFrame(['> ↑ 1 more lines', ...rows.slice(1)]), agyTextFrame([...rows.slice(0, 2), '  第二行', ...rows.slice(3)]),
    agyTextFrame(rows.map(r => r.replace('words', 'wrong'))), { ...agyTextFrame(rows), complete: false },
    { ...agyTextFrame(rows), how: 'tail' }, { ...agyTextFrame(rows), text: '  ▸ 📎 1 media attached\n' + agyTextFrame(rows).text },
  ]) assert.equal(match(invalid), false);
  assert.equal(matchesAgyPrompt(terminal, agyTextFrame(rows)), false);
});

function agyFollowup(state, read, after = t => t, history, inputReceipt) {
  const writes = [], lock = new Set();
  const target = { ...terminal, turn: 1, status: { ...terminal.status, state } };
  const client = {
    async connect() {}, close() {},
    async request(method) {
      if (method === 'terminal.read') return read(writes);
      assert.equal(method, 'terminal.get');
      return after(target, writes);
    },
    async attach(id, { verify }) {
      assert.equal(id, terminal.address);
      assert.ok(verify(target));
      return { send: bytes => writes.push(bytes.toString()) };
    },
  };
  return { writes, lock, send: (text, options) => deliverNative(target, text, () => assert.fail('no fallback send'),
    lock, { newClient: () => client, available: () => true, agyHistory: history && (() => history(writes)),
      ...(inputReceipt && { agyInputReceipt: inputReceipt }), ...options }) };
}

const working = (prompt = '>') => screen(prompt, 'esc to cancel     auto · Gemini 4 Neon · high');
const autoPrompt = '> Auto mode: edits & safe commands auto-approved (shift+tab to cycle)';
const queuedFooter = 'Press up to edit queued messages   auto · Gemini Neon · high';
const queuedHint = 'Press up to edit queued messages';

test('Antigravity distinguishes a writable native queue from an actual draft', () => {
  const t = { ...terminal, status: { ...terminal.status, state: 'working' } };
  assert.ok(matchesAgyPrompt(t, working(autoPrompt)));
  assert.ok(matchesAgyPrompt(t, screen('>', '     auto · Gemini Neon · high')));
  assert.equal(matchesAgyPrompt(t, screen(autoPrompt, '     auto · Gemini Neon · high')), false);
  assert.equal(matchesAgyPrompt(t, working(autoPrompt + 'x')), false);
  const queued = screen('>', queuedFooter);
  assert.ok(agyQueueHint(t, queued));
  assert.ok(matchesAgyPrompt(t, queued));
  assert.ok(agyQueueHint(t, screen('>', queuedHint)));
  assert.ok(matchesAgyPrompt(t, screen('>', queuedHint)));
  const native = screen('>', '  ' + queuedFooter);
  native.text = 'Generating\n  ▸ 第二条测试消息 (alt+m to send immediately)\n' + native.text;
  assert.ok(agyQueueHint(t, native));
  assert.ok(matchesAgyPrompt(t, native));
  const echo = screen('> 第三条测试消息', '  ' + queuedFooter);
  echo.text = 'Generating\n  ▸ 第二条测试消息 (alt+m to send immediately)\n' + echo.text;
  assert.ok(matchesAgyPrompt(t, echo, 0, '第三条测试消息'));
  assert.equal(matchesAgyPrompt(t, echo, 0, '未发送的其他草稿'), false);
  assert.ok(matchesAgyPrompt(t, working('> Press ↑ to edit queued messages')));
  assert.ok(matchesAgyPrompt(t, screen(autoPrompt, queuedFooter)));
  assert.equal(agyQueueHint(terminal, queued), false);
  for (const invalid of [screen('> unsent', queuedFooter), screen('>', queuedFooter + ' extra'),
    { ...queued, complete: false }, { ...queued, how: 'tail' }, { ...queued, text: queued.text.slice(1) },
    { ...queued, text: '  ▸ 📎 1 media attached  (ctrl+o to expand)\n' + queued.text },
    { ...working(), text: queued.text + working().text }]) assert.equal(agyQueueHint(t, invalid), false);
});

test('Antigravity submits one busy follow-up only with a literal echo and a fresh native receipt', async () => {
  const text = '继续';
  const queued = working('> Press ↑ to edit queued messages');
  for (const viaLog of [false, true]) {
    const f = agyFollowup('working', writes => {
      if (!writes.length) return working();
      if (writes.length === 1) return working('> ' + text);
      return viaLog ? working() : queued;
    }, undefined, writes => ({ threadId: 'same', messages: [
      { role: 'user', id: '1', text },
      ...(viaLog && writes.length === 2 ? [{ role: 'user', id: '3', text }] : []),
    ] }));
    assert.deepEqual(await f.send(text), { delivery: 'sent', queued: true });
    assert.deepEqual(f.writes, ['\x1b[200~继续\x1b[201~', '\r']);
    assert.equal(f.lock.size, 0);
  }
});

test('Antigravity accepts queued text from the CLI log before the transcript changes', async () => {
  for (const state of ['done', 'working']) {
    let checks = 0, closed = false;
    const f = agyFollowup(state, writes => {
      if (!writes.length) return state === 'working' ? working() : screen();
      if (writes.at(-1) === '\r') return state === 'working' ? working() : screen();
      return state === 'working' ? working('> 新方案是啥') : screen('> 新方案是啥');
    }, undefined, () => ({ threadId: 'same', messages: [{ role: 'user', id: '1', text: 'first' }] }),
    async () => ({ check: async () => ++checks === 1, close() { closed = true; } }));
    const result = await f.send('新方案是啥');
    assert.deepEqual(result, { delivery: 'sent', queued: true });
    assert.equal(checks, 1);
    assert.equal(closed, true);
    assert.deepEqual(f.writes, ['\x1b[200~新方案是啥\x1b[201~', '\r']);
  }
});

test('Antigravity appends text to an existing native queue using only a fresh input receipt', async () => {
  const text = '配置太多了只保留关键的吧';
  const queued = screen('>', '  ' + queuedFooter);
  queued.text = 'Generating\n  ▸ 第二条测试消息 (alt+m to send immediately)\n' + queued.text;
  for (const viaLog of [true, false]) {
    let checks = 0;
    const f = agyFollowup('working', writes => {
      if (!writes.length || writes.at(-1) === '\r') return queued;
      return working('> ' + text);
    }, undefined, writes => ({ threadId: 'same', messages: [{ role: 'user', id: '1', text: 'earlier' },
      ...(!viaLog && writes.at(-1) === '\r' ? [{ role: 'user', id: '2', text }] : [])] }),
    async () => ({ check: async () => viaLog && ++checks === 1, close() {} }));
    assert.deepEqual(await f.send(text), { delivery: 'sent', queued: true });
    assert.equal(checks, viaLog ? 1 : 0);
    assert.deepEqual(f.writes, ['\x1b[200~' + text + '\x1b[201~', '\r']);
  }

  const f = agyFollowup('working', writes => !writes.length || writes.at(-1) === '\r' ? queued : working('> ' + text),
    undefined, () => ({ threadId: 'same', messages: [{ role: 'user', id: '1', text: 'earlier' }] }));
  const result = await f.send(text);
  assert.equal(result.delivery, 'draft');
  assert.equal(result.fillUnknown, true);
  assert.deepEqual(f.writes, ['\x1b[200~' + text + '\x1b[201~', '\r']);
});

test('consecutive messages appended to an existing queue each need their own receipt', async () => {
  const queued = screen('>', queuedFooter);
  let text = '';
  const f = agyFollowup('working', writes => {
    if (!writes.length || writes.at(-1) === '\r') return queued;
    return working('> ' + text);
  }, undefined, () => ({ threadId: 'same', messages: [{ role: 'user', id: '1', text: 'earlier' }] }),
  async () => {
    let checked = false;
    return { check: async () => !checked && (checked = true), close() {} };
  });
  for (text of ['第一条追问', '第二条追问']) {
    f.writes.length = 0;
    assert.deepEqual(await f.send(text), { delivery: 'sent', queued: true });
    assert.deepEqual(f.writes, ['\x1b[200~' + text + '\x1b[201~', '\r']);
  }
});

test('a fresh CLI input receipt permits an existing-queue append without transcript history', async () => {
  const queued = screen('>', queuedFooter);
  const f = agyFollowup('working', writes => {
    if (!writes.length || writes.at(-1) === '\r') return queued;
    return working('> 继续排队');
  }, undefined, () => ({}), async () => ({ check: async () => true, close() {} }));
  assert.deepEqual(await f.send('继续排队'), { delivery: 'sent', queued: true });
  assert.deepEqual(f.writes, ['\x1b[200~继续排队\x1b[201~', '\r']);
});

test('Antigravity waits through a single-line queue redraw before appending', async () => {
  const redraw = { how: 'screen', complete: true,
    text: '  Press up to edit queued messages   auto · Gemini Neon · high' };
  let reads = 0;
  const f = agyFollowup('working', writes => {
    if (!writes.length && ++reads === 1) return redraw;
    if (!writes.length || writes.at(-1) === '\r') return screen('>', queuedFooter);
    return working('> 继续排队');
  }, undefined, () => ({ threadId: 'same', messages: [{ role: 'user', id: '1', text: 'earlier' }] }),
  async () => ({ check: async () => true, close() {} }));
  assert.deepEqual(await f.send('继续排队'), { delivery: 'sent', queued: true });
  assert.ok(reads >= 2);
  assert.deepEqual(f.writes, ['\x1b[200~继续排队\x1b[201~', '\r']);
});

test('Antigravity appends images and captions to an existing native queue with fresh input receipts', async () => {
  for (const caption of ['', '配置太多了只保留关键的吧']) {
    const files = caption ? ['/tmp/a.png', '/tmp/b.png'] : ['/tmp/a.png'];
    const queued = screen(caption ? '>' : autoPrompt, queuedFooter);
    const receipts = [];
    const f = agyFollowup('working', writes => {
      if (!writes.length || writes.at(-1) === '\r') return queued;
      if (writes.length === 1) return workingMedia(files.length);
      return workingMedia(files.length, caption);
    }, undefined, () => ({ threadId: 'same', messages: [{ role: 'user', id: '1', text: 'earlier' }] }),
    async (_, text) => {
      receipts.push(text);
      return { check: async () => receipts.length === 1, close() {} };
    });
    assert.deepEqual(await f.send(caption, { files }), { delivery: 'sent', queued: true });
    assert.deepEqual(receipts, [caption]);
    assert.deepEqual(f.writes, [files.join(' '), caption].filter(Boolean).map(value => '\x1b[200~' + value + '\x1b[201~').concat('\r'));
  }
});

test('Antigravity model receipts accept the footer name or the catalog ID', () => {
  const option = { id: 'gemini-4-neon-high', label: 'Gemini Neon (High)' };
  assert.equal(agyModelMatches(option, { model: 'Gemini Neon', effort: 'high' }), true);
  assert.equal(agyModelMatches(option, { model: 'gemini-4-neon-high', effort: 'high' }), true);
  assert.equal(agyModelMatches(option, { model: 'Gemini Neon', effort: 'low' }), false);
  assert.equal(agyModelMatches(option, { model: 'Claude Opus 5.5', effort: 'high' }), false);
  // Without a reported effort, an effort-specific catalog row stays unconfirmed.
  assert.equal(agyModelMatches(option, { model: 'Gemini Neon' }), false);
  assert.equal(agyModelMatches({ id: 'gemini-pro-orchestrator', label: 'Orchestrator (Carbon)' },
    { model: 'Orchestrator (Carbon)', effort: 'high' }), true);
  const flux = { id: 'flux-high', label: 'gemini-4-neon 261118 · AI治理-控制面&平台 (High)' };
  assert.equal(agyModelMatches(flux, { model: 'gemini-4-neon 261118 · AI治理-控制面&平台', effort: 'high' }), true);
  assert.equal(agyModelMatches(flux, { model: 'gemini-4-neon 261118 · AI治理-控制面&平台', effort: 'low' }), false);
  const colonHigh = { id: 'magpie/codex/gpt-6.3-astra:high', label: 'magpie/codex/gpt-6.3-astra:high' };
  const colonBase = { id: 'magpie/codex/gpt-6.3-astra', label: 'magpie/codex/gpt-6.3-astra' };
  assert.equal(agyModelMatches(colonHigh, { model: 'magpie/codex/gpt-6.3-astra', effort: 'high' }), true);
  assert.equal(agyModelMatches(colonHigh, { model: 'magpie/codex/gpt-6.3-astra:high', effort: 'high' }), true);
  assert.equal(agyModelMatches(colonBase, { model: 'magpie/codex/gpt-6.3-astra:high', effort: 'high' }), false);
  assert.equal(agyModelMatches(colonBase, { model: 'magpie/codex/gpt-6.3-astra' }), true);
  assert.equal(agyModelCommand('gemini-4-neon-high'), '/model gemini-4-neon-high');
  assert.equal(agyModelCommand('neon; rm -rf /'), null);
});

test('Antigravity switches models through /model and confirms the new footer', async () => {
  const writes = [];
  let current = screen('>', '? for shortcuts     Gemini Neon · high');
  const result = await chooseAgyModel({
    terminal: { ...terminal, status: { ...terminal.status, state: 'idle' } },
    option: { id: 'gemini-4-carbon-high', label: 'Gemini Carbon (High)' },
    read: async () => current,
    send: async params => {
      writes.push(params);
      current = screen('>', '? for shortcuts     Gemini Carbon · high');
    },
    keys: async () => assert.fail('no keys expected'),
  });
  assert.deepEqual(result, { status: 'switched', model: 'gemini-4-carbon-high' });
  assert.deepEqual(writes, [{ text: '/model gemini-4-carbon-high', if: 'idle', force: false, wait: false }]);
});

test('Antigravity never sends /model into a draft or an unconfirmed editor', async () => {
  for (const view of [screen('> unsent'), working(), { ...screen(), complete: false }]) {
    let sent = 0;
    const result = await chooseAgyModel({
      terminal: { ...terminal, status: { ...terminal.status, state: 'idle' } },
      option: { id: 'gemini-4-neon-high', label: 'Gemini Neon (High)' },
      read: async () => view, send: async () => { sent++; }, keys: async () => {},
    });
    assert.equal(result.status, 'unavailable');
    assert.equal(sent, 0);
  }
});

test('Antigravity backs out of an unconfirmed picker without retrying', async () => {
  const writes = [], keys = [];
  let reads = 0;
  const result = await chooseAgyModel({
    terminal: { ...terminal, status: { ...terminal.status, state: 'idle' } },
    option: { id: 'gemini-4-neon-high', label: 'Gemini Neon (High)' },
    read: async () => ++reads === 1 ? screen() : screen('Select model'),
    send: async params => writes.push(params), keys: async sequence => keys.push(sequence),
    timeout: 0, interval: 1,
  });
  assert.equal(result.status, 'unconfirmed');
  assert.deepEqual(writes, [{ text: '/model gemini-4-neon-high', if: 'idle', force: false, wait: false }]);
  assert.deepEqual(keys, [['esc']]);
});

test('Antigravity opens its own picker when no model is chosen', async () => {
  const writes = [];
  const result = await chooseAgyModel({
    terminal: { ...terminal, status: { ...terminal.status, state: 'done' } },
    read: async () => screen(), send: async params => writes.push(params), keys: async () => {},
  });
  assert.deepEqual(result, { status: 'requested' });
  assert.deepEqual(writes, [{ text: '/model', force: false, wait: false }]);
});

function workingMedia(count, caption = '') {
  const view = imageScreen(count, caption);
  view.text = view.text.replace(footer, '     auto · Gemini 4 Neon · high');
  return view;
}

test('Antigravity queues busy images with or without a caption after verifying both pastes', async () => {
  for (const caption of ['', '请核对截图']) {
    const files = caption ? ['/tmp/a.png', '/tmp/b.png'] : ['/tmp/a.png'];
    const f = agyFollowup('working', writes => {
      if (!writes.length) return working(autoPrompt);
      if (writes.at(-1) === '\r') return caption ? screen('>', queuedFooter) : working('> Press ↑ to edit queued messages');
      if (writes.length === 1 && caption) return { ...working(autoPrompt),
        text: '  ▸ 📎 2 media attached  (ctrl+o to expand)\n' + working(autoPrompt).text };
      return workingMedia(files.length, writes.length === 1 ? '' : '请核对\n  截图');
    }, undefined, () => ({ threadId: 'same', messages: [{ role: 'user', id: '1', text: 'first' }] }));
    assert.deepEqual(await f.send(caption, { files }), { delivery: 'sent', queued: true });
    const steps = [files.join(' '), caption].filter(Boolean).map(s => '\x1b[200~' + s + '\x1b[201~');
    assert.deepEqual(f.writes, [...steps, '\r']);
    assert.equal(f.lock.size, 0);
  }
});

test('a pure image can queue with the auto placeholder still visible, including between history polls', async () => {
  const queued = screen(autoPrompt, queuedFooter);
  const t = { ...terminal, status: { ...terminal.status, state: 'working' } };
  assert.ok(matchesAgyPrompt(t, queued));
  assert.equal(agyQueueHint(t, queued), false);
  for (const invalid of [screen(autoPrompt + 'x', queuedFooter), screen(autoPrompt, queuedFooter.replace('auto · ', '')),
    working(autoPrompt), { ...queued, text: '  ▸ 📎 1 media attached  (ctrl+o to expand)\n' + queued.text }]) {
    assert.equal(agyQueueHint(t, invalid, true), false);
  }
  for (const delayed of [false, true]) {
    let frames = 0;
    const f = agyFollowup('working', writes => {
      if (!writes.length) return working(autoPrompt);
      if (writes.length === 1) return workingMedia(1);
      frames++;
      if (delayed && frames === 1) return working(autoPrompt);
      if (frames > (delayed ? 2 : 1)) throw Error('queue consumed');
      return queued;
    }, undefined, () => ({ threadId: 'same', messages: [{ role: 'user', id: '1', text: 'first' }] }));
    assert.deepEqual(await f.send('', { files: ['/tmp/a.png'] }), { delivery: 'sent', queued: true });
    assert.deepEqual(f.writes, ['\x1b[200~/tmp/a.png\x1b[201~', '\r']);
  }
});

test('a new auto-mode queue footer cannot override a conflicting pure image receipt', async () => {
  let checked = false;
  const f = agyFollowup('working', writes => {
    if (!writes.length) return working(autoPrompt);
    if (writes.length === 1) return workingMedia(1);
    if (checked) throw Error('disconnected');
    return screen(autoPrompt, queuedFooter);
  }, undefined, writes => ({ threadId: 'same', messages: [
    { role: 'user', id: '1', text: 'first' },
    ...(writes.length === 2 ? [{ role: 'user', id: '2', text: '[图片 ×1]' }] : []),
  ] }));
  const result = await f.send('', { files: ['/tmp/a.png'], matchUploads() { checked = true; return false; } });
  assert.equal(checked, true);
  assert.equal(result.fillUnknown, true);
  assert.deepEqual(f.writes, ['\x1b[200~/tmp/a.png\x1b[201~', '\r']);
});

test('busy Antigravity image receipts require a new queue or the same thread, caption and uploaded bytes', async t => {
  const home = await mkdtemp(join(tmpdir(), 'supera-agy-upload-'));
  t.after(() => rm(home, { recursive: true }));
  const threadId = '12345678-1234-1234-1234-123456789abc';
  const folder = join(home, '.gemini', 'antigravity-cli', 'brain', threadId, '.user_uploaded');
  await mkdir(folder, { recursive: true });
  const uri = join(folder, 'uploaded_media_1.png');
  const images = [{ type: 'image/png', data: 'iVBORw0KGgo=' }];
  await writeFile(uri, Buffer.from(images[0].data, 'base64'));
  const previews = createChatImages({ HOME: home });
  const files = ['/tmp/a.png'];
  const caption = '看这个';
  for (const scenario of ['match', 'other thread', 'different image', 'no media', 'stale hint', 'wrong caption']) {
    let checks = 0;
    const f = agyFollowup('working', writes => {
      if (!writes.length) return working();
      if (writes.length < 3) return workingMedia(1, writes.length === 1 ? '' : caption);
      if (++checks > 1) throw Error('disconnected');
      if (scenario === 'match') return working();
      const hint = working('> Press ↑ to edit queued messages');
      if (scenario === 'stale hint') hint.text = '  ▸ 📎 1 media attached  (ctrl+o to expand)\n' + hint.text;
      return hint;
    }, undefined, writes => {
      const sent = writes.length === 3;
      const messages = [{ role: 'user', id: '1', text: caption }];
      if (sent && scenario !== 'stale hint') {
        const row = { step_index: 2, type: 'USER_INPUT', source: 'USER_EXPLICIT',
          content: '<USER_REQUEST>' + (scenario === 'wrong caption' ? 'other' : caption) + '</USER_REQUEST>',
          media: scenario === 'no media' ? [] : [{ uri, mime_type: 'image/png' }] };
        messages.push(...terminalTurns('antigravity', [row])[0].messages);
      }
      return { threadId: sent && scenario === 'other thread' ? 'other' : threadId, messages };
    });
    const expected = scenario === 'different image' ? [{ ...images[0], data: 'iVBORw0KGgoA' }] : images;
    const result = await f.send(caption, { files, matchUploads: (thread, m) => previews.matchesUploads(thread, m, expected) });
    if (scenario === 'match') assert.deepEqual(result, { delivery: 'sent', queued: true });
    else assert.equal(result.fillUnknown, true, scenario);
    assert.equal(result.waitingFor, undefined);
    assert.deepEqual(f.writes, ['\x1b[200~/tmp/a.png\x1b[201~', '\x1b[200~看这个\x1b[201~', '\r']);
  }
});

test('busy image sends defer only before writing and never retry a partial paste', async () => {
  const files = ['/tmp/x.png'];
  for (const scenario of ['no thread', 'pending', 'partial', 'lost caption']) {
    const f = agyFollowup('working', writes => {
      if (!writes.length) return scenario === 'pending' ? workingMedia(1) : working();
      if (scenario === 'partial' || writes.length === 2) throw Error('lost');
      return workingMedia(1);
    }, undefined, () => scenario === 'no thread' ? {} : { threadId: 'same', messages: [{ role: 'user', id: '1' }] });
    const result = await f.send('test', { files });
    const count = scenario === 'partial' ? 1 : scenario === 'lost caption' ? 2 : 0;
    assert.equal(f.writes.length, count);
    assert.equal(result.delivery, 'draft');
    assert.equal(result.waitingFor, count ? undefined : 'antigravity-idle');
    assert.equal(!!result.fillUnknown, !!count);
    assert.equal(f.lock.size, 0);
  }
});

test('Antigravity defers before writing, never pasting into unrelated frames, media, or commands', async () => {
  for (const view of [screen(), { ...working(), complete: false }, working('> unsent'),
    { ...working(), how: 'tail' }, { ...working(), text: '  ▸ 📎 1 media attached\n' + working().text },
    screen('>', 'esc to cancel     unknown')]) {
    const f = agyFollowup('working', () => view);
    const result = await f.send('继续');
    assert.equal(result.delivery, 'draft');
    assert.equal(result.waitingFor, 'antigravity-idle');
    assert.deepEqual(f.writes, []);
  }
  for (const text of ['!pwd', '/help', 'hello\n /model', 'a\x1bb', '   ']) {
    const f = agyFollowup('working', () => assert.fail('command'));
    assert.equal((await f.send(text)).waitingFor, undefined);
    assert.deepEqual(f.writes, []);
  }
  for (const scenario of ['no verified history', 'finished during attach', 'editor changed']) {
    let attached = false;
    const f = agyFollowup('working', () => attached && scenario === 'editor changed' ? working('> other') : working(),
      t => attached && scenario === 'finished during attach' ? { ...t, status: { ...t.status, state: 'done' } } : t,
      () => {
        attached = true;
        if (scenario !== 'no verified history') return { threadId: 'same', messages: [{ role: 'user', id: '1' }] };
      });
    assert.equal((await f.send('继续')).waitingFor, 'antigravity-idle');
    assert.deepEqual(f.writes, []);
  }
  for (const change of [{ pid: 99 }, { foreground: { name: 'bash', pid: 42 } },
    { status: { app: 'antigravity', state: 'blocked' } }]) {
    const f = agyFollowup('working', () => working(), t => ({ ...t, ...change }));
    const result = await f.send('继续');
    assert.equal(result.delivery, 'draft');
    assert.equal(result.waitingFor, undefined);
    assert.deepEqual(f.writes, []);
  }
});

test('Antigravity never retries a partial busy write or treats the old working state as a receipt', async () => {
  for (const scenario of ['partial', 'stale', 'other thread', 'wrong message', 'assistant']) {
    let checks = 0;
    const f = agyFollowup('working', writes => {
      if (writes.length === 1) return working('> hello');
      if (writes.length === 2 && ++checks > 1) throw Error('lost');
      return { ...working(), text: '> Press ↑ to edit queued messages\n' + working().text };
    }, (t, writes) => writes.length && scenario === 'partial' ? { ...t, pid: 2 } : t, writes => ({
      threadId: writes.length && scenario === 'other thread' ? 'different' : 'same',
      messages: [{ role: writes.length && scenario === 'assistant' ? 'assistant' : 'user',
        id: writes.length && scenario !== 'stale' ? '3' : '1',
        text: scenario === 'wrong message' ? 'hello again' : 'hello' }],
    }));
    const result = await f.send('hello');
    assert.equal(result.delivery, 'draft');
    assert.equal(result.fillUnknown, true);
    assert.equal(result.waitingFor, undefined);
    assert.deepEqual(f.writes, ['\x1b[200~hello\x1b[201~', '\r'].slice(0, scenario === 'partial' ? 1 : 2));
    assert.equal(f.lock.size, 0);
  }
});

test('Antigravity delivers completed follow-ups and multiline text once, after a literal echo and a new turn', async () => {
  for (const [state, text] of [['done', '继续'], ['done', '第一行\n\n第二行'], ['idle', 'first\nsecond']]) {
    const ready = screen('> Auto mode: edits & safe commands auto-approved (shift+tab to cycle)', '? for shortcuts    auto · Gemini 4 Neon · high');
    const echo = agyTextFrame(text.split('\n').map((line, i) => line && (i ? '  ' : '> ') + line));
    const f = agyFollowup(state, writes => writes.length ? echo : ready,
      (t, writes) => writes.length === 2 ? { ...t, turn: 2 } : t);
    assert.equal((await f.send(text)).delivery, 'sent');
    assert.deepEqual(f.writes, ['\x1b[200~' + text + '\x1b[201~', '\r']);
    assert.equal(f.lock.size, 0);
  }
});

test('Antigravity follow-ups respect drafts, trust, controls and changes during a paste', async () => {
  const text = 'first\nsecond';
  for (const invalid of ['/model', '!pwd', 'test\n /help', 'test\n!pwd', 'a\rb', 'a\ttext', 'a\x1b[201~', '  ']) {
    const f = agyFollowup('done', () => assert.fail('invalid text'));
    assert.equal((await f.send(invalid)).delivery, 'draft');
    assert.deepEqual(f.writes, []);
  }
  for (const view of [screen('> draft'), trustScreen(), imageScreen(1), { ...screen(), complete: false }]) {
    const f = agyFollowup('done', () => view);
    assert.equal((await f.send(text)).delivery, 'draft');
    assert.deepEqual(f.writes, []);
  }
  for (const changedAt of [1, 2]) {
    const f = agyFollowup('done', writes => writes.length ? agyTextFrame(['> first', '  second']) : screen(),
      (t, writes) => writes.length === changedAt ? { ...t, pid: 7 } : t);
    const result = await f.send(text);
    assert.equal(result.delivery, 'draft');
    assert.equal(result.fillUnknown, true);
    if (changedAt === 2) assert.match(result.message, /Antigravity/);
    assert.deepEqual(f.writes, ['\x1b[200~first\nsecond\x1b[201~', '\r'].slice(0, changedAt));
    assert.equal(f.lock.size, 0);
  }
});

test('Antigravity never presses Enter on a collapsed paste or writes into an editor changed after attach', async () => {
  for (const collapsed of [false, true]) {
    let reads = 0;
    const f = agyFollowup('done', writes => {
      if (writes.length) return agyTextFrame(['> ↑ 1 more lines', '  next']);
      return ++reads === 2 && !collapsed ? screen('> existing') : screen();
    });
    const result = await f.send('first\nnext');
    assert.equal(result.delivery, 'draft');
    assert.equal(!!result.fillUnknown, collapsed);
    assert.deepEqual(f.writes, collapsed ? ['\x1b[200~first\nnext\x1b[201~'] : []);
  }
});

test('Antigravity waits for the prompt border after resizing, stopping immediately on a real draft', async () => {
  const resized = { ...terminal, rows: 27 };
  for (const input of ['>', '> unsent']) {
    let reads = 0, sends = 0;
    const result = await deliverNative(terminal, '继续', async method => {
      if (method === 'terminal.read') return ++reads === 1 ? { ...screen(), text: footer } : screen(input);
      if (method === 'terminal.get') return resized;
      assert.equal(method, 'terminal.send');
      sends++;
      return { started: true };
    }, new Set());
    assert.equal(reads, 2);
    assert.equal(sends, input === '>' ? 1 : 0);
    assert.equal(result.delivery, input === '>' ? 'sent' : 'draft');
  }
});

test('Antigravity distinguishes native attachments from a mention in the conversation', () => {
  const view = screen();
  view.text = '📎 1 media attached\n\n' + view.text;
  assert.equal(matchesAgyPrompt(terminal, view), true);
  assert.equal(matchesAgyPrompt(terminal, view, 1), false);
  view.text = '  ▾ 📎 1 media attached  (ctrl+o to collapse)\n    one.png\n' + screen().text;
  assert.equal(matchesAgyPrompt(terminal, view), false);
  assert.equal(matchesAgyPrompt(terminal, imageScreen(2), 1), false);
});

test('Antigravity stops on a busy or changed prompt and never repeats a partial paste or Enter', async () => {
  const paths = '/tmp/one.png /tmp/two.png';
  for (const scenario of ['pending', 'command', 'continuation-command', 'control', 'blocked', 'changed', 'wrong count', 'edited', 'lost']) {
    const writes = [], lock = new Set();
    const text = scenario === 'command' ? '/model' :
      scenario === 'continuation-command' ? '看看\n/model' :
      scenario === 'control' ? 'a\x1bb' : '看看';
    let closed = false;
    const query = async method => {
      if (method === 'terminal.get') {
        if (writes.length && scenario === 'blocked') return { ...terminal, status: { ...terminal.status, state: 'blocked' } };
        if (writes.length && scenario === 'changed') return { ...terminal, pid: 7 };
        if (writes.length === 3) throw Error('disconnected');
        return terminal;
      }
      assert.equal(method, 'terminal.read');
      if (!writes.length) return scenario === 'pending' ? imageScreen(1) : screen();
      if (scenario === 'wrong count') return imageScreen(1);
      return imageScreen(2, writes.length === 1 ? '' : scenario === 'edited' ? text + 'x' : text);
    };
    const client = {
      connect: async () => {}, request: query, close() { closed = true; },
      async attach() { return { send: b => writes.push(b.toString()) }; },
    };
    const result = await deliverNative(terminal, text, query, lock, {
      files: paths.split(' '), newClient: () => client, available: () => true,
    });
    assert.equal(lock.size, 0);
    assert.equal(result.delivery, 'draft');
    const count = ['pending', 'command', 'continuation-command', 'control'].includes(scenario) ? 0 :
      scenario === 'lost' ? 3 : scenario === 'edited' ? 2 : 1;
    assert.deepEqual(writes, ['\x1b[200~' + paths + '\x1b[201~', '\x1b[200~看看\x1b[201~', '\r'].slice(0, count), scenario);
    assert.equal(result.fillUnknown === true, count > 0);
    assert.equal(closed, count > 0 || scenario === 'pending');
  }
});

test('Antigravity sends images with multiline captions via verified bracketed paste', async () => {
  const paths = ['/tmp/one.png', '/tmp/two.png'];
  const caption = '［图片 1］调整下这三个 tab\n看能不能合并';
  const multilineScreen = () => {
    const view = agyTextFrame(['> ［图片 1］调整下这三个 tab', '  看能不能合并']);
    view.text = '  ▸ 📎 2 media attached  (ctrl+o to expand)\n' + view.text;
    return view;
  };
  const f = agyFollowup('idle', writes => {
    if (!writes.length) return screen();
    if (writes.length === 1) return imageScreen(2);
    return multilineScreen();
  }, (t, writes) => writes.at(-1) === '\r' ? { ...t, status: { ...t.status, state: 'working' } } : t);
  assert.deepEqual(await f.send(caption, { files: paths }), { delivery: 'sent' });
  assert.deepEqual(f.writes, [
    '\x1b[200~' + paths.join(' ') + '\x1b[201~',
    '\x1b[200~' + caption + '\x1b[201~',
    '\r',
  ]);
});

test('SuperA launches agy with a Gemini model even after retiring the Gemini CLI harness', async t => {
  const home = await realpath(await mkdtemp(join(tmpdir(), 'supera-agy-')));
  const exe = join(home, 'local-agy');
  const saved = process.env;
  process.env = { HOME: home, PATH: home, XDG_CONFIG_HOME: home, SUPERA_AGY: exe,
    SUPERA_HC: process.execPath, SUPERA_GEMINI: process.execPath, SUPERA_ROUTE_ALTERNATES: '' };
  const env = await coreEnvironment(home);
  let app, active;
  t.after(async () => {
    process.env = saved;
    await app?.close();
    await rm(env.XDG_RUNTIME_DIR, { recursive: true, force: true });
    await rm(home, { recursive: true, force: true });
  });
  await writeFile(exe, '#!/bin/sh\n[ "$1" = models ] && printf "neon-medium\\tGemini 4 Neon (Medium)\\n"\n', { mode: 0o700 });
  const runs = [], sends = [];
  let reads = 0, gets = 0, view = screen();
  t.mock.method(HerdrClient.prototype, 'connect', async () => {});
  t.mock.method(HerdrClient.prototype, 'request', async (method, params) => {
    if (method === 'terminal.list') return { terminals: active ? [active] : [] };
    if (method === 'terminal.run') {
      runs.push(params.argv);
      active = { ...terminal, cwd: params.cwd, labels: params.labels };
      return active;
    }
    if (method === 'terminal.get') return ++gets === 1 ? { ...active, foreground: null } : active;
    if (method === 'terminal.read') return ++reads === 1 ? { ...screen(), text: 'Starting…' } : view;
    if (method === 'terminal.send') {
      sends.push(params.text);
      return { started: true };
    }
    if (method === 'terminal.label') return active;
    throw Error(method);
  });
  app = await createSuperA({ port: 0, home, defaultCwd: home });
  async function api(path, body) {
    const res = await fetch(app.url + '/api/' + path, body && {
      method: 'POST', headers: { Origin: app.url, 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    });
    return { status: res.status, ...await res.json() };
  }
  const { harnesses } = await api('sessions');
  assert.ok(harnesses.some(h => h.id === 'antigravity' && h.available));
  assert.ok(!harnesses.some(h => h.id === 'gemini'));
  assert.deepEqual((await api('antigravity/models')).models, [{ id: 'neon-medium', label: 'Gemini 4 Neon (Medium)' }]);
  await app.close();
  app = await createSuperA({ port: 0, home, defaultCwd: home });
  const preview = await api('antigravity/models?from=t1');
  assert.equal(preview.cached, true);
  assert.equal(preview.models[0].id, 'neon-medium');
  for (const harness of ['gemini', 'antigravity']) {
    assert.equal((await api('sessions', { harness, antigravityModel: '--bad' })).status, 400);
  }
  assert.equal(runs.length, 0);
  const plan = await api('route/plan', { text: '看一下测试', inbox: true, skipCategory: true, createOnly: true,
    defaultHarness: 'antigravity', cwd: home, antigravityModel: 'neon-medium' });
  assert.equal(plan.status, 200);
  const result = await api('route/dispatch', { routeId: plan.routeId });
  assert.equal(result.delivery, 'sent', JSON.stringify(result));
  assert.equal(result.session.harness, 'antigravity');
  assert.equal(result.session.chat, true);
  assert.deepEqual(runs, [[exe, '--model', 'Gemini 4 Neon (Medium)']]);
  assert.deepEqual(sends, ['看一下测试']);
  assert.ok(reads >= 3); // Startup, ready and the final read immediately before submission.
  assert.equal((await api('sessions/t1/model')).model, 'Gemini 4 Neon');
  active.status = { app: 'antigravity', state: 'blocked' };
  const follow = await api('route/plan', { currentOnly: true, currentSessionId: 't1', currentCreatedAt: 1,
    currentRevision: '', currentHarness: 'antigravity', text: '继续', cwd: home, inbox: true });
  assert.equal((await api('route/dispatch', { routeId: follow.routeId })).delivery, 'draft');
  assert.deepEqual(sends, ['看一下测试']);
  assert.equal((await api('sessions', { harness: 'antigravity' })).status, 201);
  assert.deepEqual(runs[1], [exe]);

  view = trustScreen();
  const start = await api('route/plan', { text: 'asi 和 rsi 的区别', createOnly: true,
    defaultHarness: 'antigravity', inbox: true, cwd: home, skipCategory: true });
  const waiting = await api('route/dispatch', { routeId: start.routeId });
  assert.equal(waiting.waitingFor, 'workspace-trust');
  assert.equal(waiting.session.state, 'idle');
  assert.deepEqual(sends, ['看一下测试']);
  view = screen();
  const resume = await api('route/plan', { text: 'asi 和 rsi 的区别', currentOnly: true,
    currentSessionId: waiting.session.id, currentCreatedAt: waiting.session.createdAt, currentRevision: '',
    currentHarness: 'antigravity', inbox: true, cwd: home });
  for (let n = 0; n < 2; n++) assert.equal((await api('route/dispatch', { routeId: resume.routeId })).delivery, 'sent');
  assert.deepEqual(sends, ['看一下测试', 'asi 和 rsi 的区别']);

  const png = { type: 'image/png', data: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=' };
  const writes = [];
  t.mock.method(HerdrClient.prototype, 'attach', async (id, opts) => {
    assert.equal(id, active.address);
    assert.equal(opts.verify(active), true);
    return { send(bytes) {
      const data = bytes.toString();
      writes.push(data);
      if (data === '\r') active = { ...active, status: { ...active.status, state: 'working' } };
      else if (writes.length === 1) view = imageScreen(data.split(' ').length);
      else view = imageScreen(2, data.slice(6, -6));
    } };
  });
  for (const text of ['', '［图片 1］ 和 ［图片 2］ 有何区别？']) {
    view = screen();
    writes.length = 0;
    const images = text ? [png, png] : [png];
    const target = text ? { createOnly: true, defaultHarness: 'antigravity' } :
      { currentOnly: true, currentSessionId: 't1', currentCreatedAt: 1, currentRevision: '', currentHarness: 'antigravity' };
    const route = await api('route/plan', { text, imageCount: images.length, ...target, inbox: true, cwd: home, skipCategory: true });
    const body = { routeId: route.routeId, images };
    const reply = await api('route/dispatch', body);
    assert.equal(reply.delivery, 'sent', JSON.stringify(reply));
    assert.equal((await api('route/dispatch', body)).delivery, 'sent');
    const paths = writes[0].slice(6, -6).split(' ');
    assert.equal(paths.length, images.length);
    for (const path of paths) assert.equal(await readFile(path, 'base64'), png.data);
    assert.deepEqual(writes, [paths.join(' '), text].filter(Boolean).map(s => '\x1b[200~' + s + '\x1b[201~').concat('\r'));
  }
  assert.deepEqual(sends, ['看一下测试', 'asi 和 rsi 的区别']);

  // The first route has made no writes. The same route remains a cached
  // deferral even if retried later. Only a new pinned plan may submit.
  const pinned = { text: '下一步', currentOnly: true, currentSessionId: 't1',
    currentCreatedAt: 1, currentRevision: '', currentHarness: 'antigravity', inbox: true, cwd: home };
  active = { ...active, status: { ...active.status, state: 'working' } };
  view = { ...working(), complete: false };
  writes.length = 0;
  const busyPlan = await api('route/plan', pinned);
  const busyBody = { routeId: busyPlan.routeId };
  assert.equal((await api('route/dispatch', busyBody)).waitingFor, 'antigravity-idle');
  active = { ...active, status: { ...active.status, state: 'idle' } };
  view = screen();
  assert.equal((await api('route/dispatch', busyBody)).waitingFor, 'antigravity-idle');
  const idlePlan = await api('route/plan', pinned);
  for (let n = 0; n < 2; n++) assert.equal((await api('route/dispatch', { routeId: idlePlan.routeId })).delivery, 'sent');
  assert.deepEqual(writes, []);
  assert.deepEqual(sends, ['看一下测试', 'asi 和 rsi 的区别', '下一步']);
});

test('a background task strip preserves effort without allowing writes to drafts or active turns', async () => {
  const view = (prompt, hint = '? for shortcuts', task = '● [11:36:40] build running') => ({
    how: 'screen', complete: true, text: [rule, prompt, rule, task, rule,
      hint + '     auto · Gemini Neon · high · 1 task(s) · /tasks', ''].join('\n'),
  });
  const working = { ...terminal, status: { ...terminal.status, state: 'working' } };
  assert.deepEqual(readAgyModel(view('>')), { model: 'Gemini Neon', effort: 'high' });
  const writes = [];
  for (const frame of [view('> unsent'), view('>', 'esc to cancel'), view('>', '? for shortcuts', 'approval?'), screen()]) {
    assert.equal((await chooseAgyModel({ terminal: working, read: async () => frame,
      send: async params => writes.push(params) })).status, 'unavailable');
  }
  assert.equal((await chooseAgyModel({ terminal: working, read: async () => view('>'),
    send: async params => writes.push(params) })).status, 'requested');
  assert.deepEqual(writes, [{ text: '/model', if: 'working', force: false, wait: false }]);
});

test('Antigravity waits through incomplete frames, width redraws, and ignores tool expand rows above the editor', async () => {
  // A collapsed tool line ending in "(ctrl+o to expand)" right above the prompt border is not a staged image.
  const toolAbove = { ...screen(), text: '● Ran (pytest) (ctrl+o to expand)\n' + screen().text };
  assert.equal(matchesAgyPrompt(terminal, toolAbove), true);
  assert.equal(matchesAgyPrompt(terminal, toolAbove, 1), false);

  // Incomplete repaint and stale-width frames while resizing settle cleanly before writing.
  const oldRule = '─'.repeat(80);
  const oldWidthFrame = { how: 'screen', complete: true, text: [oldRule, '>', oldRule, footer, ''].join('\n') };
  for (const transient of [{ ...screen(), complete: false }, { how: 'screen', complete: true, text: '' }, oldWidthFrame]) {
    let reads = 0;
    const f = agyFollowup('done', writes => {
      if (writes.length) return agyTextFrame(['> 这里不太好']);
      return ++reads === 1 ? transient : screen();
    }, (t, writes) => writes.at(-1) === '\r' ? { ...t, status: { ...t.status, state: 'working' } } : t);
    assert.deepEqual(await f.send('这里不太好'), { delivery: 'sent' });
    assert.deepEqual(f.writes, ['\x1b[200~这里不太好\x1b[201~', '\r']);
  }

  // An actual user draft at an older width is never treated as a transient redraw.
  const oldWidthDraft = { how: 'screen', complete: true, text: [oldRule, '> unsent', oldRule, footer, ''].join('\n') };
  let draftReads = 0;
  const fDraft = agyFollowup('done', () => (++draftReads, oldWidthDraft));
  assert.equal((await fDraft.send('这里不太好')).delivery, 'draft');
  assert.equal(draftReads, 1);
  assert.deepEqual(fDraft.writes, []);
});

test('fresh Antigravity image sends wait through startup sign-in spinner and bare footer, and abort safely on timeout or active turns', async () => {
  const bareFooter = { how: 'screen', complete: true, text: [rule, '>', rule, '? for shortcuts', ''].join('\n') };
  const signIn = { how: 'screen', complete: true, text: ' Welcome to the Antigravity CLI.\n ⣷  Signing in...\n' };
  let poll = 0;
  const writes = [];
  const base = { ...terminal, turn: 0, status: { app: 'antigravity', state: 'idle' } };
  const sendFresh = (readFn, currentFn, startupTimeout = 3000) => {
    const client = {
      async connect() {},
      async request(method) {
        if (method === 'terminal.read') return readFn();
        if (method === 'terminal.get') return currentFn();
        throw Error(method);
      },
      async attach(address, { verify }) {
        const cur = currentFn();
        if (address !== base.address || !verify(cur)) throw Error('verify failed');
        return { send(bytes) { writes.push(bytes.toString()); } };
      },
      close() {},
    };
    return deliverNative(base, '看看截图', async () => { throw Error('unexpected query'); }, new Set(), {
      files: ['/tmp/shot.png'], created: true, available: () => true, newClient: () => client, startupTimeout,
    });
  };
  const result = await sendFresh(
    () => {
      if (writes.length === 1) return imageScreen(1);
      if (writes.length === 2) return imageScreen(1, '看看截图');
      if (writes.at(-1) === '\r') return screen();
      poll++;
      if (poll === 1) return signIn;
      if (poll === 2) return bareFooter;
      return screen();
    },
    () => {
      if (writes.at(-1) === '\r') return { ...base, turn: 1, status: { app: 'antigravity', state: 'working' } };
      return poll === 1 ? { ...base, status: { app: 'antigravity', state: 'working' } } : base;
    },
  );
  assert.deepEqual(result, { delivery: 'sent' });
  assert.deepEqual(writes, ['\x1b[200~/tmp/shot.png\x1b[201~', '\x1b[200~看看截图\x1b[201~', '\r']);

  // Staying in working past startupTimeout never writes any bytes.
  writes.length = 0;
  const timedOut = await sendFresh(
    () => signIn,
    () => ({ ...base, status: { app: 'antigravity', state: 'working' } }),
    20,
  );
  assert.equal(timedOut.delivery, 'draft');
  assert.equal(timedOut.fillUnknown, undefined);
  assert.deepEqual(writes, []);
});

test('resolveLocalAgyAdapter accepts only a user-owned, non-symlink, non-group-writable executable', async t => {
  const home = await mkdtemp(join(tmpdir(), 'supera-agy-adapter-'));
  t.after(() => rm(home, { recursive: true, force: true }));
  assert.equal(await resolveLocalAgyAdapter(home), null);

  const binDir = join(home, '.local', 'bin');
  const adapter = join(binDir, 'supera-agy');
  await mkdir(binDir, { recursive: true });
  await writeFile(adapter, '#!/bin/sh\nexit 0\n', { mode: 0o600 });
  assert.equal(await resolveLocalAgyAdapter(home), null);

  await chmod(adapter, 0o770);
  assert.equal(await resolveLocalAgyAdapter(home), null);

  await chmod(adapter, 0o700);
  assert.equal(await resolveLocalAgyAdapter(home), adapter);

  const realTarget = join(binDir, 'real-agy');
  await writeFile(realTarget, '#!/bin/sh\nexit 0\n', { mode: 0o700 });
  await rm(adapter);
  await symlink(realTarget, adapter);
  assert.equal(await resolveLocalAgyAdapter(home), null);
});

test('Antigravity recognizes hyphenated model IDs and narrow single-space shortcut footers', () => {
  for (const [id, effort] of [
    ['gemini-4-neon-high', 'high'],
    ['gemini-4-neon-xhigh', 'xhigh'],
    ['gemini-4-neon-medium', 'medium'],
    ['gemini-4-neon-low', 'low'],
  ]) {
    const view = screen('>', '? for shortcuts     ' + id);
    assert.deepEqual(readAgyModel(view), { model: id, effort });
    assert.equal(matchesAgyPrompt(terminal, view), true);
  }
  const narrow = { ...terminal, cols: 100 };
  const narrowRule = '─'.repeat(100);
  const narrowView = {
    how: 'screen', complete: true,
    text: [narrowRule, '>', narrowRule, '? for shortcuts magpie/flux-teamplan/flux-75c37d1e-9811-4f69-899f-f598a9559e86', ''].join('\n'),
  };
  assert.deepEqual(readAgyModel(narrowView), { model: 'magpie/flux-teamplan/flux-75c37d1e-9811-4f69-899f-f598a9559e86' });
  assert.equal(matchesAgyPrompt(narrow, narrowView), true);
  // Exact bare "? for shortcuts" on a fresh idle prompt is writable, while readAgyModel stays null.
  const bareIdle = screen('>', '? for shortcuts');
  assert.equal(readAgyModel(bareIdle), null);
  assert.equal(matchesAgyPrompt(terminal, bareIdle), true);
  assert.equal(matchesAgyPrompt(terminal, screen('> unsent', '? for shortcuts')), false);
  assert.equal(readAgyModel(screen('>', '? for shortcuts login')), null);
  assert.equal(matchesAgyPrompt(terminal, screen('>', '? for shortcuts login')), false);
  assert.equal(readAgyModel(screen('>', '? for shortcuts unknown')), null);
});

test('fresh Antigravity single-line delivery tolerates status_ms ticks, boot turn 1 and initial terminal resize before send', async () => {
  const base = { ...terminal, turn: 1, status_ms: 100, cols: 100, rows: 30 };
  const resized = { ...base, status_ms: 250, cols: 150, rows: 49 };
  const rule100 = '─'.repeat(100);
  const rule150 = '─'.repeat(150);
  const view100 = { how: 'screen', complete: true, text: [rule100, '>', rule100, '? for shortcuts', ''].join('\n') };
  const view150 = { how: 'screen', complete: true, text: [rule150, '>', rule150, footer, ''].join('\n') };
  let gets = 0, reads = 0;
  const sends = [];
  const result = await deliverNative(base, '发到 dev-review 群 https://github.com/example/project/pull/49', async (method, params) => {
    if (method === 'terminal.read') return ++reads === 1 ? view100 : view150;
    if (method === 'terminal.get') return ++gets === 1 ? resized : { ...resized, status_ms: 300 };
    assert.equal(method, 'terminal.send');
    sends.push(params.text);
    return { started: true };
  }, new Set(), { created: true, available: () => true });
  assert.deepEqual(result, { delivery: 'sent' });
  assert.equal(reads, 2);
  assert.deepEqual(sends, ['发到 dev-review 群 https://github.com/example/project/pull/49']);

  // If herdr-core's terminal.send reports started:false on a fresh launch while agy
  // actually transitions to working/done right after, confirm delivery instead of 502.
  let confirmGets = 0;
  const delayed = await deliverNative(base, '你好', async method => {
    if (method === 'terminal.read') return view100;
    if (method === 'terminal.get') {
      confirmGets++;
      if (confirmGets <= 1) return base;
      return { ...base, turn: 2, status: { app: 'antigravity', state: 'done', msg: '你好！' } };
    }
    assert.equal(method, 'terminal.send');
    return { started: false, status: 'idle', turn: 1 };
  }, new Set(), { created: true, available: () => true });
  assert.deepEqual(delayed, { delivery: 'sent' });
});
