// Tab-local and opt-in. Never store an attachment, a delivery instruction or a
// route token. The pagehide snapshot also avoids synchronous writes on input.
const storageKey = 'supera.unsent.v1';
const maxAge = 12 * 60 * 60 * 1000;

export function retainedDrafts(entries, now = Date.now()) {
  const saved = new Map();
  if (!Array.isArray(entries)) return saved;
  for (const entry of entries) {
    if (!Array.isArray(entry)) continue;
    const [key, text, time] = entry;
    if (typeof key !== 'string' || !key || key.length > 5000 || typeof text !== 'string' ||
        text.length > 60000 || !text.trim() || !Number.isFinite(time) || time > now || now - time >= maxAge) continue;
    if (!saved.has(key)) saved.set(key, [key, text, time]);
    if (saved.size === 8) break;
  }
  return saved;
}

export function activate({ draftState, signal }) {
  const stored = sessionStorage.getItem(storageKey);
  sessionStorage.removeItem(storageKey);
  let entries;
  try { entries = JSON.parse(stored); } catch { /* Discard invalid local data. */ }
  const saved = retainedDrafts(entries);
  window.addEventListener('pagehide', event => {
    if (event.persisted) return;
    const edits = draftState.entries().map(([key, text]) => [key, text, Date.now()]);
    const next = retainedDrafts([...edits, ...saved.values()]);
    try {
      if (next.size) sessionStorage.setItem(storageKey, JSON.stringify([...next.values()]));
      else sessionStorage.removeItem(storageKey);
    } catch { /* Private browsing or full storage. Leave the editor untouched. */ }
  }, { signal });
  signal.addEventListener('abort', () => {
    saved.clear();
    try { sessionStorage.removeItem(storageKey); } catch { /* No access. */ }
  }, { once: true });
  if (!saved.size) return;

  function offer(input, anchor, getKey) {
    const bar = document.createElement('p');
    bar.className = 'recover-draft';
    const label = document.createElement('span');
    const restore = document.createElement('button');
    const discard = document.createElement('button');
    restore.type = discard.type = 'button';
    discard.textContent = '忽略';
    discard.title = '丢弃上次草稿';
    bar.append(label, restore, discard);
    anchor.before(bar);
    let key;
    function sync() {
      key = getKey();
      const entry = saved.get(key);
      bar.hidden = !entry;
      if (!entry) { label.textContent = ''; return; }
      const preview = '上次草稿 · ' + entry[1].trim().slice(0, 80);
      if (label.textContent !== preview) label.textContent = preview;
      const action = input.value ? '追加' : '恢复';
      if (restore.textContent !== action) {
        restore.textContent = action;
        restore.title = input.value ? '追加到当前输入末尾' : '恢复到输入框';
      }
    }
    function clear() {
      saved.delete(key);
      sync();
    }
    discard.addEventListener('click', clear);
    restore.addEventListener('click', () => {
      if (key !== getKey() || !saved.has(key)) return sync();
      const [, text, time] = saved.get(key);
      if (Date.now() - time >= maxAge) return clear();
      if (input.disabled || input.readOnly || (key === 'main' && draftState.blocked())) {
        label.textContent = '请在输入框可用后恢复';
        return;
      }
      const combined = input.value && input.value !== text ? input.value + '\n' + text : text;
      if (combined.length > input.maxLength) {
        label.textContent = '文字过长，请先缩短当前输入';
        return;
      }
      input.value = combined;
      clear();
      input.dispatchEvent(new Event('input', { bubbles: true }));
      input.focus({ preventScroll: true });
      input.setSelectionRange(combined.length, combined.length);
    });
    input.addEventListener('input', sync, { signal });
    input.addEventListener('draft-context', sync, { signal });
    signal.addEventListener('abort', () => bar.remove(), { once: true });
    sync();
  }

  offer(document.getElementById('route-draft'), document.getElementById('route-feedback'), () => 'main');
  offer(document.getElementById('hub-draft'), document.getElementById('hub-compose-status'), draftState.detailKey);
}
