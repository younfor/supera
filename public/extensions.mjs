// Only bundled modules may be activated. A preference is a boolean, never
// a script name or a URL supplied by the workspace, model or storage.
const catalog = [
  {
    id: 'suggestions', title: '会话建议', defaultOn: true,
    note: '匹配不明确时，按标题和分类排列候选会话。选择后才会发送。',
    load: () => import('./extensions/suggestions.mjs'),
  },
  {
    id: 'code', title: '代码块工具', defaultOn: true,
    note: '单独复制代码、切换换行，或收起较长的代码块。',
    load: () => import('./extensions/code.mjs'),
  },
  {
    id: 'quote', title: '选文引用', defaultOn: true,
    note: '选中回复中的文字，引用到输入框。发送前可以编辑。',
    load: () => import('./extensions/quote.mjs'),
  },
];

export const suggestions = { render: null };
const decorators = new Set();
export function decorateMarkdown(body) {
  for (const decorate of decorators) decorate(body);
}

export function lifecycle({ load, context, error }) {
  let current;
  return async enabled => {
    if (Boolean(current) === enabled) return;
    current?.abort();
    current = undefined;
    if (!enabled) return;
    const controller = current = new AbortController();
    try {
      const plugin = await load();
      if (!controller.signal.aborted) plugin.activate({ ...context, signal: controller.signal });
    } catch (reason) {
      if (current !== controller) return;
      controller.abort();
      current = undefined;
      error(reason);
    }
  };
}

export function mountExtensions(container) {
  const controls = new Map();
  for (const entry of catalog) {
    const key = 'supera.extension.' + entry.id;
    const block = document.createElement('div');
    block.className = 'setting-block';
    const label = document.createElement('label');
    label.className = 'settings-option';
    const title = document.createElement('span');
    title.textContent = entry.title;
    const toggle = document.createElement('input');
    toggle.type = 'checkbox';
    toggle.setAttribute('role', 'switch');
    toggle.id = 'extension-' + entry.id;
    const note = document.createElement('p');
    note.className = 'archive-description';
    note.id = toggle.id + '-note';
    note.setAttribute('role', 'status');
    toggle.setAttribute('aria-describedby', note.id);
    label.append(title, toggle);
    block.append(label, note);
    container.append(block);

    const set = lifecycle({
      load: entry.load,
      context: {
        onSuggestions(render, signal) {
          let cleanup;
          suggestions.render = options => {
            cleanup?.();
            cleanup = render(options);
            return () => { cleanup?.(); cleanup = null; };
          };
          signal.addEventListener('abort', () => {
            cleanup?.();
            cleanup = null;
            suggestions.render = null;
          }, { once: true });
        },
        onMarkdown(decorate, signal) {
          decorators.add(decorate);
          signal.addEventListener('abort', () => decorators.delete(decorate), { once: true });
          document.querySelectorAll('.chat-message-body.markdown').forEach(decorate);
        },
      },
      error() {
        toggle.checked = false;
        note.textContent = '扩展未能启动，请重新开启。';
      },
    });
    function apply(value) {
      toggle.checked = value === null ? entry.defaultOn : value === 'on';
      note.textContent = entry.note;
      void set(toggle.checked);
    }
    toggle.addEventListener('change', () => {
      const value = toggle.checked ? 'on' : 'off';
      apply(value);
      try { localStorage.setItem(key, value); }
      catch { note.textContent = '仅在当前页面生效。'; }
    });
    let value = null;
    try { value = localStorage.getItem(key); } catch { /* Current tab only. */ }
    apply(value);
    controls.set(key, apply);
  }
  window.addEventListener('storage', event => {
    if (event.key === null) for (const apply of controls.values()) apply(null);
    else controls.get(event.key)?.(event.newValue);
  });
}
