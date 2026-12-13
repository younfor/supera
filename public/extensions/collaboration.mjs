import { icon } from '../controls.mjs';
import { ui } from '../i18n.mjs';

export const apiVersion = 1;
const labels = {
  blocked: ['待处理', 'Needs input'],
  working: ['运行中', 'Running'],
  idle: ['空闲', 'Idle'],
  completed: ['已结束', 'Finished'],
  exited: ['已退出', 'Exited'],
};
const order = Object.keys(labels);
const valid = (id, time) => /^t[0-9a-z]+$/.test(id) && Number.isSafeInteger(time) && time > 0;

// The inventory associates descendants with one session, without distinguishing
// grandchildren. Keep that scope and never derive ownership from message text.
function inventory(sessions) {
  const ids = new Set();
  const duplicates = new Set();
  function count(id) {
    if (ids.has(id)) duplicates.add(id);
    ids.add(id);
  }
  for (const session of sessions) {
    count(session.id);
    for (const task of session.subtasks || []) count(task.id);
  }
  return sessions.filter(s => !s.archived && !s.temporary && s.state !== 'finished' &&
    !duplicates.has(s.id) && valid(s.id, s.createdAt)).map(session => ({
    session,
    tasks: (session.subtasks || []).filter(t => !t.archived && !duplicates.has(t.id) &&
      valid(t.id, t.created) && t.created >= session.createdAt && order.includes(t.state)),
  }));
}

export function resolveChild(sessions, owner, child) {
  const group = inventory(sessions).find(({ session: s }) => s.id === owner.id &&
    s.createdAt === owner.createdAt && (s.revision || '') === owner.revision);
  const task = group?.tasks.find(t => t.id === child.id && t.created === child.created);
  if (task) return { session: group.session, task };
}

export function collaborationSnapshot(sessions, markers = []) {
  const sources = new Map();
  const recipients = new Map();
  const groups = [];
  for (const { session, tasks } of inventory(sessions)) {
    const { id, createdAt, title, revision = '' } = session;
    // A handed-off session keeps an alias, not necessarily its native address.
    if (!revision) sources.set(id, title);
    recipients.set(id, { createdAt, revision, title });
    if (!tasks.length) continue;
    const children = tasks.map(({ id, created, title, tool, state }) => {
      sources.set(id, title);
      return { id, created, title, tool, state };
    });
    children.sort((a, b) => order.indexOf(a.state) - order.indexOf(b.state));
    groups.push({ id, createdAt, title, revision, children });
  }
  groups.sort((a, b) => order.indexOf(a.children[0].state) - order.indexOf(b.children[0].state));

  // The same card can be rendered in the conversation and the detail panel.
  // Report directions, never message counts, delivery claims or clickable senders.
  const directions = new Map();
  for (const marker of markers) {
    const { relayAddress: from, recipient: to, recipientCreated, recipientRevision } = marker;
    const recipient = recipients.get(to);
    if ('relayStatus' in marker || !sources.has(from) || !recipient || from === to ||
        String(recipient.createdAt) !== recipientCreated || recipient.revision !== recipientRevision) continue;
    directions.set(from + ':' + to, {
      from: { id: from, title: sources.get(from) },
      to: { id: to, title: recipient.title },
    });
  }
  return { groups, directions: [...directions.values()] };
}

function element(tag, cls, text) {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text) node.textContent = text;
  if (tag === 'button') node.type = 'button';
  return node;
}

const label = (node, zh, en) => ui(node, zh, '', en);

function groupView(owner, jump, expanded) {
  const group = element('section', 'collab-group');
  const header = element('h3');
  header.append(icon('current'), element('bdi', '', owner.title), element('small', '', owner.id));
  group.append(header);
  const list = element('div', 'collab-children');
  group.append(list);
  function row(task) {
    const button = element('button', 'collab-child');
    button.dataset.key = JSON.stringify([owner.id, owner.createdAt, owner.revision, task.id, task.created]);
    const name = element('bdi', '', task.title);
    if (task.title === '子任务 ' + task.id) label(name, task.title, 'Subtask ' + task.id);
    const status = label(element('span', 'collab-status'), ...labels[task.state]);
    status.dataset.state = task.state;
    button.append(icon(task.tool || 'shell'), name, element('small', '', task.id), status, icon('open'));
    button.addEventListener('click', () => jump(owner, task));
    return button;
  }
  const ended = [];
  for (const task of owner.children) {
    if (['completed', 'exited'].includes(task.state)) ended.push(task);
    else list.append(row(task));
  }
  if (ended.length > 4) {
    const history = element('details');
    history.dataset.owner = owner.id;
    history.append(label(element('summary'), '已结束 · ' + ended.length, 'Finished · ' + ended.length));
    const show = () => history.append(...ended.map(row));
    if (expanded.has(owner.id)) {
      show();
      history.open = true;
    } else history.addEventListener('toggle', show, { once: true });
    list.append(history);
  } else list.append(...ended.map(row));
  return group;
}

