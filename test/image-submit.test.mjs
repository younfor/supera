import assert from 'node:assert/strict';
import { test } from 'node:test';
import { deliverNative } from '../server.mjs';
import { matchesImagePrompt } from '../src/native/image-submit.mjs';

const files = ['/tmp/test-1234567890.png', '/tmp/test-9876543210.webp'];
const caption = '看看［图片 1］ 和 ［图片 2］';
const cols = 130;
const rule = '─'.repeat(cols);
const advisor = ' Advisor Tool (experimental) is on and may use more tokens · /advisor';
const claudeHint = '  ⏵⏵ bypass permissions on (shift+tab to cycle)';
const paste = value => '\x1b[200~' + value + '\x1b[201~';

function terminal(id) {
  const name = { claude: 'claude.exe', trae: 'traex' }[id] || 'node';
  return {
    address: 't1', state: 'live', cwd: '/work', pid: 42, created_ms: 1, turn: 0, cols, rows: 38,
    labels: { 'supera.owner': 'native', 'supera.harness': id },
    foreground: { pid: 42, name, argv: id === 'pi' ? ['pi', ''] : [name, '/bin/' + id] },
    status: id === 'claude' ? { app: 'claude-code', state: 'idle' } :
      id === 'trae' ? { app: 'traecli', state: 'idle' } : null,
  };
}

// Reproduce physical terminal rows, including the different continuation
// indents and right-hand hints, independently of the delivery plan.
function screen(id, input = '') {
  const frame = (...rows) => ({ how: 'screen', complete: true, text: rows.join('\n') + '\n' });
  if (id === 'pi') return frame(rule, input, rule, '~/work', '0.0%/1.0M (auto)   local/qwen • high');
  if (id === 'claude') return frame(rule, '❯\u00a0' + input, rule, claudeHint + (input ? '  ' : ' · ← 1 agent') + advisor);
  const top = '▄'.repeat(cols), bottom = '▀'.repeat(cols);
  return frame(top, input ? '\n\n\n\n❯ ' + input : '❯ Run /review on my current changes', bottom,
    '  Model · ~/work · Context 100% left', '  ▧ Workspace Edit (shift+tab to cycle)' +
      (input ? '' : ' · ? for shortcuts') + ' · ← for agents');
}

function fixture(id, frames, options = {}) {
  const t = terminal(id);
  const writes = [], lock = new Set();
  let reads = 0, closed = false, attached = false;
  const client = {
    async connect() {},
    async request(method) {
      if (method === 'terminal.read') {
        reads++;
        if (options.read) return options.read(reads, writes);
        if (!writes.length || writes.at(-1) === '\r') return screen(id);
        return screen(id, frames[writes.length - 1]);
      }
      if (method !== 'terminal.get') throw Error(method);
      if (options.current) return options.current(t, writes, attached);
      if (writes.at(-1) === '\r' && id === 'claude') return { ...t, turn: t.turn + 1 };
      return t;
    },
    async attach(address, { verify }) {
      if (address !== t.address || !verify(t)) throw Error('wrong terminal');
      attached = true;
      return { send(bytes) {
        writes.push(bytes.toString());
        if (options.lost && writes.at(-1) === '\r') throw Error('disconnected');
      } };
    },
    close() { closed = true; },
  };
  const send = (text = '', count = 1) => deliverNative(t, text, options.query, lock, {
    ...(count && { files: files.slice(0, count) }), newClient: options.requestOnly ? undefined : () => client, available: options.available || (() => true),
    created: options.created,
  });
  return { t, writes, send, lock, closed: () => closed };
}

for (const harness of ['pi', 'trae']) {
  test(harness + ' chat verifies the native editor for first messages and follow-ups', async () => {
    const text = '看看结果';
    for (const created of [true, false]) {
      const f = fixture(harness, [text], { created });
      assert.deepEqual(await f.send(text, 0), { delivery: 'sent', terminalSubmitted: true });
      assert.deepEqual(f.writes, [paste(text), '\r']);
    }
    const changed = fixture(harness, [text], { read: () => screen(harness, 'already typing') });
    assert.equal((await changed.send(text, 0)).delivery, 'draft');
    assert.deepEqual(changed.writes, []);
    const command = fixture(harness, []);
    assert.equal((await command.send('/exit', 0)).delivery, 'draft');
    assert.deepEqual(command.writes, []);
  });
}

