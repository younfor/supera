import { ui } from '../i18n.mjs';
import { icon } from '../controls.mjs';

export const apiVersion = 1;
const names = { codex: 'Codex', claude: 'Claude Code', pi: 'Pi', gemini: 'Gemini', antigravity: 'Antigravity CLI', trae: 'TRAE' };

export function canGroup(session) {
  return Boolean(session?.category && !session.temporary && !session.archived && !session.revision &&
    session.state !== 'finished' && session.harness !== 'shell');
}

function element(tag, cls, text) {
  const node = document.createElement(tag);
  node.className = cls;
  if (text) node.textContent = text;
  return node;
}

function review(anchor, { invoke, signal, refresh }) {
  const controller = new AbortController();
  const pending = AbortSignal.any([controller.signal, signal]);
  const dialog = element('dialog', 'session-dialog category-review related-review');
  const heading = ui(element('h2', ''), '找相关会话');
  heading.id = 'related-title';
  dialog.setAttribute('aria-labelledby', heading.id);
  const destination = element('div', 'related-destination');
  destination.append(icon('folder'), element('strong', '', anchor.category), element('span', '', anchor.title));
  destination.title = anchor.cwd;
  const note = element('p', 'archive-description');
  const filter = element('input', 'related-filter');
  filter.type = 'search';
  ui(filter, '筛选同目录会话', 'placeholder');
  ui(filter, '筛选同目录会话', 'aria-label');
  const bar = element('div', 'review-bar');
  const info = element('span', '');
  info.role = 'status';
  const more = element('button', 'button subtle');
  bar.append(info, more);
  const list = element('div', 'review-list');
  const actions = element('div', 'dialog-actions');
  const retry = ui(element('button', 'button subtle'), '重新预览');
  const cancel = ui(element('button', 'button subtle'), '取消');
  const move = ui(element('button', 'button review-confirm'), '移动所选');
  actions.append(retry, cancel, move);
  dialog.append(heading, destination, note, filter, bar, list, actions);
  let rows = [], all = false, busy = false;
  const selected = () => rows.filter(r => r.check.checked && !r.check.disabled);

  function update() {
    const term = filter.value.trim().normalize('NFKC').toLowerCase();
    const chosen = selected().length;
    let shown = 0;
    for (const row of rows) {
      // A filter must never leave an invisible checked destination.
      row.label.hidden = !row.check.checked && !row.failed &&
        !(term ? row.search.includes(term) : all || row.item.suggested);
      if (!row.label.hidden) shown++;
    }
    more.hidden = Boolean(term) || !rows.some(r => r.item.suggested) || !rows.some(r => !r.item.suggested);
    ui(more, all ? '仅看建议' : '显示同目录全部会话');
    ui(info, shown ? '已选 ' + chosen + ' / ' + shown + ' 个会话' :
      rows.length ? '没有匹配的会话' : '此目录没有可移动的其他会话。');
    list.hidden = !shown;
    filter.hidden = !rows.length;
    move.hidden = !rows.length;
    move.disabled = !chosen;
  }

  function row(item, duplicate) {
    const label = element('label', '');
    const check = element('input', '');
    check.type = 'checkbox';
    const name = element('span', 'review-name', item.title);
    name.title = item.title;
    const detail = element('span', 'review-detail');
    const tool = (names[item.harness] || item.harness) + (duplicate ? ' · #' + item.id : '');
    detail.append(tool + ' · ', item.category || ui(element('span', ''), '未分类'),
      ' → ', element('strong', '', anchor.category));
    label.append(check, name, detail);
    list.append(label);
    const search = [item.title, item.category, tool].join(' ').normalize('NFKC').toLowerCase();
    return { item, check, label, detail, search };
  }

  async function preview() {
    if (busy) return;
    busy = true;
    ui(cancel, '取消');
    ui(note, '只按同一工作目录下的标题匹配。移动分类后，各会话的消息和终端仍然独立。');
    list.hidden = retry.hidden = filter.hidden = more.hidden = move.hidden = true;
    ui(info, '正在查找相关会话…');
    try {
      const { createdAt, cwd, harness, title, category } = anchor;
      const result = await invoke(anchor, { action: 'preview', createdAt, cwd, harness, title, category }, pending);
      if (pending.aborted) return;
      const counts = new Map();
      for (const item of result.rows) counts.set(item.title, (counts.get(item.title) || 0) + 1);
      list.replaceChildren();
      rows = result.rows.map(item => row(item, counts.get(item.title) > 1));
      all = !rows.some(r => r.item.suggested);
      if (all && rows.length) ui(note, '没有相近标题。可以手动选择同目录的会话，只更新侧栏分类。');
      filter.value = '';
      update();
    } catch (error) {
      if (!pending.aborted) {
        ui(info, error.name === 'TimeoutError' ? '请求超时' : error.message);
        retry.hidden = false;
      }
    } finally { busy = false; }
  }

  move.onclick = async () => {
    const batch = selected();
    if (busy || !batch.length) return;
    busy = true;
    cancel.disabled = move.disabled = more.disabled = filter.disabled = true;
    retry.hidden = true;
    for (const r of rows) r.check.disabled = true;
    let applied = 0;
    for (const [index, r] of batch.entries()) {
      if (pending.aborted) break;
      ui(info, '正在移动 ' + (index + 1) + ' / ' + batch.length);
      const { id, proof, expires } = r.item;
      try {
        const result = await invoke(anchor, { action: 'apply', id, proof, expires }, pending);
        if (!result.applied) throw new Error('请刷新列表后重试');
        applied++;
        ui(r.detail, '已移动');
      } catch (error) {
        r.failed = true;
        r.detail.classList.add('failed');
        ui(r.detail, error.name === 'TimeoutError' ? '请求超时' : error.message);
      }
      r.check.checked = false;
    }
    busy = false;
    void refresh();
    if (pending.aborted) return;
    move.hidden = more.hidden = filter.hidden = true;
    cancel.disabled = filter.disabled = more.disabled = false;
    ui(cancel, '关闭');
    retry.hidden = applied === batch.length;
    ui(info, '已移动 ' + applied + ' 个');
    const moved = new Set(batch);
    for (const r of rows) r.label.hidden = !moved.has(r);
    cancel.focus();
  };
  filter.oninput = update;
  list.onchange = update;
  more.onclick = () => { all = !all; update(); };
  retry.onclick = preview;
  cancel.onclick = () => dialog.close();
  dialog.oncancel = event => { if (cancel.disabled) event.preventDefault(); };
  dialog.onclose = () => {
    controller.abort();
    dialog.remove();
    if (!document.querySelector('dialog[open]')) document.querySelector('#session-menu summary')?.focus();
  };
  signal.addEventListener('abort', () => dialog.close(), { signal: controller.signal });
  document.body.append(dialog);
  dialog.showModal();
  void preview();
}

export function activate(context) {
  const { activeSession, signal } = context;
  const menu = document.getElementById('session-menu');
  const css = document.createElement('link');
  css.rel = 'stylesheet';
  css.href = '/extensions/related.css';
  const button = element('button', 'session-rename');
  button.id = 'find-related';
  button.type = 'button';
  button.setAttribute('aria-haspopup', 'dialog');
  button.append(icon('folder'), ui(element('span', ''), '找相关会话'));
  function sync() { button.hidden = !canGroup(activeSession()); }
  menu.addEventListener('toggle', sync, { signal });
  button.addEventListener('click', () => {
    const session = activeSession();
    menu.open = false;
    if (canGroup(session)) review(session, context);
  }, { signal });
  document.head.append(css);
  document.getElementById('active-archive').before(button);
  sync();
  signal.addEventListener('abort', () => { css.remove(); button.remove(); }, { once: true });
}
