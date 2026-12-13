import { ui, translateLabel } from '../i18n.mjs';
const groups = { working: '未暂存', staged: '已暂存', conflict: '有冲突', untracked: '未跟踪' };
const states = { M: '修改', A: '新增', D: '删除', T: '类型变化', U: '冲突', '?': '未跟踪' };

function node(tag, name, text) {
  const el = document.createElement(tag);
  if (name) el.className = name;
  if (text) el.textContent = text;
  return el;
}
function button(name, label, text, en) {
  const el = ui(node('button', name), text);
  el.type = 'button';
  ui(el, label, 'title', en);
  ui(el, label, 'aria-label', en);
  return el;
}

export function patchLines(patch) {
  const rows = [];
  let oldLine;
  let newLine;
  let additions = 0;
  let removals = 0;
  for (const line of patch.split('\n')) {
    const chunk = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(line);
    if (chunk) {
      oldLine = Number(chunk[1]);
      newLine = Number(chunk[2]);
      rows.push({ kind: 'hunk', text: line });
    } else if (oldLine !== undefined && /^[+ -]/.test(line)) {
      const add = line[0] === '+';
      const remove = line[0] === '-';
      if (add) additions++;
      if (remove) removals++;
      rows.push({ kind: add ? 'add' : remove ? 'remove' : 'context', text: line,
        oldLine: add ? null : oldLine++, newLine: remove ? null : newLine++ });
    } else if (line.startsWith('\\ ') || /^(?:old|new|deleted file) mode /.test(line)) {
      rows.push({ kind: 'note', text: line });
    }
  }
  return { rows, additions, removals };
}

function showPatch(area, summary, result) {
  if (result.binary) { ui(area, '二进制文件，无法显示文本差异。'); return; }
  const { rows, additions, removals } = patchLines(result.patch);
  summary.replaceChildren(node('span', 'diff-add', '+' + additions), node('span', 'diff-remove', '−' + removals));
  if (!rows.length) { ui(area, '仅文件属性发生变化。'); return; }
  if (rows.length > 2000) { ui(area, '超过 2,000 行，请在终端查看完整差异。'); return; }
  const code = node('pre', 'patch-lines');
  ui(code, '代码差异', 'aria-label');
  code.tabIndex = 0;
  for (const row of rows) {
    const line = node('span', 'patch-row ' + row.kind, row.text);
    line.dataset.lines = row.kind === 'hunk' || row.kind === 'note' ? '' :
      String(row.oldLine ?? '').padStart(4) + ' ' + String(row.newLine ?? '').padStart(4);
    code.append(line);
  }
  area.replaceChildren(code);
}