// Pi's editorPaddingX setting (0–3) indents each editor row, wrapped ones included.
function paddedPi(input, padding) {
  const indent = ' '.repeat(padding);
  const rows = input.split('\n').map(row => indent + row);
  return { how: 'screen', complete: true, text: [rule, ...rows, rule, '~/work', '0.0%/1.0M (auto)   local/qwen • high'].join('\n') + '\n' };
}

test('Pi chat confirms drafts in an editor with left padding', async () => {
  const text = '看看结果', t = terminal('pi');
  for (const padding of [0, 1, 3]) {
    const echo = { echo: text };
    assert.equal(matchesImagePrompt(t, paddedPi('', padding)), true, 'empty ' + padding);
    assert.equal(matchesImagePrompt(t, paddedPi(text, padding), echo), true, 'text ' + padding);
    assert.equal(matchesImagePrompt(t, paddedPi(text, padding)), false, 'text is not empty ' + padding);
    assert.equal(matchesImagePrompt(t, paddedPi('already typing', padding), echo), false, 'other draft ' + padding);
    assert.equal(matchesImagePrompt(t, paddedPi(text + ' 还有', padding), echo), false, 'longer draft ' + padding);
    // A long message wraps onto a second row, with or without its separating space.
    const first = '看'.repeat(60), second = '结果' + text;
    for (const join of ['', ' ']) {
      assert.equal(matchesImagePrompt(t, paddedPi(first + '\n' + second, padding), { echo: first + join + second }), true, 'wrapped ' + padding);
    }
    assert.equal(matchesImagePrompt(t, paddedPi(' 看看结果', padding), echo), true, 'leading blank ' + padding);
    // Delivery through the indented editor writes the paste and then Enter only.
    const f = fixture('pi', [], { read: (n, writes) => writes.length && writes.at(-1) !== '\r' ? paddedPi(text, padding) : paddedPi('', padding) });
    assert.deepEqual(await f.send(text, 0), { delivery: 'sent', terminalSubmitted: true }, 'send ' + padding);
    assert.deepEqual(f.writes, [paste(text), '\r'], 'writes ' + padding);
  }
});

test('TRAE accepts the pinned previous question and done-to-idle only on a verified paste', async () => {
  const ask = 'What were those two options?';
  const pin = ' Previous question ▄';
  const border = '▄'.repeat(cols - pin.length) + pin;
  for (const change of ['editing', 'other turn', 'before paste', 'different text']) {
    const f = fixture('trae', [], {
      read(_, writes) {
        const input = writes.at(-1) === paste(ask) ? change === 'different text' ? 'Someone else' : ask : '';
        const view = screen('trae', input);
        view.text = view.text.replace('▄'.repeat(cols), border).replace('100% left', '93% unused');
        return view;
      },
      current(t, writes, attached) {
        if (!writes.length && !(attached && change === 'before paste')) return t;
        return { ...t, status: { ...t.status, state: 'idle' }, status_ms: 10, turn: change === 'other turn' ? 1 : 0 };
      },
    });
    f.t.status.state = 'done';
    const result = await f.send(ask, 0);
    assert.equal(result.delivery, change === 'editing' ? 'sent' : 'draft');
    assert.deepEqual(f.writes, change === 'editing' ? [paste(ask), '\r'] : change === 'before paste' ? [] : [paste(ask)]);
  }
});

test('Claude first messages and completed turns get one paste and Enter after exact echo', async () => {
  const text = '帮我看一下';
  for (const created of [true, false]) {
    const f = fixture('claude', [text], { created, read: (n, writes) =>
      created && n === 1 ? { how: 'screen', complete: true, text: 'Loading…' } :
        screen('claude', writes.length === 1 ? text : '') });
    if (!created) f.t.status.state = 'done';
    assert.deepEqual(await f.send(text, 0), { delivery: 'sent' });
    assert.deepEqual(f.writes, [paste(text), '\r']);
    assert.equal(f.lock.size, 0);
  }
});

