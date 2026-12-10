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
const surface = byId('terminal-surface');
const terminalFrame = byId('terminal-frame');
const terminalTab = byId('terminal-tab');
const chatTab = byId('chat-tab');
const chatPanel = byId('chat-panel');
const chatForm = byId('chat-form');
const chatInput = byId('chat-draft');
const chatSend = byId('send-chat');
const chatHistory = byId('chat-history');
const chatScroll = byId('chat-scroll');
const engineIndicator = document.querySelector('.engine');
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
const chatStates = new Map();
const chatLabels = {
  ready: '可以发送',
  starting: '正在启动聊天',
  busy: '正在回复',
  approval: '等待终端确认',
  unavailable: '聊天暂不可用',
};

let sessions = [];
let selected = null;
let attachment = null;
let mode = 'terminal';
let activeChat = null;
let composing = false;
let switchMotion = null;
let defaultCwd = '';
let listRequest = 0;
let pendingReads = 0;
let listFingerprint = '';
let creating = false;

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

async function request(path, init) {
  const timeout = AbortSignal.timeout(12000);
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
  byId('new-session').disabled = !first;
  byId('empty-message').textContent = first ? '选择常用工具，开启一个原生会话。' : '当前没有可用工具。';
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

function renderSessions(force = false) {
  const fingerprint = JSON.stringify([selected?.id, sessions, [...tools.values()].map(item => [item.id, item.label])]);
  if (!force && fingerprint === listFingerprint) return;
  listFingerprint = fingerprint;
  byId('session-count').textContent = sessions.length;
  byId('session-count').hidden = false;
  const sessionGroups = new Map();
  for (const session of sessions) {
    const group = sessionGroups.get(session.harness) ?? [];
    group.push(session);
    sessionGroups.set(session.harness, group);
  }
  const sections = [...sessionGroups].map(([id, group]) => {
    const section = element('section', 'session-group');
    section.append(element('h3', 'group-heading', toolLabel(id)));
    for (const session of group) {
      const [state, tone] = stateLabel(session);
      const button = element('button', 'session-row');
      button.type = 'button';
      button.title = session.title;
      button.dataset.sessionId = session.id;
      button.setAttribute('aria-current', String(selected?.id === session.id));
      const copy = element('span', 'row-copy');
      copy.append(element('span', 'row-title', session.title), element('span', 'row-state', state));
      const status = element('span', 'status-dot');
      status.dataset.tone = tone;
      status.setAttribute('aria-hidden', 'true');
      button.append(toolSymbol(session.harness), copy, status);
      button.addEventListener('click', () => {
        if (selected?.id !== session.id) openTerminal(session, selected ? button : null);
        else if (mode === 'chat') chatInput.focus();
        else if (attachment?.attached) attachment.terminal.focus();
      });
      section.append(button);
    }
    return section;
  });
  const focused = list.contains(document.activeElement) ? document.activeElement.dataset.sessionId : null;
  list.replaceChildren(...(sections.length ? sections : [element('p', 'rail-message', '还没有会话')]));
  if (focused) {
    [...list.querySelectorAll('[data-session-id]')].find(button => button.dataset.sessionId === focused)?.focus({ preventScroll: true });
  }
}

async function refreshSessions({ interactive = false } = {}) {
  const requestId = ++listRequest;
  ++pendingReads;
  if (interactive) byId('refresh').disabled = true;
  try {
    const data = await request('/api/sessions');
    if (requestId !== listRequest) return;
    sessions = data.sessions;
    const changed = JSON.stringify([...tools.values()]) !== JSON.stringify(data.harnesses) || defaultCwd !== data.defaultCwd;
    defaultCwd = data.defaultCwd ?? '';
    if (changed) renderToolOptions(data.harnesses);
    engineIndicator.dataset.ready = 'true';
    byId('list-error').hidden = true;
    if (selected) {
      selected = sessions.find(item => item.id === selected.id) ?? selected;
      renderSessionHeader();
      if (mode === 'chat' && !selected.chat) switchMode('terminal', false);
    }
    renderSessions();
  } catch (error) {
    if (requestId !== listRequest) return;
    engineIndicator.dataset.ready = 'false';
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
  chatTab.disabled = !selected.chat;
  chatTab.title = selected.chat ? '' : '此会话仅支持原生终端';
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
  if (mode !== 'terminal' || attachment !== view) return;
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

function openTerminal(session, source) {
  stopChat();
  stopTerminal();
  mode = 'terminal';
  const motion = source && !reducedMotion.matches && typeof source.animate === 'function' ? captureFlight(source) : null;
  selected = session;
  renderSessions();
  renderSessionHeader();
  renderMode();
  byId('empty').hidden = true;
  byId('active-workspace').hidden = false;
  byId('terminal-size').textContent = '';
  if (motion) playSwitchMotion(motion);
  attachTerminal(session);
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
  const view = { terminal, fit, ws, cols, rows, attached: false, error: '', resizeFrame: 0, resize: null };
  const launchFocus = document.activeElement;
  attachment = view;

  terminal.onData(data => input(view, encoder.encode(data)));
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
      terminal.write(data, () => control(view, { type: 'credit', bytes: data.length }));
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
      terminal.options.disableStdin = true;
      setConnection('error', view.error);
    } else if (message.type === 'status' && message.status === 'attached') {
      view.attached = true;
      terminal.options.disableStdin = mode !== 'terminal';
      setConnection('attached');
      fitTerminal(view);
      if (mode === 'terminal' && !dialog.open && (document.activeElement === launchFocus || document.activeElement === document.body)) terminal.focus();
    } else if (message.type === 'status' && message.status === 'closed') {
      view.attached = false;
      terminal.options.disableStdin = true;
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
    terminal.options.disableStdin = true;
    if (!view.error) setConnection('closed');
    void refreshSessions();
  });
}

function renderMode() {
  const chatting = mode === 'chat';
  if (attachment) {
    attachment.terminal.options.disableStdin = chatting || !attachment.attached;
    if (chatting) attachment.terminal.textarea?.blur();
  }
  const terminalPanel = byId('terminal-panel');
  terminalPanel.inert = chatting;
  terminalPanel.hidden = chatting;
  byId('terminal-actions').hidden = chatting;
  chatPanel.inert = !chatting;
  chatPanel.hidden = !chatting;
  terminalTab.setAttribute('aria-selected', String(!chatting));
  terminalTab.tabIndex = chatting ? -1 : 0;
  chatTab.setAttribute('aria-selected', String(chatting));
  chatTab.tabIndex = chatting ? 0 : -1;
}

function switchMode(next, moveFocus = true) {
  if (!selected || next === mode || (next === 'chat' && !selected.chat)) return;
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
    if (moveFocus && attachment.attached) attachment.terminal.focus();
  } else {
    attachTerminal(selected);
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

function showCreate(harness) {
  if (dialog.open) return;
  form.reset();
  const option = tools.get(harness) ?? [...tools.values()].find(item => item.available);
  if (option?.available) harnessPicker.value = option.id;
  byId('cwd').placeholder = defaultCwd || '使用当前工作目录';
  byId('create-error').hidden = true;
  dialog.showModal();
  harnessPicker.focus();
}

form.addEventListener('submit', async event => {
  event.preventDefault();
  if (creating) return;
  creating = true;
  byId('launch').disabled = true;
  byId('launch').textContent = '启动中…';
  byId('cancel').disabled = true;
  byId('create-error').hidden = true;
  const fields = new FormData(form);
  const body = { harness: fields.get('harness') };
  const title = String(fields.get('title')).trim();
  const cwd = String(fields.get('cwd')).trim();
  if (title) body.title = title;
  if (cwd) body.cwd = cwd;
  try {
    const { session } = await request('/api/sessions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    ++listRequest;
    sessions = [session, ...sessions.filter(item => item.id !== session.id)];
    dialog.close();
    openTerminal(session);
    void refreshSessions();
  } catch (error) {
    byId('create-error').textContent = error.message;
    byId('create-error').hidden = false;
  } finally {
    creating = false;
    byId('launch').disabled = false;
    byId('launch').textContent = '启动终端';
    byId('cancel').disabled = false;
  }
});

dialog.addEventListener('cancel', event => {
  if (creating) event.preventDefault();
});
terminalTab.addEventListener('click', () => switchMode('terminal'));
chatTab.addEventListener('click', () => switchMode('chat'));
byId('mode-tabs').addEventListener('keydown', event => {
  if (!selected?.chat || !['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
  event.preventDefault();
  const next = event.key === 'Home' ? 'terminal'
    : event.key === 'End' ? 'chat'
    : mode === 'chat' ? 'terminal' : 'chat';
  switchMode(next, false);
  (next === 'chat' ? chatTab : terminalTab).focus();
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
  if (selected) openTerminal(selected);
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
