const byId = id => document.getElementById(id);
const shapes = {
  '': 'M3 7 12 2l9 5-9 5zM3 12l9 5 9-5M3 17l9 5 9-5',
  follow: 'M3 6h18M3 12h10M3 18h10m3-10 5 5-5 5',
  inbox: 'M3 7 12 2l9 5-9 5zM3 12l9 5 9-5M3 17l9 5 9-5',
  current: 'M6 18H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2h-8l-5 3z',
  codex: 'M8 8l-4 4 4 4m8-8 4 4-4 4m-2-12-4 16',
  claude: 'M12 2v20M2 12h20M5 5l14 14M19 5 5 19M8 3l8 18M3 16l18-8M3 8l18 8M16 3 8 21',
  trae: 'M3 4h18v5h-6v11H9V9H3z',
  gemini: 'M12 2Q13 11 22 12Q13 13 12 22Q11 13 2 12Q11 11 12 2Z',
  pi: 'M3 8c2-3 4-3 8-3h10M9 5c0 9-2 13-3 15M16 5v12c0 4 4 4 5 1',
  dsh: 'M3 7 12 2l9 5-9 5zM3 12l9 5 9-5M3 17l9 5 9-5',
  api: 'M12 2 3 7v10l9 5 9-5V7zM3 7l9 5 9-5M12 12v10',
  check: 'm5 12 4 4 10-10',
  down: 'm6 9 6 6 6-6',
};
function icon(type) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  const path = document.createElementNS(svg.namespaceURI, 'path');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  path.setAttribute('d', shapes[type] || shapes.api);
  svg.append(path);
  return svg;
}

