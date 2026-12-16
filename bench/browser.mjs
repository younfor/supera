// Shared renderer workload for Chrome and WKWebView. Loaded only by serve.mjs.
const titles = ['检索索引', '消息队列', '偏好设置', '重连测试', '主题配色', '目录选择', '分类规则', '路由缓存'];
const rounds = 10;
const query = selector => document.querySelector(selector);
const count = selector => document.querySelectorAll(selector).length;
const nextFrame = () => new Promise(resolve => requestAnimationFrame(resolve));

function check(condition, message) {
  if (!condition) throw new Error(message);
}

function fixtureChat({ id, title, updatedAt }) {
  const timeline = Array.from({ length: rounds }, (_, index) => ({
    id: 'turn' + (index + 1),
    startedAt: updatedAt - (rounds - index - 1) * 120000 - 1200,
    durationMs: 1200,
    status: 'completed',
    messages: [
      { id: 'q' + index, role: 'user', text: '请检查 **' + title + '** 的第 ' + (index + 1) + ' 组修改。列出验证结果和复测方式。' },
      { id: 'a' + index, role: 'assistant', text: '**' + title + '** 已通过第 ' + (index + 1) + ' 次验证。可运行 `npm test` 复测，确认修改后行为一致。' },
    ],
  }));
  return { threadId: id, status: 'ready', timeline };
}

export function installFixture(onReady) {
  // Keep settings, drafts and requests local even if a port is reused.
  const preferences = new Map([['supera.view', 'inbox']]);
  Object.defineProperty(window, 'localStorage', { configurable: true, value: {
    getItem: key => preferences.get(key) ?? null,
    setItem: (key, value) => preferences.set(key, String(value)),
    removeItem: key => preferences.delete(key),
  } });
  const now = Date.now();
  const sessions = titles.map((title, i) => ({
    id: 't' + (i + 1), updatedAt: now - i * 1000, title, category: '软件开发',
    chat: true, harness: 'codex', cwd: '/demo/app', state: 'done',
  }));
  const chats = new Map(sessions.map(session => ['/api/sessions/' + session.id + '/chat', fixtureChat(session)]));
  onReady?.(chats);
  const unexpected = [];
  window.fetch = async (url, options) => {
    const method = options?.method || url.method || 'GET';
    const { pathname } = new URL(url.url || url, location.href);
    if (method === 'GET' && pathname === '/api/sessions') {
      return Response.json({
        sessions, harnesses: [{ id: 'codex', available: true, label: 'Codex' }],
        router: { configured: true, provider: 'http', model: 'fixture' },
        extensions: { subtasks: false, approvals: false, permissions: false, changes: false, 'category-review': false },
      });
    }
    if (method === 'GET' && pathname === '/api/subscription') {
      return Response.json({ expiresAt: Date.now() + 60000, groups: [] });
    }
    if (method === 'GET' && chats.has(pathname)) return Response.json(chats.get(pathname));
    unexpected.push(method + ' ' + pathname);
    return Response.json({ error: 'Unknown benchmark request' }, { status: 404 });
  };
  return unexpected;
}

function stats(samples) {
  const sorted = samples.toSorted((a, b) => a - b);
  const n = sorted.length;
  const mid = (sorted[Math.floor((n - 1) / 2)] + sorted[Math.floor(n / 2)]) / 2;
  return { n, median: +mid.toFixed(2), p95: +sorted[Math.ceil(n * 0.95) - 1].toFixed(2) };
}

function visible(node) {
  const rect = node?.getBoundingClientRect();
  return rect?.width > 0 && rect.height > 0 && rect.top < innerHeight && rect.bottom > 0 &&
    rect.left < innerWidth && rect.right > 0;
}

async function ready() {
  const turns = rounds * titles.length;
  const deadline = performance.now() + 6000;
  while (count('#hub-log .hub-turn') !== turns || count('.session-row') !== titles.length) {
    check(performance.now() < deadline, 'Expected 80 turns and 8 rows, got ' + count('#hub-log .hub-turn') + ' and ' + count('.session-row'));
    await nextFrame();
  }
  await document.fonts.ready;
  check(visible(query('#hub-log')) && count('#hub-log .hub-answer strong') === turns, 'Missing Markdown in main log');
  const input = query('#route-draft');
  check(visible(input) && !input.value, 'Draft must start empty');
  return { input, turns };
}

