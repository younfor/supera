import { ui, original, translateLabel } from '../i18n.mjs';
import { icon } from '../controls.mjs';

function node(tag, className, text) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (text) element.textContent = text;
  return element;
}

export function candidates(sessions) {
  return sessions.filter(s => !s.archived && !s.revision && !s.categoryLocked &&
    s.state !== 'finished' && s.harness !== 'shell');
}

function openReview({ host, invoke, signal }) {
  const controller = new AbortController();
  const pending = AbortSignal.any([signal, controller.signal]);
  const model = host.model();
  const sessions = host.sessions();
  const categories = [...new Set(sessions.filter(s => !s.archived && s.state !== 'finished')
    .map(s => s.category).filter(Boolean))].slice(0, 24);
  const dialog = node('dialog', 'session-dialog category-review');
  dialog.setAttribute('aria-labelledby', 'review-title');
  const title = ui(node('h2', ''), '重新分类');
  title.id = 'review-title';
  const note = ui(node('p', 'archive-description'), model
    ? '预览时，' + model.name + ' 会逐个读取所选会话的标题、近期任务摘要和已有分类名。确认后才移动。'
    : '请先在「智能路由」中选一个可用的分类模型。');
  const toolbar = node('div', 'review-bar');
  const status = node('span');
  status.role = 'status';
  const select = node('button', 'button subtle');
  toolbar.append(status, select);
  const list = node('div', 'review-list');
  const actions = node('div', 'dialog-actions');
  const cancel = ui(node('button', 'button subtle'), '取消');
  const retry = ui(node('button', 'button subtle'), '重试失败项');
  const confirm = node('button', 'button review-confirm');
  actions.append(retry, cancel, confirm);
  dialog.append(title, note, toolbar, list, actions);
  const rows = (model ? candidates(sessions) : []).map(session => {
    const label = node('label');
    const check = node('input');
    check.type = 'checkbox';
    check.checked = true;
    const name = node('span', 'review-name', session.title);
    name.title = session.title;
    const detail = ui(node('span', 'review-detail'), session.category || '未分类', '', session.category || undefined);
    label.append(check, name, detail);
    list.append(label);
    return { label, check, session, detail };
  });

  let reviewed = false;
  let working;
  const available = () => rows.filter(r => !r.label.hidden && (!reviewed || r.proposal));
  const chosen = () => available().filter(r => r.check.checked);
  const failures = () => rows.filter(r => r.failed);
  function update() {
    const count = chosen().length;
    const total = available().length;
    const failed = failures().length;
    const applied = rows.filter(r => r.applied).length;
    ui(select, count === total ? '取消全选' : '全选');
    select.hidden = !total || Boolean(working);
    retry.hidden = !failed || Boolean(working);
    cancel.disabled = working === 'apply';
    ui(cancel, working === 'preview' ? '取消预览' : reviewed && !total ? '关闭' : '取消');
    ui(confirm, !model ? '前往设置' : reviewed ? '移动所选' : '预览建议');
    confirm.hidden = Boolean(working) || Boolean(model && !total);
    confirm.disabled = Boolean(model && !count);
    list.hidden = !rows.length;
    toolbar.hidden = !model;
    if (working) return;
    for (const r of rows) r.check.disabled = reviewed && !r.proposal;
    if (!rows.length) {
      if (model) ui(note, '暂无可整理的会话。已归档、已退出、跨工具接续和手动改过分类名的会话会保留原样。');
      return;
    }
    ui(status, [
      applied && '已移动 ' + applied + ' 个',
      total && '已选 ' + count + ' / ' + total + ' 个会话',
      failed && failed + ' 个失败',
    ].filter(Boolean).join(' · ') || '没有需要移动的会话');
  }

  async function run(action, batch) {
    if (working || !batch.length) return;
    working = action;
    if (!reviewed) for (const r of rows) r.label.hidden = !r.check.checked;
    for (const r of rows) r.check.disabled = true;
    update();
    let next = 0, done = 0;
    const progress = () => {
      ui(status, (action === 'preview' ? '正在分类 ' : '正在移动 ') + done + ' / ' + batch.length);
    };
    progress();
    async function work() {
      while (next < batch.length && !pending.aborted) {
        const row = batch[next++];
        const { session, detail, check } = row;
        const previous = session.category || '';
        const body = { action, provider: model.provider, model: model.model, title: session.title, previous };
        ui(detail, action === 'preview' ? '分类中…' : '移动中…');
        detail.classList.remove('failed');
        row.failed = false;
        try {
          const result = await invoke(session, {
            ...body, ...(action === 'preview' ? { categories } : row.proposal),
          }, pending);
          if (pending.aborted) return;
          row.proposal = null;
          if (action === 'apply') {
            if (!result.applied) throw new Error('请刷新列表后重试');
            row.applied = true;
            ui(detail, '已移动');
          } else if (result.category && result.proof) {
            row.proposal = result;
            const before = previous || '未分类';
            ui(detail, before + ' → ', '', (previous || translateLabel(before)) + ' → ');
            detail.append(node('strong', '', result.category));
          } else ui(detail, result.skipped ? '已跳过' : '无需移动');
        } catch (error) {
          if (pending.aborted) return;
          row.failed = true;
          row.proposal = null;
          detail.classList.add('failed');
          ui(detail, error.name === 'TimeoutError' ? '请求超时' : error.message || '暂时无法分类');
        }
        check.checked = false;
        if (row.proposal) {
          const next = ' → ' + row.proposal.category;
          ui(detail, (previous || '未分类') + next, 'title', (previous || translateLabel('未分类')) + next);
        } else ui(detail, original(detail), 'title');
        done++;
        progress();
      }
    }
    // Limit simultaneous model requests. Apply one move at a time, under
    // the same lock as a manual folder rename.
    await Promise.all(action === 'preview' ? [work(), work()] : [work()]);
    if (pending.aborted) return;
    working = null;
    reviewed = true;
    ui(note, '勾选要移动的会话。标题和消息会保留。');
    if (action === 'apply') {
      void host.refresh();
      if (!failures().length) return dialog.close();
    }
    update();
  }
  list.addEventListener('change', update);
  select.onclick = () => {
    const all = available();
    const target = !all.every(r => r.check.checked);
    for (const r of all) r.check.checked = target;
    update();
  };
  retry.onclick = () => run('preview', failures());
  confirm.onclick = () => {
    if (model) return run(reviewed ? 'apply' : 'preview', chosen());
    dialog.close();
    document.getElementById('open-settings').click();
    document.getElementById('routing-tab').click();
  };
  cancel.onclick = () => { controller.abort(); dialog.close(); };
  dialog.oncancel = event => {
    if (working === 'apply') event.preventDefault();
    else controller.abort();
  };
  dialog.onclose = () => {
    controller.abort();
    dialog.remove();
    if (!document.querySelector('dialog[open]')) {
      (document.getElementById('review-categories') || document.getElementById('rail-view'))?.focus({ preventScroll: true });
    }
  };
  signal.addEventListener('abort', () => dialog.close(), { signal: controller.signal });
  update();
  document.body.append(dialog);
  dialog.showModal();
}

