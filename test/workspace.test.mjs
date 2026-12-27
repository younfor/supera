import test from 'node:test';
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import {
  compactWorkspaceQuery, planImageInsert, visualFrame, drawerAction, atChatEnd, sessionTransitions, sessionTabs,
  filterSessions, sessionAge, durationLabel, matchingSessions, rememberInput, stepInputHistory, chatBlocks, chatInlines, appearanceTheme, themeFamily, themePair, selectTheme,
} from '../public/workspace.mjs';

test('each task remembers its own tab across reloads without saving titles, paths or temporary tasks', () => {
  let saved;
  const storage = () => ({ getItem: () => saved, setItem: (_, value) => { saved = value; } });
  const a = { id: 't1', createdAt: 1, harness: 'claude', cwd: '/private', title: 'secret', chat: true };
  const b = { ...a, id: 't2' };
  const tabs = sessionTabs(storage);
  assert.equal(tabs.open(a), 'chat');
  tabs.remember(a, 'terminal');
  assert.equal(tabs.open(b), 'chat');
  tabs.remember(b, 'chat');
  tabs.remember({ ...b, id: 't3', temporary: true }, 'terminal');
  assert.doesNotMatch(saved, /secret|private|t3/);
  const restored = sessionTabs(storage);
  assert.equal(restored.last([a, b]), b);
  assert.equal(restored.open({ ...a, title: 'renamed' }), 'terminal');
  assert.equal(restored.open(b), 'chat');
  assert.equal(restored.open(b, { terminal: true }), 'terminal');
  assert.equal(restored.open(b), 'chat');
  assert.equal(restored.open(a, { terminal: false }), 'chat');
  assert.equal(restored.open(a), 'terminal');
  assert.equal(restored.open({ ...b, chat: false }), 'terminal');
  assert.equal(restored.open(b), 'chat');
  assert.equal(restored.open({ ...a, id: 't4' }, { created: true, terminal: true }), 'terminal');
  assert.equal(sessionTabs(storage).open({ ...a, id: 't4' }), 'terminal');
});

test('tab restore ignores replaced or retired sessions and tolerates broken storage', () => {
  const a = { id: 't1', createdAt: 1, harness: 'codex', chat: true };
  const tabs = sessionTabs(() => { throw new Error('blocked'); });
  tabs.remember(a, 'terminal');
  assert.equal(tabs.open(a), 'terminal');
  for (const change of [{ createdAt: 2 }, { harness: 'pi' }, { revision: 'new' }, { archived: true },
    { state: 'finished' }, { temporary: true }]) {
    assert.equal(tabs.last([{ ...a, ...change }]), undefined);
  }
  assert.equal(tabs.open({ ...a, createdAt: 2 }), 'chat');
  for (const data of ['{', '{}', '[null,[],["bad","wrong"]]']) {
    const broken = sessionTabs(() => ({ getItem: () => data, setItem() { throw new Error('quota'); } }));
    assert.equal(broken.open(a), 'chat');
    broken.remember(a, 'terminal');
    assert.equal(broken.open(a), 'terminal');
  }
});

test('appearance defaults to DSH dark, with graphite for explicit Codex preferences', () => {
  for (const value of [null, undefined, '', 'unknown', '__proto__']) assert.equal(appearanceTheme(value), 'dsh');
  assert.equal(appearanceTheme('black'), 'graphite');
});

test('appearance preserves supported primary and classic values', () => {
  for (const theme of ['dsh', 'fjord', 'graphite', 'pine', 'dusk', 'gallery', 'mint', 'herdr-yellow']) {
    assert.equal(appearanceTheme(theme), theme);
  }
});

test('the moon toggles only the active tool between dark and warm yellow light', () => {
  for (const family of ['codex', 'claude', 'antigravity']) {
    assert.equal(themeFamily(family), family);
    let pair = themePair(family);
    assert.equal(pair.mode, 'dark');
    assert.equal(pair.dark, family + '-dark');
    assert.equal(pair.light, family + '-yellow');
    pair = selectTheme(family, pair);
    assert.equal(pair.mode, 'light');
    assert.equal(pair.light, family + '-yellow');
    pair = selectTheme(family, pair);
    assert.equal(pair.mode, 'dark');
    pair = themePair(family, JSON.parse(JSON.stringify(pair)));
    pair = selectTheme(family, pair);
    assert.equal(pair.mode, 'light');
    assert.equal(pair.light, family + '-yellow');
    // Legacy *-light preferences migrate cleanly to the single warm-yellow light palette.
    assert.deepEqual(themePair(family, { mode: 'light', dark: family + '-dark', light: family + '-light' }),
      { mode: 'light', dark: family + '-dark', light: family + '-yellow' });
  }
});

