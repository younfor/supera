import { ui, translateLabel } from '../i18n.mjs';
import { icon } from '../controls.mjs';
import { sameRecipient } from '../inbox.mjs';
import { sessionAge } from '../workspace.mjs';

export const apiVersion = 1;
const needsAttention = s => !s.archived && ['blocked', 'waiting', 'failed'].includes(s.state);
const timestamp = s => Number.isSafeInteger(s.updatedAt) && s.updatedAt > 0 && s.updatedAt <= 8.64e15 ? s.updatedAt : null;
const destination = (s, cards) => cards && s.state !== 'failed' && s.harness === 'codex' && s.chat ? 'chat' : 'terminal';

// The existing badge already counts private sessions. Do not expose their
// titles, directories or conversations in a cross-task list.
export function attentionRows(sessions, cards) {
  const seen = new Set(), ambiguous = new Set();
  for (const { id } of sessions) {
    if (seen.has(id)) ambiguous.add(id);
    seen.add(id);
  }
  return sessions.filter(needsAttention).map(s => {
    const { id, harness, createdAt, state, revision, updatedAt, temporary, chat } = s;
    const usable = !s.stale && typeof id === 'string' && /^t[\da-z]{1,24}$/.test(id) && !ambiguous.has(id) &&
      Number.isSafeInteger(createdAt) && createdAt > 0 && timestamp(s) && s.cwd?.startsWith('/') && harness;
    return {
      title: temporary ? '' : s.title, temporary: Boolean(temporary), harness, failed: state === 'failed',
      updatedAt: timestamp(s), view: usable ? destination(s, cards) : null,
      target: usable ? { id, createdAt, harness, state, revision, updatedAt, temporary, chat, cwd: s.cwd } : null,
    };
  }).sort((a, b) => Number(a.failed) - Number(b.failed) ||
    (a.updatedAt ?? Infinity) - (b.updatedAt ?? Infinity));
}

// A list refresh can resolve the request, reuse an address or replace the
// native tool while a row is pressed. Navigation never answers the prompt.
export function resolveAttention(row, sessions, cards) {
  const target = row.target;
  if (!target) return null;
  const matches = sessions.filter(session => session.id === target.id);
  const s = matches[0];
  if (matches.length !== 1 || !sameRecipient(target, s) || !needsAttention(s) || s.stale ||
      s.state !== target.state || s.updatedAt !== target.updatedAt || s.chat !== target.chat ||
      row.view !== destination(s, cards)) return null;
  return s;
}

function element(tag, cls = '', zh, en) {
  const el = document.createElement(tag);
  el.className = cls;
  if (tag === 'button') el.type = 'button';
  return zh ? ui(el, zh, '', en) : el;
}