test('a completed Claude turn with a token-saving hint accepts one verified follow-up', async () => {
  const hint = 'new task? /clear to save 180.5k tokens';
  const left = claudeHint + ' · ← 1 agent';
  const footer = left.padEnd(169 - hint.length) + hint;
  const border = '─'.repeat(169);
  const frame = (input, status = footer) => ({
    how: 'screen', complete: true, text: [border, '❯\u00a0' + input, border, status].join('\n'),
  });
  const text = '继续刚才的分析';
  const f = fixture('claude', [], { read: (_, writes) => writes.length
    ? frame(text, claudeHint) : frame('') });
  f.t.cols = 169;
  f.t.status.state = 'done';
  assert.deepEqual(await f.send(text, 0), { delivery: 'sent' });
  assert.deepEqual(f.writes, [paste(text), '\r']);
  assert.equal(matchesImagePrompt(f.t, frame('/clear')), false);
  assert.equal(matchesImagePrompt(f.t, frame('已有草稿')), false);
  assert.equal(matchesImagePrompt(f.t, frame('', footer + ' · Allow?')), false);
  assert.equal(matchesImagePrompt(f.t, frame('', footer.replace('180.5k', 'unknown'))), false);
  assert.equal(matchesImagePrompt(f.t, frame('', 'Allow this command?    ' + hint)), false);
});

test('an unrecognized Claude footer retains the draft without suggesting a login', async () => {
  const f = fixture('claude', [], { read: () => ({
    how: 'screen', complete: true, text: [rule, '❯', rule, claudeHint + '    unknown'].join('\n'),
  }) });
  f.t.status.state = 'done';
  assert.deepEqual(await f.send('继续', 0), { delivery: 'draft', message: '未确认 Claude 输入框为空。原文已保留。' });
  assert.deepEqual(f.writes, []);
});

test('Claude never types through setup, commands or existing text and never retries after a partial write', async () => {
  for (const input of [' /help', '!echo', 'first\nsecond', 'a\x1b', '   ', '[Image #1]']) {
    const f = fixture('claude', [], { created: true });
    assert.equal((await f.send(input, 0)).delivery, 'draft');
    assert.deepEqual(f.writes, []);
  }
  for (const message of ['Do you trust the contents of this folder?', 'Not logged in · Please run /login']) {
    const f = fixture('claude', [], { created: true, read: () => ({ ...screen('claude'), text: message + '\n' + screen('claude').text }) });
    assert.equal((await f.send('继续', 0)).delivery, 'draft');
    assert.deepEqual(f.writes, []);
  }
  for (const scenario of ['blocked', 'archived', 'draft', 'changed', 'lost']) {
    const f = fixture('claude', ['继续'], {
      lost: scenario === 'lost', available: () => scenario !== 'archived',
      current: (t, writes) => scenario === 'changed' && writes.length ? { ...t, turn: 10 } : t,
      read: (n, writes) => screen('claude', scenario === 'draft' ? '未发送' : writes.length ? '继续' : ''),
    });
    f.t.status.state = scenario === 'blocked' ? 'blocked' : 'done';
    const result = await f.send('继续', 0);
    assert.equal(result.delivery, 'draft', scenario);
    assert.equal(result.nativeInput, undefined);
    assert.equal(Boolean(result.fillUnknown), ['changed', 'lost'].includes(scenario));
    assert.deepEqual(f.writes, scenario === 'lost' ? [paste('继续'), '\r'] : scenario === 'changed' ? [paste('继续')] : []);
    assert.equal(f.lock.size, 0);
  }
});

