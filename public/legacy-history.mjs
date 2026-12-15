import { replyStamp } from './chat-usage.mjs';
import { ui } from './i18n.mjs';
import { draftKeyFor } from './inbox.mjs';

export function canViewLegacyHistory(session) {
  return session?.legacyHistory === true && session.chat === false && session.harness === 'claude' &&
    /^t[0-9a-z]+$/.test(session.id) && !session.temporary && !session.archived && !session.link && !session.revision && !session.stale &&
    !['finished', 'exited', 'stopped'].includes(session.state) &&
    Number.isSafeInteger(session.createdAt) && session.createdAt > 0;
}

// The request, rendered rows and any nested artifact panel share one lifetime.
// Nothing here is a chat view or a source for other conversation consumers.
export function installLegacyHistory({ current, request, markdown }) {
  const menu = document.getElementById('session-menu');
  const byName = name => document.getElementById('legacy-history-' + name);
  const trigger = byName('open'), dialog = byName('dialog'), refresh = byName('refresh');
  const history = byName('messages'), scroll = byName('scroll'), status = byName('status');
  const artifacts = byName('artifacts');
  let view, showArtifacts;

  function clear() {
    view?.controller.abort();
    if (view?.content) {
      view.content.rendered.clear();
      view.content.snapshot = null;
    }
    view = null;
    history.replaceChildren();
    ui(status, '');
    refresh.disabled = false;
    artifacts.hidden = true;
  }
  function close() {
    if (view) clear();
    if (dialog.open) dialog.close();
  }
  function reset() {
    trigger.hidden = true;
    close();
  }
  function sync() {
    const session = current();
    trigger.hidden = !canViewLegacyHistory(session);
    if (view && (trigger.hidden || view.key !== draftKeyFor(session))) close();
    return trigger.hidden ? null : session;
  }
  function fresh(read) {
    return view === read && dialog.open && read.key === draftKeyFor(sync());
  }

  async function load() {
    const session = sync();
    if (!session || !dialog.open || refresh.disabled) return;
    clear();
    const read = view = { key: draftKeyFor(session), controller: new AbortController() };
    const { id, createdAt } = session;
    refresh.disabled = true;
    ui(status, '正在读取历史对话…');
    try {
      const snapshot = await request('/api/sessions/' + encodeURIComponent(id) + '/legacy-history', {
        method: 'POST', signal: read.controller.signal, cache: 'no-store',
        headers: { 'Content-Type': 'application/json', 'X-SuperA-Local': '1' },
        body: JSON.stringify({ createdAt }),
      });
      if (!fresh(read)) return;
      if (snapshot.id !== id || snapshot.createdAt !== createdAt || snapshot.readOnly !== true ||
          !Array.isArray(snapshot.messages) || !Array.isArray(snapshot.trace) || snapshot.trace.length > 24) {
        throw new Error('会话已变化，请重新查看。');
      }
      const rendered = new Map();
      for (const { id, role, text } of snapshot.messages) {
        if (!['user', 'assistant'].includes(role) || typeof text !== 'string' || !text.trim()) continue;
        const row = document.createElement('article');
        row.className = 'chat-message ' + role;
        const body = document.createElement('div');
        body.className = 'chat-message-body';
        body.dataset.source = text;
        if (role === 'assistant') markdown(body, text);
        else body.textContent = text;
        row.append(body);
        if (role === 'assistant') {
          const stamp = replyStamp(snapshot.trace?.find(turn => turn.answerId === id));
          if (stamp) row.append(stamp);
        }
        rendered.set(id, row);
      }
      if (!rendered.size) return ui(status, '暂无可核实的历史对话。');
      history.replaceChildren(...rendered.values());
      ui(status, '');
      scroll.scrollTop = scroll.scrollHeight;
      read.content = { snapshot, rendered, history, scroll, signal: read.controller.signal };
      artifacts.hidden = !showArtifacts;
    } catch (error) {
      if (!fresh(read)) return;
      ui(status, ['暂无可核实的历史对话。', '会话已变化，请重新查看。'].includes(error.message)
        ? error.message : '读取历史对话失败，请刷新重试。');
    } finally {
      if (view === read) refresh.disabled = false;
    }
  }

  trigger.onclick = () => {
    if (!sync() || dialog.open) return;
    menu.open = false;
    menu.querySelector('summary').focus({ preventScroll: true });
    dialog.showModal();
    return load();
  };
  refresh.onclick = load;
  byName('close').onclick = close;
  dialog.addEventListener('cancel', close);
  dialog.addEventListener('close', () => { if (!dialog.open && view) clear(); });
  artifacts.onclick = () => {
    if (view?.content && fresh(view)) showArtifacts?.(view.content);
  };
  return {
    sync, reset,
    onArtifacts(show, signal) {
      showArtifacts = show;
      artifacts.hidden = !view?.content;
      signal.addEventListener('abort', () => {
        showArtifacts = null;
        artifacts.hidden = true;
      }, { once: true });
    },
  };
}
