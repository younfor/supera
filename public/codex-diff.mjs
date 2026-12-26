import { highlightToFragment } from './codex-highlight.mjs';

const EXT_LANG = {
  js: 'javascript', mjs: 'javascript', cjs: 'javascript', jsx: 'javascript',
  ts: 'typescript', mts: 'typescript', tsx: 'typescript',
  py: 'python', rs: 'rust', go: 'go', sh: 'bash', zsh: 'bash',
  json: 'json', html: 'html', htm: 'html', xml: 'html', svg: 'html',
  css: 'css', sql: 'sql', yml: 'yaml', yaml: 'yaml', rb: 'ruby',
};

function langFromPath(path = '') {
  const ext = path.split('.').pop()?.toLowerCase() || '';
  return EXT_LANG[ext] || '';
}

export function parseUnifiedDiff(diffText) {
  if (typeof diffText !== 'string' || !diffText.trim()) return [];
  const rows = [];
  let oldLine = 0;
  let newLine = 0;
  let inHunk = false;

  for (const raw of diffText.split('\n')) {
    if (raw.startsWith('diff --git ') || raw.startsWith('index ') || raw.startsWith('--- ') || raw.startsWith('+++ ')) {
      continue;
    }
    const hunk = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@(.*)$/.exec(raw);
    if (hunk) {
      oldLine = Number(hunk[1]);
      newLine = Number(hunk[2]);
      inHunk = true;
      rows.push({ kind: 'hunk', oldNum: '', newNum: '', sign: '', text: raw });
      continue;
    }
    if (!inHunk) {
      if (raw.startsWith('+')) {
        rows.push({ kind: 'add', oldNum: '', newNum: ++newLine, sign: '+', text: raw.slice(1) });
      } else if (raw.startsWith('-')) {
        rows.push({ kind: 'del', oldNum: ++oldLine, newNum: '', sign: '-', text: raw.slice(1) });
      } else if (raw) {
        rows.push({ kind: 'ctx', oldNum: ++oldLine, newNum: ++newLine, sign: ' ', text: raw.startsWith(' ') ? raw.slice(1) : raw });
      }
      continue;
    }
    if (raw.startsWith('+')) {
      rows.push({ kind: 'add', oldNum: '', newNum: newLine++, sign: '+', text: raw.slice(1) });
    } else if (raw.startsWith('-')) {
      rows.push({ kind: 'del', oldNum: oldLine++, newNum: '', sign: '-', text: raw.slice(1) });
    } else if (raw.startsWith('\\')) {
      rows.push({ kind: 'hunk', oldNum: '', newNum: '', sign: '', text: raw });
    } else {
      rows.push({ kind: 'ctx', oldNum: oldLine++, newNum: newLine++, sign: ' ', text: raw.startsWith(' ') ? raw.slice(1) : raw });
    }
  }
  return rows;
}

export function parseMultiFileDiff(diffText) {
  if (typeof diffText !== 'string' || !diffText.trim()) return [];
  const blocks = diffText.split(/(?=^diff --git )/m).filter(Boolean);
  const files = [];
  for (const block of blocks) {
    const m = /^diff --git a\/(.+?) b\/(.+)$/m.exec(block);
    const plus = /^\+\+\+ (?:b\/)?(.+)$/m.exec(block);
    const minus = /^--- (?:a\/)?(.+)$/m.exec(block);
    const path = (plus && plus[1] !== '/dev/null' ? plus[1] : (m?.[2] || minus?.[1] || 'file')).trim();
    const kind = minus?.[1] === '/dev/null' ? 'add' : plus?.[1] === '/dev/null' ? 'delete' : 'update';
    let added = 0;
    let removed = 0;
    for (const line of block.split('\n')) {
      if (line.startsWith('+++') || line.startsWith('---') || line.startsWith('@@')) continue;
      if (line.startsWith('+')) added++;
      else if (line.startsWith('-')) removed++;
    }
    files.push({ path, kind, added, removed, diff: block });
  }
  return files;
}

export function renderDiffStats(added, removed) {
  const wrap = document.createElement('span');
  wrap.className = 'cx-diff-stats';
  if (added > 0) {
    const plus = document.createElement('span');
    plus.className = 'cx-stat-add';
    plus.textContent = '+' + added;
    wrap.append(plus);
  }
  if (removed > 0) {
    const minus = document.createElement('span');
    minus.className = 'cx-stat-del';
    minus.textContent = '-' + removed;
    wrap.append(minus);
  }
  return wrap;
}

export function renderDiffBody(change, { maxLines = 180 } = {}) {
  const wrap = document.createElement('div');
  wrap.className = 'cx-diff-body';
  const rows = parseUnifiedDiff(change.diff || '');
  if (!rows.length) {
    const empty = document.createElement('div');
    empty.className = 'cx-diff-empty';
    empty.textContent = change.kind === 'delete' ? '文件已删除' : '暂无可展示的代码差异';
    wrap.append(empty);
    return wrap;
  }

  const lang = langFromPath(change.path);
  const table = document.createElement('div');
  table.className = 'cx-diff-table';

  const appendRows = list => {
    const frag = document.createDocumentFragment();
    for (const row of list) {
      const line = document.createElement('div');
      line.className = 'cx-diff-row cx-diff-' + row.kind;
      if (row.kind === 'hunk') {
        const cell = document.createElement('span');
        cell.className = 'cx-diff-hunk-text';
        cell.textContent = row.text;
        line.append(cell);
      } else {
        const oldEl = document.createElement('span');
        oldEl.className = 'cx-diff-ln';
        oldEl.textContent = row.oldNum === '' ? '' : String(row.oldNum);
        const newEl = document.createElement('span');
        newEl.className = 'cx-diff-ln';
        newEl.textContent = row.newNum === '' ? '' : String(row.newNum);
        const signEl = document.createElement('span');
        signEl.className = 'cx-diff-sign';
        signEl.textContent = row.sign;
        const codeEl = document.createElement('span');
        codeEl.className = 'cx-diff-code';
        if (lang && row.text.length < 400) codeEl.append(highlightToFragment(row.text, lang));
        else codeEl.textContent = row.text;
        line.append(oldEl, newEl, signEl, codeEl);
      }
      frag.append(line);
    }
    table.append(frag);
  };

  appendRows(rows.slice(0, maxLines));
  wrap.append(table);

  if (rows.length > maxLines) {
    const more = document.createElement('button');
    more.type = 'button';
    more.className = 'cx-diff-more';
    more.textContent = `展开剩余 ${rows.length - maxLines} 行`;
    more.addEventListener('click', () => {
      appendRows(rows.slice(maxLines));
      more.remove();
    });
    wrap.append(more);
  }
  if (change.truncated) {
    const note = document.createElement('div');
    note.className = 'cx-diff-truncated';
    note.textContent = '差异较长，已截断预览';
    wrap.append(note);
  }
  return wrap;
}