export function activate(context) {
  const { signal } = context;
  const hint = document.getElementById('category-review-hint');
  const menu = document.getElementById('rail-choices');
  const search = document.getElementById('list-search');
  const css = node('link');
  css.rel = 'stylesheet';
  css.href = '/extensions/category-review.css';
  const trigger = node('button', 'button subtle icon-button rail-reclassify');
  trigger.id = 'review-categories';
  trigger.type = 'button';
  trigger.setAttribute('aria-haspopup', 'dialog');
  ui(trigger, '重新分类', 'title');
  ui(trigger, '重新分类', 'aria-label');
  const glyph = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  glyph.setAttribute('viewBox', '0 0 24 24');
  glyph.setAttribute('width', '15');
  glyph.setAttribute('height', '15');
  glyph.setAttribute('fill', 'none');
  glyph.setAttribute('stroke', 'currentColor');
  glyph.setAttribute('stroke-width', '1.75');
  glyph.setAttribute('stroke-linecap', 'round');
  glyph.setAttribute('stroke-linejoin', 'round');
  glyph.setAttribute('aria-hidden', 'true');
  const path = document.createElementNS(glyph.namespaceURI, 'path');
  path.setAttribute('d', 'M3 18V6a1.5 1.5 0 0 1 1.5-1.5h5l2 2h8A1.5 1.5 0 0 1 21 8v3m-18 0h18M15 16l2 2 4-4');
  glyph.append(path);
  trigger.append(glyph);
  trigger.addEventListener('click', () => {
    openReview(context);
  }, { signal });
  document.head.append(css);
  if (search) search.before(trigger);
  else menu?.after(trigger);
  if (hint) hint.hidden = false;
  signal.addEventListener('abort', () => {
    trigger.remove();
    css.remove();
    if (hint) hint.hidden = true;
  }, { once: true });
}