function createViewer(session, invoke, signal) {
  const dialog = node('dialog', 'session-dialog changes-dialog');
  dialog.setAttribute('aria-labelledby', 'changes-title');
  const header = node('header');
  const title = ui(node('h2', ''), '工作区改动');
  title.id = 'changes-title';
  const sub = node('span', 'changes-sub', session?.title);
  const refresh = button('changes-refresh', '刷新工作区改动', '刷新');
  const close = button('changes-close', '关闭改动预览', '×');
  header.append(title, sub, refresh, close);
  const content = node('div', 'changes-columns');
  const list = node('nav', 'changes-list');
  ui(list, '改动文件', 'aria-label');
  const detail = node('section', 'changes-detail');
  const heading = node('div', 'patch-header');
  const back = button('changes-back', '返回文件列表', '‹ 文件');
  const name = ui(node('strong', ''), '差异预览');
  const summary = node('span', 'patch-count');
  heading.append(back, name, summary);
  const area = node('div', 'patch-body');
  summary.setAttribute('role', 'status');
  detail.append(heading, area);
  content.append(list, detail);
  const scope = ui(node('footer', ''), '包含该目录下所有改动，可能来自其他会话。');
  dialog.append(header, content, scope);
  document.body.append(dialog);

  let current;
  let selected;
  const request = async (body, display, apply) => {
    current?.abort();
    const request = current = new AbortController();
    const cancel = AbortSignal.any([signal, request.signal]);
    try {
      const result = await invoke(session, body, cancel);
      if (!cancel.aborted) apply(result);
    } catch (error) {
      if (!cancel.aborted) ui(display, error.message);
    }
  };

  function select(row, item) {
    current?.abort();
    selected?.removeAttribute('aria-current');
    selected = row;
    row.setAttribute('aria-current', 'true');
    name.textContent = name.title = item.name;
    summary.replaceChildren();
    dialog.dataset.preview = 'true';
    if (getComputedStyle(back).display !== 'none') back.focus({ preventScroll: true });
    if (item.group === 'untracked') { ui(area, '未跟踪的文件只显示名称。'); return; }
    if (item.group === 'conflict') { ui(area, '此文件有合并冲突，请在原生工具中查看。'); return; }
    ui(area, '读取差异…');
    void request({ file: item.id }, area, result => showPatch(area, summary, result));
  }

  function load() {
    delete dialog.dataset.preview;
    selected = null;
    summary.replaceChildren();
    ui(list, '读取工作区…');
    ui(name, '差异预览');
    name.removeAttribute('title');
    ui(area, '选择左侧文件查看改动。');
    if (!session) {
      ui(list, '先选择一个任务。');
      refresh.disabled = true;
      return;
    }
    void request({}, list, ({ files, directory, branch, skipped }) => {
      sub.textContent = [directory, branch].filter(Boolean).join('  /  ');
      sub.title = session.cwd;
      list.replaceChildren();
      if (!files.length) {
        ui(list, skipped ? '没有可显示的文件。' : '工作区没有改动。');
        ui(area, '可以关闭预览，继续当前任务。');
      }
      for (const [key, label] of Object.entries(groups)) {
        const group = files.filter(item => item.group === key);
        if (!group.length) continue;
        list.append(ui(node('h3', ''), label + ' · ' + group.length));
        for (const item of group) {
          const row = button('changes-file', label + ' · ' + item.name, '', translateLabel(label) + ' · ' + item.name);
          const path = item.name.replace(/\/$/, '');
          const split = path.lastIndexOf('/') + 1;
          const code = node('span', 'changes-state', item.state);
          ui(code, states[item.state] || label, 'title');
          row.append(code, node('span', 'changes-name', item.name.slice(split)));
          if (split) row.append(node('span', 'changes-folder', path.slice(0, split - 1)));
          row.addEventListener('click', () => select(row, item));
          list.append(row);
        }
      }
      if (skipped) list.append(ui(node('p', ''), '另有 ' + skipped + ' 项未显示。'));
    });
  }
  back.addEventListener('click', () => {
    delete dialog.dataset.preview;
    selected?.focus({ preventScroll: true });
  });
  refresh.addEventListener('click', load);
  close.addEventListener('click', () => dialog.close());
  dialog.addEventListener('click', event => { if (event.target === dialog) dialog.close(); });
  dialog.addEventListener('close', () => { current?.abort(); dialog.remove(); }, { once: true });
  dialog.showModal();
  load();
  return dialog;
}

export function activate({ activeSession, invoke, signal }) {
  const style = document.createElement('link');
  style.rel = 'stylesheet';
  style.href = '/extensions/changes.css';
  document.head.append(style);
  let dialog;
  const triggers = ['session-menu', 'hub-side-close'].map(id => {
    const trigger = button('button subtle icon-button workspace-changes', '查看工作区改动');
    const glyph = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    glyph.setAttribute('viewBox', '0 0 24 24');
    glyph.setAttribute('aria-hidden', 'true');
    const path = document.createElementNS(glyph.namespaceURI, 'path');
    path.setAttribute('d', 'M6 3v12m-3 3a3 3 0 1 0 6 0 3 3 0 0 0-6 0ZM15 6a3 3 0 1 0 6 0 3 3 0 0 0-6 0Zm3 3c0 5-6 9-9 9');
    glyph.append(path);
    trigger.append(glyph);
    trigger.addEventListener('click', () => {
      if (dialog?.open) return;
      const viewer = dialog = createViewer(activeSession(id === 'hub-side-close'), invoke, signal);
      viewer.addEventListener('close', () => {
        if (dialog === viewer) dialog = null;
      }, { once: true });
    });
    document.getElementById(id).before(trigger);
    return trigger;
  });
  signal.addEventListener('abort', () => {
    dialog?.close();
    style.remove();
    for (const button of triggers) button.remove();
  }, { once: true });
}
