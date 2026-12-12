const names = { codex: 'Codex', claude: 'Claude Code' };

export function handoffDivider(info, preview = false) {
  const box = document.createElement('details');
  box.className = 'handoff-divider';
  const title = document.createElement('summary');
  const label = document.createElement('span');
  label.textContent = names[info.from] + ' → ' + names[info.to];
  const note = document.createElement('span');
  note.textContent = (preview ? '将带入 ' : '已接续 ') + info.count + ' 轮' + (info.partial ? '节选' : '');
  title.append(label, note);
  const content = document.createElement('pre');
  content.textContent = info.excerpt;
  box.append(title, content);
  return box;
}

export function createHandoffUI({ request, selected, busy, change, feedback, start, cancelSetup }) {
  const byId = id => document.getElementById(id);
  const toggle = byId('toggle-handoff');
  const note = byId('handoff-note');
  const preview = byId('handoff-preview');
  const cancel = byId('cancel-handoff');
  const action = byId('active-handoff');
  const native = byId('native-handoff');
  const input = byId('route-draft');
  let enabled = false;
  let available = false;
  let saving = false;
  let pending;
  const call = (path, method, body) => request(path, {
    method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  }, 30000);

  function target() {
    const s = selected();
    if (!enabled || !available || !s?.chat || s.archived || s.state === 'finished') return;
    return s.harness === 'codex' ? 'claude' : s.harness === 'claude' ? 'codex' : undefined;
  }
  function render() {
    const to = target();
    action.hidden = !to;
    native.hidden = to !== 'codex';
    if (to) action.querySelector('span').textContent = '用 ' + names[to] + ' 接续';
    cancel.disabled = Boolean(pending?.sending);
    preview.hidden = !pending;
  }
  function reset() {
    if (!pending) return;
    pending = undefined;
    preview.querySelector('details')?.remove();
    render();
    change();
  }
  function dismiss() {
    if (!pending || pending.sending) return;
    const setup = pending.setup;
    reset();
    if (setup) cancelSetup();
    feedback('');
    input.focus({ preventScroll: true });
  }
  cancel.addEventListener('click', dismiss);
  input.addEventListener('keydown', event => {
    if (pending && event.key === 'Escape' && !event.isComposing) {
      event.preventDefault();
      dismiss();
    }
  });
  for (const button of [native, action]) button.addEventListener('click', start);

  function configure(data) {
    if (saving) return;
    available = data.handoffAvailable;
    enabled = data.handoffEnabled;
    toggle.disabled = false;
    toggle.checked = enabled;
    note.textContent = !enabled ? '已接续的会话仍可查看，当前工具保持不变。'
      : available ? '在会话菜单中切换 Codex 和 Claude Code。发送时才会把预览中的文字交给另一个工具。'
        : '需要本机同时支持 Codex 对话和 Claude Code 会话记录。';
    if (!target() && pending && !pending.sending) dismiss();
    render();
  }
  toggle.addEventListener('change', async () => {
    saving = toggle.disabled = true;
    try {
      const result = await call('/api/settings/handoff', 'PATCH', { enabled: toggle.checked });
      saving = false;
      configure({ handoffEnabled: result.enabled, handoffAvailable: available });
      change();
    } catch (error) {
      toggle.checked = enabled;
      note.textContent = error.message;
    } finally { saving = toggle.disabled = false; }
  });

  async function prepare() {
    if (busy() || !target()) return;
    if (pending) { input.focus(); return; }
    const { id, harness: from } = selected();
    const attempt = pending = { id, from, to: target(), path: '/api/sessions/' + id + '/handoff' };
    feedback('正在读取最近对话…');
    change();
    try {
      const info = await call(attempt.path, 'POST', { from, action: 'preview' });
      if (pending !== attempt) return;
      Object.assign(attempt, info);
      preview.prepend(handoffDivider(info, true));
      feedback('');
      input.focus({ preventScroll: true });
    } catch (error) {
      if (attempt !== pending) return;
      reset();
      feedback(error.message, 'notice');
    } finally { render(); change(); }
  }
  async function send(text) {
    const attempt = pending;
    if (!attempt?.token || !target() || attempt.id !== selected()?.id || attempt.from !== selected()?.harness) {
      throw new Error('请重新选择接续工具。');
    }
    attempt.sending = true;
    render();
    try {
      const result = await call(attempt.path, 'POST', { action: 'send', from: attempt.from, token: attempt.token, text });
      if (pending === attempt && result.setup) attempt.setup = result.setup;
      return result;
    } finally {
      attempt.sending = false;
      render();
    }
  }
  return { configure, render, prepare, target, send, reset, get pending() { return pending; } };
}
