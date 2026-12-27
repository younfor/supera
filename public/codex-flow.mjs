// Keep the order in which items first appeared, even when a tool completes
// after the next message has already begun. One stream can span two turns.
export function applyCodexEvent(state, event) {
  if (event.turnId && state.turnId !== event.turnId) {
    state.turnId = event.turnId;
    state.entries = new Map();
    state.commandOutputs = new Map();
    state.turnDiff = '';
  }
  const entries = state.entries ??= new Map();
  if (event.kind === 'refresh' && event.itemId) {
    entries.set(event.itemId, { type: 'boundary', id: event.itemId });
    return false;
  }
  if (event.kind === 'itemStarted' || event.kind === 'itemCompleted') {
    for (const item of event.items || []) {
      entries.set(item.id, item);
      if (item.type === 'command' && item.output) state.commandOutputs.set(item.id, item.output);
    }
  } else if (event.summary && event.itemId) {
    const id = event.itemId;
    const prior = entries.get(id);
    const separator = prior && prior.part !== event.id ? '\n\n' : '';
    const summary = ((prior?.summary || '') + separator + event.delta).slice(0, 16384);
    entries.set(id, { id, type: 'reasoning', status: 'inProgress', part: event.id, summary });
  } else if (event.id && (typeof event.delta === 'string' || typeof event.text === 'string')) {
    const id = event.id;
    const text = event.text ?? (entries.get(id)?.text || '') + event.delta;
    entries.set(id, { id, type: event.commentary ? 'commentary' : 'answer', text, streaming: event.text == null });
  } else if (event.kind === 'turnPlan' && Array.isArray(event.steps)) {
    entries.set('live-plan', { id: 'live-plan', type: 'plan', steps: event.steps, status: 'inProgress' });
  } else {
    return false;
  }
  return true;
}

export function codexRows(turn, live, hasPendingBelow = false) {
  let sequence = [];
  const users = turn.userMessages || [];
  const items = turn.items || [];
  let cursor = 0;
  for (const user of users) {
    const end = Math.min(user.itemIndex ?? 0, items.length);
    while (cursor < end) sequence.push(items[cursor++]);
    sequence.push({ type: 'user', id: user.id, user });
  }
  while (cursor < items.length) sequence.push(items[cursor++]);
  if (turn.finalMessage) sequence.push({ ...turn.finalMessage, type: 'answer' });

  // The snapshot knows where follow-ups belong. Update matching items in
  // place, weaving missing stream entries before the next shared anchor.
  if (live?.entries && (!live.turnId || live.turnId === turn.id)) {
    const known = new Set(sequence.map(item => item.id));
    const before = new Map();
    let pending = [];
    for (const item of live.entries.values()) {
      if (known.has(item.id)) {
        if (pending.length) before.set(item.id, pending);
        pending = [];
      } else if (item.type === 'boundary') {
        // A local prompt is shown below the verified turn until its echo arrives.
        // Keep later deltas buffered so they cannot appear above that prompt.
        if (hasPendingBelow) break;
      } else {
        pending.push(item);
      }
    }
    const merged = [];
    for (const saved of sequence) {
      const item = live.entries.get(saved.id);
      if (before.has(saved.id)) merged.push(...before.get(saved.id));
      if (!item || saved.type === 'user' || item.type === 'boundary') {
        merged.push(saved);
      } else if (item.type === 'answer' || item.type === 'commentary') {
        const ahead = item.streaming && saved.text?.startsWith(item.text);
        merged.push(ahead ? saved : { ...item, type: saved.type });
      } else {
        const stale = item.status === 'inProgress' && saved.status !== 'inProgress';
        merged.push(stale ? saved : item);
      }
    }
    sequence = merged.concat(pending);
  }

  const rows = [];
  for (const item of sequence) {
    if (item.type === 'user' || item.type === 'commentary' || item.type === 'answer') {
      rows.push(item.type === 'answer' && item !== sequence.at(-1) ? { ...item, type: 'commentary' } : item);
    } else {
      if (rows.at(-1)?.type !== 'work') rows.push({ type: 'work', id: item.id, items: [] });
      rows.at(-1).items.push(item);
    }
  }
  return rows;
}