test('a tool cannot inherit another tool’s palette or a malformed preference', () => {
  const codex = themePair('codex', null, 'codex-warm');
  assert.equal(codex.dark, 'codex-dark');
  const yellow = selectTheme('codex', codex, 'codex-yellow');
  const claude = themePair('claude', yellow);
  assert.deepEqual(claude, { mode: 'light', dark: 'claude-dark', light: 'claude-yellow' });
  assert.equal(selectTheme('claude', claude, 'codex-dark'), claude);
  assert.equal(selectTheme('codex', yellow).dark, 'codex-dark');
  assert.deepEqual(themePair('antigravity', { light: '__proto__', mode: 'bad' }, 'gallery'),
    { mode: 'light', dark: 'antigravity-dark', light: 'antigravity-yellow' });
  for (const id of ['', undefined, 'pi', 'shell', 'constructor', '__proto__']) assert.equal(themeFamily(id), 'classic');
  assert.equal(themePair('classic', null, 'black').dark, 'graphite');
  assert.equal(themePair('classic', null, 'herdr-yellow').light, 'herdr-yellow');
  assert.deepEqual(themePair('classic', null, 'gallery'), { mode: 'light', dark: 'dsh', light: 'herdr-yellow' });
  assert.deepEqual(themePair('classic', null, 'mint'), { mode: 'light', dark: 'dsh', light: 'herdr-yellow' });
});

test('the toolbar follows the current tool and exposes just one theme shortcut', () => {
  const html = readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');
  const app = readFileSync(new URL('../public/app.mjs', import.meta.url), 'utf8');
  assert.equal(html.match(/id="theme-toggle"/g)?.length, 1);
  assert.doesNotMatch(html, /chat-style-select|data-quick-theme|route-harness|hub-provider|settings-provider|codex-charcoal|id="builtins"/);
  assert.doesNotMatch(app, /supera\.chat-style|supera\.route-provider/);
  for (const family of ['codex', 'claude', 'antigravity']) {
    for (const tone of ['dark', 'yellow']) {
      assert.ok(html.includes('name="theme-' + family + '" value="' + family + '-' + tone + '"'));
    }
    assert.ok(!html.includes('name="theme-' + family + '" value="' + family + '-light"'));
  }
  assert.ok(html.includes('name="appearance-theme" value="herdr-yellow"'));
  assert.ok(!html.includes('name="appearance-theme" value="gallery"'));
  assert.ok(!html.includes('name="appearance-theme" value="mint"'));
});

