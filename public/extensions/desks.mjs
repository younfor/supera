import { icon } from '../controls.mjs';
import { draftKeyFor } from '../inbox.mjs';
import { ui } from '../i18n.mjs';
import { compactWorkspaceQuery } from '../workspace.mjs';

export const apiVersion = 1;
const limit = 8;
const address = /^t[0-9a-z]{1,24}$/;
const modes = ['chat', 'terminal'];
const messages = {
  name: ['请用 1–28 个字命名，不要填写路径或密钥。', 'Use 1–28 characters, without paths or keys.'],
  duplicate: ['已有同名快照，请换个名称。', 'This name is taken. Try another one.'],
  full: ['最多保存 8 份快照，请先删除一份。', 'You can keep up to 8 snapshots. Remove one first.'],
  invalid: ['快照已变更或无法识别，请重新打开列表。', 'Snapshot changed or invalid. Reopen this list.'],
  inactive: ['请先打开一个普通会话。', 'Open a regular session first.'],
  missing: ['原会话已退出或不在当前工作区。', 'An original session has ended or left this workspace.'],
  archived: ['原会话已归档，请先恢复会话。', 'An original session is archived. Unarchive it first.'],
  changed: ['会话身份已变化，保留当前布局。', 'Session identity changed. Your layout is unchanged.'],
  mode: ['原会话暂时无法打开对话视图。', 'Chat view is unavailable for an original session.'],
  paired: ['请先在扩展中开启「并排查看」。', 'Enable Side by side in Extensions first.'],
  busy: ['请先处理待发送内容或当前操作，再恢复快照。', 'Finish the current action or resolve pending drafts first.'],
  offline: ['暂时无法核对会话，请稍后重试。', 'Cannot verify sessions right now. Try again later.'],
  storage: ['无法读写本机快照，请检查浏览器存储设置。', 'Cannot access local snapshots. Check browser storage settings.'],
};
const fail = reason => { throw new Error(reason); };
const hex = bytes => Array.from(new Uint8Array(bytes), n => n.toString(16).padStart(2, '0')).join('');

export function localDesks(hostname) {
  return ['localhost', '127.0.0.1', '[::1]'].includes(hostname);
}

function validName(value) {
  return typeof value === 'string' && !!value && value.trim() === value && [...value].length <= 28 &&
    !/[\p{C}\p{Zl}\p{Zp}\/\\]|^(?:sk-|gh[pousr]_|github_pat_|AKIA)/iu.test(value.normalize('NFKC'));
}

function validPanels(panels) {
  const size = (n, min, max) => n === null || Number.isInteger(n) && n >= min && n <= max;
  return panels && size(panels.left, 196, 440) && size(panels.right, 250, 540) &&
    (panels.bottom === null || Number.isFinite(panels.bottom) && panels.bottom > 0 && panels.bottom < 1);
}

function valid(desk) {
  const pane = p => typeof p?.id === 'string' && address.test(p.id) && modes.includes(p.mode) &&
    typeof p.hash === 'string' && /^[\da-f]{64}$/.test(p.hash);
  return desk?.version === 1 && typeof desk.id === 'string' && /^[\da-f]{32}$/.test(desk.id) &&
    Number.isSafeInteger(desk.createdAt) && validName(desk.name) && validPanels(desk.panels) &&
    typeof desk.collapsed === 'boolean' && pane(desk.main) &&
    (desk.pair === null || (pane(desk.pair) && desk.main.id !== desk.pair.id));
}

function identity(session, mode) {
  if (!session || session.state === 'finished') fail('missing');
  if (session.archived) fail('archived');
  if (session.temporary || session.stale || !session.harness || session.harness === 'shell' ||
      typeof session.id !== 'string' || !address.test(session.id) || !session.cwd?.startsWith('/') ||
      !Number.isSafeInteger(session.createdAt) || session.createdAt <= 0 ||
      !['done', 'idle', 'working', 'running', 'waiting', 'live', 'blocked', 'failed'].includes(session.state)) fail('changed');
  if (!modes.includes(mode) || (mode === 'chat' && !session.chat)) fail('mode');
  return draftKeyFor(session);
}

// Distinct salts prevent matching the same terminal across saved layouts.
// The path, agent, creation time and link revision never enter storage.
async function fingerprint(salt, key) {
  const bytes = new TextEncoder().encode('supera:desk:1:' + salt + ':' + key);
  return hex(await crypto.subtle.digest('SHA-256', bytes));
}

export async function snapshot(name, current) {
  if (!validName(name)) fail('name');
  if (!current?.main || current.main.id === current.pair?.id || !validPanels(current.panels)) fail('inactive');
  const id = hex(crypto.getRandomValues(new Uint8Array(16)));
  const pane = async (s, mode) => ({ id: s.id, mode, hash: await fingerprint(id, identity(s, mode)) });
  const { left, right, bottom } = current.panels;
  const [main, pair] = await Promise.all([pane(current.main, current.mode), current.pair ? pane(current.pair, current.pairMode) : null]);
  return { version: 1, id, name, createdAt: Date.now(), main, pair, collapsed: Boolean(current.collapsed), panels: { left, right, bottom } };
}

