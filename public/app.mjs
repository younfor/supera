const byId = id => document.getElementById(id);
const toolMarks = { codex: '⌘', claude: '✳', pi: 'π', shell: '›_' };
const tools = new Map();
const states = new Map([
  ['live', ['运行中', 'running']],
  ['running', ['运行中', 'running']],
  ['working', ['运行中', 'running']],
  ['idle', ['空闲', '']],
  ['ready', ['就绪', '']],
  ['blocked', ['等待输入', 'blocked']],
  ['waiting', ['等待输入', 'blocked']],
  ['done', ['已完成', '']],
  ['finished', ['已退出', '']],
  ['exited', ['已退出', '']],
  ['stopped', ['已停止', '']],
  ['failed', ['已失败', 'failed']],
  ['error', ['已失败', 'failed']],
]);
const encoder = new TextEncoder();
const list = byId('session-list');
const dialog = byId('session-dialog');
const form = byId('session-form');
const harnessPicker = byId('harness');
const chooseDirectory = byId('choose-directory');
const directoryDialog = byId('directory-dialog');
const directoryList = byId('directory-list');
const directoryUp = byId('directory-up');
const directoryHome = byId('directory-home');
const directoryHidden = byId('directory-hidden');
const directoryConfirm = byId('directory-confirm');
const surface = byId('terminal-surface');
const terminalFrame = byId('terminal-frame');
const routeTab = byId('route-tab');
const routePanel = byId('route-panel');
const routeForm = byId('route-form');
const routeInput = byId('route-draft');
const routeSend = byId('route-send');
const routeModel = byId('route-model');
const routeHarness = byId('route-harness');
const routeChoices = byId('route-choices');
const routeTarget = byId('route-target');
const routeReason = byId('route-reason');
const routeHandoff = byId('route-handoff');
const routeOriginal = byId('route-original');
const routeTakeover = byId('route-takeover');
const routeFill = byId('route-fill');
const terminalPasteHint = byId('terminal-paste-hint');
const terminalTab = byId('terminal-tab');
const chatTab = byId('chat-tab');
const chatNotice = byId('chat-unavailable');
const chatPanel = byId('chat-panel');
const chatForm = byId('chat-form');
const chatInput = byId('chat-draft');
const chatSend = byId('send-chat');
const chatHistory = byId('chat-history');
const chatScroll = byId('chat-scroll');
const engineIndicator = document.querySelector('.engine');
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
const modes = new Map([['route', routeTab], ['terminal', terminalTab], ['chat', chatTab]]);
const chatStates = new Map();
const chatLabels = {
  ready: '可以发送',
  starting: '正在启动聊天',
  busy: '正在回复',
  approval: '等待终端确认',
  unavailable: '聊天暂不可用',
};
const folderStorageKey = 'supera.session-folders';
const folderStates = new Map();
try {
  for (const [key, open] of JSON.parse(localStorage.getItem(folderStorageKey) || '[]')) {
    if (typeof key === 'string' && typeof open === 'boolean') folderStates.set(key, open);
  }
} catch { /* Folder controls also work when storage is unavailable. */ }

let sessions = [];
let selected = null;
let attachment = null;
let mode = 'route';
let viewRevision = 0;
let routeBusy = false;
let routeComposing = false;
let routePlan = null;
let routeTargetResult = null;
let routeDraftSession = null;
let activeChat = null;
let composing = false;
let switchMotion = null;
let defaultCwd = '';
let listRequest = 0;
let pendingReads = 0;
let listFingerprint = '';
let revealedSession = '';
let creating = false;
let workingDirectory = '';
let directoryView = null;
let directoryRequest = null;

function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function toolLabel(id) {
  return tools.get(id)?.label ?? id ?? '终端';
}

function stateLabel(session) {
  return states.get(session.state) ?? ['状态未知', ''];
}

function toolSymbol(id) {
  const symbol = element('span', 'tool-symbol', toolMarks[id] ?? '›_');
  symbol.dataset.tool = id;
  symbol.setAttribute('aria-hidden', 'true');
  return symbol;
}

async function request(path, init, timeoutMs = 12000) {
  const timeout = AbortSignal.timeout(timeoutMs);
  const response = await fetch(path, {
    ...init,
    headers: { Accept: 'application/json', ...init?.headers },
    signal: init?.signal ? AbortSignal.any([init.signal, timeout]) : timeout,
  });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || '请求失败');
  return data;
}

function renderToolOptions(harnesses) {
  const previous = harnessPicker.value;
  tools.clear();
  for (const item of harnesses) tools.set(item.id, item);
  const options = harnesses.map(item => {
    const option = new Option(item.available ? item.label : item.label + ' · 不可用', item.id);
    option.disabled = !item.available;
    return option;
  });
  harnessPicker.replaceChildren(...options);
  const first = harnesses.find(item => item.available);
  harnessPicker.value = tools.get(previous)?.available ? previous : first?.id ?? '';
  const chosenHarness = routeHarness.value;
  const routeTools = harnesses.filter(item => item.available && ['codex', 'claude', 'pi'].includes(item.id));
  routeHarness.replaceChildren(new Option('自动', ''), ...routeTools.map(item => new Option(item.label, item.id)));
  routeHarness.value = routeTools.some(item => item.id === chosenHarness) ? chosenHarness : '';
  byId('new-session').disabled = !first;
  byId('empty-message').textContent = first ? '输入任务，或直接启动终端。' : '当前没有可用工具。';
  const presets = harnesses.map(item => {
    const button = element('button', 'preset');
    button.type = 'button';
    button.disabled = !item.available;
    button.append(toolSymbol(item.id), element('strong', '', item.label));
    button.append(element('span', 'preset-action', item.available ? '启动' : '不可用'));
    button.addEventListener('click', () => showCreate(item.id));
    return button;
  });
  byId('session-presets').replaceChildren(...presets);
  const directory = byId('empty-directory');
  directory.hidden = !defaultCwd;
  directory.querySelector('code').textContent = defaultCwd;
}

