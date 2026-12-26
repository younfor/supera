const LANG_ALIASES = {
  js: 'javascript', mjs: 'javascript', cjs: 'javascript', jsx: 'javascript',
  ts: 'typescript', mts: 'typescript', tsx: 'typescript',
  py: 'python', rb: 'ruby', rs: 'rust', sh: 'bash', zsh: 'bash', shell: 'bash',
  yml: 'yaml', md: 'markdown', htm: 'html', xml: 'html', svg: 'html',
};

const KEYWORDS = {
  javascript: new Set(['async', 'await', 'break', 'case', 'catch', 'class', 'const', 'continue', 'debugger', 'default', 'delete', 'do', 'else', 'export', 'extends', 'false', 'finally', 'for', 'from', 'function', 'if', 'import', 'in', 'instanceof', 'let', 'new', 'null', 'of', 'return', 'static', 'super', 'switch', 'this', 'throw', 'true', 'try', 'typeof', 'undefined', 'var', 'void', 'while', 'yield']),
  typescript: new Set(['abstract', 'any', 'as', 'async', 'await', 'boolean', 'break', 'case', 'catch', 'class', 'const', 'continue', 'declare', 'default', 'delete', 'do', 'else', 'enum', 'export', 'extends', 'false', 'finally', 'for', 'from', 'function', 'if', 'implements', 'import', 'in', 'infer', 'instanceof', 'interface', 'is', 'keyof', 'let', 'module', 'namespace', 'never', 'new', 'null', 'number', 'object', 'of', 'private', 'protected', 'public', 'readonly', 'return', 'static', 'string', 'super', 'switch', 'this', 'throw', 'true', 'try', 'type', 'typeof', 'undefined', 'unknown', 'var', 'void', 'while', 'yield']),
  python: new Set(['and', 'as', 'assert', 'async', 'await', 'break', 'class', 'continue', 'def', 'del', 'elif', 'else', 'except', 'False', 'finally', 'for', 'from', 'global', 'if', 'import', 'in', 'is', 'lambda', 'None', 'nonlocal', 'not', 'or', 'pass', 'raise', 'return', 'True', 'try', 'while', 'with', 'yield']),
  rust: new Set(['as', 'async', 'await', 'break', 'const', 'continue', 'crate', 'dyn', 'else', 'enum', 'extern', 'false', 'fn', 'for', 'if', 'impl', 'in', 'let', 'loop', 'match', 'mod', 'move', 'mut', 'pub', 'ref', 'return', 'self', 'Self', 'static', 'struct', 'super', 'trait', 'true', 'type', 'unsafe', 'use', 'where', 'while']),
  go: new Set(['break', 'case', 'chan', 'const', 'continue', 'default', 'defer', 'else', 'fallthrough', 'false', 'for', 'func', 'go', 'goto', 'if', 'import', 'interface', 'map', 'nil', 'package', 'range', 'return', 'select', 'struct', 'switch', 'true', 'type', 'var']),
  bash: new Set(['case', 'do', 'done', 'elif', 'else', 'esac', 'export', 'fi', 'for', 'function', 'if', 'in', 'local', 'readonly', 'return', 'select', 'set', 'then', 'until', 'while', 'true', 'false']),
  sql: new Set(['SELECT', 'FROM', 'WHERE', 'INSERT', 'INTO', 'VALUES', 'UPDATE', 'SET', 'DELETE', 'CREATE', 'TABLE', 'DROP', 'ALTER', 'JOIN', 'LEFT', 'RIGHT', 'INNER', 'OUTER', 'ON', 'AS', 'ORDER', 'BY', 'GROUP', 'HAVING', 'LIMIT', 'OFFSET', 'AND', 'OR', 'NOT', 'NULL', 'IN', 'IS', 'LIKE', 'DISTINCT', 'UNION', 'ALL', 'CASE', 'WHEN', 'THEN', 'ELSE', 'END', 'PRIMARY', 'KEY', 'INDEX']),
};

const HASH_COMMENTS = new Set(['python', 'bash', 'yaml', 'ruby', 'toml']);
const DASH_COMMENTS = new Set(['sql']);