function find(rows, pane) {
  const found = rows.filter(session => session.id === pane.id);
  if (found.length > 1) fail('changed');
  return { session: found[0], key: identity(found[0], pane.mode) };
}

export async function recover(desk, host, inventory, signal) {
  if (!valid(desk)) fail('invalid');
  signal.throwIfAborted();
  if (desk.pair && !host.paired()) fail('paired');
  if (!host.canRestore()) fail('busy');
  let fresh;
  try { fresh = (await inventory(signal)).sessions; }
  catch { fail('offline'); }
  if (!Array.isArray(fresh)) fail('offline');
  const panes = desk.pair ? [desk.main, desk.pair] : [desk.main];
  const verified = panes.map(pane => find(fresh, pane));
  const hashes = await Promise.all(verified.map(({ key }) => fingerprint(desk.id, key)));
  // Do not yield between the final in-window generation check and the handoff.
  signal.throwIfAborted();
  const current = host.sessions();
  const [main, pair] = panes.map((pane, i) => {
    const { session, key } = find(current, pane);
    if (hashes[i] !== pane.hash || key !== verified[i].key) fail('changed');
    return session;
  });
  if (pair && !host.paired()) fail('paired');
  if (!host.canRestore() || !host.restore({ main, mode: desk.main.mode, pair: pair || null,
    pairMode: desk.pair?.mode || null, collapsed: desk.collapsed, panels: desk.panels })) fail('busy');
}

export function checkInsert(rows, desk) {
  if (!valid(desk)) fail('invalid');
  if (rows.length >= limit) fail('full');
  const key = name => name.normalize('NFKC').toLowerCase();
  if (rows.some(row => valid(row) && key(row.name) === key(desk.name))) fail('duplicate');
}