function sessionRow(session) {
  const [state, tone] = stateLabel(session);
  const harness = toolLabel(session.harness);
  const button = element('button', 'session-row');
  button.type = 'button';
  button.title = session.title;
  button.dataset.sessionId = session.id;
  button.setAttribute('aria-current', String(selected?.id === session.id));
  const copy = element('span', 'row-copy');
  const metadata = element('span', 'row-metadata');
  if (!session.title.startsWith(harness + ' · ')) metadata.append(element('span', 'row-harness', harness));
  metadata.append(element('span', 'row-state', state));
  if (session.chat) metadata.append(element('span', 'row-chat-badge', '可聊天'));
  copy.append(element('span', 'row-title', session.title), metadata);
  const status = element('span', 'status-dot');
  status.dataset.tone = tone;
  status.setAttribute('aria-hidden', 'true');
  button.append(toolSymbol(session.harness), copy, status);
  button.addEventListener('click', () => {
    if (selected?.id !== session.id) openSession(session, button);
    else if (mode === 'route') routeInput.focus();
    else if (mode === 'chat') chatInput.focus();
    else if (attachment?.attached) attachment.terminal.focus();
  });
  return button;
}

function sessionFolderKey(session) {
  if (session?.state === 'finished') return 'finished';
  return session?.category ? 'category:' + session.category : 'uncategorized';
}

function rememberFolderState(folder) {
  const key = folder.dataset.folder;
  if (folderStates.get(key) === folder.open) return;
  folderStates.set(key, folder.open);
  try { localStorage.setItem(folderStorageKey, JSON.stringify([...folderStates])); } catch { /* Keep the in-memory preference. */ }
}

function renderSessionFolder(key, label, items, reveal) {
  const finished = key === 'finished';
  const folder = element('details', finished ? 'session-folder finished-sessions' : 'session-folder');
  folder.dataset.folder = key;
  folder.open = reveal || (folderStates.get(key) ?? !finished);
  const summary = element('summary', 'folder-toggle');
  summary.title = label;
  const icon = element('span', 'folder-icon');
  icon.setAttribute('aria-hidden', 'true');
  summary.append(icon, element('span', 'folder-name', label), element('span', 'session-count', items.length));
  const rows = element('div', 'folder-sessions');
  rows.append(...items.map(sessionRow));
  folder.append(summary, rows);
  folder.addEventListener('toggle', () => {
    if (folder.isConnected) rememberFolderState(folder);
  });
  return folder;
}

function renderSessions(force = false) {
  const fingerprint = JSON.stringify([selected?.id, sessions, [...tools.values()].map(item => [item.id, item.label])]);
  if (!force && fingerprint === listFingerprint) return;
  listFingerprint = fingerprint;
  byId('session-count').textContent = sessions.length;
  byId('session-count').hidden = false;
  for (const folder of list.querySelectorAll('[data-folder]')) rememberFolderState(folder);
  const sessionFolders = new Map();
  for (const session of sessions) {
    const key = sessionFolderKey(session);
    const folder = sessionFolders.get(key) ?? { label: key === 'finished' ? '已退出' : session.category || '未归类', items: [] };
    folder.items.push(session);
    sessionFolders.set(key, folder);
  }
  const activeKey = sessionFolderKey(selected);
  const activeSession = selected ? JSON.stringify([selected.id, activeKey]) : '';
  const reveal = activeSession !== revealedSession;
  revealedSession = activeSession;
  const folders = [];
  const order = [...sessionFolders.keys()].filter(key => key.startsWith('category:'));
  order.sort((a, b) => a.localeCompare(b, 'zh-CN'));
  for (const key of [...order, 'uncategorized', 'finished']) {
    const folder = sessionFolders.get(key);
    if (folder) folders.push(renderSessionFolder(key, folder.label, folder.items, reveal && activeKey === key));
  }
  const focused = document.activeElement;
  const focusedId = list.contains(focused) ? focused.dataset.sessionId : null;
  const focusedFolder = list.contains(focused) && focused.matches('summary') ? focused.parentElement.dataset.folder : null;
  list.replaceChildren(...(folders.length ? folders : [element('p', 'rail-message', '还没有会话')]));
  if (focusedId) {
    const row = findSessionRow(focusedId);
    const folder = row?.closest('details');
    (folder?.open ? row : folder?.querySelector('summary'))?.focus({ preventScroll: true });
  } else if (focusedFolder) {
    folders.find(folder => folder.dataset.folder === focusedFolder)?.querySelector('summary').focus({ preventScroll: true });
  }
  if (reveal && selected) findSessionRow(selected.id)?.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'instant' });
}

function findSessionRow(id) {
  return [...list.querySelectorAll('[data-session-id]')].find(row => row.dataset.sessionId === id);
}