for (const id of ['pi', 'trae', 'claude']) {
  test(id + ' sends pure images and mixed messages once, only after a matching echo', async () => {
    for (const text of ['', caption]) {
      const count = text ? 2 : 1;
      const paths = files.slice(0, count);
      const refs = paths.map(path => id === 'pi' ? path : '@' + path);
      const expected = id === 'trae' ? [...paths, text].filter(Boolean) :
        [[text, ...refs].filter(Boolean).join(' ') + (id === 'pi' ? '' : ' ')];
      const frames = id === 'trae' ? ['[Image #1]', '[Image #1] [Image #2]', '[Image #1] [Image #2] ' + text] :
        [text ? text + ' ' + refs[0] + '\n' + (id === 'claude' ? '  ' : '') + refs[1] : refs[0]];
      const f = fixture(id, frames);
      if (id === 'claude' && text) f.t.status.state = 'done';
      const result = await f.send(text, count);
      assert.deepEqual(result, id === 'claude' ? { delivery: 'sent' } : { delivery: 'sent', terminalSubmitted: true });
      assert.deepEqual(f.writes, [...expected.map(paste), '\r']);
      assert.equal(f.lock.size, 0);
      assert.ok(f.closed());
    }
  });
}

test('drafts, unrelated prompts, busy indicators and incomplete frames never count as empty', () => {
  for (const id of ['pi', 'claude', 'trae']) {
    const t = terminal(id);
    const view = screen(id);
    for (const invalid of [screen(id, 'unfinished'), screen(id, 'unfinished\n'), { ...view, complete: false },
      { ...view, how: 'tail' }, { ...view, text: 'Sign in to use this service' }, { ...view, text: view.text + 'Approve?' }]) {
      assert.equal(matchesImagePrompt(t, invalid), false, id);
    }
    assert.equal(matchesImagePrompt(t, screen(id, 'extra'), { echo: 'expected' }), false);
  }
  assert.equal(matchesImagePrompt(terminal('pi'), { ...screen('pi'), text: 'esc to interrupt\n' + screen('pi').text }), false);
  const claude = screen('claude');
  assert.equal(matchesImagePrompt(terminal('claude'), { ...claude, text: claude.text.replace(advisor, '   Image in clipboard · ctrl+v to paste') }), true);
  assert.equal(matchesImagePrompt(terminal('claude'), { ...claude, text: claude.text.replace(advisor, '   Accept?') }), false);
  assert.equal(matchesImagePrompt(terminal('trae'), screen('trae', '[Image #1]'), { echo: '[Image #1] [Image #2]' }), false);
});

test('TRAE rotating placeholders require the empty-editor hint and a known example', () => {
  const view = screen('trae');
  for (const example of ['Use /skills to list available skills', 'How many files have been modified?',
    'Will this algorithm scale well?', 'Check recently modified functions for compatibility']) {
    const text = view.text.replace('Run /review on my current changes', example);
    assert.equal(matchesImagePrompt(terminal('trae'), { ...view, text }), true);
    assert.equal(matchesImagePrompt(terminal('trae'), { ...view, text: text.replace(' · ? for shortcuts', '') }), false);
  }
  assert.equal(matchesImagePrompt(terminal('trae'), { ...view, text: view.text.replace('Run /review', 'Draft') }), false);
});

test('commands, concurrent sends, unauthorised sessions and changing terminal state prevent any paste', async () => {
  for (const text of [' /model', '!pwd', 'a\nb', 'x\x1by', '\u0085']) {
    const f = fixture('pi', []);
    assert.equal((await f.send(text)).delivery, 'draft');
    assert.equal(f.closed(), false);
  }
  const pending = fixture('pi', []);
  pending.lock.add('t1');
  assert.equal((await pending.send()).delivery, 'draft');
  assert.equal(pending.lock.size, 1);
  for (const options of [
    { available: () => false },
    { current: t => ({ ...t, turn: 1 }) },
    { current: t => ({ ...t, cwd: '/other' }) },
    { current: t => ({ ...t, status_ms: 25 }) },
    { current: t => ({ ...t, status: { state: 'blocked' } }) },
    { current: (t, _, attached) => attached ? { ...t, foreground: { pid: 42, name: 'node', argv: ['node', 'other'] } } : t },
    { read: n => n === 1 ? screen('pi') : screen('pi', 'a human typed this') },
    { created: true, read: () => ({ ...screen('pi'), text: 'Trust folder (project)' }) },
  ]) {
    const f = fixture('pi', [], options);
    const r = await f.send();
    assert.equal(r.delivery, 'draft');
    assert.equal(r.nativeInput, files[0]);
    assert.equal(r.fillUnknown, undefined);
    assert.deepEqual(f.writes, []);
    assert.equal(f.lock.size, 0);
    assert.ok(f.closed());
  }
});

