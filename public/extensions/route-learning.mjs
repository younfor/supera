import { ui } from '../i18n.mjs';

export const apiVersion = 1;
const lifetime = 15 * 60_000;
const normalize = value => (value || '').normalize('NFKC').toLowerCase().trim();

// Store which parts of candidate labels matched, never the user's words,
// titles or transcript. Unrelated text with no local anchors gets no hint.
function topic(targets, text) {
  const input = normalize(text.slice(0, 800));
  if (/^(?:继续|继续吧|接着说|再来一次|再试试|continue|go on|try again)[\s.!?。！？]*$/u.test(input)) return 'follow';
  const hits = [];
  for (const target of targets) {
    const title = normalize(target.title);
    for (const match of title.matchAll(/(?=(\p{Script=Han}{2}))|[a-z0-9][a-z0-9._-]+/gu)) {
      if (input.includes(match[1] || match[0])) hits.push([target.id, match.index]);
    }
    const folders = target.cwd.split('/').filter(Boolean).slice(-2);
    folders.forEach((part, i) => {
      if (part.length > 1 && input.includes(normalize(part))) hits.push([target.id, 'folder', i]);
    });
  }
  if (hits.length) return JSON.stringify(hits);
}

function identity(task) {
  if (!task?.id || task.archived || task.state === 'finished' || !task.harness || task.harness === 'shell' ||
      !task.cwd || (!task.revision && !Number.isFinite(task.createdAt))) return;
  return JSON.stringify([task.id, task.revision, task.createdAt, task.harness, task.cwd]);
}

export function choiceMemory(changed = () => {}) {
  const entries = new Map();
  let generation = {};
  let displayed;
  let timer;
  function expire() {
    clearTimeout(timer);
    const now = Date.now();
    for (const [key, item] of entries) if (item.until <= now || item.until - now > lifetime) entries.delete(key);
    changed(entries.size, entries.has(displayed));
    if (!entries.has(displayed)) displayed = undefined;
    if (entries.size) timer = setTimeout(expire, entries.values().next().value.until - now);
  }
  function prepare(candidates, text) {
    if (candidates.length < 2 || candidates.length > 24) return;
    const targets = [...candidates].sort((a, b) => a.id.localeCompare(b.id));
    const ids = targets.map(item => item.id);
    const identities = targets.map(identity);
    if (new Set(ids).size !== ids.length || identities.includes(undefined)) return;
    const cue = topic(targets, text);
    if (!cue) return;
    expire();
    const key = JSON.stringify([identities, cue]);
    displayed = entries.has(key) ? key : undefined;
    return { key, ids, identities, generation, previous: entries.get(key)?.id };
  }
  function remember(ticket, delivered, sessions) {
    if (ticket?.generation !== generation) return;
    const index = ticket.ids.indexOf(delivered.id);
    if (index < 0 || identity(delivered) !== ticket.identities[index]) return;
    const current = new Map(sessions.map(item => [item.id, item]));
    if (ticket.ids.some((id, i) => identity(current.get(id)) !== ticket.identities[i])) return;
    entries.delete(ticket.key);
    entries.set(ticket.key, { id: delivered.id, until: Date.now() + lifetime });
    if (entries.size > 16) entries.delete(entries.keys().next().value);
    expire();
  }
  function clear() {
    generation = {}; // A pending acknowledgment cannot repopulate a cleared preference.
    entries.clear();
    expire();
  }
  return { prepare, remember, clear };
}

export function activate({ block, signal, register }) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'button subtle';
  button.id = 'clear-route-learning';
  button.disabled = true;
  ui(button, '清除候选偏好');
  // The native shortcuts can be temporarily detached under the suggestion
  // list. Clear both badges without retaining buttons or their message closures.
  const badges = new Map();
  function mark(target) {
    const native = target.classList.contains('wait-target');
    const badge = ui(document.createElement('span'), '上次选择');
    badge.className = 'last-route-choice';
    badge.id = native ? 'previous-shortcut' : 'previous-suggestion';
    target.setAttribute('aria-describedby', badge.id);
    if (native) target.prepend(badge);
    else target.append(badge);
    badges.set(badge.id, new WeakRef(badge));
  }
  const memory = choiceMemory((count, showing) => {
    button.disabled = !count;
    if (count) ui(button, '清除候选偏好');
    if (showing) return;
    for (const ref of badges.values()) {
      const badge = ref.deref();
      badge?.parentElement?.removeAttribute('aria-describedby');
      badge?.remove();
    }
    badges.clear();
  });
  button.addEventListener('click', () => {
    memory.clear();
    ui(button, '已清除候选偏好');
  }, { signal });
  block.append(button);
  signal.addEventListener('abort', () => {
    memory.clear();
    button.remove();
  }, { once: true });
  register({ ...memory, mark });
}