async function refreshSessions({ interactive = false } = {}) {
  const requestId = ++listRequest;
  ++pendingReads;
  if (interactive) byId('refresh').disabled = true;
  try {
    const active = selected ? '?active=' + encodeURIComponent(selected.id) : '';
    const data = await request('/api/sessions' + active);
    if (requestId !== listRequest) return;
    sessions = data.sessions;
    const changed = JSON.stringify([...tools.values()]) !== JSON.stringify(data.harnesses) || defaultCwd !== data.defaultCwd;
    defaultCwd = data.defaultCwd ?? '';
    if (changed) renderToolOptions(data.harnesses);
    renderRouter(data.router);
    engineIndicator.dataset.ready = 'true';
    byId('list-error').hidden = true;
    if (selected) {
      selected = sessions.find(item => item.id === selected.id) ?? selected;
      renderSessionHeader();
      if (mode === 'chat' && !selected.chat) switchMode('route', false);
    }
    renderSessions();
  } catch (error) {
    if (requestId !== listRequest) return;
    engineIndicator.dataset.ready = 'false';
    routeModel.dataset.configured = 'false';
    routeModel.textContent = '无法读取路由配置';
    const message = byId('list-error');
    message.textContent = '读取会话失败 · ' + error.message;
    message.hidden = false;
    if (!listFingerprint) list.replaceChildren(element('p', 'rail-message', '暂时无法读取会话'));
  } finally {
    --pendingReads;
    if (interactive) byId('refresh').disabled = false;
  }
}

function renderSessionHeader() {
  byId('active-title').textContent = selected.title;
  byId('active-symbol').textContent = toolMarks[selected.harness] ?? '›_';
  byId('active-symbol').dataset.tool = selected.harness;
  byId('active-harness').textContent = toolLabel(selected.harness);
  byId('active-cwd').textContent = selected.cwd;
  byId('active-cwd').title = selected.cwd;
  byId('process-state').textContent = '进程 ' + stateLabel(selected)[0];
  if (selected.state === 'finished') byId('reconnect').hidden = true;
  if (selected.chat) {
    chatTab.removeAttribute('aria-describedby');
    chatNotice.hidden = true;
  } else {
    chatTab.setAttribute('aria-describedby', chatNotice.id);
  }
  renderDraftActions();
}

function setConnection(state, error = '') {
  const label = byId('connection');
  const labels = { connecting: '连接中', attached: '已附着', closed: '已断开', error: '连接异常' };
  label.dataset.state = state;
  label.textContent = labels[state];
  byId('reconnect').hidden = selected?.state === 'finished' || (state !== 'closed' && state !== 'error');
  const panel = byId('connection-error');
  panel.hidden = !error;
  panel.textContent = error;
  if (state !== 'attached') terminalPasteHint.hidden = true;
  renderDraftActions();
}

function control(view, message) {
  if (attachment === view && view.ws.readyState === WebSocket.OPEN) view.ws.send(JSON.stringify(message));
}

function input(view, bytes) {
  if (mode !== 'terminal' || attachment !== view || !view.attached || view.ws.readyState !== WebSocket.OPEN) return;
  // Keep each websocket message small while preserving the input byte stream.
  for (let start = 0; start < bytes.length; start += 16 * 1024) {
    view.ws.send(bytes.subarray(start, start + 16 * 1024));
  }
}

function stopTerminal() {
  cancelSwitchMotion();
  terminalPasteHint.hidden = true;
  const old = attachment;
  attachment = null;
  if (!old) return;
  old.resize.disconnect();
  cancelAnimationFrame(old.resizeFrame);
  old.ws.close();
  old.terminal.dispose();
  surface.replaceChildren();
}

function fitTerminal(view) {
  if (mode === 'chat' || attachment !== view) return;
  fitGrid(view.terminal, view.fit);
  const { cols, rows } = view.terminal;
  byId('terminal-size').textContent = cols + ' × ' + rows;
  if (view.attached && (view.cols !== cols || view.rows !== rows)) {
    control(view, { type: 'resize', cols, rows });
    view.cols = cols;
    view.rows = rows;
  }
}

function fitGrid(terminal, fit) {
  const size = fit.proposeDimensions();
  if (size) terminal.resize(Math.min(500, size.cols), Math.min(300, size.rows));
}

function cancelSwitchMotion() {
  const motion = switchMotion;
  switchMotion = null;
  if (!motion) return;
  for (const animation of motion.animations) animation.cancel();
  for (const node of motion.overlays) node.remove();
}

function captureFlight(source) {
  const origin = source.getBoundingClientRect();
  const card = element('div', 'session-row session-flight');
  card.setAttribute('aria-hidden', 'true');
  card.append(...Array.from(source.childNodes, child => child.cloneNode(true)));
  Object.assign(card.style, {
    left: origin.left + 'px',
    top: origin.top + 'px',
    width: origin.width + 'px',
    height: origin.height + 'px',
  });
  return { origin, card };
}

function playSwitchMotion({ origin, card }) {
  const destination = surface.getBoundingClientRect();
  const x = destination.left + destination.width / 2 - origin.left - origin.width / 2;
  const y = destination.top + destination.height / 2 - origin.top - origin.height / 2;
  const atCenter = scale => 'translate3d(' + x + 'px, ' + y + 'px, 0) scale(' + scale + ')';
  const spread = Math.max(3, Math.hypot(destination.width, destination.height) / 128);
  const wave = element('div', 'session-wave');
  wave.setAttribute('aria-hidden', 'true');
  document.body.append(card);
  terminalFrame.append(wave);
  const timing = { duration: 510, fill: 'both' };
  const flight = card.animate([
    { transform: 'translate3d(0, 0, 0) scale(1)', opacity: 1, easing: 'cubic-bezier(.27,.64,.22,1)' },
    { offset: .57, transform: atCenter(1.1), opacity: 1, easing: 'ease-out' },
    { offset: .70, transform: atCenter(1.15), opacity: .76 },
    { transform: atCenter(1.36), opacity: 0 },
  ], timing);
  const ripple = wave.animate([
    { transform: 'scale(.48)', opacity: 0 },
    { offset: .56, transform: 'scale(.48)', opacity: 0 },
    { offset: .64, transform: 'scale(1.15)', opacity: .68, easing: 'cubic-bezier(.18,.58,.27,1)' },
    { transform: 'scale(' + spread + ')', opacity: 0 },
  ], timing);
  const activity = { animations: [flight, ripple], overlays: [card, wave] };
  switchMotion = activity;
  flight.finished.then(() => {
    if (switchMotion === activity) cancelSwitchMotion();
  }, () => {});
}

