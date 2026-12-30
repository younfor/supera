// Loaded by the Mac host only. Keep the traffic lights in the system toolbar.
(() => {
  if (!document.querySelector('.rail-footer')) return;
  document.documentElement.dataset.superaMac = 'true';
  // Trusted, local-only holds. No page script or microphone click generated
  // by a model can request access through this isolated WebKit world.
  const voice = window.webkit?.messageHandlers?.agentDictation;
  const mic = document.getElementById('agent-dictation');
  if (voice && mic) {
    mic.hidden = false;
    let hold;
    const begin = (key, pointer) => {
      if (hold || mic.dataset.hold) return;
      const id = crypto.randomUUID();
      mic.dataset.hold = id;
      mic.dispatchEvent(new Event('supera:hold'));
      if (mic.dataset.accepted !== id) { delete mic.dataset.hold; return; }
      hold = { id, key, pointer };
      voice.postMessage({ action: 'start', id });
    };
    const finish = action => {
      if (!hold) return;
      const { id } = hold;
      hold = null;
      if (action === 'cancel') {
        delete mic.dataset.hold;
        mic.dispatchEvent(new Event('supera:cancel-hold'));
      }
      voice.postMessage({ action, id });
    };
    mic.addEventListener('pointerdown', event => {
      if (!event.isTrusted || event.button !== 0 || !event.isPrimary || hold) return;
      event.preventDefault();
      mic.setPointerCapture(event.pointerId);
      begin(false, event.pointerId);
    });
    mic.addEventListener('pointerup', event => {
      if (event.isTrusted && hold?.pointer === event.pointerId) finish('release');
    });
    for (const kind of ['pointercancel','lostpointercapture']) mic.addEventListener(kind, event => {
      if (hold?.pointer === event.pointerId) finish('cancel');
    });
    window.addEventListener('keydown', event => {
      if (!event.isTrusted || event.isComposing) return;
      if (event.key === 'Escape' && mic.dataset.hold) {
        event.preventDefault(); event.stopImmediatePropagation();
        cancelPending();
      } else if (event.code === 'KeyD' && event.ctrlKey && event.shiftKey && !event.altKey && !event.metaKey) {
        event.preventDefault(); event.stopImmediatePropagation();
        if (!event.repeat) begin(true);
      }
    }, true);
    window.addEventListener('keyup', event => {
      if (event.isTrusted && hold?.key && event.code === 'KeyD') finish('release');
    }, true);
    function cancelPending() {
      if (hold) return finish('cancel');
      // A released hold can still be waiting for the recognizer's final result.
      if (!mic.dataset.hold) return;
      voice.postMessage({ action: 'cancel', id: mic.dataset.hold });
      delete mic.dataset.hold;
      mic.dispatchEvent(new Event('supera:cancel-hold'));
    }
    window.addEventListener('blur', cancelPending);
    mic.addEventListener('supera:abort', cancelPending);
  }
  // Only a real click on the settings button can request system permission
  // or open System Settings. Task events cannot supply an action or a URL.
  const notifications = window.webkit?.messageHandlers?.taskNotifications;
  const toggle = document.getElementById('enable-notifications');
  if (notifications && toggle) {
    toggle.addEventListener('click', event => {
      if (event.isTrusted && !event.defaultPrevented && !toggle.disabled) notifications.postMessage('toggle');
    });
    for (const kind of ['done', 'waiting']) {
      document.addEventListener('supera:notify-' + kind, () => notifications.postMessage(kind));
    }
    document.dispatchEvent(new Event('supera:notifications'));
  }
  // Only consume an address set by xterm during this trusted mouseup.
  const terminalFor = event => event.target.closest?.('.terminal-surface > .xterm');
  document.addEventListener('mouseup', event => {
    if (event.isTrusted) terminalFor(event)?.removeAttribute('data-supera-terminal-href');
  }, true);
  document.addEventListener('mouseup', event => {
    if (!event.isTrusted || event.button || event.ctrlKey || event.defaultPrevented) return;
    const terminal = terminalFor(event);
    const href = terminal?.dataset.superaTerminalHref;
    if (!href || href !== terminal.title) return;
    delete terminal.dataset.superaTerminalHref;
    window.webkit.messageHandlers.terminalLink.postMessage(href);
  });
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
    /* Keep the native traffic lights and single-row inbox header aligned.
       Move the whole session row together and retain its gap above the tabs. */
    .main-area:has(> #active-workspace:not([hidden])) #session-bar {
      --session-inset: 6px;
      --session-head: calc(var(--mac-head) + var(--session-inset));
    }
    #session-bar .title-row {
      min-height: var(--session-head, var(--mac-head));
      padding-top: var(--session-inset, 0px);
    }
    #session-bar .session-options { top: var(--session-head, var(--mac-head)); }
    .workspace:not([data-inline=true]) #hub-side header { min-height: calc(var(--mac-head) + 1px); }
    .workspace[data-collapsed=true] #session-bar { padding-left: var(--mac-inset); }
    @media (max-width: 768px) { #session-bar { padding-left: var(--mac-inset); } }
    #mac-phone { color: var(--muted); border-radius: 9px; width: 32px; height: 32px; }
    #mac-phone:hover { color: var(--ink); }
    #mac-phone:is([data-state=paired],[data-state=qr]) { color: var(--hub-accent); background: var(--hover); }
  `;
  document.head.append(style);
  document.addEventListener('mousedown', event => {
    if (!event.isTrusted || event.button || event.ctrlKey || event.defaultPrevented) return;
    const target = event.target;
    if (!target.closest('.sidebar-brand, .title-row, .pm-top, .workspace:not([data-inline=true]) #hub-side > header') ||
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
  document.getElementById('open-settings')?.before(link);
})();
