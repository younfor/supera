// A warm terminal is a real, user-owned Codex session. No text, credentials,
// approvals or simulated keystrokes cross this boundary.
export function startupCandidate(data, preferred, local) {
  if (!local || data.canPrepareCodex !== true) return false;
  const first = data.harnesses.find(item => item.available && item.id !== 'shell');
  return (preferred || first?.id) === 'codex' &&
    data.harnesses.some(item => item.available && item.id === 'codex') &&
    data.sessions.every(item => reserved(item, data.startupCodex));
}

function reserved(item, slot) {
  return !!slot && item.id === slot.id && item.createdAt === slot.createdAt &&
    item.harness === 'codex' && item.chat && !item.revision && !item.temporary &&
    !item.archived && item.state !== 'finished';
}

export function monitorCodex({ request, indicate, show, done, active, waitingForSetup }) {
  let watch, attempted = false;
  function stop() {
    clearTimeout(watch?.timer);
    watch?.controller.abort();
    watch = undefined;
    indicate('');
  }
  function inspect(entry, manual = false) {
    if (watch !== entry || entry.opened || !entry.session) return;
    const view = show(entry.session, entry.pending, manual);
    if (view) {
      entry.opened = true;
      entry.view = view;
      indicate('');
    }
  }
  async function check(entry) {
    if (watch !== entry) return;
    if (!active(entry) || performance.now() - entry.began >= 120000) return stop();
    const { session, controller } = entry;
    if (entry.opened && document.hidden) return schedule(entry, 1500);
    let result;
    try {
      result = await request('/api/sessions/' + encodeURIComponent(session.id) + '/chat?view=inbox',
        { signal: controller.signal }, 3500);
    } catch {
      if (controller.signal.aborted) return;
    }
    if (watch !== entry) return;
    if (!active(entry) || performance.now() - entry.began >= 120000) return stop();
    if (entry.opened && document.hidden) return schedule(entry, 1500);
    if (entry.pending?.routeId && result?.threadId) {
      if (entry.threadId && entry.threadId !== result.threadId) return stop();
      entry.threadId = result.threadId;
    }
    if (result?.status === 'ready') {
      // The native thread and the terminal's login gate can change in either order.
      if (entry.pending?.routeId && waitingForSetup()) return schedule(entry, 900);
      stop();
      if (entry.opened) done(entry, result);
      return;
    }
    if (result && result.status !== 'starting' && !(entry.pending?.routeId && result.status === 'approval')) return stop();
    const elapsed = performance.now() - entry.began;
    // Do not take the cursor away while somebody is composing. The button
    // remains available when the CLI has a login or workspace prompt.
    if (!entry.opened && !entry.notified && elapsed >= 500) {
      entry.notified = true;
      indicate('starting');
    }
    if (!entry.opened && elapsed >= 1600 && !entry.offered) {
      entry.offered = true;
      indicate('setup', () => inspect(entry, true));
      if (result && !document.hidden) inspect(entry);
    }
    schedule(entry, elapsed < 2500 ? 340 : elapsed < 15000 ? 900 : 2300);
  }
  function schedule(entry, ms) {
    entry.timer = setTimeout(() => check(entry), ms);
  }
  function observe(session, pending = false) {
    stop();
    const entry = watch = { session, pending, began: performance.now(), controller: new AbortController() };
    if (pending) {
      inspect(entry);
      if (!entry.opened) return stop();
    }
    schedule(entry, pending ? 360 : 150);
    return entry.opened;
  }
  return {
    sync(data, preferred, local, current, allowStart) {
      const slot = data.sessions.find(item => reserved(item, data.startupCodex));
      if (watch?.session && !watch.pending && !slot) stop();
      if (allowStart && !attempted && !document.hidden && !current && startupCandidate(data, preferred, local)) {
        attempted = true;
        if (slot) observe(slot);
        else {
          const entry = watch = { controller: new AbortController() };
          entry.timer = setTimeout(() => { if (entry === watch) indicate('starting'); }, 400);
          request('/api/startup/codex', {
            method: 'POST', headers: { 'Content-Type': 'application/json', 'X-SuperA-Local': '1' },
            body: '{}', signal: entry.controller.signal,
          }, 22000).then(({ session }) => {
            if (watch !== entry) return;
            if (session && reserved(session, session)) observe(session);
            else stop();
          }).catch(() => { if (watch === entry) stop(); });
        }
      }
      return slot && current?.id !== slot.id && local ? data.sessions.filter(item => item !== slot) : data.sessions;
    },
    committed(session, pending) {
      if (session.harness !== 'codex') return;
      stop();
      return pending && observe(session, pending);
    },
    awaiting(session, revision) {
      return Boolean(watch?.pending?.routeId && watch.session === session &&
        watch.pending.editorRevision === revision && active(watch));
    },
    stop,
  };
}