function openSession(session, source, { animate = false } = {}) {
  ++viewRevision;
  stopChat();
  stopTerminal();
  chatNotice.hidden = true;
  if (mode === 'chat') mode = 'route';
  source?.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'instant' });
  const motion = animate && source && !reducedMotion.matches && typeof source.animate === 'function' ? captureFlight(source) : null;
  selected = session;
  renderSessions();
  renderSessionHeader();
  renderMode();
  byId('empty').hidden = true;
  byId('active-workspace').hidden = false;
  byId('terminal-size').textContent = '';
  if (motion) playSwitchMotion(motion);
  attachTerminal(session);
  if (mode === 'route') routeInput.focus({ preventScroll: true });
}

function syncTerminalInput(view) {
  const enabled = mode === 'terminal' && view.attached;
  view.terminal.options.disableStdin = !enabled;
  const field = view.terminal.textarea;
  if (field) {
    field.disabled = !enabled;
    field.tabIndex = enabled ? 0 : -1;
    if (!enabled) field.blur();
  }
}

function attachTerminal(session) {
  if (session.state === 'finished') {
    setConnection('closed', '进程已退出。');
    return;
  }
  setConnection('connecting');

  if (typeof globalThis.Terminal !== 'function' || typeof globalThis.FitAddon?.FitAddon !== 'function') {
    setConnection('error', '终端组件加载失败，刷新页面后重试。');
    return;
  }
  const terminal = new globalThis.Terminal({
    fontFamily: 'SFMono-Regular, Cascadia Code, Consolas, Liberation Mono, monospace',
    fontSize: 13,
    lineHeight: 1.15,
    cursorBlink: true,
    disableStdin: true,
    scrollback: 2500,
    theme: {
      background: '#0e1113', foreground: '#ecf2eb', cursor: '#d8fa93',
      selectionBackground: '#8cae5b56', black: '#0e1113', brightBlack: '#818886',
    },
  });
  const fit = new globalThis.FitAddon.FitAddon();
  terminal.loadAddon(fit);
  terminal.open(surface);
  fitGrid(terminal, fit);
  const cols = terminal.cols;
  const rows = terminal.rows;
  byId('terminal-size').textContent = cols + ' × ' + rows;

  const url = new URL('/terminal', location.href);
  url.protocol = location.protocol === 'https:' ? 'wss:' : 'ws:';
  url.search = new URLSearchParams({ sessionId: session.id, cols, rows }).toString();
  const ws = new WebSocket(url);
  ws.binaryType = 'arraybuffer';
  const view = { sessionId: session.id, terminal, fit, ws, cols, rows, attached: false, error: '', resizeFrame: 0, resize: null };
  const launchFocus = document.activeElement;
  attachment = view;
  syncTerminalInput(view);

  terminal.onData(data => {
    input(view, encoder.encode(data));
    if (data === '\r' || data === '\n' || data === '\x03') terminalPasteHint.hidden = true;
  });
  terminal.onBinary(data => input(view, Uint8Array.from(data, character => character.charCodeAt(0))));
  terminal.textarea?.addEventListener('focus', () => {
    if (mode === 'terminal' && view.attached) control(view, { type: 'focus' });
  });

  view.resize = new ResizeObserver(() => {
    cancelAnimationFrame(view.resizeFrame);
    view.resizeFrame = requestAnimationFrame(() => fitTerminal(view));
  });
  view.resize.observe(surface);

  ws.addEventListener('message', event => {
    if (attachment !== view) return;
    if (event.data instanceof ArrayBuffer) {
      const data = new Uint8Array(event.data);
      terminal.write(data, () => {
        control(view, { type: 'credit', bytes: data.length });
        if (attachment === view && routeDraftSession) renderDraftActions();
      });
      return;
    }
    let message;
    try {
      message = JSON.parse(event.data);
    } catch {
      return;
    }
    if (message.type === 'error') {
      view.error = message.error || '终端连接失败';
      view.attached = false;
      syncTerminalInput(view);
      setConnection('error', view.error);
    } else if (message.type === 'status' && message.status === 'attached') {
      view.attached = true;
      syncTerminalInput(view);
      setConnection('attached');
      fitTerminal(view);
      if (mode === 'terminal' && !dialog.open && (document.activeElement === launchFocus || document.activeElement === document.body)) terminal.focus();
    } else if (message.type === 'status' && message.status === 'closed') {
      view.attached = false;
      syncTerminalInput(view);
      setConnection('closed');
    }
  });
  ws.addEventListener('error', () => {
    if (attachment !== view || view.error) return;
    view.error = '无法连接本地终端服务。';
    setConnection('error', view.error);
  });
  ws.addEventListener('close', () => {
    if (attachment !== view) return;
    view.attached = false;
    syncTerminalInput(view);
    if (!view.error) setConnection('closed');
    void refreshSessions();
  });
}

