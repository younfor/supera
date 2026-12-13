import { ui, original, translateLabel } from '../i18n.mjs';
import { bindPopover, icon, popoverOpen } from '../controls.mjs';
import { mountChildTerminal } from './child-terminal.mjs';

const stateLabels = { working: '运行中', blocked: '等待输入', completed: '已结束', idle: '空闲', exited: '已退出' };
const key = t => t.id + '-' + t.created;
const byId = id => document.getElementById(id);
const target = (session, task) => ({ child: task.id, created: task.created, revision: session.revision || '' });
const parentKey = session => session.id + '/' + (session.createdAt || '') + '/' + (session.revision || '');

// Queue identities, never captured task objects. A short-lived task may have
// exited, been archived or changed parents before the panel is ready for it.
export function childQueue() {
  let parent;
  const waiting = new Set();
  return {
    clear() { waiting.clear(); },
    add(session, tasks) {
      if (parent !== parentKey(session)) waiting.clear();
      parent = parentKey(session);
      for (const task of tasks) waiting.add(key(task));
    },
    take(session) {
      if (!session || session.archived || parent !== parentKey(session)) {
        waiting.clear();
        return;
      }
      const live = session.subtasks?.filter(t => !t.archived && !t.finished && waiting.has(key(t))) || [];
      const next = live.find(t => t.state === 'blocked') || live.find(t => t.state === 'working') || live[0];
      waiting.clear();
      for (const task of live) if (task !== next) waiting.add(key(task));
      return next;
    },
  };
}

function el(tag, cls, text) {
  const node = document.createElement(tag);
  node.className = cls;
  if (tag === 'button') node.type = 'button';
  if (text) node.textContent = text;
  return node;
}

function button(label, cls, click) {
  const node = ui(el('button', cls), label);
  node.addEventListener('click', click);
  return node;
}

