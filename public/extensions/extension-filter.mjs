import { original, translateLabel, ui } from '../i18n.mjs';

export const apiVersion = 1;

const normalize = value => value.normalize('NFKC').toLowerCase();

// Only index the labels in Settings, in both languages. Keep IDs searchable
// for people following the documentation, even when the UI language differs.
function matchesExtension(words, id, title, note) {
  const text = normalize([id, id.replaceAll('-', ' '), title, translateLabel(title), note, translateLabel(note)].join(' '));
  return words.every(word => text.includes(word));
}

function button(name, zh, en) {
  const el = document.createElement('button');
  el.type = 'button';
  el.className = 'extension-filter-' + name;
  return ui(el, zh, '', en);
}

export function activate({ signal }) {
  const panel = document.getElementById('extensions-settings');
  const dialog = panel?.closest('dialog');
  if (!dialog || signal.aborted) return;
  const groups = panel.querySelectorAll(':scope > [role=group]');
  const css = document.createElement('link');
  css.rel = 'stylesheet';
  css.href = '/extensions/extension-filter.css';
  const bar = document.createElement('div');
  bar.className = 'extension-filter';
  const field = document.createElement('div');
  field.className = 'extension-filter-field';
  const icon = document.querySelector('#list-search svg')?.cloneNode(true);
  if (icon) field.append(icon);
  const query = document.createElement('input');
  query.id = 'extension-query';
  query.setAttribute('role', 'searchbox');
  query.setAttribute('form', ''); // Never implicitly submit the surrounding method=dialog form.
  query.setAttribute('aria-controls', Array.from(groups, group => group.id).join(' '));
  query.maxLength = 120;
  query.autocomplete = 'off';
  query.spellcheck = false;
  ui(query, '筛选扩展', 'placeholder', 'Filter extensions');
  ui(query, '筛选扩展', 'aria-label', 'Filter extensions');
  const clear = button('clear', '×');
  ui(clear, '清空关键词', 'aria-label', 'Clear search');
  clear.hidden = true;
  const enabled = button('enabled', '仅已启用', 'Enabled only');
  enabled.setAttribute('aria-pressed', 'false');
  field.append(query, clear);
  bar.append(field, enabled);
  const empty = document.createElement('div');
  empty.className = 'extension-filter-empty';
  empty.hidden = bar.hidden = true;
  css.onload = () => { empty.hidden = bar.hidden = false; };
  document.head.append(css);
  const status = ui(document.createElement('p'), '没有匹配的扩展', '', 'No matching extensions');
  status.setAttribute('role', 'status');
  const reset = button('reset', '清除筛选', 'Clear filters');
  empty.append(status, reset);
  panel.prepend(bar);
  panel.append(empty);

  const visible = () => dialog.open && !panel.hidden;
  let excluded = new Set();
  // Observe only these groups, only while a keyword is active. The host
  // may move rows to/from Built-in or replace an unavailable feature's note.
  const rows = new MutationObserver(filter);
  function filter() {
    rows.disconnect();
    const words = visible() ? normalize(query.value).split(/\s+/).filter(Boolean) : [];
    const next = new Set();
    if (words.length) for (const group of groups) {
      for (const block of group.querySelectorAll(':scope > .setting-block')) {
        const toggle = block.querySelector('input[role=switch]');
        const title = block.querySelector('label span');
        const note = block.querySelector('.archive-description');
        if (!toggle || !title || matchesExtension(words, toggle.id.replace(/^extension-/, ''),
          original(title), note ? original(note) : '')) continue;
        if (!excluded.has(block)) block.classList.add('extension-filter-out');
        next.add(block);
      }
      rows.observe(group, { childList: true, characterData: true, subtree: true });
    }
    for (const block of excluded) if (!next.has(block)) block.classList.remove('extension-filter-out');
    excluded = next;
    clear.hidden = !query.value;
  }

  function only(value) {
    enabled.setAttribute('aria-pressed', String(value));
    panel.classList.toggle('extension-filter-only', value);
  }
  function update() {
    filter();
    panel.scrollTop = 0;
  }
  function resetFilter() {
    only(false);
    query.value = '';
    update();
    query.focus({ preventScroll: true });
  }
  query.oninput = event => { if (!event.isComposing) update(); };
  query.oncompositionend = update;
  clear.onclick = () => { query.value = ''; update(); query.focus(); };
  enabled.onclick = () => { only(enabled.getAttribute('aria-pressed') !== 'true'); panel.scrollTop = 0; };
  reset.onclick = resetFilter;
  // Pinning a sole match or disabling a filtered row can leave focus on body.
  // Use a button as the fallback so touch devices don't summon the keyboard.
  panel.addEventListener('click', event => {
    if (visible() && !panel.contains(event.target) && event.target.closest('.feature-move') &&
        !dialog.contains(document.activeElement)) enabled.focus({ preventScroll: true });
  }, { signal });
  panel.addEventListener('change', event => {
    if (visible() && enabled.getAttribute('aria-pressed') === 'true' &&
        event.target.matches('input[role=switch]:not(:checked)')) enabled.focus({ preventScroll: true });
  }, { signal });
  dialog.addEventListener('keydown', event => {
    if (!visible() || event.isComposing || event.keyCode === 229 || event.defaultPrevented) return;
    if (event.key === 'Enter' && event.target === query) event.preventDefault();
    if (event.key === 'Escape' && (query.value || enabled.getAttribute('aria-pressed') === 'true')) {
      event.preventDefault();
      resetFilter();
    }
  }, { signal });
  dialog.addEventListener('cancel', event => {
    if (visible() && (query.value || enabled.getAttribute('aria-pressed') === 'true')) {
      event.preventDefault();
      resetFilter();
    }
  }, { signal });
  const visibility = new MutationObserver(() => {
    if (!dialog.open) {
      if (query.value || enabled.getAttribute('aria-pressed') === 'true') panel.scrollTop = 0;
      query.value = '';
      only(false);
    }
    filter();
  });
  visibility.observe(dialog, { attributeFilter: ['open'] });
  visibility.observe(panel, { attributeFilter: ['hidden'] });
  signal.addEventListener('abort', () => {
    visibility.disconnect();
    rows.disconnect();
    panel.classList.remove('extension-filter-only');
    for (const block of excluded) block.classList.remove('extension-filter-out');
    for (const el of [bar, empty, css]) el.remove();
  }, { once: true });
}