function renderMode() {
  const chatting = mode === 'chat';
  const routing = mode === 'route';
  if (attachment) syncTerminalInput(attachment);
  const terminalPanel = byId('terminal-panel');
  terminalPanel.inert = chatting;
  terminalPanel.hidden = chatting;
  byId('terminal-actions').hidden = chatting;
  byId('terminal-readonly').hidden = !routing;
  byId('terminal-keys').hidden = routing;
  chatPanel.inert = !chatting;
  chatPanel.hidden = !chatting;
  routePanel.inert = !routing;
  routePanel.hidden = !routing;
  if (mode !== 'terminal') terminalPasteHint.hidden = true;
  renderDraftActions();
  for (const [name, tab] of modes) {
    tab.setAttribute('aria-selected', String(mode === name));
    tab.tabIndex = mode === name ? 0 : -1;
  }
}

function switchMode(next, moveFocus = true) {
  if (!selected) return;
  const unavailable = next === 'chat' && !selected.chat;
  chatNotice.hidden = !unavailable;
  if (unavailable) return;
  if (next === mode) {
    if (moveFocus && mode === 'route') routeInput.focus();
    return;
  }
  ++viewRevision;
  mode = next;
  cancelSwitchMotion();
  renderMode();
  if (mode === 'chat') {
    startChat();
    if (moveFocus) chatInput.focus();
    return;
  }
  stopChat();
  if (attachment) {
    fitTerminal(attachment);
    if (moveFocus && mode === 'terminal' && attachment.attached) attachment.terminal.focus();
  } else {
    attachTerminal(selected);
  }
  if (moveFocus && mode === 'route') routeInput.focus({ preventScroll: true });
}

function renderRouter(router) {
  const configured = router?.configured === true;
  routeModel.dataset.configured = String(configured);
  routeModel.textContent = configured ? (router.model || '路由模型') + ' · 已配置' : '路由模型未配置 · 手动选择';
}

function showRouteFeedback(text, tone = '', target = null, reason = '') {
  const feedback = byId('route-feedback');
  feedback.dataset.tone = tone;
  feedback.textContent = text;
  feedback.hidden = !text;
  routeTargetResult = target;
  routeTarget.hidden = !target;
  routeReason.querySelector('p').textContent = reason;
  routeReason.open = false;
  routeReason.hidden = !reason;
}

function routeSessionTitle(session) {
  return sessions.some(other => other.id !== session.id && other.title === session.title)
    ? session.title + '（' + session.id + '）'
    : session.title;
}

function renderRouteControls() {
  routeSend.disabled = routeBusy || routeComposing || !routeInput.value.trim();
  for (const button of routeChoices.querySelectorAll('button')) button.disabled = routeBusy;
}

function clearRouteChoices() {
  routePlan = null;
  routeChoices.replaceChildren();
  routeChoices.hidden = true;
}

function showRouteChoices(plan, text) {
  routePlan = { plan, text };
  for (const candidate of plan.candidates || []) {
    const button = element('button', 'button subtle', routeSessionTitle(candidate) + ' · ' + toolLabel(candidate.harness));
    button.type = 'button';
    button.addEventListener('click', () => void chooseRoute({ sessionId: candidate.id }));
    routeChoices.append(button);
  }
  const create = element('button', 'button subtle', '新建会话');
  create.type = 'button';
  create.addEventListener('click', () => void chooseRoute({
    create: true,
    ...(routeHarness.value && { harness: routeHarness.value }),
  }));
  routeChoices.append(create);
  routeChoices.hidden = false;
  const label = plan.mode === 'model' ? '请选择目标会话' : '手动选择会话';
  showRouteFeedback(label, 'notice', null, plan.reason);
}

async function routeRequest(endpoint, body) {
  return request('/api/route/' + endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  }, 28000);
}

function saveRouteOriginal(text, status, session = null) {
  routeOriginal.textContent = text;
  byId('route-copy-status').textContent = status;
  routeDraftSession = session;
  renderDraftActions();
  routeHandoff.hidden = false;
}