function makeTokenPattern(lang) {
  if (lang === 'json') {
    return /("(?:\\.|[^"\\])*")(\s*:)?|\b(true|false|null)\b|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/g;
  }
  if (lang === 'css') {
    return /(\/\*[\s\S]*?\*\/)|("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*')|(--[a-zA-Z0-9_-]+)|(#[0-9a-fA-F]{3,8}\b)|(\b\d+(?:\.\d+)?(?:px|rem|em|%|vh|vw|dvh|ms|s|deg)?\b)|(@[a-zA-Z-]+)/g;
  }
  if (lang === 'html') {
    return /(<!--[\s\S]*?-->)|(<\/?[a-zA-Z][a-zA-Z0-9:-]*|\/>|>)|(\b[a-zA-Z_:][-a-zA-Z0-9_:.]*(?=\s*=))|("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*')/g;
  }
  if (lang === 'diff') {
    return /(^(?:@@[^\n]*@@|\+\+\+[^\n]*|---[^\n]*|\+[^\n]*|-[^\n]*))/gm;
  }
  const parts = [];
  if (HASH_COMMENTS.has(lang)) parts.push('(#[^\\n]*)');
  else if (DASH_COMMENTS.has(lang)) parts.push('(--[^\\n]*|\\/\\*[\\s\\S]*?\\*\\/)');
  else parts.push('(\\/\\/[^\\n]*|\\/\\*[\\s\\S]*?\\*\\/)');
  parts.push('(`(?:\\\\.|[^`\\\\])*`|"(?:\\\\.|[^"\\\\])*"|\'(?:\\\\.|[^\'\\\\])*\')');
  parts.push('(\\b0[xX][0-9a-fA-F_]+\\b|\\b\\d+(?:\\.\\d+)?(?:[eE][+-]?\\d+)?\\b)');
  parts.push('(\\b[A-Za-z_$][A-Za-z0-9_$]*\\b)');
  return new RegExp(parts.join('|'), 'g');
}

function span(cls, text) {
  const node = document.createElement('span');
  node.className = cls;
  node.textContent = text;
  return node;
}

export function highlightToFragment(text, rawLang = '') {
  const fragment = document.createDocumentFragment();
  if (!text) return fragment;
  // Skip tokenization on very large blobs to keep frame times fast.
  if (text.length > 48_000) {
    fragment.append(document.createTextNode(text));
    return fragment;
  }
  const key = rawLang.trim().toLowerCase();
  const lang = LANG_ALIASES[key] || key;
  const kw = KEYWORDS[lang];
  const regex = makeTokenPattern(lang);
  let last = 0;

  for (const match of text.matchAll(regex)) {
    const start = match.index;
    if (start > last) fragment.append(document.createTextNode(text.slice(last, start)));
    const full = match[0];

    if (lang === 'json') {
      if (match[1] && match[2]) {
        fragment.append(span('cx-tok-attr', match[1]), document.createTextNode(match[2]));
      } else if (match[1]) {
        fragment.append(span('cx-tok-str', full));
      } else if (match[3]) {
        fragment.append(span('cx-tok-kw', full));
      } else {
        fragment.append(span('cx-tok-num', full));
      }
    } else if (lang === 'css') {
      if (match[1]) fragment.append(span('cx-tok-com', full));
      else if (match[2]) fragment.append(span('cx-tok-str', full));
      else if (match[3]) fragment.append(span('cx-tok-attr', full));
      else if (match[4] || match[5]) fragment.append(span('cx-tok-num', full));
      else fragment.append(span('cx-tok-kw', full));
    } else if (lang === 'html') {
      if (match[1]) fragment.append(span('cx-tok-com', full));
      else if (match[2]) fragment.append(span('cx-tok-kw', full));
      else if (match[3]) fragment.append(span('cx-tok-attr', full));
      else fragment.append(span('cx-tok-str', full));
    } else if (lang === 'diff') {
      if (full.startsWith('@@')) fragment.append(span('cx-tok-attr', full));
      else if (full.startsWith('+') && !full.startsWith('+++')) fragment.append(span('cx-tok-add', full));
      else if (full.startsWith('-') && !full.startsWith('---')) fragment.append(span('cx-tok-del', full));
      else fragment.append(span('cx-tok-com', full));
    } else {
      if (match[1]) {
        fragment.append(span('cx-tok-com', full));
      } else if (match[2]) {
        fragment.append(span('cx-tok-str', full));
      } else if (match[3]) {
        fragment.append(span('cx-tok-num', full));
      } else if (match[4]) {
        const check = lang === 'sql' ? full.toUpperCase() : full;
        if (kw?.has(check)) {
          fragment.append(span('cx-tok-kw', full));
        } else if (/^[A-Z][A-Za-z0-9_]*$/.test(full) && lang !== 'sql') {
          fragment.append(span('cx-tok-type', full));
        } else if (text[start + full.length] === '(') {
          fragment.append(span('cx-tok-fn', full));
        } else {
          fragment.append(document.createTextNode(full));
        }
      } else {
        fragment.append(document.createTextNode(full));
      }
    }
    last = start + full.length;
  }

  if (last < text.length) fragment.append(document.createTextNode(text.slice(last)));
  return fragment;
}

const COPY_SVG = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>';
const CHECK_SVG = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 6 9 17l-5-5"/></svg>';

function makeCopyButton(getText) {
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'cx-copy-btn';
  btn.title = '复制代码';
  btn.setAttribute('aria-label', '复制代码');
  const icon = document.createElement('span');
  icon.className = 'cx-copy-icon';
  icon.innerHTML = COPY_SVG;
  const label = document.createElement('span');
  label.textContent = '复制';
  btn.append(icon, label);
  let timer;
  btn.addEventListener('click', async event => {
    event.stopPropagation();
    try {
      await navigator.clipboard.writeText(getText());
      icon.innerHTML = CHECK_SVG;
      label.textContent = '已复制';
      btn.dataset.copied = 'true';
    } catch {
      label.textContent = '复制失败';
    }
    clearTimeout(timer);
    timer = setTimeout(() => {
      icon.innerHTML = COPY_SVG;
      label.textContent = '复制';
      delete btn.dataset.copied;
    }, 1600);
  });
  return btn;
}

export function decorateCodeBlocks(container) {
  if (!container) return;
  for (const pre of container.querySelectorAll('pre.chat-code')) {
    const code = pre.querySelector('code');
    if (!code) continue;
    const raw = code.textContent || '';
    const lang = pre.dataset.language || '';
    if (pre.parentElement?.classList.contains('cx-code-card') && pre.dataset.highlighted === String(raw.length) + ':' + lang) {
      continue;
    }
    code.replaceChildren(highlightToFragment(raw, lang));
    pre.dataset.highlighted = String(raw.length) + ':' + lang;
    pre.dataset.rawSource = raw;
    if (pre.parentElement?.classList.contains('cx-code-card')) continue;
    const card = document.createElement('div');
    card.className = 'cx-code-card';
    const header = document.createElement('div');
    header.className = 'cx-code-head';
    const langEl = document.createElement('span');
    langEl.className = 'cx-code-lang';
    langEl.textContent = lang || 'text';
    header.append(langEl, makeCopyButton(() => pre.dataset.rawSource || code.textContent || ''));
    pre.replaceWith(card);
    card.append(header, pre);
  }
}