test('desktop session menu hides phone-only duplicates and brief exposes hidden state', () => {
  const css = readFileSync(new URL('../public/styles.css', import.meta.url), 'utf8');
  const brief = readFileSync(new URL('../public/session-brief.mjs', import.meta.url), 'utf8');
  assert.match(css, /\.session-options :is\(#menu-generate-title, #menu-session-brief, #menu-directory\) \{ display: none; \}/);
  assert.match(css, /\.session-options :is\(#menu-generate-title, #menu-session-brief, #menu-directory\) \{ display: flex; \}/);
  assert.match(brief, /get hidden\(\) \{ return trigger\.hidden; \}/);
  assert.match(brief, /panel\.showPopover\(anchor \|\| trigger\)/);
});

test('compact query targets phones and landscape phones', () => {
  assert.match(compactWorkspaceQuery, /max-width:\s*768px/u);
  assert.match(compactWorkspaceQuery, /max-height:\s*500px/u);
  assert.match(compactWorkspaceQuery, /pointer:\s*coarse/u);
});

test('visualFrame follows the keyboard only in compact mode', () => {
  assert.deepEqual(visualFrame({ height: 500.4, offsetTop: 12.6 }, true), { height: 500, top: 13 });
  assert.equal(visualFrame({ height: 800, offsetTop: 0 }, false), null);
  assert.equal(visualFrame({ height: 800, offsetTop: 0, scale: 1.4 }, true), null);
  assert.equal(visualFrame({ height: 0 }, true), null);
  assert.equal(visualFrame(null, true), null);
  assert.deepEqual(visualFrame({ height: 400, offsetTop: -5 }, true), { height: 400, top: 0 });
});

test('drawerAction needs a deliberate horizontal swipe', () => {
  assert.equal(drawerAction(false, 60, 4), 'open');
  assert.equal(drawerAction(true, -60, 4), 'close');
  assert.equal(drawerAction(false, -60, 4), null);
  assert.equal(drawerAction(true, 60, 4), null);
  assert.equal(drawerAction(false, 30, 0), null);
  assert.equal(drawerAction(false, 60, 50), null);
});

test('atChatEnd tolerates the last line', () => {
  assert.equal(atChatEnd({ scrollHeight: 1000, scrollTop: 600, clientHeight: 400 }), true);
  assert.equal(atChatEnd({ scrollHeight: 1000, scrollTop: 560, clientHeight: 400 }), true);
  assert.equal(atChatEnd({ scrollHeight: 1000, scrollTop: 400, clientHeight: 400 }), false);
});

test('sessionTransitions reports running sessions that finish or start waiting', () => {
  const previous = new Map([['a', 'working'], ['b', 'running'], ['c', 'idle'], ['d', 'live']]);
  const next = [
    { id: 'a', state: 'done', title: 'A' },
    { id: 'b', state: 'blocked', title: 'B' },
    { id: 'c', state: 'done', title: 'C' },
    { id: 'd', state: 'running', title: 'D' },
  ];
  const transitions = sessionTransitions(previous, next);
  assert.deepEqual(transitions.map(item => [item.session.id, item.kind]), [['a', 'done'], ['b', 'waiting']]);
});

test('sessionTransitions is quiet on first load and for archived sessions', () => {
  assert.deepEqual(sessionTransitions(null, [{ id: 'a', state: 'done' }]), []);
  const previous = new Map([['a', 'working']]);
  assert.deepEqual(sessionTransitions(previous, [{ id: 'a', state: 'done', archived: true }]), []);
});

test('matchingSessions ranks title hits above project and content hits', () => {
  const sessions = [
    { id: 'content', title: '日常', category: '其它', cwd: '/tmp' },
    { id: 'project', title: '日常', category: 'Nera', cwd: '/tmp' },
    { id: 'title', title: 'Nera 发布', category: '其它', cwd: '/tmp' },
  ];
  const content = session => (session.id === 'content' ? '上次说到 nera 发布' : '');
  assert.deepEqual(matchingSessions(sessions, 'nera', [], content).map(item => item.id), ['title', 'project', 'content']);
});

test('matchingSessions requires every word and normalizes case and width', () => {
  const sessions = [
    { id: 'a', title: 'ＮＥＲＡ 发布预检', category: '发布' },
    { id: 'b', title: 'Nera 发布', category: '其他' },
  ];
  assert.deepEqual(matchingSessions(sessions, 'nera 预检').map(item => item.id), ['a']);
  assert.deepEqual(matchingSessions(sessions, '').map(item => item.id), ['a', 'b']);
  assert.deepEqual(matchingSessions(sessions, '不存在'), []);
});

test('matchingSessions keeps recency order for equal scores', () => {
  const sessions = [{ id: 'a', title: '同' }, { id: 'b', title: '同' }, { id: 'c', title: '同' }];
  assert.deepEqual(matchingSessions(sessions, '同', ['c', 'a']).map(item => item.id), ['c', 'a', 'b']);
});

test('rememberInput only records confirmed deliveries', () => {
  const history = new Map();
  rememberInput(history, 's1', '  hello  ', { delivery: 'sent' });
  assert.deepEqual(history.get('s1'), ['hello']);
  rememberInput(history, 's1', 'queued', { delivery: 'sent', queued: true });
  rememberInput(history, 's1', 'draft', { delivery: 'draft' });
  rememberInput(history, 's1', '   ', { delivery: 'sent' });
  rememberInput(history, '', 'orphan', { delivery: 'sent' });
  assert.deepEqual(history.get('s1'), ['hello']);
  assert.equal(history.has(''), false);
});

test('rememberInput deduplicates and caps history', () => {
  const history = new Map();
  rememberInput(history, 's', 'same', { delivery: 'sent' });
  rememberInput(history, 's', 'same', { delivery: 'sent' });
  assert.deepEqual(history.get('s'), ['same']);
  for (let index = 0; index < 40; index += 1) rememberInput(history, 's', 'm' + index, { delivery: 'sent' });
  assert.equal(history.get('s').length, 30);
  assert.equal(history.get('s')[0], 'm39');
});

test('stepInputHistory walks back, then restores the draft', () => {
  const entries = ['newest', 'older'];
  const first = stepInputHistory(null, entries, 'ArrowUp', 'draft');
  assert.deepEqual(first, { cursor: { index: 0, draft: 'draft' }, text: 'newest' });
  const second = stepInputHistory(first.cursor, entries, 'ArrowUp', 'ignored');
  assert.deepEqual(second, { cursor: { index: 1, draft: 'draft' }, text: 'older' });
  const third = stepInputHistory(second.cursor, entries, 'ArrowUp', 'ignored');
  assert.deepEqual(third, { cursor: { index: 1, draft: 'draft' }, text: 'older' });
  const back = stepInputHistory(third.cursor, entries, 'ArrowDown', 'ignored');
  assert.deepEqual(back, { cursor: { index: 0, draft: 'draft' }, text: 'newest' });
  const draft = stepInputHistory(back.cursor, entries, 'ArrowDown', 'ignored');
  assert.deepEqual(draft, { cursor: null, text: 'draft' });
  assert.deepEqual(stepInputHistory(draft.cursor, entries, 'ArrowUp', 'draft'), first);
});

test('stepInputHistory ignores other keys and empty history', () => {
  assert.equal(stepInputHistory(null, ['a'], 'Enter', 'draft'), null);
  assert.equal(stepInputHistory(null, [], 'ArrowUp', 'draft'), null);
  assert.equal(stepInputHistory(null, ['a'], 'ArrowDown', 'draft'), null);
});

test('chatBlocks separates fenced code from text', () => {
  const blocks = chatBlocks('先说一句\n\n```js\nconst a = 1;\n```\n收尾');
  assert.deepEqual(blocks.map(block => block.kind), ['text', 'code', 'text']);
  assert.equal(blocks[0].text, '先说一句\n');
  assert.equal(blocks[1].text, 'const a = 1;');
  assert.equal(blocks[2].text, '收尾');
});

test('chatBlocks keeps an unterminated fence as code', () => {
  const blocks = chatBlocks('说明\n```\n未结束');
  assert.deepEqual(blocks.map(block => block.kind), ['text', 'code']);
  assert.equal(blocks[1].text, '未结束');
});

test('chatBlocks normalizes CRLF and empty input', () => {
  assert.deepEqual(chatBlocks('a\r\nb').map(block => block.text), ['a\nb']);
  assert.deepEqual(chatBlocks(''), []);
});

test('chatInlines marks code, links and bare URLs, and never accepts raw HTML', () => {
  const tokens = chatInlines('跑 `npm test` 然后看 https://example.com/a 和 [文档](https://example.com/b)');
  assert.deepEqual(tokens.map(token => token.kind), ['text', 'code', 'text', 'link', 'text', 'link']);
  assert.equal(tokens[1].text, 'npm test');
  assert.equal(tokens[3].href, 'https://example.com/a');
  assert.equal(tokens[5].text, '文档');
  const html = chatInlines('<img src=x onerror=alert(1)>');
  assert.deepEqual(html, [{ kind: 'text', text: '<img src=x onerror=alert(1)>' }]);
});

test('chatInlines refuses non-http and credentialed links', () => {
  const tokens = chatInlines('[坏](javascript:alert(1)) [也坏](https://user:pw@example.com/)');
  assert.deepEqual(tokens.map(token => token.kind), ['text', 'text', 'text']);
  assert.equal(tokens.map(token => token.text).join(''), '[坏](javascript:alert(1)) [也坏](https://user:pw@example.com/)');
});

test('chatInlines trims trailing punctuation from bare URLs', () => {
  const tokens = chatInlines('见 https://example.com/x。');
  assert.equal(tokens[1].href, 'https://example.com/x');
  assert.equal(tokens[2].text, '。');
});

test('session ages use the last known time and do not invent one for old sessions', () => {
  const now = Date.UTC(2026, 11, 12);
  assert.equal(sessionAge(null, now), '');
  assert.equal(sessionAge(undefined, now), '');
  assert.equal(sessionAge(0, now), '');
  assert.equal(sessionAge(now + 5, now), '刚刚');
  assert.equal(sessionAge(now - 120000, now), '2分钟');
  assert.equal(sessionAge(now - 3600000, now), '1小时');
  assert.equal(sessionAge(now - 172800000, now), '2天');
  assert.equal(sessionAge(now - 2592000000, now), '1个月');
});

test('duration labels include only measured time', () => {
  assert.equal(durationLabel(0), '不到 1 秒');
  assert.equal(durationLabel(60000), '1 分');
  assert.equal(durationLabel(164500), '2 分 44 秒');
  assert.equal(durationLabel(3600000), '1 小时');
  assert.equal(durationLabel(3605000), '1 小时 5 秒');
  assert.equal(durationLabel(3723000), '1 小时 2 分 3 秒');
  assert.equal(durationLabel(null), '');
  assert.equal(durationLabel(-1), '');
});

test('live timers use at most two units and keep the smaller unit stable', () => {
  const live = ms => durationLabel(ms, { live: true });
  assert.equal(live(999), '');
  assert.equal(live(1000), '1 秒');
  assert.equal(live(59999), '59 秒');
  assert.equal(live(60000), '1 分 00 秒');
  assert.equal(live(69000), '1 分 09 秒');
  assert.equal(live(327000), '5 分 27 秒');
  assert.equal(live(3599999), '59 分 59 秒');
  assert.equal(live(3600000), '1 小时 00 分');
  assert.equal(live(3723999), '1 小时 02 分');
  assert.equal(live(90000000), '25 小时 00 分');
});

test('rail filters are independent from the saved archive preference', () => {
  const sessions = [
    { id: 'a', state: 'working' }, { id: 'b', state: 'done' },
    { id: 'c', state: 'live', archived: true }, { id: 'd', state: 'running' },
  ];
  const ids = (filter, show) => filterSessions(sessions, filter, show).map(row => row.id);
  assert.deepEqual(ids('running', true), ['a', 'd']);
  assert.deepEqual(ids('archive', false), ['c']);
  assert.deepEqual(ids('', false), ['a', 'b', 'd']);
  assert.deepEqual(ids('', true), ['a', 'b', 'c', 'd']);
});

test('image paste replaces the selection, while dropping and picking append without deleting text', () => {
  const input = { value: '保留草稿', maxLength: 11, selectionStart: 2, selectionEnd: 4 };
  const png = { type: 'image/png', size: 40 };
  const paste = planImageInsert([png], [], input, '文字');
  assert.deepEqual(paste, { start: 2, end: 4, added: [png], text: '文字［图片 1］', warning: '' });
  assert.deepEqual(planImageInsert([png], [png], input),
    { start: 4, end: 4, added: [png], text: ' ［图片 2］', warning: '' });
  const full = planImageInsert([png], [], { ...input, maxLength: 10 });
  assert.deepEqual(full.added, []);
  assert.equal(full.text, '');
  assert.match(full.warning, /空间不足/);
  assert.equal(planImageInsert([png], [], { ...input, value: '草稿 ' }).text, '［图片 1］');
});

test('image validation preserves supported files in order and counts bytes already in the composer', () => {
  const input = { value: '', maxLength: 100 };
  const png = { type: 'image/png', size: 5 * 1024 * 1024 };
  const jpeg = { type: 'image/jpeg', size: 1 };
  const webp = { type: 'image/webp', size: 8 };
  const files = [{ ...png, type: 'image/svg+xml' }, { ...png, size: 0 }, { ...png, size: png.size + 1 }, jpeg, webp];
  assert.deepEqual(planImageInsert(files, [], input).added, [jpeg, webp]);
  const mixed = planImageInsert([png, jpeg], [png], input);
  assert.deepEqual(mixed.added, [png]);
  assert.match(mixed.warning, /10 MiB/);
  assert.equal(planImageInsert([webp, jpeg], [jpeg, jpeg, jpeg], input).text, '［图片 4］');
});
