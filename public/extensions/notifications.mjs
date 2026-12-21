import { t } from '../i18n.mjs';
import { sessionTransitions } from '../workspace.mjs';

const active = new Set(['working', 'running', 'live']);

// Track only logical IDs and native status timestamps. A fast reply can finish
// between two samples, before we ever see "working". A confirmed submission
// arms that transition, but an old completion must not count as a new one.
export function activityTracker() {
  let previous = new Map();
  const submitted = new Map();
  return {
    sent(session, now = Date.now()) {
      if (!session || session.archived) return;
      submitted.set(session.id, { revision: session.revision, updatedAt: session.updatedAt, at: now });
    },
    update(sessions, now = Date.now()) {
      const next = new Map();
      const states = new Map();
      let watching = false;
      for (const s of sessions) {
        if (s.archived || s.state === 'finished') continue;
        next.set(s.id, { state: s.state, revision: s.revision });
        const last = previous.get(s.id);
        if (last && last.revision === s.revision) states.set(s.id, last.state);
        const pending = submitted.get(s.id);
        const running = active.has(s.state);
        if (pending) {
          if (running || pending.revision !== s.revision || now - pending.at > 60_000) {
            submitted.delete(s.id);
          } else if (['done', 'waiting', 'blocked'].includes(s.state) && s.updatedAt > pending.updatedAt) {
            states.set(s.id, 'working');
            submitted.delete(s.id);
          } else {
            states.delete(s.id);
          }
        }
        watching ||= running || submitted.has(s.id);
      }
      for (const id of submitted.keys()) if (!next.has(id)) submitted.delete(id);
      previous = next;
      return { changes: sessionTransitions(states, sessions), watching };
    },
  };
}

export function activate({ signal, request, currentSessions, subscribe }) {
  const native = document.documentElement.dataset.superaMac === 'true';
  const allowed = () => native ? document.documentElement.dataset.macNotifications === 'on'
    : Notification.permission === 'granted';
  const tracker = activityTracker();
  tracker.update(currentSessions());
  const lockName = 'supera.desktop-notifications';
  let foreground;
  let timer;
  let read;
  const open = new Set();
  function cancel() {
    foreground?.abort();
    foreground = null;
    clearTimeout(timer);
    read?.abort();
    read = null;
  }
  function notify(changes) {
    for (const kind of ['waiting', 'done']) {
      const batch = changes.filter(change => change.kind === kind);
      if (!batch.length) continue;
      if (native) {
        document.dispatchEvent(new Event('supera:notify-' + kind));
        continue;
      }
      const { id } = batch[0].session;
      const title = currentSessions().find(s => s.id === id)?.title || t('任务');
      const extra = batch.length > 1 ? t(' 等 ' + batch.length + ' 个任务') : '';
      try {
        const notice = new Notification(t(kind === 'waiting' ? 'SuperA · 需要你确认' : 'SuperA · 已完成'),
          { body: title + extra, tag: 'supera-' + id });
        open.add(notice);
        notice.onerror = notice.onclose = () => open.delete(notice);
        notice.onclick = () => { window.focus(); notice.close(); };
      } catch { /* Some platforms only offer service worker notifications. */ }
    }
  }
  async function poll() {
    if (!document.hidden || signal.aborted || read || !allowed()) return;
    const controller = read = new AbortController();
    let delay = 15000;
    async function check() {
      if (read !== controller || !document.hidden) return;
      const result = await request('/api/sessions?view=activity', { signal: controller.signal }, 5000);
      if (read !== controller || !document.hidden) return;
      if (!allowed()) { delay = 0; return; }
      const { changes, watching } = tracker.update(result.sessions);
      notify(changes);
      delay = watching ? 7500 : 0;
    }
    try {
      // A visible tab holds a shared lock. Avoid polling (or notifying)
      // behind another visible workspace. Never queue a stale background read.
      if (navigator.locks) await navigator.locks.request(lockName, { ifAvailable: true }, lock => {
        if (lock) return check();
        delay = 0;
      });
      else await check();
    } catch { /* Retry a transient disconnect without changing the baseline. */ }
    finally {
      if (read === controller) {
        read = null;
        if (delay && document.hidden) timer = setTimeout(poll, delay);
      }
    }
  }
  function visibility() {
    cancel();
    if (document.hidden) {
      queueMicrotask(poll);
    } else if (navigator.locks) {
      foreground = new AbortController();
      const visible = foreground.signal;
      void navigator.locks.request(lockName, { mode: 'shared', signal: visible }, () => {
        if (!visible.aborted) return new Promise(resolve => visible.addEventListener('abort', resolve, { once: true }));
      }).catch(() => { /* Tab hidden before the shared lock was granted. */ });
    }
  }
  subscribe({
    observe(sessions) {
      if (document.hidden) return;
      const { changes } = tracker.update(sessions);
      // Switching applications doesn't necessarily hide WKWebView. AppKit
      // checks foreground status again just before delivering the alert.
      if (native && allowed()) notify(changes);
    },
    sent(session) {
      tracker.sent(session);
      if (document.hidden) {
        cancel();
        timer = setTimeout(poll, 1000);
      }
    },
  });
  document.addEventListener('visibilitychange', visibility, { signal });
  window.addEventListener('pagehide', cancel, { signal });
  window.addEventListener('pageshow', visibility, { signal });
  signal.addEventListener('abort', () => {
    cancel();
    subscribe(null);
    for (const notice of open) notice.close();
    open.clear();
  }, { once: true });
  visibility();
}
