// Only bundled modules may be activated. A preference is a boolean, never
// a script name or a URL supplied by the workspace, model or storage.
export const conversation = { compact: false, approval: null };

function install(key, value, signal) {
  const previous = conversation[key];
  conversation[key] = value;
  document.dispatchEvent(new Event('conversation-settings'));
  signal.addEventListener('abort', () => {
    conversation[key] = previous;
    document.dispatchEvent(new Event('conversation-settings'));
  }, { once: true });
}

const catalog = [
  {
    id: 'subtasks', title: '原生子任务', workspace: true,
    note: '将子任务收在父会话下。新任务在右栏显示，结束后可查看最近的终端输出。',
    load: () => import('./extensions/subtasks.mjs'),
  },
  {
    id: 'compact', title: '精简汇总', defaultOn: true,
    note: '主栏只展示问题、任务状态和答复。点任务名在右栏查看完整过程。',
    load: async () => ({ activate: ({ signal }) => install('compact', true, signal) }),
  },
  {
    id: 'approvals', title: '命令确认卡片', workspace: true,
    note: '在对话中处理 Codex 的单次本机命令请求。其他确认仍在终端完成。',
    load: () => import('./extensions/approvals.mjs'),
  },
  {
    id: 'changes', title: '工作区改动', workspace: true,
    note: '点会话右上角的 Git 图标查看文件差异。',
    load: () => import('./extensions/changes.mjs'),
  },
  {
    id: 'drafts', title: '刷新后找回草稿', defaultOn: false,
    note: '当前标签页只暂存文字。关闭开关会清除备份。',
    load: () => import('./extensions/drafts.mjs'),
  },
  {
    id: 'directory', title: '显示工作目录', defaultOn: true,
    note: '在标题和汇总对话中显示目录，点开可复制完整路径。',
    load: () => import('./extensions/directory.mjs'),
  },
  {
    id: 'images', title: '图片拖放与预览', defaultOn: false,
    note: '将图片拖到主输入框，点缩略图查看原图。',
    load: () => import('./extensions/images.mjs'),
  },
  {
    id: 'suggestions', title: '会话建议', defaultOn: true,
    note: '匹配不明确时，推荐相关任务。点选后发送。',
    load: () => import('./extensions/suggestions.mjs'),
  },
  {
    id: 'code', title: '代码块工具', defaultOn: true,
    note: '复制、换行或折叠长代码。',
    load: () => import('./extensions/code.mjs'),
  },
  {
    id: 'quote', title: '选文引用', defaultOn: true,
    note: '选中回复中的文字，引用到同一栏的输入框。',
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

export function mountExtensions(container, { request, activeSession, draftState, imageInput, subtaskHost }) {
  const shared = new Map();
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
    const group = entry.workspace ? '#workspace-extensions' : '#browser-extensions';
    (container.querySelector(group) || container).append(block);

    const set = lifecycle({
      load: entry.load,
      context: {
        ...(entry.id === 'subtasks' && { host: subtaskHost, register: (api, signal) => install('subtasks', api, signal) }),
        ...(entry.id === 'approvals' && { register: (render, signal) => install('approval', render, signal) }),
        ...(entry.id === 'images' && { imageInput }),
        ...(entry.id === 'drafts' && { draftState }),
        ...(entry.workspace && {
          activeSession,
          invoke(session, body, signal) {
            return request('/api/sessions/' + encodeURIComponent(session.id) + '/extensions/' + entry.id, {
              method: 'POST', signal, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
            }, 16000);
          },
        }),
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
    if (entry.workspace) {
      toggle.disabled = true;
      note.textContent = entry.note;
      let saving = false;
      const sync = data => {
        if (saving || typeof data?.[entry.id] !== 'boolean') return;
        toggle.disabled = false;
        if (toggle.checked !== data[entry.id]) apply(data[entry.id] ? 'on' : 'off');
      };
      shared.set(entry.id, sync);
      toggle.addEventListener('change', async () => {
        const enabled = toggle.checked;
        saving = toggle.disabled = true;
        try {
          const data = await request('/api/settings/extensions/' + entry.id, {
            method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ enabled }),
          });
          apply(data[entry.id] ? 'on' : 'off');
        } catch (error) {
          toggle.checked = !enabled;
          note.textContent = error.message;
        } finally { saving = toggle.disabled = false; }
      });
      continue;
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
  return data => { for (const sync of shared.values()) sync(data); };
}
