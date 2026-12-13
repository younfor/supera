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

export function installFixture() {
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

export async function runBenchmark() {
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

export async function run() {
  const unexpected = installFixture();
  window.addEventListener('error', event => unexpected.push(event.message));
  window.addEventListener('unhandledrejection', event => unexpected.push(String(event.reason)));
  await import('/app.mjs');
  const result = await runBenchmark();
  check(!unexpected.length, unexpected.join(', '));
  return result;
}