test('an interrupted paste or lost receipt is preserved for review without a second Enter', async () => {
  for (const lost of [false, true]) {
    const f = fixture('trae', ['[Image #1]', '[Image #1] [Image #2]'], {
      lost, current: (t, writes) => !lost && writes.length ? { ...t, pid: 55 } : t,
    });
    const result = await f.send('', 2);
    assert.equal(result.delivery, 'draft');
    assert.equal(result.fillUnknown, true);
    assert.equal(result.nativeInput, files.join('\n'));
    assert.deepEqual(f.writes, lost ? [...files.map(paste), '\r'] : [paste(files[0])]);
    assert.equal(f.lock.size, 0);
    assert.ok(f.closed());
  }
});

test('a working Claude queues the exact references only while the destination is still available', async () => {
  for (const available of [true, false]) {
    const sent = [];
    const f = fixture('claude', [], { requestOnly: true, available: () => available, query: async (method, params) => {
      if (method === 'terminal.read') return { ...screen('claude'), text: [rule, '❯', rule, claudeHint + ' · esc to interrupt'].join('\n') };
      if (method === 'terminal.get') return f.t;
      sent.push([method, params.text, params.if]);
      return { status: 'working' };
    } });
    f.t.status.state = 'working';
    const result = await f.send(caption, 2);
    assert.equal(result.delivery, available ? 'sent' : 'draft');
    assert.deepEqual(sent, available ? [['terminal.send', caption + ' @' + files.join(' @'), 'working']] : []);
    assert.equal(f.lock.size, 0);
  }
});

test('an image can follow an already queued message without changing the original input or pressing Ctrl+Enter', async () => {
  const writes = [];
  const f = fixture('claude', [], { requestOnly: true, query: async (method, params) => {
    if (method === 'terminal.read') return { how: 'screen', complete: true, text: [
      '   ⎿  Queued · ctrl+enter to send now', '', '✻ Working…', '', rule,
      '❯ Press up to edit queued messages', rule, claudeHint + ' · esc to interrupt',
    ].join('\n') };
    if (method === 'terminal.get') return f.t;
    writes.push([method, params]);
    return { status: 'working', started: false };
  } });
  f.t.status.state = 'working';
  assert.equal((await f.send('再加一张')).queued, true);
  assert.deepEqual(writes, [['terminal.send', {
    terminal: f.t.address, text: '再加一张 @' + files[0], if: 'working', force: false, wait: false,
  }]]);
  assert.deepEqual(f.writes, []);
});

test('new Pi sessions wait for an actual prompt and discard no attachments on startup', async () => {
  const f = fixture('pi', [], { created: true, read: (n, writes) =>
    n === 1 ? { ...screen('pi'), text: 'Loading…' } : screen('pi', writes.length === 1 ? files[0] : '') });
  assert.equal((await f.send()).delivery, 'sent');
  assert.deepEqual(f.writes, [paste(files[0]), '\r']);
});

test('Claude queues an image follow-up once with a running agent and leaves real drafts untouched', async () => {
  for (const line of ['❯', '❯ unsent', '❯ [Image #1]']) {
    const writes = [];
    const f = fixture('claude', [], { requestOnly: true, query: async (method, params) => {
      if (method === 'terminal.read') return { complete: true, how: 'screen',
        text: [rule, line, rule, claudeHint + ' · esc to interrupt · ← 1 agent'].join('\n') };
      if (method === 'terminal.get') return f.t;
      writes.push([method, params]);
      return { status: 'working', started: false };
    } });
    f.t.status.state = 'working';
    const result = await f.send('请看图片', 1);
    if (line === '❯') {
      assert.equal(result.delivery, 'sent');
      assert.equal(result.queued, true);
      assert.deepEqual(writes, [['terminal.send', {
        terminal: f.t.address, text: '请看图片 @' + files[0], if: 'working', force: false, wait: false,
      }]]);
    } else {
      assert.equal(result.delivery, 'draft');
      assert.equal(result.nativeInput, '请看图片 @' + files[0]);
      assert.deepEqual(writes, []);
    }
    assert.equal(f.lock.size, 0);
  }
});