// One short transaction per user action. Concurrent windows cannot evade the
// quota or overwrite another snapshot. Never fall back to shared app settings.
async function records(signal, action = 'list', desk) {
  const db = await new Promise((resolve, reject) => {
    const request = indexedDB.open('supera.desks.v1', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('desks', { keyPath: 'id' });
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  try {
    signal.throwIfAborted();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction('desks', ['add', 'remove'].includes(action) ? 'readwrite' : 'readonly');
      const store = tx.objectStore('desks');
      const stop = () => { try { tx.abort(); } catch { /* Already settled. */ } };
      signal.addEventListener('abort', stop, { once: true });
      const query = store.getAll();
      tx.onabort = () => { signal.removeEventListener('abort', stop); reject(tx.error); };
      tx.oncomplete = () => {
        signal.removeEventListener('abort', stop);
        resolve(query.result.filter(valid).sort((a, b) => b.createdAt - a.createdAt));
      };
      query.onsuccess = () => {
        try {
          const rows = query.result;
          if (action === 'add') {
            checkInsert(rows, desk);
            store.add(desk);
          } else if (desk) {
            if (!rows.some(row => row.id === desk.id && JSON.stringify(row) === JSON.stringify(desk))) fail('invalid');
            if (action === 'remove') store.delete(desk.id);
          }
        } catch (error) { stop(); reject(error); }
      };
    });
  } finally { db.close(); }
}

function element(tag, cls, zh, en) {
  const el = document.createElement(tag);
  el.className = cls;
  if (tag === 'button') el.type = 'button';
  return zh ? ui(el, zh, '', en) : el;
}

function layoutIcon(paired = true, stacked = false) {
  const svg = icon('');
  svg.firstChild.setAttribute('d', 'M4 4h16q1 0 1 1v14q0 1-1 1H4q-1 0-1-1V5q0-1 1-1M8 4v16' +
    (paired ? stacked ? 'M8 12h13' : 'M15 4v16' : ''));
  return svg;
}

function caption({ main, pair }, stacked) {
  const zh = p => p.mode === 'chat' ? '对话' : '终端';
  const en = p => p.mode === 'chat' ? 'chat' : 'terminal';
  if (!pair) return element('small', '', '单栏 · ' + zh(main), 'Single pane · ' + en(main));
  return stacked
    ? element('small', '', '上方' + zh(main) + ' · 下方' + zh(pair), 'Top ' + en(main) + ' · Bottom ' + en(pair))
    : element('small', '', '左侧' + zh(main) + ' · 右侧' + zh(pair), 'Left ' + en(main) + ' · Right ' + en(pair));
}

function manager(host, inventory) {
  const controller = new AbortController();
  const { signal } = controller;
  const dialog = element('dialog', 'session-dialog desk-manager');
  dialog.setAttribute('aria-labelledby', 'desk-heading');
  const heading = element('h2', '');
  heading.id = 'desk-heading';
  const close = element('button', 'button subtle desk-close', '关闭', 'Close');
  close.onclick = () => { controller.abort(); dialog.close(); };
  heading.append(element('span', '', '工作区快照', 'Workspace snapshots'), close);
  const intro = element('p', '', '恢复分栏和会话视图，聊天进度保持不变。', 'Restore panes and session views without rewinding chats.');
  const note = element('p', 'desk-note', '快照仅在本机当前浏览器和访问地址下可用。', 'Snapshots stay in this browser at this address on this device.');
  const form = element('form', 'desk-create');
  form.hidden = true;
  const input = element('input', 'desk-name');
  input.maxLength = 28;
  input.autocomplete = 'off';
  input.autofocus = true;
  ui(input, '快照名称', 'aria-label', 'Snapshot name');
  ui(input, '命名当前布局', 'placeholder', 'Name this layout');
  const save = element('button', 'button primary desk-save', '保存', 'Save');
  save.type = 'submit';
  form.append(input, save);
  const list = element('div', 'desk-list');
  const compact = matchMedia(compactWorkspaceQuery);
  const layouts = new Map();
  compact.addEventListener('change', () => {
    for (const [row, desk] of layouts) {
      row.firstChild.replaceWith(layoutIcon(!!desk.pair, compact.matches));
      row.querySelector('small').replaceWith(caption(desk, compact.matches));
    }
  }, { signal });
  const status = element('p', 'desk-status');
  status.role = 'status';
  let busy = false;
  async function run(fn) {
    if (busy || !dialog.open) return;
    busy = true;
    list.inert = form.inert = true;
    ui(status, '');
    try { await fn(); }
    catch (error) {
      if (!signal.aborted) {
        const [zh, en] = Object.hasOwn(messages, error?.message) ? messages[error.message] : messages.storage;
        ui(status, zh, '', en);
      }
    } finally { busy = list.inert = form.inert = false; }
  }
  async function refresh() {
    const rows = await records(signal);
    if (!dialog.open) return;
    list.replaceChildren();
    layouts.clear();
    const available = Boolean(host.current());
    form.hidden = !available || rows.length >= limit;
    if (!available) ui(status, messages.inactive[0], '', messages.inactive[1]);
    else if (rows.length >= limit) ui(status, messages.full[0], '', messages.full[1]);
    if (!rows.length && available) ui(status, '最多 8 份，只记录名称、会话标识和布局。', '',
      'Keep up to 8 layouts. Only names, session identifiers and layout settings are saved.');
    for (const desk of rows) {
      const row = element('div', 'desk-entry');
      const name = element('bdi', '');
      name.textContent = name.title = desk.name;
      const details = element('span', 'desk-label');
      details.append(name, caption(desk, compact.matches));
      const open = element('button', 'button subtle desk-restore', '恢复', 'Restore');
      const remove = element('button', 'button subtle desk-remove', '删除', 'Delete');
      row.append(layoutIcon(!!desk.pair, compact.matches), details, open, remove);
      layouts.set(row, desk);
      list.append(row);
      open.onclick = () => run(async () => {
        ui(status, '正在核对会话…', '', 'Verifying sessions…');
        await records(signal, 'verify', desk);
        await recover(desk, host, inventory, signal);
        dialog.close();
      });
      remove.onclick = () => {
        if (!remove.dataset.confirm) {
          remove.dataset.confirm = 'true';
          ui(remove, '确认删除', '', 'Confirm');
          return;
        }
        run(async () => {
          await records(signal, 'remove', desk);
          await refresh();
        });
      };
      remove.onblur = () => {
        delete remove.dataset.confirm;
        ui(remove, '删除', '', 'Delete');
      };
    }
  }
  form.onsubmit = event => {
    event.preventDefault();
    run(async () => {
      const desk = await snapshot(input.value.trim(), host.current());
      await records(signal, 'add', desk);
      input.value = '';
      await refresh();
    });
  };
  dialog.append(heading, intro, form, list, status, note);
  document.body.append(dialog);
  dialog.oncancel = () => controller.abort();
  dialog.onclose = () => { controller.abort(); dialog.remove(); };
  dialog.showModal();
  run(refresh).then(() => { if (dialog.open && !form.hidden) input.focus(); });
  return close.onclick;
}

export function activate({ host, inventory, signal }) {
  if (!localDesks(location.hostname)) return;
  const style = element('link', '');
  style.rel = 'stylesheet';
  style.href = '/extensions/desks.css';
  document.head.append(style);
  const button = element('button', 'button subtle icon-button desk-open');
  ui(button, '工作区快照', 'aria-label', 'Workspace snapshots');
  ui(button, '工作区快照', 'title', 'Workspace snapshots');
  button.append(layoutIcon());
  const menu = element('button', 'session-rename desk-menu');
  menu.append(layoutIcon(), element('span', '', '工作区快照', 'Workspace snapshots'));
  let dismiss;
  for (const trigger of [button, menu]) {
    trigger.setAttribute('aria-haspopup', 'dialog');
    trigger.onclick = () => {
      document.getElementById('session-menu').open = false;
      dismiss = manager(host, inventory);
    };
  }
  document.getElementById('active-archive').before(menu);
  document.getElementById('open-settings').before(button);
  signal.addEventListener('abort', () => {
    dismiss?.();
    button.remove();
    menu.remove();
    style.remove();
  }, { once: true });
}