export function activate({ host, signal, register }) {
  const css = element('link');
  css.rel = 'stylesheet';
  css.href = '/extensions/collaboration.css';
  document.head.append(css);
  const menu = document.getElementById('workspace-choices');
  const option = element('button', 'choice-row');
  option.id = 'show-collaboration';
  option.role = 'menuitem';
  option.setAttribute('aria-haspopup', 'dialog');
  option.append(icon('follow'), label(element('span'), '协作概览', 'Collaboration'));
  menu.append(option);
  const dialog = element('dialog', 'session-dialog collab-dialog');
  dialog.setAttribute('aria-labelledby', 'collab-title');
  const heading = element('header');
  const title = label(element('h2'), '协作概览', 'Collaboration');
  title.id = 'collab-title';
  const close = label(element('button', 'button subtle'), '关闭', 'Close');
  close.autofocus = true;
  heading.append(title, close);
  const notice = element('p', 'collab-notice');
  notice.role = 'status';
  const body = element('div', 'collab-body');
  dialog.append(heading, notice, body);
  let stamp;

  function jump(owner, child) {
    const live = host.available() && resolveChild(host.sessions(), owner, child);
    if (!live) {
      label(notice, '任务已变化，请重新选择。', 'Tasks changed. Choose a task again.');
      update();
      return;
    }
    dialog.close();
    host.open(live.session, live.task);
  }

  function update() {
    if (!dialog.open || signal.aborted) return;
    const available = host.available();
    const markers = available && host.relay()
      ? [...document.querySelectorAll('.relay-card[data-recipient]:not([data-relay-status])')]
        .filter(card => !card.closest('[hidden]')).map(card => card.dataset) : [];
    const snapshot = collaborationSnapshot(available ? host.sessions() : [], markers);
    const next = JSON.stringify([available, snapshot]);
    if (stamp === next) return;
    stamp = next;
    const { groups, directions } = snapshot;
    const current = document.activeElement?.dataset.key;
    const expanded = new Set([...body.querySelectorAll('details[open]')].map(node => node.dataset.owner));
    const nodes = groups.map(group => groupView(group, jump, expanded));
    if (directions.length) {
      const section = element('section', 'collab-links');
      section.append(label(element('h3'), '消息方向', 'Message directions'));
      for (const { from, to } of directions) {
        const pair = element('div', 'collab-direction');
        for (const endpoint of [from, to]) {
          if (endpoint === to) pair.append(element('span', '', '→'));
          const name = element('bdi', '', endpoint.title || endpoint.id);
          name.title = name.textContent;
          pair.append(name, element('small', '', endpoint.id));
        }
        section.append(pair);
      }
      section.append(label(element('p'), '仅来自页面上已有的消息标记，来源未经验证。',
        'Based on displayed message markers only. Senders are unverified.'));
      nodes.push(section);
    }
    if (!nodes.length) {
      const empty = element('section', 'collab-empty');
      empty.append(label(element('h3'), '暂无协作任务', 'No collaboration yet'));
      empty.append(available
        ? label(element('p'), '会话启动子任务后，可以在这里查看进度。', 'When a session starts subtasks, their progress appears here.')
        : label(element('p'), '请在设置的扩展中开启「原生子任务」。', 'Turn on Native subtasks in Settings → Extensions.'));
      nodes.push(empty);
    }
    body.replaceChildren(...nodes);
    if (current) {
      const match = [...body.querySelectorAll('.collab-child')].find(node => node.dataset.key === current);
      (match || close).focus({ preventScroll: true });
    }
  }

  option.addEventListener('click', () => {
    menu.hidePopover();
    document.getElementById('workspace-tools')?.focus({ preventScroll: true });
    document.body.append(dialog);
    dialog.showModal();
    update();
  }, { signal });
  // Let the dialog handle Escape without also closing the mobile drawer or
  // cancelling a draft underneath.
  dialog.addEventListener('keydown', event => {
    if (event.key === 'Escape') event.stopPropagation();
  });
  close.addEventListener('click', () => dialog.close(), { signal });
  dialog.addEventListener('close', () => {
    if (dialog.open) return;
    dialog.remove();
    body.replaceChildren();
    notice.textContent = '';
    stamp = undefined;
  });
  signal.addEventListener('abort', () => {
    dialog.close();
    dialog.remove();
    option.remove();
    css.remove();
  }, { once: true });
  register({ update });
}
