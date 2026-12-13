export const apiVersion = 1;

// Leave names, paths, native IDs and messages in the web view.
export function counts(sessions, hasAttention) {
  let running = 0, waiting = 0, failed = 0;
  for (const s of sessions) {
    if (s.archived) continue;
    switch (s.state) {
      case 'working': case 'live': case 'running': ++running; break;
      case 'blocked': case 'waiting': ++waiting; break;
      case 'failed': ++failed; break;
    }
  }
  return [running, waiting, failed, Number(Boolean(hasAttention))].join(',');
}

export function activate({ signal, register, current }) {
  const data = document.documentElement.dataset;
  const clear = () => { delete data.taskCounts; };
  const sync = () => {
    const sessions = current();
    if (!sessions) return clear();
    const value = counts(sessions, document.getElementById('show-attention'));
    if (data.taskCounts !== value) data.taskCounts = value;
  };
  register(sync);
  document.addEventListener('conversation-settings', sync, { signal });
  signal.addEventListener('abort', clear, { once: true });
  sync();
}