function pasteTarget() {
  const view = attachment;
  if (!routeDraftSession || selected?.id !== routeDraftSession.id || view?.sessionId !== selected.id) return null;
  if (!['idle', 'ready', 'done'].includes(selected.state)) return null;
  if (!view.attached || view.ws.readyState !== WebSocket.OPEN || !view.terminal.modes.bracketedPasteMode) return null;
  // Control sequences can end a bracketed paste early. Keep these drafts available for manual handling.
  if (/[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/.test(routeOriginal.textContent)) return null;
  return view;
}

function renderDraftActions() {
  const canFill = mode === 'route' && Boolean(pasteTarget());
  routeFill.toggleAttribute('hidden', !canFill);
  routeTakeover.toggleAttribute('hidden', !routeDraftSession || canFill);
}

function describeRouteResult(result, place) {
  const name = routeSessionTitle(result.session);
  const delivery = result.delivery === 'sent' ? '原文已发送' : (result.message || '原文待提交');
  return place + name + ' · ' + delivery;
}

function openRouteTarget(session, options) {
  const row = findSessionRow(session.id);
  const folder = row?.closest('details');
  if (folder) folder.open = true;
  openSession(session, row, options);
}

async function dispatchRoute(plan, text, revision, selection = {}) {
  showRouteFeedback('正在投递…');
  try {
    const result = await routeRequest('dispatch', { routeId: plan.routeId, ...selection });
    const { session, delivery } = result;
    if (!session?.id || !['sent', 'draft'].includes(delivery)) throw new Error('服务未确认投递结果。');
    ++listRequest;
    const existing = sessions.some(item => item.id === session.id);
    sessions = existing ? sessions.map(item => item.id === session.id ? session : item) : [session, ...sessions];
    if (routeInput.value === text) routeInput.value = '';
    const alreadyActive = selected?.id === session.id;
    const canNavigate = mode === 'route' && revision === viewRevision && !dialog.open;
    const place = alreadyActive ? '留在当前会话 ' :
      canNavigate ? (selected ? '已切换到 ' : '已打开 ') : '已归线到 ';
    const tone = delivery === 'draft' ? 'notice' : 'ok';
    const target = !alreadyActive && !canNavigate ? { plan, result, tone } : null;
    showRouteFeedback(describeRouteResult(result, place), tone, target, plan.reason);
    if (delivery === 'draft') {
      saveRouteOriginal(text, '待提交到 ' + routeSessionTitle(session), session);
    }
    renderSessions();
    if (!alreadyActive && canNavigate) {
      openRouteTarget(session, { animate: plan.mode === 'model' && plan.action !== 'clarify' });
    } else {
      if (alreadyActive) {
        selected = session;
        renderSessionHeader();
      }
    }
    void refreshSessions();
  } catch (error) {
    if (routeInput.value !== text) saveRouteOriginal(text, '本次投递的原文');
    showRouteFeedback('投递未确认。请先查看目标会话，再决定是否重新发送。' +
      (error.message ? ' · ' + error.message : ''), 'error');
  }
}

async function planRoute() {
  const text = routeInput.value;
  if (mode !== 'route' || routeBusy || routeComposing || !text.trim()) return;
  const revision = viewRevision;
  routeBusy = true;
  clearRouteChoices();
  renderRouteControls();
  routeInput.focus({ preventScroll: true });
  showRouteFeedback(routeModel.dataset.configured === 'true' ? '正在判断消息去向…' : '正在读取可用的会话…');
  const body = { text };
  if (selected) body.currentSessionId = selected.id;
  if (routeHarness.value) body.defaultHarness = routeHarness.value;
  try {
    const plan = await routeRequest('plan', body);
    if (!plan.routeId) throw new Error('服务未返回可用的路由计划。');
    if (plan.mode === 'model' && ['continue', 'create'].includes(plan.action)) {
      await dispatchRoute(plan, text, revision);
    } else if (routeInput.value === text) {
      showRouteChoices(plan, text);
    } else {
      showRouteFeedback('草稿已更新。再次发送时会按新内容判断去向。', 'notice');
    }
  } catch (error) {
    if (routeInput.value !== text) saveRouteOriginal(text, '本次归线的原文');
    showRouteFeedback('无法取得路由计划 · ' + error.message, 'error');
  } finally {
    routeBusy = false;
    renderRouteControls();
  }
}

async function chooseRoute(selection) {
  if (mode !== 'route' || routeBusy || !routePlan) return;
  const { plan, text } = routePlan;
  routeBusy = true;
  clearRouteChoices();
  renderRouteControls();
  routeInput.focus({ preventScroll: true });
  try {
    await dispatchRoute(plan, text, viewRevision, selection);
  } finally {
    routeBusy = false;
    renderRouteControls();
  }
}

function startChat() {
  let state = chatStates.get(selected.id);
  if (!state) {
    state = { draft: '', snapshot: null, sending: false, sendError: '' };
    chatStates.set(selected.id, state);
  }
  const view = {
    path: '/api/sessions/' + encodeURIComponent(selected.id) + '/chat',
    author: toolLabel(selected.harness),
    state,
    verified: false,
    readError: '',
    read: null,
    timer: null,
    messages: new Map(),
  };
  activeChat = view;
  chatInput.value = state.draft;
  chatHistory.replaceChildren();
  renderChat(view);
  void readChat(view);
}

function stopChatRead(view) {
  clearTimeout(view.timer);
  view.read?.abort();
  view.read = null;
}

function stopChat() {
  const view = activeChat;
  activeChat = null;
  composing = false;
  if (view) stopChatRead(view);
}

async function readChat(view) {
  if (activeChat !== view || view.read || view.state.sending) return;
  const read = new AbortController();
  view.read = read;
  try {
    const snapshot = await request(view.path, { signal: read.signal });
    if (activeChat !== view || view.read !== read) return;
    view.state.snapshot = snapshot;
    view.verified = true;
    view.readError = '';
  } catch (error) {
    if (activeChat !== view || view.read !== read) return;
    view.verified = false;
    view.readError = error.message;
  } finally {
    if (activeChat === view && view.read === read) {
      view.read = null;
      renderChat(view);
      view.timer = setTimeout(() => void readChat(view), 1500);
    }
  }
}

function renderChat(view) {
  const records = view.state.snapshot?.messages ?? [];
  const pinned = chatScroll.scrollHeight - chatScroll.scrollTop - chatScroll.clientHeight < 45;
  const current = new Map();
  for (const [index, message] of records.entries()) {
    let row = view.messages.get(message.id);
    if (!row) {
      row = element('article', 'chat-message ' + message.role);
      row.append(element('span', 'chat-message-author', message.role === 'user' ? '你' : view.author));
      row.append(element('p'));
    }
    const text = row.lastElementChild;
    if (text.textContent !== message.text) text.textContent = message.text;
    if (chatHistory.children[index] !== row) chatHistory.insertBefore(row, chatHistory.children[index] || null);
    current.set(message.id, row);
  }
  for (const [id, row] of view.messages) {
    if (!current.has(id)) row.remove();
  }
  view.messages = current;
  byId('chat-empty').hidden = records.length > 0 || !view.verified;
  if (pinned) chatScroll.scrollTop = chatScroll.scrollHeight;
  renderChatControls(view);
}

function canSendChat(view) {
  const { state } = view;
  return view === activeChat && mode === 'chat' && view.verified && !state.sending && !composing
    && state.snapshot?.status === 'ready' && Boolean(state.snapshot.threadId) && Boolean(state.draft.trim());
}

function renderChatControls(view) {
  const { state } = view;
  const status = byId('chat-state');
  const snapshot = view.verified ? state.snapshot : null;
  const phase = state.sending ? 'busy' : view.readError ? 'unavailable' : snapshot?.status || 'starting';
  const label = state.sending ? '正在提交消息'
    : !view.verified && !view.readError ? '读取聊天状态'
    : chatLabels[phase] || chatLabels.unavailable;
  const detail = state.sending ? '' : view.readError || snapshot?.message;
  const text = detail && detail !== label ? label + ' · ' + detail : label;
  status.dataset.state = phase;
  if (status.textContent !== text) status.textContent = text;
  const error = byId('chat-error');
  if (error.textContent !== state.sendError) error.textContent = state.sendError;
  error.hidden = !state.sendError;
  chatSend.disabled = !canSendChat(view);
}

async function sendChat(view) {
  if (!canSendChat(view)) return;
  const { state } = view;
  const text = state.draft;
  const threadId = state.snapshot.threadId;
  state.sending = true;
  state.sendError = '';
  stopChatRead(view);
  renderChatControls(view);
  try {
    const { accepted } = await request(view.path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ threadId, text }),
    });
    if (!accepted) throw new Error('服务未确认发送结果。请查看聊天记录后再决定是否重发。');
    if (state.draft === text) {
      state.draft = '';
      if (activeChat?.state === state) chatInput.value = '';
    }
    state.snapshot = { ...state.snapshot, status: 'busy', message: '' };
  } catch (error) {
    state.sendError = error.name === 'TimeoutError' || error instanceof TypeError
      ? '发送结果未确认。草稿已保留，请先查看聊天记录。'
      : error.message;
  } finally {
    state.sending = false;
    if (activeChat?.state === state) {
      activeChat.verified = false;
      renderChatControls(activeChat);
      void readChat(activeChat);
    }
  }
}