export function choiceControl(select, kind) {
  const group = select.parentElement;
  const trigger = document.createElement('button');
  trigger.id = select.id + '-button';
  trigger.className = 'choice-trigger';
  trigger.type = 'button';
  trigger.setAttribute('aria-haspopup', 'menu');
  trigger.setAttribute('aria-expanded', 'false');
  const name = document.createElement('span');
  const menu = document.createElement('div');
  menu.id = select.id + '-menu';
  menu.className = 'choice-menu';
  menu.popover = 'auto';
  menu.setAttribute('role', 'menu');
  const label = kind === 'target' ? '发送方式' : kind === 'view' ? '对话显示方式' : '路由模型';
  menu.setAttribute('aria-label', label);
  trigger.setAttribute('aria-controls', menu.id);
  trigger.popoverTargetElement = menu;
  group.append(trigger, menu);
  select.hidden = true;

  function sync() {
    const text = select.selectedOptions[0]?.textContent ?? '选择模型';
    trigger.setAttribute('aria-label', label + '，' + text);
    trigger.disabled = select.disabled;
    const newTool = kind === 'target' && select.value && select.value !== 'current';
    name.textContent = kind === 'view' ? text.slice(0, 2) : newTool ? '新建 · ' + text : kind === 'router' ? '路由 · ' + text : text;
    trigger.replaceChildren(...(kind === 'settings' || kind === 'view' ? [] : [icon(select.value.split(':')[0])]), name, icon('down'));
  }
  function heading(text) {
    const row = document.createElement('div');
    row.className = 'choice-heading';
    row.textContent = text;
    menu.append(row);
  }
  function build() {
    menu.replaceChildren();
    if (!select.querySelector('[data-source]')) heading(label);
    let source;
    let tools = false;
    for (const option of select.options) {
      if (option.disabled || option.hidden) continue;
      if (option.dataset.source && source !== option.dataset.source) {
        source = option.dataset.source;
        heading(source);
      }
      if (kind === 'target' && !tools && option.value && option.value !== 'current') {
        heading('新任务优先使用');
        tools = true;
      }
      const row = document.createElement('button');
      row.className = 'choice-row';
      row.type = 'button';
      row.tabIndex = -1;
      row.dataset.value = option.value;
      row.setAttribute('role', 'menuitemradio');
      row.setAttribute('aria-checked', String(option.selected));
      const text = document.createElement('span');
      text.textContent = option.textContent;
      if (kind === 'view') {
        const detail = document.createElement('small');
        detail.textContent = option.value === 'follow' ? '自动切到实际执行的会话' : '汇总消息，自动展开任务详情';
        text.append(detail);
      }
      row.append(icon(option.value.split(':')[0]), text);
      if (option.selected) row.append(icon('check'));
      row.addEventListener('click', () => {
        select.value = option.value;
        select.dispatchEvent(new Event('change', { bubbles: true }));
        menu.hidePopover();
        trigger.focus({ preventScroll: true });
      });
      menu.append(row);
    }
  }
  const shown = () => menu.matches(':popover-open');
  function position() {
    if (!shown()) return;
    if (!trigger.getClientRects().length) return menu.hidePopover();
    const rect = trigger.getBoundingClientRect();
    const left = kind === 'view' ? group.parentElement.getBoundingClientRect().left : kind === 'target' ? rect.left - 3 : rect.right - menu.offsetWidth;
    const frame = window.visualViewport;
    const top = (frame?.offsetTop || 0) + 8;
    const bottom = top + (frame?.height || innerHeight) - 16;
    const above = rect.top - top > bottom - rect.bottom;
    menu.style.maxHeight = Math.max(80, (above ? rect.top - top : bottom - rect.bottom) - 8) + 'px';
    menu.style.left = Math.max(8, Math.min(left, innerWidth - menu.offsetWidth - 8)) + 'px';
    menu.style.top = (above ? rect.top - menu.offsetHeight - 7 : rect.bottom + 7) + 'px';
    menu.style.transformOrigin = (above ? 'bottom ' : 'top ') + (kind === 'target' ? 'left' : 'right');
  }
  menu.addEventListener('beforetoggle', event => {
    const show = event.newState === 'open';
    trigger.setAttribute('aria-expanded', String(show));
    if (!show) return;
    build();
    menu.style.visibility = 'hidden';
    requestAnimationFrame(() => {
      if (!shown()) return;
      position();
      menu.style.visibility = '';
      const current = menu.querySelector('[aria-checked="true"]') || menu.querySelector('button');
      current?.focus({ preventScroll: true });
      current?.scrollIntoView({ block: 'nearest' });
    });
  });
  trigger.addEventListener('keydown', event => {
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
    event.preventDefault();
    menu.showPopover();
  });
  menu.addEventListener('keydown', event => {
    if (event.key === 'Tab') { menu.hidePopover(); return; }
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      menu.hidePopover();
      trigger.focus({ preventScroll: true });
      return;
    }
    if (!['ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key)) return;
    event.preventDefault();
    const rows = [...menu.querySelectorAll('button')];
    const next = rows.indexOf(document.activeElement) + (event.key === 'ArrowDown' ? 1 : -1);
    rows[event.key === 'Home' ? 0 : event.key === 'End' ? rows.length - 1 : (next + rows.length) % rows.length]?.focus();
  });
  window.addEventListener('resize', position);
  window.visualViewport?.addEventListener('resize', position);
  group.closest('dialog')?.addEventListener('scroll', position);
  select.addEventListener('change', sync);
  sync();
  return sync;
}

export function resizablePanels(workspace) {
  for (const left of [true, false]) {
    const panel = byId(left ? 'session-rail' : 'hub-side');
    const key = 'supera.width.' + panel.id;
    const prop = left ? '--task-width' : '--activity-width';
    const handle = document.createElement('div');
    handle.className = 'pane-split ' + (left ? 'left' : 'right');
    handle.setAttribute('role', 'separator');
    handle.setAttribute('aria-label', left ? '调整侧栏宽度' : '调整任务面板宽度');
    handle.setAttribute('aria-controls', panel.id);
    handle.setAttribute('aria-orientation', 'vertical');
    handle.tabIndex = 0;
    handle.title = '拖动调整宽度，双击恢复默认';
    workspace.append(handle);
    const low = left ? 196 : 250;
    const max = () => Math.min(left ? 440 : 540, Math.floor(innerWidth * (left ? workspace.dataset.panel === 'true' ? .30 : .4 : .35)));
    const width = () => Math.round(panel.getBoundingClientRect().width);
    let drag;
    function persist() {
      const value = workspace.style.getPropertyValue(prop);
      try {
        if (value) localStorage.setItem(key, value);
        else localStorage.removeItem(key);
      } catch { /* Width still applies in this tab. */ }
    }
    function set(value) {
      if (value) workspace.style.setProperty(prop, Math.round(Math.max(low, Math.min(value, max()))) + 'px');
      else workspace.style.removeProperty(prop);
    }
    try {
      const value = localStorage.getItem(key);
      if (/^[0-9]{3}px$/.test(value)) workspace.style.setProperty(prop, value);
    } catch { /* Use the responsive default. */ }
    new ResizeObserver(() => {
      handle.setAttribute('aria-valuemin', low);
      handle.setAttribute('aria-valuemax', max());
      handle.setAttribute('aria-valuenow', width());
    }).observe(panel);
    handle.addEventListener('pointerdown', event => {
      if (event.button !== 0 || !event.isPrimary) return;
      drag = { id: event.pointerId, start: event.clientX, size: width(), before: workspace.style.getPropertyValue(prop) };
      handle.setPointerCapture(drag.id);
      workspace.classList.add('resizing');
    });
    function resize(event) {
      if (!drag || event.pointerId !== drag.id) return;
      set(drag.size + (left ? 1 : -1) * (event.clientX - drag.start));
    }
    handle.addEventListener('pointermove', resize);
    handle.addEventListener('pointerup', resize);
    handle.addEventListener('lostpointercapture', () => {
      if (drag) persist();
      drag = null;
      workspace.classList.remove('resizing');
    });
    handle.addEventListener('pointercancel', () => {
      if (drag) workspace.style.setProperty(prop, drag.before);
    });
    handle.addEventListener('dblclick', () => { set(null); persist(); });
    handle.addEventListener('keydown', event => {
      if (!['ArrowLeft', 'ArrowRight', 'Home', 'End', 'Enter'].includes(event.key)) return;
      event.preventDefault();
      const step = event.shiftKey ? 32 : 8;
      set(event.key === 'Enter' ? null : event.key === 'Home' ? low : event.key === 'End' ? max() :
        width() + ((event.key === 'ArrowRight') === left ? step : -step));
      persist();
    });
  }
}
