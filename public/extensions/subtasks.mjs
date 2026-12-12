const stateLabels = { working: '运行中', blocked: '等待输入', completed: '已结束', idle: '空闲', exited: '已退出' };
const key = t => t.id + '-' + t.created;
function el(tag, cls, text) {
  const node = document.createElement(tag);
  node.className = cls;
  if (text) node.textContent = text;
  return node;
}
function row(task, open) {
  const button = el('button', 'child-row');
  button.type = 'button';
  button.dataset.child = key(task);
  button.dataset.state = task.state;
  button.append(el('span', '', task.title), el('small', '', stateLabels[task.state]));
  button.title = task.title;
  button.addEventListener('click', () => open(task));
  return button;
}

export function activate({ host, invoke, signal, register }) {
  const side = document.getElementById('hub-side');
  const tab = el('button', 'child-tab', '子任务');
  tab.type = 'button';
  tab.hidden = true;
  tab.setAttribute('aria-pressed', 'false');
  tab.setAttribute('aria-controls', 'subtasks');
  document.getElementById('hub-activity-tab').before(tab);
  const pane = el('section', 'child-pane');
  pane.id = 'subtasks';
  pane.hidden = true;
  const parent = el('div', 'child-parent');
  const list = el('div', 'child-list');
  const caption = el('div', 'child-caption', '终端输出');
  const output = el('pre', 'child-output');
  output.tabIndex = 0;
  pane.append(parent, list, caption, output);
  side.append(pane);
  const expanded = new Set();
  let previous, sessions = [], selected, owner, read, timer;

  function stop() {
    clearTimeout(timer);
    read?.abort();
    read = null;
  }
  function hide() {
    stop();
    selected = owner = null;
    output.textContent = '';
    pane.hidden = true;
    tab.setAttribute('aria-pressed', 'false');
  }

  async function refresh() {
    stop();
    if (pane.hidden || document.hidden || signal.aborted) return;
    const controller = read = new AbortController();
    let again = !selected.finished;
    try {
      const data = await invoke(owner, { child: selected.id, created: selected.created }, controller.signal);
      if (read !== controller) return;
      const pinned = output.scrollHeight - output.clientHeight - output.scrollTop <= 42;
      const text = data.text.trimEnd() || (data.finished ? '没有保留输出。' : '等待输出…');
      if (text !== output.textContent) {
        output.textContent = text;
        if (pinned) output.scrollTop = output.scrollHeight;
      }
      again = !data.finished;
      caption.textContent = data.finished ? '最后的终端输出' : '实时输出';
    } catch {
      if (read === controller) caption.textContent = '暂时无法读取输出';
    } finally {
      if (read === controller && again) timer = setTimeout(refresh, 1500);
    }
  }

  function render() {
    parent.textContent = owner.title;
    const stamp = JSON.stringify([key(selected), owner.subtasks]);
    if (list.dataset.stamp === stamp) return;
    list.dataset.stamp = stamp;
    list.replaceChildren(...owner.subtasks.map(t => {
      const button = row(t, task => open(owner, task));
      button.setAttribute('aria-current', String(key(t) === key(selected)));
      return button;
    }));
    list.querySelector('[aria-current=true]')?.scrollIntoView({ block: 'nearest' });
  }

  function open(session, task) {
    owner = session;
    selected = task;
    pane.hidden = tab.hidden = false;
    tab.setAttribute('aria-pressed', 'true');
    host.open(session.id);
    output.textContent = '正在读取…';
    caption.textContent = task.finished ? '最后的终端输出' : '实时输出';
    render();
    void refresh();
  }

  function group(session) {
    const tasks = session.subtasks;
    const fold = el('details', 'child-group');
    fold.open = expanded.has(session.id);
    const waiting = tasks.filter(t => t.state === 'blocked').length;
    const working = tasks.filter(t => t.state === 'working').length;
    const label = waiting ? waiting + ' 待处理' : working ? working + ' 运行中' : '';
    const summary = el('summary', '', tasks.length + ' 个子任务');
    if (label) summary.append(el('span', waiting ? 'needs-input' : '', label));
    fold.append(summary);
    function populate() {
      if (fold.open && fold.children.length === 1) fold.append(...tasks.map(t => row(t, task => open(session, task))));
    }
    fold.addEventListener('toggle', () => {
      if (!fold.isConnected) return;
      if (fold.open) expanded.add(session.id);
      else expanded.delete(session.id);
      populate();
    });
    populate();
    return fold;
  }

  function update(next, focus, terminal) {
    sessions = next;
    const task = sessions.find(s => s.id === focus);
    tab.hidden = !owner && !task?.subtasks?.length;
    if (owner) {
      const current = sessions.find(s => s.id === owner.id && s.revision === owner.revision);
      const latest = current?.subtasks?.find(t => key(t) === key(selected));
      if (!latest) host.close();
      else {
        const ended = !selected.finished && latest.finished;
        owner = current;
        selected = latest;
        render();
        if (ended) void refresh();
      }
    }
    // Do not steal focus from a draft, approval, explicit terminal or a
    // different parent. Previously completed tasks stay in the rail.
    const fresh = task?.subtasks?.filter(t => !previous?.has(key(t)) && (!t.finished || previous));
    previous = new Set(next.flatMap(s => s.subtasks?.map(key) || []));
    if (!fresh?.length || terminal || !focus || (owner && owner.id !== focus) ||
        document.querySelector('.command-card, dialog[open], #hub-terminal:not([hidden]) .xterm') ||
        document.activeElement?.closest('#hub-compose') || document.getElementById('hub-draft').value) return;
    const first = fresh.find(t => t.state === 'blocked') || fresh.find(t => !t.finished) || fresh[0];
    open(task, first);
  }

  tab.addEventListener('click', () => {
    const task = sessions.find(s => s.id === host.focus());
    const first = task?.subtasks?.find(t => t.state === 'blocked') || task?.subtasks?.[0];
    if (first && !owner) open(task, first);
  });
  let events, retry;
  function connect() {
    clearTimeout(retry);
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
      if (!document.hidden && !signal.aborted) retry = setTimeout(connect, 10000);
    });
  }
  connect();
  document.addEventListener('visibilitychange', () => { connect(); void refresh(); }, { signal });
  signal.addEventListener('abort', () => {
    clearTimeout(retry);
    events?.close();
    host.close();
    stop();
    tab.remove();
    pane.remove();
  }, { once: true });
  register({ update, group, hide }, signal);
}
