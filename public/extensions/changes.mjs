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

function navigatorFor(kind, zh, en, keys, move) {
  const el = node('div', 'changes-nav ' + kind);
  const count = node('span');
  count.setAttribute('role', 'status');
  count.tabIndex = -1;
  const controls = [-1, 1].map((delta, i) => {
    const label = (i ? '下一个' : '上一个') + zh;
    const translated = (i ? 'Next ' : 'Previous ') + en;
    const control = button('', label, i ? '›' : '‹', translated);
    ui(control, label + '  ' + keys[i], 'title', translated + '  ' + keys[i]);
    control.setAttribute('aria-keyshortcuts', keys[i]);
    control.onclick = () => move(delta);
    return control;
  });
  el.append(controls[0], count, controls[1]);
  function update(index = -1, length = 0) {
    const focused = document.activeElement;
    el.hidden = length < 2 || index < 0;
    const position = ' ' + (index + 1) + '/' + length;
    ui(count, zh + position, '', en[0].toUpperCase() + en.slice(1) + position);
    controls[0].disabled = index <= 0;
    controls[1].disabled = index >= length - 1;
    // Chrome can blur a disabled end button on the next frame. Keep
    // shortcuts inside the dialog without activating the opposite button.
    if (!el.hidden && controls.includes(focused) && focused.disabled) count.focus({ preventScroll: true });
  }
  update();
  return { el, update };
}

function showPatch(area, summary, result, nav, position) {
  if (result.error) { ui(area, result.error); return; }
  if (result.binary) { ui(area, '二进制文件，无法显示文本差异。'); return; }
  const { rows, additions, removals } = patchLines(result.patch);
  summary.replaceChildren(node('span', 'diff-add', '+' + additions), node('span', 'diff-remove', '−' + removals));
  if (!rows.length) { ui(area, '仅文件属性发生变化。'); return; }
  if (rows.length > 2000) { ui(area, '超过 2,000 行，请在终端查看完整差异。'); return; }
  const code = node('pre', 'patch-lines');
  ui(code, '代码差异', 'aria-label');
  code.tabIndex = 0;
  const hunks = [];
  for (const row of rows) {
    const line = node('span', 'patch-row ' + row.kind, row.text);
    line.dataset.lines = row.kind === 'hunk' || row.kind === 'note' ? '' :
      String(row.oldLine ?? '').padStart(4) + ' ' + String(row.newLine ?? '').padStart(4);
    code.append(line);
    if (row.kind === 'hunk') hunks.push(line);
  }
  area.replaceChildren(code);
  if (!hunks.length) return;
  let index;
  let top;
  function mark(i) {
    if (index === i) return;
    hunks[index]?.removeAttribute('aria-current');
    index = i;
    hunks[i].setAttribute('aria-current', 'true');
    nav.update(i, hunks.length);
  }
  function jump(i, offset = 0) {
    if (!hunks[i]) return;
    mark(i);
    code.scrollTop = hunks[i].offsetTop + offset;
    // Multiple hunks can share the same scroll position near the end.
    top = code.scrollTop;
  }
  function sync() {
    if (!code.isConnected || top === code.scrollTop) return;
    top = code.scrollTop;
    let i = index;
    while (i > 0 && hunks[i].offsetTop > top + 1) i--;
    while (i + 1 < hunks.length && hunks[i + 1].offsetTop <= top + 1) i++;
    mark(i);
  }
  code.onscroll = sync;
  // Prefer the same hunk if earlier hunks changed. Preserve the viewport
  // relative to its heading, including horizontal scroll in long lines.
  const same = position ? hunks.findIndex(h => h.textContent === position.header) : -1;
  jump(same >= 0 ? same : Math.min(position?.index ?? 0, hunks.length - 1), position?.offset);
  code.scrollLeft = position?.left ?? 0;
  return {
    move: delta => jump(index + delta),
    position() {
      sync();
      return { index, header: hunks[index].textContent, offset: top - hunks[index].offsetTop, left: code.scrollLeft };
    },
  };
}

const searchable = text => text.normalize('NFC').toLowerCase();

export function visibleFiles(files, query) {
  const term = searchable(query.trim());
  const matches = term ? files.filter(item => searchable(item.name).includes(term)) : files;
  return Object.keys(groups).flatMap(key => matches.filter(item => item.group === key));
}

