import { ui, original, translateLabel } from '../i18n.mjs';
import { draftKeyFor } from '../inbox.mjs';
// Tab-local and opt-in. Never store an attachment, a delivery instruction or a
// route token. The pagehide snapshot also avoids synchronous writes on input.
const storageKey = 'supera.unsent.v1';
const maxAge = 12 * 60 * 60 * 1000;
const stale = 'main:stale';

// A main draft can outlive a native thread. Store a comparison key only.
// An unavailable digest must never turn a directed reply into auto-routing.
export async function recipientKey(recipient) {
  if (!recipient) return 'main';
  if (recipient.stale || !recipient.id || !recipient.cwd || !recipient.harness || !Number.isFinite(recipient.createdAt)) return stale;
  try {
    const bytes = new TextEncoder().encode(draftKeyFor(recipient));
    const hash = await crypto.subtle.digest('SHA-256', bytes);
    return 'main:' + Array.from(new Uint8Array(hash), byte => byte.toString(16).padStart(2, '0')).join('');
  } catch { return stale; }
}

export async function recoverRecipient(key, targets) {
  if (key === 'main') return null;
  if (!/^main:[0-9a-f]{64}$/.test(key)) return { stale: true };
  const candidates = targets();
  const identities = candidates.map(draftKeyFor);
  const keys = await Promise.all(candidates.map(recipientKey));
  const index = keys.indexOf(key);
  if (index < 0 || keys.lastIndexOf(key) !== index) return { stale: true };
  // Inventory may have changed during the digest. Use the current label only.
  const matches = targets().filter(session => draftKeyFor(session) === identities[index]);
  return matches.length === 1 ? matches[0] : { stale: true };
}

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
  const main = document.getElementById('route-draft');
  // pagehide cannot wait for Web Crypto. Only precompute on recipient changes.
  let prepared;
  function prepare() {
    const recipient = draftState.recipient();
    const slot = prepared = { id: draftKeyFor(recipient), key: stale };
    if (recipient) recipientKey(recipient).then(key => { slot.key = key; });
  }
  prepare();
  main.addEventListener('draft-context', prepare, { signal });
  window.addEventListener('pagehide', event => {
    if (event.persisted) return;
    const edits = draftState.entries().map(([key, text, recipient]) => {
      if (key === 'main' && recipient) {
        key = !recipient.stale && prepared.id === draftKeyFor(recipient) ? prepared.key : stale;
      }
      return [key, text, Date.now()];
    });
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
    ui(discard, '忽略');
    ui(discard, '丢弃上次草稿', 'title');
    bar.append(label, restore, discard);
    anchor.before(bar);
    let key, revision = 0;
    const separate = () => input === main && (key !== 'main' || draftState.separate());
    const blocked = () => input.disabled || input.readOnly || (input === main && draftState.blocked());
    function sync() {
      revision++;
      key = getKey();
      const entry = saved.get(key);
      bar.hidden = !entry;
      if (!entry) { ui(label, ''); return; }
      const title = input === main && key !== 'main' ? '追问草稿' : '上次草稿';
      const preview = ' · ' + entry[1].trim().slice(0, 80);
      if (original(label) !== title + preview) ui(label, title + preview, '', translateLabel(title) + preview);
      const action = !input.value ? '恢复' : separate() ? '换回草稿' : '追加';
      if (original(restore) !== action) {
        ui(restore, action);
        ui(restore, action === '追加' ? '追加到当前输入末尾' : action === '换回草稿' ? '保留当前输入，换回上次草稿' : '恢复到输入框', 'title');
      }
    }
    function clear() {
      saved.delete(key);
      sync();
    }
    discard.addEventListener('click', clear);
    restore.addEventListener('click', async () => {
      if (key !== getKey() || !saved.has(key)) return sync();
      const [slot, text, time] = saved.get(key);
      if (Date.now() - time >= maxAge) return clear();
      if (blocked()) {
        ui(label, '请在输入框可用后恢复');
        return;
      }
      if (separate()) {
        const attempt = ++revision;
        const previous = input.value;
        const recipient = await recoverRecipient(slot, draftState.targets);
        if (signal.aborted || attempt !== revision || previous !== input.value || slot !== getKey()) return;
        if (Date.now() - time >= maxAge) return clear();
        if (blocked()) return ui(label, '请在输入框可用后恢复');
        if (draftState.swap(text, recipient) === true) {
          saved.delete(slot);
          sync();
        }
        return;
      }
      const combined = input.value && input.value !== text ? input.value + '\n' + text : text;
      if (combined.length > input.maxLength) {
        ui(label, '文字过长，请先缩短当前输入');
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

  offer(main, document.getElementById('route-feedback'), () => {
    if (draftState.temporary?.()) return;
    for (const key of saved.keys()) if (key === 'main' || key.startsWith('main:')) return key;
  });
  offer(document.getElementById('hub-draft'), document.getElementById('hub-compose-status'), draftState.detailKey);
}