export async function runBenchmark() {
  const { input, turns } = await ready();
  const switches = [], inputs = [], frames = [];
  let previous = await nextFrame();
  const readyMs = Math.round(performance.now());

  // Dispatch after one RAF, then check that the correct DOM is ready on the next.
  for (let i = 0; i < 30; i++) {
    const index = (i + 1) % titles.length;
    const id = 't' + (index + 1);
    const selector = '.session-row[data-session-id="' + id + '"]';
    const row = query(selector);
    check(visible(row) && row.getAttribute('aria-current') !== 'true', 'Cannot select ' + id);
    const start = performance.now();
    row.click();
    const frame = await nextFrame();
    switches.push(performance.now() - start);
    frames.push(frame - previous);
    previous = frame;
    const thread = query('#hub-thread');
    const items = [...thread.querySelectorAll('.hub-turn')];
    check(!document.hidden && visible(thread) && query('.workspace').dataset.panel === 'true' &&
      query(selector).getAttribute('aria-current') === 'true' &&
      query('#hub-process').textContent.includes(titles[index]) &&
      items.length === rounds && items.every(turn => turn.dataset.key.startsWith(id + '/')),
      'Incorrect detail after selecting ' + id);
  }

  input.focus({ preventScroll: true });
  let expected = '';
  for (const char of '请继续核对这些改动。'.repeat(6)) {
    const start = performance.now();
    input.setRangeText(char, input.value.length, input.value.length, 'end');
    input.dispatchEvent(new InputEvent('input', { bubbles: true, data: char, inputType: 'insertText' }));
    const frame = await nextFrame();
    inputs.push(performance.now() - start);
    frames.push(frame - previous);
    previous = frame;
    expected += char;
    check(!document.hidden && visible(input) && document.activeElement === input && input.value === expected &&
      !query('#route-send').disabled, 'Draft lost input at character ' + expected.length);
  }
  check(inputs.length === 60 && count('#hub-log .hub-turn') === turns, 'Unexpected workload size');
  // Outside the timed loop, open an older exchange in a closed detail
  // pane. A resize callback must not pin the new pane back to the end.
  query('#hub-side-close').click();
  await nextFrame();
  const key = 't3/turn3';
  query('#hub-log [data-key="' + key + '"] .hub-target').click();
  await nextFrame();
  await nextFrame();
  const thread = query('#hub-thread');
  const linked = query('#hub-thread [data-key="' + key + '"]');
  const offset = linked?.getBoundingClientRect().top - thread.getBoundingClientRect().top;
  check(offset >= 0 && offset <= 19 && visible(query('#hub-detail-jump')), 'Lost linked exchange');
  // The two return actions must stay outside the text and scroll independently.
  const overview = query('#hub-scroll');
  overview.scrollTop = 0;
  overview.dispatchEvent(new Event('scroll'));
  await nextFrame();
  const latest = query('#hub-jump');
  check(visible(latest) && latest.getBoundingClientRect().bottom <= overview.getBoundingClientRect().top,
    'Overview return control overlaps the transcript');
  const detailTop = thread.scrollTop;
  latest.click();
  await nextFrame();
  check(thread.scrollTop === detailTop && document.activeElement === overview, 'Scrolled the wrong pane');
  check(input.value === expected, 'Navigating to an exchange changed the draft');
  return {
    readyMs, switchMs: stats(switches), inputMs: stats(inputs), frameMs: stats(frames),
    fixture: { sessions: titles.length, turns },
    viewport: { width: innerWidth, height: innerHeight, dpr: devicePixelRatio },
    userAgent: navigator.userAgent,
  };
}

async function checkReadingPosition(chats) {
  const panes = [query('#hub-scroll'), query('#hub-thread')];
  const selector = '[data-key="t3/turn5"]';
  const offsets = () => panes.map(pane =>
    pane.querySelector(selector).getBoundingClientRect().top - pane.getBoundingClientRect().top);
  // Exercise browsers with and without native scroll anchoring. Grow an
  // earlier reply and evict the oldest turn in the same history update.
  const chat = chats.get('/api/sessions/t3/chat');
  for (const [index, mode] of ['none', 'auto'].entries()) {
    for (const pane of panes) {
      pane.style.overflowAnchor = mode;
      pane.scrollTo({ top: 0, behavior: 'instant' });
      pane.scrollTop = pane.querySelector(selector).getBoundingClientRect().top - pane.getBoundingClientRect().top + 8;
    }
    await nextFrame();
    const before = offsets();
    chat.timeline[0].messages[1].text += '\n\nMore context.'.repeat(14);
    chat.timeline.push({ id: 'later' + index, startedAt: Date.now() + index, status: 'completed',
      messages: [{ role: 'user', text: 'One more check' }, { role: 'assistant', text: 'New reply.\n\n'.repeat(35) }] });
    document.dispatchEvent(new Event('visibilitychange'));
    const deadline = performance.now() + 3000;
    while (!query('#hub-thread [data-key="t3/later' + index + '"]')) {
      check(performance.now() < deadline, 'The new reply did not appear');
      await nextFrame();
    }
    await nextFrame();
    const after = offsets();
    check(after.every((top, i) => Math.abs(top - before[i]) <= 1),
      'Reading position moved (' + mode + ') from ' + before + ' to ' + after);
    const main = query('#hub-jump'), detail = query('#hub-detail-jump');
    check([main, detail].every(button => button.hasAttribute('data-new-reply')), 'Missing new reply indicator');
    if (index === 0) {
      detail.click();
      const answer = query('#hub-thread [data-key="t3/later0"] .hub-answer');
      while (Math.abs(answer.getBoundingClientRect().top - panes[1].getBoundingClientRect().top - 12) > 1) {
        check(performance.now() < deadline, 'New reply jump missed the start of the answer');
        await nextFrame();
      }
      check(Math.abs(offsets()[0] - before[0]) <= 1 && main.hasAttribute('data-new-reply') &&
        !detail.hasAttribute('data-new-reply'), 'Detail navigation disturbed the overview');
    } else {
      check(!query('#extension-new-reply'), 'Built-in reply indicators still have a settings switch');
      // A tab running the previous version may still write its preference.
      const key = 'supera.extension.new-reply';
      localStorage.setItem(key, 'off');
      window.dispatchEvent(new StorageEvent('storage', { key, newValue: 'off' }));
      check(!query('[data-new-reply]'), 'A legacy opt-out left a new reply marker behind');
      query('#hub-side-close').click();
      await nextFrame();
      query('#hub-panel-toggle').click();
      await nextFrame();
      await nextFrame();
      check(offsets().every((top, i) => Math.abs(top - before[i]) <= 1),
        'Reopening the detail pane lost the reading position');
    }
  }
}