function center(host) {
  const dialog = element('dialog', 'session-dialog attention-center');
  dialog.setAttribute('aria-labelledby', 'attention-heading');
  const header = element('header');
  const heading = element('h2', '', '待处理中心', 'Needs attention');
  heading.id = 'attention-heading';
  const close = element('button', 'button subtle', '关闭', 'Close');
  close.autofocus = true;
  close.onclick = () => dialog.close();
  header.append(heading, close);
  const note = element('p', 'attention-info', '点开原会话处理，时间为任务最近更新。',
    'Open a session to respond. Times show the last update.');
  const list = element('div', 'attention-list');
  const notice = element('p', 'attention-notice');
  notice.role = 'status';
  const empty = element('p', 'attention-empty', '目前没有需要处理的会话。', 'No sessions need your attention.');
  dialog.append(header, note, list, empty, notice);
  document.body.append(dialog);
  let previous = [];
  function choose(row) {
    if (!dialog.open) return;
    const session = resolveAttention(row, host.sessions(), host.canApprove());
    if (!session) {
      paint();
      ui(notice, '状态已变化，请重新选择。', '', 'The status changed. Select a session again.');
    } else if (host.open(session, row.view === 'terminal')) {
      dialog.close();
    } else {
      ui(notice, '暂时无法切换，请先完成当前操作。', '', 'Finish the current action before switching sessions.');
    }
  }
  function item(row) {
    const button = element('button', 'attention-item');
    button.disabled = !row.target;
    if (row.failed) button.classList.add('failed');
    const symbol = icon(row.failed ? 'tool' : 'shield');
    const main = element('span', 'attention-main');
    const title = element('bdi');
    if (row.temporary) ui(title, '临时会话', '', 'Temporary session');
    else if (row.title) title.title = title.textContent = row.title;
    else ui(title, '未命名会话', '', 'Untitled session');
    const info = element('small');
    const tool = element('span');
    tool.textContent = host.label({ harness: row.harness });
    info.append(tool);
    if (row.updatedAt) {
      const time = element('time');
      time.dateTime = new Date(row.updatedAt).toISOString();
      time.title = new Date(row.updatedAt).toLocaleString();
      info.append(' · ', time);
    }
    main.append(title, info);
    const action = !row.target ? element('span', 'attention-target', '暂不可用', 'Unavailable') :
      row.view === 'chat' ? element('span', 'attention-target', '查看对话', 'View chat') :
        element('span', 'attention-target', '查看终端', 'Terminal');
    button.append(symbol, main, action);
    button.onclick = () => choose(row);
    return button;
  }
  function paint() {
    if (!dialog.open) return;
    const rows = attentionRows(host.sessions(), host.canApprove());
    note.hidden = list.hidden = !rows.length;
    empty.hidden = !!rows.length;
    // Keep focused and pressed buttons in place when only the relative age changes.
    const byId = new Map(previous.map(entry => [entry.row.target?.id, entry]));
    const next = rows.map(row => {
      const prior = row.target && byId.get(row.target.id);
      const button = prior && sameRecipient(prior.row.target, row.target) && prior.row.title === row.title &&
        prior.row.view === row.view && prior.row.updatedAt === row.updatedAt && prior.row.target.state === row.target.state &&
        prior.row.target.chat === row.target.chat ? prior.button : item(row);
      const time = button.querySelector('time');
      if (time) {
        const age = sessionAge(row.updatedAt);
        if (age === '刚刚') ui(time, age);
        else ui(time, age + '前', '', translateLabel(age) + ' ago');
      }
      return { row, button };
    });
    if (previous.length === next.length && previous.every((entry, i) => entry.button === next[i].button)) return;
    const focus = document.activeElement;
    const fragment = document.createDocumentFragment();
    let group;
    for (const { row, button } of next) {
      if (!group || group.failed !== row.failed) {
        group = row;
        fragment.append(row.failed ? element('h3', '', '执行失败', 'Failed') :
          element('h3', '', '等待确认或输入', 'Waiting for approval or input'));
      }
      fragment.append(button);
    }
    list.replaceChildren(fragment);
    previous = next;
    if (list.contains(focus)) focus.focus({ preventScroll: true });
    ui(notice, '');
  }
  dialog.onclose = () => { previous = []; dialog.remove(); list.replaceChildren(); };
  dialog.showModal();
  paint();
  return { dialog, paint };
}

export function activate({ host, register, signal }) {
  const style = element('link');
  style.rel = 'stylesheet';
  style.href = '/extensions/attention.css';
  document.head.append(style);
  const badge = document.getElementById('session-alerts');
  const trigger = element('button', 'attention-trigger');
  ui(trigger, '打开待处理中心', 'title', 'Open sessions needing attention');
  trigger.setAttribute('aria-haspopup', 'dialog');
  if (badge) {
    badge.before(trigger);
    trigger.append(badge);
  }
  const menu = document.getElementById('rail-choices');
  const option = element('button', 'choice-row');
  option.id = 'show-attention';
  option.role = 'menuitem';
  option.setAttribute('aria-haspopup', 'dialog');
  option.append(icon('shield'), element('span', '', '待处理中心', 'Needs attention'));
  menu.append(option);
  let opened;
  trigger.onclick = option.onclick = () => {
    if (menu.matches(':popover-open')) menu.hidePopover();
    if (!opened?.dialog.open) opened = center(host);
  };
  function sync() {
    trigger.hidden = !badge || badge.hidden;
    opened?.paint();
  }
  sync();
  register(sync);
  signal.addEventListener('abort', () => {
    opened?.dialog.close();
    if (badge) trigger.replaceWith(badge);
    option.remove();
    style.remove();
  }, { once: true });
}