function workingScreen(queue, input = '') {
  const rows = queue.flatMap(line => ['❯ ' + line]);
  if (queue.length) rows.push('  ⎿  Queued · ctrl+enter to send now');
  const editor = input || (queue.length ? 'Press up to edit queued messages' : '');
  return { how: 'screen', complete: true, text: [
    ...rows, ...Array(16).fill(''), '✻ Working…', '    ◐ medium · /effort', rule,
    '❯\u00a0' + editor, rule, '⏸ manual mode on' + (input ? '' : ' · esc to interrupt · ← for agents'),
  ].join('\n') };
}

test('the attached Claude stream pastes and presses Enter once, even with another item in the native queue', async () => {
  for (const count of [0, 1]) {
    const before = count ? ['first queued message'] : [];
    const text = '补充说明';
    const echo = text + (count ? ' @' + files[0] : '');
    let receipts = 0;
    const f = fixture('claude', [], {
      current: t => t,
      read: (_, writes) => {
        if (!writes.length) return workingScreen(before);
        if (writes.length === 1) return workingScreen(before, echo);
        // Merely seeing 'working' or the previous queue is not a receipt.
        return workingScreen(++receipts === 1 ? before : [...before, echo]);
      },
    });
    f.t.status.state = 'working';
    assert.deepEqual(await f.send(text, count), { delivery: 'sent', queued: true, message: '等待 Claude 处理。' });
    assert.deepEqual(f.writes, [paste(echo + (count ? ' ' : '')), '\r']);
    assert.equal(receipts, 2);
    assert.equal(f.lock.size, 0);
  }
});

test('Claude accepts one follow-up as the shell footer changes and requires a new queue receipt', async () => {
  const text = '继续核对';
  const compact = '  ⏵⏵ bypass permissions on · 1 shell · ← 1 agent · ↓ to manage';
  const busy = compact.replace(' · ←', ' · esc to interrupt · ←');
  for (const draft of [false, true]) {
    const f = fixture('claude', [], {
      current: t => t,
      read(n, writes) {
        const input = draft && n === 2 ? 'already typing' : writes.length === 1 ? text : '';
        const frame = workingScreen(writes.length === 2 ? [text] : [], input);
        const hint = input ? claudeHint : n === 1 ? compact : busy;
        frame.text = frame.text.split('\n').slice(0, -1).concat(hint).join('\n');
        return frame;
      },
    });
    f.t.status.state = 'working';
    const result = await f.send(text, 0);
    assert.equal(result.delivery, draft ? 'draft' : 'sent');
    assert.equal(result.queued, draft ? undefined : true);
    assert.deepEqual(f.writes, draft ? [] : [paste(text), '\r']);
    assert.equal(f.lock.size, 0);
  }
});

test('a completed Claude shell accepts a follow-up without treating the context warning as input', async () => {
  const left = '  ⏵⏵ bypass permissions on · 1 shell · ← 1 agent · ↓ to manage';
  const right = '5% until auto-compact';
  const border = '─'.repeat(200);
  const frame = (input, footer = left.padEnd(200 - right.length) + right) => ({
    how: 'screen', complete: true, text: [border, '❯\u00a0' + input, border, footer].join('\n'),
  });
  const text = '继续分析';
  const f = fixture('claude', [], { read: (_, writes) => writes.length ? frame(text, claudeHint) : frame('') });
  f.t.cols = 200;
  f.t.status.state = 'done';
  assert.equal((await f.send(text, 0)).delivery, 'sent');
  assert.deepEqual(f.writes, [paste(text), '\r']);
  assert.equal(matchesImagePrompt(f.t, frame('draft')), false);
  assert.equal(matchesImagePrompt(f.t, frame('', left + '  Allow?')), false);
  assert.equal(matchesImagePrompt(f.t, frame('', left + '  ' + right + '  Image in clipboard · ctrl+v to paste')), false);
  assert.equal(matchesImagePrompt(f.t, frame('', left.replace(' · ←', ' · esc to interrupt · ←'))), false);
});

