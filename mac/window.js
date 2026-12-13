// Loaded by the Mac host only. Keep the traffic lights in the system toolbar.
(() => {
  const rail = document.querySelector('.rail-footer');
  if (!rail) return;
  document.documentElement.dataset.superaMac = 'true';
  // The handler and preferences belong to this WebKit world only. Privileged
  // toggles require a trusted click. No page text is used as code.
  const tools = window.webkit.messageHandlers.desktopTools;
  if (tools) {
    const root = document.documentElement;
    // Some WebKit versions can mark a label's forwarded click as trusted
    // even when script clicked the label. Require the matching mouse or
    // space-key gesture in this isolated world, and consume it only once.
    const keyFor = input => input?.matches?.('input[type=checkbox][role=switch]') &&
      (input.id === 'extension-quick-draft' ? 'quick' : input.id === 'extension-task-status' ? 'status' :
        input.id === 'extension-selection-service' ? 'selection' : null);
    let gesture;
    const arm = event => {
      gesture = null;
      if (!event.isTrusted || (event.type === 'mouseup' ? event.button !== 0 : event.key !== ' ')) return;
      const input = keyFor(event.target) ? event.target : event.target.closest?.('label')?.control;
      if (keyFor(input) && !input.disabled) gesture = { input, time: performance.now() };
    };
    document.addEventListener('mouseup', arm, true);
    document.addEventListener('keyup', arm, true);
    document.addEventListener('click', event => {
      const key = keyFor(event.target);
      if (!event.isTrusted && (key || keyFor(event.target.closest?.('label')?.control))) {
        gesture = null;
        event.preventDefault();
        return;
      }
      if (!key) return;
      const last = gesture;
      gesture = null;
      if (!last || last.input !== event.target || performance.now() - last.time > 500 || event.target.disabled) {
        event.preventDefault();
        return;
      }
      event.target.disabled = true;
      tools.postMessage(key + (event.target.checked ? ':on' : ':off'));
    }, true);
    const sync = () => {
      const counts = root.dataset.taskCounts;
      if (!counts) tools.postMessage('clear');
      else if (/^\d{1,6},\d{1,6},\d{1,6},[01]$/.test(counts)) tools.postMessage(counts);
    };
    new MutationObserver(sync).observe(root, { attributes: true, attributeFilter: ['data-task-counts'] });
    window.addEventListener('pagehide', () => tools.postMessage('clear'));
    window.addEventListener('pageshow', event => { if (event.persisted) sync(); });
    tools.postMessage('ready');
  }
  // The terminal extension checks that this exact address is still visible
  // at the target. Listen during bubbling so a stale link can cancel first.
  document.addEventListener('click', event => {
    const link = event.target.closest?.('a.run-preview[data-supera-preview]');
    if (!link || event.defaultPrevented) return;
    event.preventDefault();
    if (!event.isTrusted || event.button || !link.closest('#session-bar .session-actions, #hub-side > header')) return;
    window.webkit.messageHandlers.runPreview.postMessage(link.getAttribute('href'));
  });
  const closePreview = () => window.webkit.messageHandlers.runPreview.postMessage(null);
  document.addEventListener('supera:preview-off', closePreview);
  window.addEventListener('pagehide', closePreview);
  const style = document.createElement('style');
  style.textContent = `
    :root { --mac-inset: 87px; --mac-head: 40px; }
    .rail { padding-top: 0; }
    :is(.title-row,.sidebar-brand,#hub-side > header) { -webkit-user-select: none; }
    :is(#drawer-open,#drawer-close):focus-visible {
      outline: none; box-shadow: inset 0 0 0 1.5px var(--accent); background: var(--hover);
    }
    .rail .sidebar-brand {
      display: grid; grid-template-rows: var(--mac-head) 50px; padding: 0; margin-bottom: 4px;
    }
    .rail .brand { grid-row: 2; justify-self: start; gap: 7px; align-self: center; }
    .rail .brand-mark { width: 28px; height: 26px; }
    .rail .brand strong { font-size: 20px; font-weight: 660; letter-spacing: -.045em; }
    .rail .sidebar-brand .drawer-close {
      grid-row: 1; grid-column: 1; position: static; justify-self: end; align-self: center;
      margin-right: -4px; width: 32px; height: 32px; min-height: 32px;
    }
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
