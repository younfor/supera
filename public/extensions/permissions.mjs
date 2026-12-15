import { ui, original } from '../i18n.mjs';
import { bindPopover, icon, popoverOpen } from '../controls.mjs';

export const apiVersion = 1;

const modes = {
  manual: ['请求批准', '需要额外权限时先询问你', 'current'],
  auto: ['自动审核 · Auto', '由 Codex 评估风险，决定允许或拒绝', 'shell'],
  full: ['完全访问权限', '可访问本机文件和网络，不再请求批准', 'shield'],
};

function el(tag, name, text) {
  const node = document.createElement(tag);
  if (name) node.className = name;
  if (text) node.textContent = text;
  return node;
}

function mount(anchor, detail, { signal, invoke }) {
  const trigger = el('button', 'button subtle icon-button permission-trigger');
  trigger.type = 'button';
  trigger.hidden = true;
  trigger.append(icon('shield'));
  trigger.setAttribute('aria-haspopup', 'menu');
  if (detail) anchor.before(trigger);
  else anchor.after(trigger);
  const menu = el('div', 'choice-menu permission-menu');
  menu.id = detail ? 'detail-permissions' : 'session-permissions';
  menu.popover = 'auto';
  menu.setAttribute('role', 'menu');
  ui(menu, '会话权限', 'aria-label');
  trigger.setAttribute('popovertarget', menu.id);
  document.body.append(menu);
  let target, pending;
  const position = bindPopover(trigger, menu, 'target', () => void request(), signal);
  function reset() {
    pending?.abort();
    pending = null;
    if (popoverOpen(menu)) menu.hidePopover();
  }
  menu.addEventListener('beforetoggle', event => {
    if (event.newState === 'closed') pending?.abort();
  });
  signal.addEventListener('abort', () => {
    reset();
    trigger.remove();
    menu.remove();
  }, { once: true });

  function status(view) {
    const full = view?.scope === 'dangerFullAccess';
    trigger.dataset.mode = full ? 'full' : view?.mode || '';
    const label = view ? ' · ' + (modes[view.mode]?.[0] || '自定义权限') : '';
    ui(trigger, '会话权限' + label, 'title');
    ui(trigger, original(trigger, 'title'), 'aria-label');
  }

  function show(...items) {
    menu.replaceChildren(...items);
    position();
    if (popoverOpen(menu)) {
      const focus = menu.querySelector('[aria-checked="true"]') || menu.querySelector('button');
      focus?.focus({ preventScroll: true });
    }
  }

  function choices(view) {
    const heading = ui(el('div', 'choice-heading'), '仅此会话 · ' + target.title);
    heading.title = target.title;
    const scope = view.restricted === 'readOnly' ? '只读限制' : '工作区限制';
    const note = view.scope === 'dangerFullAccess' ? '切回请求批准或自动审核，将恢复' + scope
      : (view.mode === 'custom' ? '当前为自定义权限 · ' : '') + '当前范围 · ' + scope;
    const options = Object.entries(modes).map(([mode, [label, subtitle, shape]]) => {
      const row = el('button', 'choice-row');
      row.type = 'button';
      row.dataset.mode = mode;
      row.setAttribute('role', 'menuitemradio');
      row.setAttribute('aria-checked', String(mode === view.mode));
      const text = ui(el('span', ''), label);
      text.append(ui(el('small', ''), subtitle));
      row.append(icon(shape), text);
      if (mode === view.mode) row.append(icon('check'));
      row.onclick = () => {
        if (mode === view.mode) menu.hidePopover();
        else if (mode === 'full') confirm(view);
        else void request({ mode, token: view.token });
      };
      return row;
    });
    show(heading, ...options, ui(el('div', 'permission-note'), note));
  }

  function confirm(view) {
    const message = el('div', 'permission-warning');
    message.append(ui(el('strong', ''), '允许完全访问？'), ui(el('p', ''), '「' + target.title + '」可在工作目录外读写文件、运行命令和访问网络，无需再次询问你。'));
    const cancel = ui(el('button', 'button subtle'), '取消');
    const grant = ui(el('button', 'button'), '允许完全访问');
    cancel.type = grant.type = 'button';
    cancel.onclick = () => choices(view);
    grant.onclick = event => {
      if (event.detail < 2) void request({ mode: 'full', token: view.token, confirmFull: true });
    };
    const actions = el('div', 'permission-actions');
    actions.append(cancel, grant);
    show(message, actions);
  }

  function running(view) {
    const title = view.child ? '子任务仍在运行' : view.approval ? '正在等待确认' : '当前任务正在运行';
    const hint = view.stopToken ? '停止后即可修改审核方式，会话和草稿会保留。' : '请在终端查看任务，结束后刷新权限。';
    const copy = el('div', 'permission-running');
    copy.append(ui(el('strong'), title), ui(el('p'), hint));
    const actions = el('div', 'permission-actions');
    const refresh = ui(el('button', 'button subtle'), '刷新');
    refresh.type = 'button';
    refresh.setAttribute('role', 'menuitem');
    refresh.onclick = () => void request();
    actions.append(refresh);
    if (view.stopToken) {
      const stop = ui(el('button', 'button permission-stop'), view.child ? '停止子任务' : '停止当前任务');
      stop.type = 'button';
      stop.setAttribute('role', 'menuitem');
      stop.onclick = () => void request({ action: 'stop', token: view.stopToken });
      actions.append(stop);
    }
    show(copy, actions);
  }

  async function request(change) {
    if (!target || signal.aborted) return;
    pending?.abort();
    const controller = pending = new AbortController();
    const revision = target.revision || '';
    const stopping = change?.action === 'stop';
    const message = ui(el('div', 'choice-heading'), stopping ? '正在停止任务…' : change ? '正在应用权限…' : '正在读取会话权限…');
    message.setAttribute('role', 'status');
    show(message);
    try {
      const inspect = () => invoke(target, { action: 'inspect', revision }, controller.signal);
      let view = change ? await invoke(target, { action: 'set', revision, ...change }, controller.signal) : await inspect();
      if (controller.signal.aborted) return;
      if (stopping) {
        // Interrupt acknowledges the request. Only a fresh inspection can unlock the menu.
        for (const wait of [0, 150, 300, 600, 1000, 1500]) {
          if (wait) await new Promise(resolve => setTimeout(resolve, wait));
          if (controller.signal.aborted) return;
          view = await inspect();
          if (controller.signal.aborted) return;
          if (!view.busy) break;
        }
      }
      if (view.busy) return running(view);
      status(view);
      if (change && !stopping) menu.hidePopover();
      else choices(view);
    } catch (error) {
      if (controller.signal.aborted) return;
      ui(message, /[\u4e00-\u9fff]/.test(error.message) ? error.message : '暂时无法确认权限，请在终端中查看。');
      position();
    }
  }

  return session => {
    const next = session?.chat && session.harness === 'codex' && !session.archived && session.state !== 'finished' ? session : null;
    if (target?.id !== next?.id || target?.revision !== next?.revision) {
      reset();
      status(null);
      trigger.hidden = !next;
    }
    target = next;
  };
}

export function activate(context) {
  const css = el('link');
  css.rel = 'stylesheet';
  css.href = new URL('./permissions.css', import.meta.url);
  document.head.append(css);
  context.signal.addEventListener('abort', () => css.remove(), { once: true });
  context.register({
    main: mount(document.getElementById('route-image-pick'), false, context),
    detail: mount(document.getElementById('hub-draft'), true, context),
  }, context.signal);
}