function taskPanel(queue, input = '', count = 9) {
  const screen = workingScreen(queue, input);
  // Claude hides its keyboard hints while the pasted text is in the composer.
  const hint = claudeHint + (input ? '' : ' · /tasks to see subagents · esc to interrupt · ← 1 agent · ↓ to manage');
  screen.text = [...screen.text.split('\n').slice(0, -1), hint, '', '  ⏺ main',
    ...Array.from({ length: 5 }, (_, i) => '  ◯ task ' + i), '  ↓ ' + count + ' more'].join('\n');
  return screen;
}

test('busy Claude verifies the paste and the new queue entry with collapsed tasks across redraws', async () => {
  for (const count of [0, 1]) {
    const before = count ? ['earlier follow-up'] : [];
    const text = '把链接也给我';
    const echo = text + (count ? ' @' + files[0] : '');
    const f = fixture('claude', [], {
      current: t => t,
      read: (n, writes) => {
        if (n === 1 || n === 3) return { ...taskPanel(before), complete: false };
        if (!writes.length) return taskPanel(before);
        if (writes.length === 1) return taskPanel(before, echo, 8);
        return taskPanel([...before, echo], '', 7);
      },
    });
    f.t.status.state = 'working';
    assert.deepEqual(await f.send(text, count), { delivery: 'sent', queued: true, message: '等待 Claude 处理。' });
    assert.deepEqual(f.writes, [paste(echo + (count ? ' ' : '')), '\r']);
    assert.equal(f.lock.size, 0);
  }
});

test('a second follow-up waits for Claude to repaint the previous queue at the new terminal width', async () => {
  const before = ['first queued message'];
  const text = '继续';
  const old = taskPanel(before);
  old.text = old.text.replaceAll(rule, '─'.repeat(100));
  const f = fixture('claude', [], {
    current: t => t,
    read: (n, writes) => n === 1 ? old : writes.length === 2
      ? taskPanel([...before, text]) : taskPanel(before, writes.length ? text : ''),
  });
  f.t.status.state = 'working';
  assert.equal((await f.send(text, 0)).queued, true);
  assert.deepEqual(f.writes, [paste(text), '\r']);
});

test('a draft or a permission request during a Claude redraw stops submission before the first byte', async () => {
  for (const blocked of [false, true]) {
    let calls = 0;
    const f = fixture('claude', [], {
      current: t => ++calls === 2 && blocked ? { ...t, status: { ...t.status, state: 'blocked' } } : t,
      read: n => n === 1 ? { ...taskPanel([]), complete: false } : taskPanel([], n === 2 && !blocked ? 'typing' : ''),
    });
    f.t.status.state = 'working';
    assert.equal((await f.send('继续', 0)).delivery, 'draft');
    assert.equal(calls, 2);
    assert.deepEqual(f.writes, []);
  }
});

test('busy Claude retains the draft and never presses Enter on an intervening edit, approval or turn change', async () => {
  for (const scenario of ['draft', 'edited', 'approval', 'changed', 'wrong receipt', 'lost']) {
    const f = fixture('claude', [], {
      lost: scenario === 'lost',
      current: (t, writes) => {
        if (writes.length && scenario === 'changed') return { ...t, turn: 9 };
        if (writes.length && scenario === 'approval') return { ...t, status: { ...t.status, state: 'blocked' } };
        if (writes.length === 2 && scenario === 'wrong receipt') return { ...t, status: { ...t.status, state: 'done' } };
        return t;
      },
      read: (_, writes) => workingScreen([], !writes.length ? scenario === 'draft' ? 'user input' : '' :
        scenario === 'edited' ? 'another draft' : '继续'),
    });
    f.t.status.state = 'working';
    const result = await f.send('继续', 0);
    assert.equal(result.delivery, 'draft');
    assert.equal(Boolean(result.fillUnknown), scenario !== 'draft');
    assert.deepEqual(f.writes, scenario === 'draft' ? [] :
      ['lost', 'wrong receipt'].includes(scenario) ? [paste('继续'), '\r'] : [paste('继续')]);
    assert.equal(f.lock.size, 0);
  }
});