function setWorkingDirectory(path) {
  workingDirectory = path;
  const display = byId('cwd-display');
  display.textContent = path || '当前工作目录';
  display.title = path;
}

function showDirectoryStatus(text, error = false) {
  const status = byId('directory-status');
  status.textContent = text;
  status.hidden = !text;
  status.dataset.tone = error ? 'error' : '';
}

function renderDirectoryControls() {
  const loading = Boolean(directoryRequest);
  directoryList.inert = loading;
  directoryList.setAttribute('aria-busy', String(loading));
  directoryUp.disabled = loading || !directoryView?.parent;
  directoryHome.disabled = loading || !directoryView?.home || directoryView.home === directoryView.path;
  directoryHidden.disabled = loading;
  directoryConfirm.disabled = loading || !directoryView;
}

async function browseDirectory(path) {
  const focusList = directoryList.contains(document.activeElement);
  directoryRequest?.abort();
  const controller = new AbortController();
  directoryRequest = controller;
  renderDirectoryControls();
  showDirectoryStatus('正在读取文件夹…');
  try {
    const view = await request('/api/directories', {
      method: 'POST',
      signal: controller.signal,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...(path && { path }), showHidden: directoryHidden.checked }),
    });
    if (directoryRequest !== controller || !directoryDialog.open) return;
    directoryView = view;
    const location = byId('directory-location');
    location.textContent = view.path;
    location.title = view.path;
    const rows = view.entries.map(entry => {
      const row = element('li');
      const button = element('button', 'directory-row');
      const icon = element('span', 'directory-icon');
      icon.setAttribute('aria-hidden', 'true');
      button.type = 'button';
      button.title = entry.name;
      button.append(icon, element('span', 'directory-name', entry.name));
      button.addEventListener('click', () => void browseDirectory(entry.path));
      row.append(button);
      return row;
    });
    directoryList.replaceChildren(...rows);
    directoryList.scrollTop = 0;
    showDirectoryStatus(rows.length ? '' : '没有可显示的子文件夹');
  } catch (error) {
    if (directoryRequest === controller && directoryDialog.open) showDirectoryStatus(error.message, true);
  } finally {
    if (directoryRequest === controller) {
      directoryRequest = null;
      renderDirectoryControls();
      if (focusList && directoryDialog.open) {
        (directoryList.querySelector('button') || directoryConfirm).focus();
      }
    }
  }
}

chooseDirectory.addEventListener('click', () => {
  directoryView = null;
  directoryList.replaceChildren();
  const location = byId('directory-location');
  location.textContent = workingDirectory;
  location.title = workingDirectory;
  directoryDialog.showModal();
  void browseDirectory(workingDirectory);
});
directoryUp.addEventListener('click', () => void browseDirectory(directoryView?.parent));
directoryHome.addEventListener('click', () => void browseDirectory(directoryView?.home));
directoryHidden.addEventListener('change', () => void browseDirectory(directoryView?.path || workingDirectory));
byId('directory-cancel').addEventListener('click', () => directoryDialog.close());
directoryConfirm.addEventListener('click', () => {
  if (!directoryView || directoryRequest) return;
  setWorkingDirectory(directoryView.path);
  directoryDialog.close();
});
directoryDialog.addEventListener('close', () => {
  directoryRequest?.abort();
  directoryRequest = null;
});

function showCreate(harness) {
  if (dialog.open) return;
  form.reset();
  const option = tools.get(harness) ?? [...tools.values()].find(item => item.available);
  if (option?.available) harnessPicker.value = option.id;
  setWorkingDirectory(selected?.cwd || defaultCwd);
  byId('create-error').hidden = true;
  dialog.showModal();
  ++viewRevision;
  harnessPicker.focus();
}

