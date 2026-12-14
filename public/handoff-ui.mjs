import { ui } from './i18n.mjs';
const names = { codex: 'Codex', claude: 'Claude Code' };

export function handoffDivider(info, preview = false) {
  const box = document.createElement('details');
  box.className = 'handoff-divider';
  const title = document.createElement('summary');
  const label = document.createElement('span');
  label.textContent = names[info.from] + ' → ' + names[info.to];
  const note = document.createElement('span');
  ui(note, (preview ? '将带入 ' : '已接续 ') + info.count + ' 轮' + (info.partial ? '节选' : ''));
  title.append(label, note);
  const content = document.createElement('pre');
  content.textContent = info.excerpt;
  box.append(title, content);
  return box;
}

export function createHandoffUI({ request, selected, busy, change, feedback, start, cancelSetup, scope }) {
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
    native.hidden = !to;
    if (to) {
      ui(action.querySelector('span'), '用 ' + names[to] + ' 接续');
      const shortName = to === 'claude' ? 'Claude' : names[to];
      ui(native.querySelector('span'), '用 ' + shortName + ' 接续', '', 'Use ' + shortName);
      ui(native, '用 ' + names[to] + ' 接续', 'title');
    }
    cancel.disabled = Boolean(pending?.sending);
    preview.hidden = !pending;
    if (pending?.panel) {
      const blocked = Boolean(pending.sending || pending.loading);
      pending.panel.setAttribute('aria-busy', String(blocked));
      for (const button of pending.panel.querySelectorAll('button')) button.disabled = blocked;
    }
  }
  function reset() {
    if (!pending) return;
    document.removeEventListener('conversation-settings', checkExtension);
    pending.panel?.remove();
    pending = undefined;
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
    ui(note, !enabled ? '已接续的会话仍可查看，当前工具保持不变。'
      : available ? '预览要交给 Codex 或 Claude Code 的上下文。'
        : '需要本机同时支持 Codex 对话和 Claude Code 会话记录。');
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
      ui(note, error.message);
    } finally { saving = toggle.disabled = false; }
  });

  // Disabling the extension must never widen a single-turn handoff or turn
  // the next Enter into an ordinary, automatically routed message.
  function checkExtension() {
    if (!pending?.renderer || pending.renderer === scope()) return;
    document.removeEventListener('conversation-settings', checkExtension);
    pending.token = null;
    pending.panel?.remove();
    pending.panel = null;
    feedback('请重新选择接续工具。', 'notice');
    change();
  }
  function matches(attempt) {
    const session = selected();
    const params = attempt.params;
    return target() === attempt.to && attempt.id === session?.id && attempt.from === session.harness &&
      (!attempt.renderer || (scope() === attempt.renderer && session.cwd === params.cwd &&
        session.createdAt === params.createdAt && (session.revision || '') === params.currentRevision));
  }
  function display(attempt, info, range) {
    if (!info || !matches(attempt) || info.from !== attempt.from || info.to !== attempt.to || !info.token ||
        (attempt.renderer && (info.scope !== range || info.cwd !== attempt.params.cwd))) {
      throw new Error('会话状态有变化，请重新预览。');
    }
    const details = handoffDivider(info, true);
    const panel = attempt.renderer ? attempt.renderer({
      info, details, open: attempt.panel?.querySelector('details')?.open ?? true,
      choose(next) {
        if (pending === attempt && !attempt.loading && !attempt.sending && matches(attempt)) {
          void load(attempt, next);
        }
      },
    }) : details;
    if (!panel) throw new Error('请重新选择接续工具。');
    if (attempt.panel) attempt.panel.replaceWith(panel);
    else preview.prepend(panel);
    attempt.panel = panel;
    if (range) attempt.params.scope = range;
    attempt.token = info.token;
  }
  async function load(attempt, range) {
    const initial = !attempt.panel;
    attempt.token = null;
    attempt.loading = true;
    feedback('正在读取最近对话…');
    render();
    change();
    try {
      const info = await call(attempt.path, 'POST', { from: attempt.from, action: 'preview', ...attempt.params, scope: range });
      if (pending !== attempt) return;
      display(attempt, info, range);
      feedback('');
      if (initial) input.focus({ preventScroll: true });
      else if (document.activeElement === document.body) attempt.panel.querySelector('[aria-pressed=true]')?.focus({ preventScroll: true });
    } catch (error) {
      if (attempt !== pending) return;
      if (!attempt.renderer) reset();
      feedback(error.message, 'notice');
    } finally {
      attempt.loading = false;
      if (attempt === pending) { render(); change(); }
    }
  }
  async function prepare() {
    if (busy() || !target()) return;
    if (pending && !pending.loading && !pending.sending && !pending.panel) reset();
    if (pending) { input.focus(); return; }
    const { id, harness: from, cwd, revision, createdAt } = selected();
    const renderer = scope?.();
    const params = renderer ? { cwd, currentRevision: revision || '', createdAt } : {};
    const attempt = pending = { id, from, to: target(), renderer, params, path: '/api/sessions/' + id + '/handoff' };
    if (renderer) document.addEventListener('conversation-settings', checkExtension);
    await load(attempt, renderer ? 'recent' : undefined);
  }
  async function send(text) {
    const attempt = pending;
    if (!attempt?.token || attempt.sending || !matches(attempt)) {
      throw new Error('请重新选择接续工具。');
    }
    attempt.sending = true;
    render();
    try {
      const result = await call(attempt.path, 'POST', { action: 'send', from: attempt.from, token: attempt.token, text, ...attempt.params });
      if (pending === attempt && result.setup) {
        attempt.setup = result.setup;
        if (attempt.renderer) display(attempt, result.preview, attempt.params.scope);
      }
      return result;
    } catch (error) {
      // A stale or uncertain scoped submission always needs another explicit
      // preview, even when the user wants to keep the same range.
      if (attempt.renderer) attempt.token = null;
      throw error;
    } finally {
      attempt.sending = false;
      render();
    }
  }
  return { configure, render, prepare, target, send, reset, get pending() { return pending; } };
}
