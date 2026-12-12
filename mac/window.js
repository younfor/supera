// Loaded by the Mac host only. Keep the traffic lights in the system toolbar.
(() => {
  const rail = document.querySelector('.rail-footer');
  if (!rail) return;
  const style = document.createElement('style');
  style.textContent = `
    :root { --mac-inset: 87px; --mac-head: 54px; }
    .rail { padding-top: 0; }
    :is(.title-row,.sidebar-brand,#hub-side > header) { -webkit-user-select: none; }
    :is(#drawer-open,#drawer-close):focus-visible {
      outline: none; box-shadow: inset 0 0 0 1.5px var(--accent); background: var(--hover);
    }
    .rail .sidebar-brand {
      height: var(--mac-head); display: flex; align-items: center;
      padding: 0; gap: 6px; justify-content: space-between; margin-bottom: 8px;
    }
    .rail .brand { margin-left: calc(var(--mac-inset) - 7px); gap: 5px; }
    .rail .brand-mark { width: 22px; height: 19px; }
    .rail .brand strong { font-size: 16px; font-weight: 620; letter-spacing: -.035em; }
    .rail .sidebar-brand .drawer-close { position: static; margin-left: auto; }
    @container sidebar (max-width: 214px) { .brand strong { display: none; } }
    #session-bar .title-row { min-height: var(--mac-head); }
    .workspace[data-inbox=true] #session-bar .title-row { min-height: var(--mac-head); }
    .workspace:not([data-inline=true]) #hub-side header { min-height: calc(var(--mac-head) + 1px); }
    .workspace[data-collapsed=true] #session-bar { padding-left: var(--mac-inset); }
    @media (max-width: 768px) { #session-bar { padding-left: var(--mac-inset); } }
    #mac-phone { margin-left: auto; color: var(--muted); border-radius: 9px; width: 32px; height: 32px; }
    #mac-phone:hover { color: var(--ink); }
    #mac-phone:is([data-state=paired],[data-state=qr]) { color: var(--hub-accent); background: var(--hover); }
    #mac-phone + #open-settings { margin-left: -6px; }
    .rail-footer:has(#local-activity:not([hidden])) #mac-phone[data-state=off] { display: none; }
  `;
  document.head.append(style);
  document.addEventListener('mousedown', event => {
    if (!event.isTrusted || event.button || event.ctrlKey || event.defaultPrevented) return;
    const target = event.target;
    if (!target.closest('.sidebar-brand, .title-row, .workspace:not([data-inline=true]) #hub-side > header') ||
        target.closest('button, a, details, input, textarea, select, label, [contenteditable], [role="separator"]')) return;
    window.webkit.messageHandlers.dragWindow.postMessage(null);
  });
  const link = document.createElement('a');
  link.id = 'mac-phone';
  link.href = 'supera://phone';
  link.className = 'button subtle icon-button';
  link.title = '连接手机  ⇧⌘M';
  link.setAttribute('aria-label', '连接手机');
  link.innerHTML = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" aria-hidden="true"><rect x="5.5" y="2" width="13" height="20" rx="3.2"/><path d="M10 18.5h4"/></svg>';
  rail.insertBefore(link, document.getElementById('open-settings'));
})();