function displayAnswer(text) {
  // Preserve the original copy target even when we indent a standalone JSON
  // result. Avoid changing order, number precision or escaped string values.
  const value = text.trim();
  if (value.length < 48 || value.length > 32000 || !/^[{[]/.test(value) || /[\r\n]/.test(value)) return text;
  try {
    const object = JSON.parse(value);
    if (JSON.stringify(object) !== value) return text;
    const pretty = JSON.stringify(object, null, 2);
    if (pretty.length <= 64000) return '```json\n' + pretty + '\n```';
  } catch { /* Plain text starting with a bracket. */ }
  return text;
}

function conversation(host, turn) {
  const row = el('article', 'hub-turn');
  for (const prompt of turn.messages.filter(m => m.role === 'user')) {
    const bubble = el('div', 'chat-message user');
    bubble.append(host.chatMessageBody(prompt.text, true));
    row.append(bubble);
  }
  if (turn.steps?.length) row.append(host.activityView.history(turn.steps, '执行过程'));
  for (const answer of turn.messages.filter(m => m.role === 'assistant')) {
    const body = host.chatMessageBody(displayAnswer(answer.text), false);
    body.classList.add('hub-answer');
    body.dataset.source = answer.text;
    row.append(body, host.messageActions(body));
  }
  return row;
}

// Settings changes and inventory updates rebuild the rail. Restore a keyboard
// user's exact control, or the disclosure if the task just moved out of view.
function restoreChildFocus(id, toggle, fold) {
  const old = document.activeElement;
  if (old?.closest('[data-child-owner]')?.dataset.childOwner !== id) return;
  const child = old.closest('.session-entry')?.querySelector('.child-row')?.dataset.child;
  const section = old.closest('.child-archive')?.dataset.section;
  queueMicrotask(() => {
    if (!toggle.isConnected || old.isConnected || document.activeElement !== document.body) return;
    const row = child && [...fold.querySelectorAll('.child-row')].find(node => node.dataset.child === child);
    const action = old.matches('.session-rename') ? '.session-rename' : old.matches('.session-archive') ? '.session-archive' : '';
    const target = row && (action ? row.parentNode.querySelector(action) : row);
    const summary = section && [...fold.querySelectorAll('.child-archive')].find(node => node.dataset.section === section);
    const next = !fold.hidden && target && !target.disabled ? target : !fold.hidden && summary ? summary.querySelector('summary') : toggle;
    next?.focus({ preventScroll: true });
  });
}

export function activate({ host, invoke, signal, register, organize }) {
  const side = byId('hub-side');
  const pane = el('section', 'child-pane');
  pane.id = 'subtasks';
  pane.hidden = true;
  const back = button('', 'child-back', () => host.close());
  back.append(icon('down'));
  ui(back, '返回父会话', 'title');
  ui(back, original(back, 'title'), 'aria-label');
  const chat = button('对话', 'child-chat', () => { if (mode !== 'chat') display('chat'); });
  const terminal = button('终端', 'child-terminal', () => { if (mode !== 'terminal') display('terminal'); });
  for (const node of [back, chat, terminal]) {
    node.hidden = true;
    node.setAttribute('aria-controls', pane.id);
    byId('hub-side-close').before(node);
  }
  const titlebar = el('div', 'child-titlebar');
  const picker = el('button', 'choice-trigger child-picker');
  const menu = el('div', 'choice-menu');
  const state = el('span', 'child-state');
  const status = el('div', 'child-note');
  status.setAttribute('role', 'status');
  status.hidden = true;
  const thread = el('div', 'child-thread');
  thread.tabIndex = 0;
  const screen = el('div', 'child-screen');
  screen.hidden = true;
  titlebar.append(picker, menu, state);
  pane.append(titlebar, status, thread, screen);
  side.append(pane);
  const expanded = new Map();
  const sections = new Set();
  const pending = childQueue();
  let previous, selected, owner, read, timer, autoTimer, settle, untouched, dispose, data, mode, stamp;
  let sessions = [];

  function stop() {
    clearTimeout(timer);
    read?.abort();
    read = null;
    dispose?.();
    dispose = null;
  }
  function stay() {
    untouched = false;
    pending.clear();
    clearTimeout(autoTimer);
    clearTimeout(settle);
  }
  for (const event of ['pointerdown', 'focusin', 'wheel']) side.addEventListener(event, stay, { signal, passive: true });

  function hide() {
    stay();
    stop();
    if (popoverOpen(menu)) menu.hidePopover();
    selected = owner = data = stamp = null;
    menu.replaceChildren();
    thread.replaceChildren();
    picker.replaceChildren();
    status.hidden = screen.hidden = pane.hidden = back.hidden = terminal.hidden = chat.hidden = true;
    delete side.dataset.childOpen;
    highlight();
  }
  function highlight() {
    for (const row of document.querySelectorAll('.child-row')) {
      row.setAttribute('aria-current', String(Boolean(selected) && row.dataset.child === key(selected)));
    }
  }
  function heading() {
    ui(back, '返回「' + owner.title + '」', 'title');
    ui(state, selected.archived ? '已归档' : stateLabels[selected.state]);
    state.dataset.state = selected.state;
    picker.title = owner.title + ' › ' + selected.title;
    picker.replaceChildren(icon(selected.tool || 'shell'), el('span', '', selected.title), icon('down'));
  }

  menu.popover = 'auto';
  menu.setAttribute('role', 'menu');
  ui(menu, '同一会话的子任务', 'aria-label');
  picker.popoverTargetElement = menu;
  picker.setAttribute('aria-haspopup', 'menu');
  bindPopover(picker, menu, 'target', () => {
    menu.replaceChildren(el('div', 'choice-label', owner.title));
    const plan = organize?.(owner.subtasks);
    for (const task of (plan?.ordered || owner.subtasks).filter(t => !t.archived || key(t) === key(selected))) {
      const option = button('', 'choice-row', () => {
        menu.hidePopover();
        if (key(task) !== key(selected)) open(owner, task);
      });
      option.append(icon(task.tool || 'shell'), el('span', 'row-title', task.title));
      if (plan) {
        const status = ui(el('small', 'child-menu-status'), task.archived ? '已归档' : stateLabels[plan.phase(task)]);
        status.dataset.state = plan.phase(task);
        option.append(status);
      }
      option.setAttribute('role', 'menuitemradio');
      option.setAttribute('aria-checked', String(key(task) === key(selected)));
      if (key(task) === key(selected)) option.append(icon('check'));
      menu.append(option);
    }
  }, signal);

  function retry(label) {
    status.replaceChildren(ui(el('span', ''), label), button('重试', 'button subtle', () => display(mode)));
    status.hidden = false;
  }

  function showScreen() {
    if (dispose || signal.aborted || !selected || screen.hidden) return;
    if (selected.finished && !data?.text) {
      screen.replaceChildren(ui(el('p', 'child-empty'), '进程已退出，没有可回看的终端输出。'));
      return;
    }
    try {
      dispose = mountChildTerminal(screen, host, owner, selected, data?.text, () => {
        host.refresh();
        retry('终端连接已断开');
      });
    } catch { retry('暂时无法打开终端'); }
  }

  function display(next) {
    stop();
    mode = next;
    chat.setAttribute('aria-pressed', String(mode === 'chat'));
    terminal.setAttribute('aria-pressed', String(mode === 'terminal'));
    screen.hidden = mode !== 'terminal';
    thread.hidden = !screen.hidden;
    status.hidden = true;
    if (mode === 'terminal' && !selected.finished) showScreen();
    else if (selected.finished && data?.finished) paint();
    else void refresh();
  }

  function paint() {
    ui(chat, data.result ? '结果' : '对话');
    if (mode === 'terminal') return showScreen();
    const signature = JSON.stringify([data.timeline, data.result, data.finished]);
    if (stamp === signature) return;
    stamp = signature;
    const atBottom = thread.scrollHeight - thread.clientHeight - thread.scrollTop < 42;
    const content = (data.timeline || []).map(turn => conversation(host, turn));
    if (data.result) {
      const body = host.chatMessageBody('```json\n' + data.result + '\n```', false);
      body.dataset.source = data.result;
      content.push(body, host.messageActions(body));
    }
    if (!content.length) {
      if (!data.finished && !data.tool) return display('terminal');
      const hint = data.finished ? '任务已结束，未找到对应的对话记录。' : '暂时没有可读取的对话。';
      content.push(ui(el('p', 'child-empty'), hint));
      if (!data.finished || data.text) content.push(button('查看终端', 'button subtle child-link', () => display('terminal')));
    }
    thread.replaceChildren(...content);
    if (atBottom) thread.scrollTop = thread.scrollHeight;
  }

  async function refresh() {
    if (pane.hidden || document.hidden || signal.aborted || read) return;
    const controller = read = new AbortController();
    try {
      const result = await invoke(owner, target(owner, selected), controller.signal);
      if (read !== controller) return;
      data = result;
      status.hidden = true;
      if (result.finished && !selected.finished) host.refresh();
      paint();
    } catch {
      if (read === controller) retry('暂时无法读取这条记录');
    } finally {
      if (read === controller) {
        read = null;
        if (!selected.finished && mode === 'chat' && !document.hidden) timer = setTimeout(refresh, 2000);
      }
    }
  }

  function open(session, task, automatic = false) {
    const live = sessions.find(s => parentKey(s) === parentKey(session) && !s.archived);
    const latest = live?.subtasks?.find(t => key(t) === key(task));
    if (!latest || (latest.archived && (!latest.finished || !task.archived))) return;
    session = live;
    task = latest;
    if (!automatic) stay();
    if (owner && parentKey(owner) === parentKey(session) && key(selected) === key(task)) {
      host.open(session.id); // Also dismiss the mobile drawer without reconnecting.
      return;
    }
    stop();
    owner = session;
    selected = task;
    data = stamp = null;
    ui(chat, task.tool === 'dsh' ? '结果' : '对话');
    chat.hidden = !['claude', 'codex', 'dsh'].includes(task.tool);
    pane.hidden = back.hidden = terminal.hidden = false;
    side.dataset.childOpen = 'true';
    host.open(session.id);
    heading();
    highlight();
    thread.replaceChildren();
    screen.replaceChildren();
    untouched = automatic;
    display(!chat.hidden && (task.finished || (task.tool === 'claude' && task.state !== 'blocked')) ? 'chat' : 'terminal');
  }

  function row(session, task, phase = task.state) {
    const entry = el('div', 'session-entry');
    const show = button('', 'session-row child-row', () => open(session, task));
    show.dataset.child = key(task);
    show.dataset.state = phase;
    show.setAttribute('aria-current', String(Boolean(selected) && key(task) === key(selected)));
    show.disabled = Boolean(task.archived && !task.finished);
    ui(show, task.title + ' · ' + (show.disabled ? '恢复后可查看运行中的子任务' : stateLabels[phase]), 'title', task.title + ' · ' + translateLabel(show.disabled ? '恢复后可查看运行中的子任务' : stateLabels[phase]));
    show.append(el('span', 'row-title', task.title), ui(el('span', 'row-age'), task.finished ? host.sessionAge(task.ended || task.created) : stateLabels[phase]));
    const change = async fields => {
      await invoke(session, { ...target(session, task), ...fields }, signal);
      host.refresh();
    };
    const rename = button('', 'session-rename', () => host.rename(task, title => change({ action: 'rename', title })));
    ui(rename, '重命名子任务', 'title');
    rename.append(byId('active-rename').firstElementChild.cloneNode(true));
    const archive = button('', 'session-archive', async () => {
      archive.disabled = true;
      try { await change({ action: 'archive', archived: !task.archived }); }
      catch {
        if (!entry.querySelector('.rail-error')) entry.append(ui(el('span', 'rail-error'), '更新失败，请重试'));
        archive.disabled = false;
      }
    });
    ui(archive, task.archived ? '恢复子任务' : '归档子任务，保留原生进程', 'title');
    archive.append(byId(task.archived ? 'restore-icon' : 'archive-icon').content.cloneNode(true));
    for (const action of [rename, archive]) ui(action, original(action, 'title') + ' ' + task.title, 'aria-label');
    entry.append(show, rename, archive);
    return entry;
  }

  function group(session, entry) {
    const id = parentKey(session);
    const tasks = session.subtasks;
    const plan = organize?.(tasks);
    const active = plan?.primary ?? tasks.filter(t => !t.archived && !t.finished);
    const fold = el('div', 'child-group');
    const toggle = el('button', 'child-disclosure');
    fold.dataset.childOwner = toggle.dataset.childOwner = id;
    toggle.append(icon('down'));
    if (plan) {
      toggle.dataset.organized = fold.dataset.organized = '';
      toggle.dataset.tone = plan.tone;
      const [zh, en] = plan.label;
      ui(toggle, zh, 'title', en);
      ui(toggle, '子任务 · ' + zh, 'aria-label', 'Subtasks · ' + en);
    } else {
      const waiting = active.some(t => t.state === 'blocked');
      ui(toggle, active.length ? active.length + ' 个子任务运行中' : '查看子任务历史', 'title');
      if (waiting) ui(toggle, '子任务等待输入', 'title');
      ui(toggle, original(toggle, 'title') + '，共 ' + tasks.length + ' 个', 'aria-label');
      toggle.dataset.tone = waiting ? 'blocked' : active.length ? 'running' : 'history';
    }
    entry.classList.add('has-children');
    entry.append(toggle);
    const child = task => row(session, task, plan?.phase(task));
    function section(label, items, en, reveal = false) {
      const section = el('details', 'child-archive');
      const name = id + '/' + label;
      section.dataset.section = label;
      section.append(ui(el('summary', ''), label + ' · ' + items.length, '', en && en + ' · ' + items.length));
      function fill() {
        if (section.open && section.children.length === 1) section.append(...items.map(child));
      }
      section.open = reveal || sections.has(name);
      fill();
      section.addEventListener('toggle', () => {
        if (!section.isConnected) return;
        if (section.open) sections.add(name);
        else sections.delete(name);
        fill();
      });
      fold.append(section);
    }
    function render(show, manual = false) {
      toggle.setAttribute('aria-expanded', String(show));
      fold.hidden = !show;
      if (!show || fold.children.length) return;
      // Live children stay above the fold. Never expand the whole archive
      // because a short-lived helper appeared.
      fold.append(...active.map(child));
      if (plan) {
        for (const [label, en, items] of plan.sections) {
          const reveal = manual && !active.length && plan.sections.length === 1 && items.length <= 4;
          section(label, items, en, reveal);
        }
      } else {
        const finished = tasks.filter(t => !t.archived && t.finished);
        const archived = tasks.filter(t => t.archived);
        if (active.length && finished.length) section('已结束', finished);
        else fold.append(...finished.map(child));
        if (archived.length) section('已归档', archived);
      }
    }
    if (!tasks.some(t => t.archived)) sections.delete(id + '/已归档');
    render(expanded.get(id) ?? (Boolean(active.length) || sections.has(id + '/已归档')));
    toggle.addEventListener('click', () => {
      expanded.set(id, fold.hidden);
      render(fold.hidden, true);
    });
    restoreChildFocus(id, toggle, fold);
    return fold;
  }

  function busy() {
    if (side.dataset.paired) return true;
    if (document.hidden || signal.aborted || document.querySelector('.command-card, dialog[open], [data-drawer-open="true"], #hub-terminal:not([hidden]) .xterm') ||
        document.activeElement?.closest('#hub-compose, .xterm') || byId('hub-draft').value || byId('route-draft').value) return true;
    if (!owner && !side.hidden) {
      const detail = byId('hub-thread');
      if (!byId('hub-activity').hidden || detail.scrollHeight - detail.clientHeight - detail.scrollTop > 48) return true;
    }
    const selection = document.getSelection();
    return selection && !selection.isCollapsed && side.contains(selection.anchorNode);
  }

  function advance() {
    const session = sessions.find(s => s.id === host.focus());
    const task = pending.take(session);
    if (!task || busy()) { pending.clear(); return false; }
    open(session, task, true);
    return true;
  }

  // The sender tag is presentation only. A link is offered exclusively to
  // an existing child of the receiving session, never a command in the note.
  function sourceOf(card) {
    const { relayAddress, recipient, recipientRevision } = card.dataset;
    if (!relayAddress || !recipient) return;
    const session = sessions.find(s => s.id === recipient && !s.archived && (s.revision || '') === recipientRevision);
    const task = session?.subtasks?.find(t => t.id === relayAddress && !t.archived);
    if (task) return { session, task };
  }
  function link(card) {
    const source = sourceOf(card);
    const current = card.querySelector('.relay-open');
    if (source && current?.dataset.key === key(source.task)) return;
    current?.remove();
    if (!source) return;
    const jump = button('', 'relay-open', event => {
      event.preventDefault();
      event.stopPropagation();
      const latest = sourceOf(card);
      if (!latest || key(latest.task) !== jump.dataset.key || signal.aborted) return;
      open(latest.session, latest.task);
    });
    jump.dataset.key = key(source.task);
    ui(jump, '查看子任务 · ' + source.task.title, 'title');
    ui(jump, original(jump, 'title'), 'aria-label');
    jump.append(icon('open'));
    card.querySelector('.relay-source')?.append(jump);
  }
  let inventory;
  function update(next, focus, terminalMode) {
    sessions = next;
    const ids = next.flatMap(s => s.subtasks?.map(t => [s.id, s.revision, key(t), t.archived]) || []);
    const version = JSON.stringify(ids);
    if (version !== inventory) {
      inventory = version;
      document.querySelectorAll('.relay-card[data-recipient]').forEach(link);
    }
    const task = sessions.find(s => s.id === focus);
    if (owner) {
      const current = sessions.find(s => !s.archived && parentKey(s) === parentKey(owner));
      const latest = current?.subtasks?.find(t => key(t) === key(selected) &&
        (!t.archived || (selected.archived && t.finished)));
      if (!latest) host.close();
      else {
        const ended = !selected.finished && latest.finished;
        owner = current;
        selected = latest;
        heading();
        if (ended) {
          display(chat.hidden || (!untouched && mode === 'terminal') ? 'terminal' : 'chat');
          if (untouched) settle = setTimeout(() => {
            if (untouched && selected?.finished && !advance()) host.close();
          }, 2500);
        }
      }
    }
    const fresh = task?.subtasks?.filter(t => !t.archived && !t.finished && !previous?.has(key(t)));
    previous = new Set(next.flatMap(s => s.subtasks?.map(key) || []));
    if (!fresh?.length || terminalMode || busy()) return;
    if (owner && (!untouched || parentKey(owner) !== parentKey(task))) return;
    pending.add(task, fresh);
    if (owner) return; // advance only after the visible task has ended
    clearTimeout(autoTimer);
    autoTimer = setTimeout(() => {
      if (!owner) advance();
    }, fresh.some(t => t.state === 'blocked') ? 0 : 480);
  }
  let events, reconnect;
  function connect() {
    clearTimeout(reconnect);
    events?.close();
    if (document.hidden || signal.aborted) return;
    const url = new URL('/subtask-events', location.href);
    url.protocol = location.protocol === 'https:' ? 'wss:' : 'ws:';
    const channel = events = new WebSocket(url);
    channel.addEventListener('message', () => {
      if (channel === events && !signal.aborted) host.refresh();
    });
    channel.addEventListener('close', () => {
      if (channel !== events) return;
      events = null;
      if (!document.hidden && !signal.aborted) reconnect = setTimeout(connect, 10000);
    });
  }
  connect();
  document.addEventListener('conversation-settings', () => {
    if (selected && data && mode === 'chat') {
      stamp = null;
      paint();
    }
  }, { signal });
  document.addEventListener('visibilitychange', () => {
    connect();
    clearTimeout(timer);
    if (!document.hidden && selected && (!selected.finished || !data) && !dispose) void refresh();
  }, { signal });
  signal.addEventListener('abort', () => {
    clearTimeout(reconnect);
    events?.close();
    host.close();
    hide();
    document.querySelectorAll('.relay-open').forEach(node => node.remove());
    for (const node of [back, chat, terminal]) node.remove();
    pane.remove();
  }, { once: true });
  register({ update, group, hide, link, open }, signal);
}