form.addEventListener('submit', async event => {
  event.preventDefault();
  if (creating || directoryDialog.open) return;
  creating = true;
  byId('launch').disabled = true;
  byId('launch').textContent = '启动中…';
  byId('cancel').disabled = true;
  chooseDirectory.disabled = true;
  byId('create-error').hidden = true;
  const fields = new FormData(form);
  const body = { harness: fields.get('harness') };
  const title = String(fields.get('title')).trim();
  if (title) body.title = title;
  if (workingDirectory) body.cwd = workingDirectory;
  try {
    const { session } = await request('/api/sessions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    ++listRequest;
    sessions = [session, ...sessions.filter(item => item.id !== session.id)];
    dialog.close();
    openSession(session);
    void refreshSessions();
  } catch (error) {
    byId('create-error').textContent = error.message;
    byId('create-error').hidden = false;
  } finally {
    creating = false;
    byId('launch').disabled = false;
    byId('launch').textContent = '启动终端';
    byId('cancel').disabled = false;
    chooseDirectory.disabled = false;
  }
});

dialog.addEventListener('cancel', event => {
  if (creating) event.preventDefault();
});
for (const [name, tab] of modes) tab.addEventListener('click', () => switchMode(name));
byId('mode-tabs').addEventListener('keydown', event => {
  if (!selected || !['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
  const order = [...modes.keys()];
  const current = order.findIndex(name => modes.get(name) === event.target);
  if (current < 0) return;
  event.preventDefault();
  const step = event.key === 'ArrowRight' ? 1 : -1;
  const next = event.key === 'Home' ? order[0]
    : event.key === 'End' ? order.at(-1)
    : order[(current + step + order.length) % order.length];
  switchMode(next, false);
  modes.get(next).focus();
});
routeInput.addEventListener('input', () => {
  if (routePlan && routePlan.text !== routeInput.value) {
    clearRouteChoices();
    showRouteFeedback('草稿已更新。再次发送时会按新内容判断去向。', 'notice');
  }
  renderRouteControls();
});
routeInput.addEventListener('compositionstart', () => {
  routeComposing = true;
  renderRouteControls();
});
routeInput.addEventListener('compositionend', () => {
  routeComposing = false;
  renderRouteControls();
});
routeInput.addEventListener('keydown', event => {
  if (event.key !== 'Enter' || event.shiftKey || event.isComposing || routeComposing || event.keyCode === 229) return;
  event.preventDefault();
  routeForm.requestSubmit();
});
routeForm.addEventListener('submit', event => {
  event.preventDefault();
  void planRoute();
});
routeTarget.addEventListener('click', () => {
  if (!routeTargetResult) return;
  const { plan, result, tone } = routeTargetResult;
  const session = sessions.find(item => item.id === result.session.id) ?? result.session;
  const place = selected?.id === session.id ? '留在当前会话 ' : selected ? '已切换到 ' : '已打开 ';
  showRouteFeedback(describeRouteResult(result, place), tone, null, plan.reason);
  if (selected?.id !== session.id) openRouteTarget(session);
});
byId('route-copy').addEventListener('click', async () => {
  const text = routeOriginal.textContent;
  try {
    await navigator.clipboard.writeText(text);
    if (routeOriginal.textContent === text) byId('route-copy-status').textContent = '原文已复制';
  } catch {
    if (routeOriginal.textContent === text) byId('route-copy-status').textContent = '无法自动复制，可选中下方原文复制。';
  }
});
routeTakeover.addEventListener('click', () => {
  if (!routeDraftSession) return;
  const session = sessions.find(item => item.id === routeDraftSession.id) ?? routeDraftSession;
  if (session.state === 'finished') {
    byId('route-copy-status').textContent = '目标会话已退出，仍可复制原文。';
    return;
  }
  if (selected?.id !== session.id) openSession(session);
  switchMode('terminal');
});
routeFill.addEventListener('click', () => {
  const view = pasteTarget();
  if (mode !== 'route' || !view) return;
  switchMode('terminal');
  if (pasteTarget() !== view) return;
  view.terminal.paste(routeOriginal.textContent);
  terminalPasteHint.hidden = false;
  routeDraftSession = null;
  byId('route-copy-status').textContent = '原文已填入终端';
  showRouteFeedback('已填入终端 · 确认后按回车发送', 'ok');
  renderDraftActions();
});
chatInput.addEventListener('input', () => {
  if (!activeChat) return;
  activeChat.state.draft = chatInput.value;
  renderChatControls(activeChat);
});
chatInput.addEventListener('compositionstart', () => {
  composing = true;
  if (activeChat) renderChatControls(activeChat);
});
chatInput.addEventListener('compositionend', () => {
  composing = false;
  if (activeChat) renderChatControls(activeChat);
});
chatInput.addEventListener('keydown', event => {
  if (event.key !== 'Enter' || event.shiftKey || event.isComposing || composing || event.keyCode === 229) return;
  event.preventDefault();
  chatForm.requestSubmit();
});
chatForm.addEventListener('submit', event => {
  event.preventDefault();
  if (activeChat) void sendChat(activeChat);
});
byId('cancel').addEventListener('click', () => dialog.close());
byId('reconnect').addEventListener('click', () => {
  if (selected) openSession(selected);
});
byId('refresh').addEventListener('click', () => void refreshSessions({ interactive: true }));
byId('new-session').addEventListener('click', () => showCreate());
window.addEventListener('pagehide', () => {
  stopChat();
  stopTerminal();
});
window.addEventListener('pageshow', event => {
  if (!event.persisted || !selected || attachment) return;
  setConnection('closed');
  if (mode === 'chat') startChat();
});
void refreshSessions();
setInterval(() => {
  if (!document.hidden && !creating && !pendingReads) void refreshSessions();
}, 7500);