function createViewer(activeSession, invoke, signal) {
  const session = activeSession();
  const { id, createdAt, harness, cwd, revision = '' } = session || {};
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
  const sidebar = node('nav', 'changes-sidebar');
  ui(sidebar, '改动文件', 'aria-label');
  const filter = node('input', 'changes-filter');
  filter.type = 'search';
  filter.autocomplete = 'off';
  filter.spellcheck = false;
  filter.setAttribute('aria-keyshortcuts', '/');
  ui(filter, '筛选文件路径', 'aria-label', 'Filter file paths');
  ui(filter, '筛选文件路径', 'placeholder', 'Filter file paths');
  const list = node('div', 'changes-list');
  sidebar.append(filter, list);
  const detail = node('section', 'changes-detail');
  const heading = node('div', 'patch-header');
  const back = button('changes-back', '返回文件列表', '‹ 文件');
  const name = ui(node('strong', ''), '差异预览');
  const summary = node('span', 'patch-count');
  heading.append(back, name, summary);
  const area = node('div', 'patch-body');
  summary.setAttribute('role', 'status');
  detail.append(heading, area);
  content.append(sidebar, detail);
  const footer = node('footer');
  const scope = ui(node('span', ''), '包含该目录下所有改动，可能来自其他会话。');
  const filesNav = navigatorFor('files-nav', '文件', 'file', '[]', move);
  const hunksNav = navigatorFor('hunks-nav', '改动块', 'hunk', ',.', delta => patch?.move(delta));
  const tools = node('div', 'changes-tools');
  tools.append(filesNav.el, hunksNav.el);
  footer.append(scope, tools);
  dialog.append(header, content, footer);
  document.body.append(dialog);

  let current;
  let snapshot;
  let visible = [];
  let selected;
  let patch;
  const rows = new Map();
  function valid() {
    const now = activeSession();
    return now && !now.archived && now.state !== 'finished' && now.id === id &&
      now.createdAt === createdAt && now.cwd === cwd && now.harness === harness && (now.revision || '') === revision;
  }
  const request = async (body, display, apply) => {
    current?.abort();
    const request = current = new AbortController();
    const cancel = AbortSignal.any([signal, request.signal]);
    try {
      if (!valid()) throw new Error('会话已变化，请重新预览。');
      const result = await invoke(session, { createdAt, harness, cwd, revision, ...body }, cancel);
      if (cancel.aborted || !dialog.open) return;
      if (!valid()) throw new Error('会话已变化，请重新预览。');
      apply(result);
    } catch (error) {
      if (!cancel.aborted && dialog.open) {
        if (display === list) {
          reset();
          snapshot = null;
          rows.clear();
        }
        ui(display, error.message);
      }
    }
  };

  function reset(switchingFile = false) {
    rows.get(selected?.id)?.removeAttribute('aria-current');
    selected = patch = null;
    if (!switchingFile) filesNav.update();
    hunksNav.update();
    summary.replaceChildren();
    ui(name, '差异预览');
    name.removeAttribute('title');
    ui(area, '选择左侧文件查看改动。');
    delete dialog.dataset.preview;
  }

  function highlight() {
    const index = visible.indexOf(selected);
    filesNav.update(index, visible.length);
    rows.get(selected?.id)?.setAttribute('aria-current', 'true');
  }

  function select(item, previous) {
    if (!item) return;
    const focusFile = list.contains(document.activeElement) || area.contains(document.activeElement) ||
      hunksNav.el.contains(document.activeElement);
    current?.abort();
    reset(true);
    selected = item;
    highlight();
    name.title = item.name;
    ui(name, groups[item.group] + ' · ' + item.name, '', translateLabel(groups[item.group]) + ' · ' + item.name);
    dialog.dataset.preview = 'true';
    const row = rows.get(item.id);
    if (!previous && getComputedStyle(back).display !== 'none') back.focus({ preventScroll: true });
    else if (focusFile) row.focus({ preventScroll: true });
    row.scrollIntoView({ block: 'nearest' });
    if (item.group === 'untracked') { ui(area, '未跟踪的文件只显示名称。'); return; }
    if (item.group === 'conflict') { ui(area, '此文件有合并冲突，请在原生工具中查看。'); return; }
    const show = result => { patch = showPatch(area, summary, result, hunksNav, previous?.position); };
    if (previous?.preview) show(previous.preview);
    else {
      ui(area, '读取差异…');
      void request({ file: item.id }, area, show);
    }
  }

  function move(delta) {
    if (selected) select(visible[visible.indexOf(selected) + delta]);
  }

  function render() {
    if (!snapshot) return;
    const { files, skipped } = snapshot;
    visible = visibleFiles(files, filter.value);
    list.replaceChildren();
    if (selected && !visible.includes(selected)) {
      current?.abort();
      reset();
    }
    if (!files.length) {
      ui(list, skipped ? '没有可显示的文件。' : '工作区没有改动。');
      ui(area, '可以关闭预览，继续当前任务。');
    } else if (!visible.length) {
      ui(list, '没有匹配的文件。', '', 'No matching files.');
    }
    let previous;
    for (const item of visible) {
      const label = groups[item.group];
      if (previous !== item.group) {
        previous = item.group;
        const count = visible.filter(file => file.group === previous).length;
        list.append(ui(node('h3', ''), label + ' · ' + count));
      }
      if (rows.has(item.id)) {
        list.append(rows.get(item.id));
        continue;
      }
      const row = button('changes-file', label + ' · ' + item.name, '', translateLabel(label) + ' · ' + item.name);
      const path = item.name.replace(/\/$/, '');
      const split = path.lastIndexOf('/') + 1;
      const code = node('span', 'changes-state', item.state);
      ui(code, states[item.state] || label, 'title');
      row.append(code, node('span', 'changes-name', item.name.slice(split)));
      if (split) row.append(node('span', 'changes-folder', path.slice(0, split - 1)));
      row.addEventListener('click', () => select(item));
      rows.set(item.id, row);
      list.append(row);
    }
    if (skipped) list.append(ui(node('p', ''), '另有 ' + skipped + ' 项未显示。'));
    if (selected) highlight();
  }

  function load() {
    const resume = selected?.id;
    if (!session) {
      ui(list, '先选择一个任务。');
      refresh.disabled = true;
      return;
    }
    if (!snapshot) {
      reset();
      ui(list, '读取工作区…');
    }
    // Keep the existing preview readable during refresh. Choosing a
    // different file cancels this request, even if its result is late.
    refresh.disabled = true;
    void request(resume ? { resume } : {}, list, data => {
      const position = patch?.position();
      const scroll = list.scrollTop;
      reset();
      rows.clear();
      snapshot = { files: data.files, skipped: data.skipped };
      sub.textContent = [data.directory, data.branch].filter(Boolean).join('  /  ');
      sub.title = session.cwd;
      render();
      list.scrollTop = scroll;
      if (resume) select(visible.find(item => item.id === resume), { preview: data.preview, position });
    }).finally(() => { refresh.disabled = false; });
  }
  filter.oninput = () => { render(); list.scrollTop = 0; };
  dialog.addEventListener('keydown', event => {
    if (event.isComposing || event.ctrlKey || event.altKey || event.metaKey) return;
    if (event.target === filter) {
      if (event.key === 'Enter' && !event.repeat && snapshot && visible.length) {
        event.preventDefault();
        rows.get(visible[0].id).focus();
        select(visible[0]);
      } else if (event.key === 'Escape' && filter.value) {
        event.preventDefault();
        filter.value = '';
        render();
      }
      return;
    }
    if (event.key === '/' && filter.getClientRects().length) filter.focus();
    else if (!event.repeat && (event.key === '[' || event.key === ']')) move(event.key === '[' ? -1 : 1);
    else if (event.key === ',' || event.key === '.') patch?.move(event.key === ',' ? -1 : 1);
    else return;
    event.preventDefault();
  });
  back.addEventListener('click', () => {
    const row = rows.get(selected?.id);
    current?.abort();
    reset();
    row?.focus({ preventScroll: true });
    row?.scrollIntoView({ block: 'nearest' });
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
  const triggers = ['hub-side-close'].map(id => {
    const anchor = document.getElementById(id);
    if (!anchor) return null;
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
      const viewer = dialog = createViewer(() => activeSession(id === 'hub-side-close'), invoke, signal);
      viewer.addEventListener('close', () => {
        if (dialog === viewer) dialog = null;
      }, { once: true });
    });
    anchor.before(trigger);
    return trigger;
  }).filter(Boolean);
  signal.addEventListener('abort', () => {
    dialog?.close();
    style.remove();
    for (const button of triggers) button.remove();
  }, { once: true });
}