// Exercise the same live Markdown nodes as a pair of simultaneous replies.
// Keep the native event transport and history polling out of the timed path.
async function streamBenchmark() {
  const { markdown } = await import('/markdown.mjs');
  const { input } = await ready();
  query('.session-row[data-session-id="t2"]').click();
  await nextFrame();
  const panes = ['#hub-scroll', '#hub-thread'].map(query);
  const bodies = panes.map(pane => {
    check(visible(pane), 'Stream pane is hidden');
    const body = document.createElement('div');
    body.className = 'chat-message-body hub-stream';
    pane.querySelector('.hub-turn:last-child').append(body);
    return body;
  });
  const [list, table] = bodies;
  const data = ['', '| 路径 | 校验 |\n|---|---|\n'];
  function append(i) {
    data[0] += '- **Item ' + i + '** [Check](https://example.org/a) 文件修改记录 `main.mjs` 文件修改记录\n';
    data[1] += '| `item-' + i + '.mjs` | **已检查** |\n';
  }
  function paint() {
    for (const [i, body] of bodies.entries()) markdown(body, data[i]);
    for (const pane of panes) pane.scrollTop = pane.scrollHeight;
  }
  for (let i = 0; i < 250; i++) append(i);
  paint();
  const first = list.querySelector('li strong');
  const range = document.createRange();
  range.selectNodeContents(first);
  const tableRow = table.querySelector('tbody tr');
  input.focus({ preventScroll: true });
  await nextFrame();
  const render = [], inputToFrame = [];
  for (let i = 0; i < 60; i++) {
    append(250 + i);
    const start = performance.now();
    input.setRangeText('字', i, i, 'end');
    input.dispatchEvent(new InputEvent('input', { bubbles: true, data: '字', inputType: 'insertText' }));
    const before = performance.now();
    paint();
    render.push(performance.now() - before);
    await nextFrame();
    inputToFrame.push(performance.now() - start);
    check(!document.hidden && document.activeElement === input && input.value === '字'.repeat(i + 1), 'Interrupted draft');
  }
  const retained = first.isConnected && range.toString() === 'Item 0' && tableRow.isConnected;
  check(retained, 'Appending an item invalidated an earlier range or table row');
  for (const [i, body] of bodies.entries()) {
    const fresh = document.createElement('div');
    fresh.className = 'chat-message-body hub-stream';
    markdown(fresh, data[i]);
    check(fresh.isEqualNode(body), 'Live Markdown differs from a fresh render');
  }
  // Changing the list structure or defining a link can affect earlier nodes.
  for (const source of ['- [x] one\n- [ ] [two][ref]', '- [x] one\n- [ ] [two][ref]\n\n- three',
    '- [x] one\n- [ ] [two][ref]\n\n- three\n\n[ref]: https://example.org',
    '5. first\n6. second', '5. first\n6. edit\n7. tail', '5. first\n6. edit', '## End']) {
    markdown(list, source);
    const fresh = document.createElement('div');
    fresh.className = list.className;
    markdown(fresh, source);
    check(list.isEqualNode(fresh), 'Incorrect Markdown after a list revision');
  }
  return { renderMs: stats(render), inputToFrameMs: stats(inputToFrame), retained };
}

export async function run() {
  let chats;
  const unexpected = installFixture(data => { chats = data; });
  window.addEventListener('error', event => unexpected.push(event.message));
  window.addEventListener('unhandledrejection', event => unexpected.push(String(event.reason)));
  await import('/app.mjs');
  if (location.search === '?stream') {
    const result = await streamBenchmark();
    check(!unexpected.length, unexpected.join(', '));
    return result;
  }
  const result = await runBenchmark();
  await checkReadingPosition(chats);
  check(!unexpected.length, unexpected.join(', '));
  return result;
}
