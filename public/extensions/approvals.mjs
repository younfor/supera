import { icon } from '../controls.mjs';

function el(tag, text, name) {
  const node = document.createElement(tag);
  if (text) node.textContent = text;
  if (name) node.className = name;
  return node;
}
function button(label, run, style = 'subtle') {
  const node = el('button', label, 'button ' + style);
  node.type = 'button';
  node.addEventListener('click', run);
  return node;
}

export function activate({ register, invoke, signal }) {
  const busy = new Set();

  async function render(slot, session, terminal, refresh) {
    const revision = session.revision || '';
    const link = button('查看终端 ↗', terminal);
    const status = el('span', '正在读取确认请求…');
    status.setAttribute('role', 'status');
    const fallback = el('div', '', 'approval-fallback');
    fallback.append(status, link);
    slot.replaceChildren(fallback);
    const current = () => !signal.aborted && slot.isConnected;
    let approval;
    try {
      ({ approval } = await invoke(session, { action: 'inspect', revision }, signal));
    } catch { /* An older or unavailable server leaves the native prompt intact. */ }
    if (!current()) return;
    if (!approval) {
      status.textContent = '需要在终端中确认';
      return;
    }

    const { token, reason, command, cwd, decisions } = approval;
    const card = el('section', '', 'command-card');
    card.setAttribute('aria-label', '确认本机命令');
    const head = el('div', '', 'command-head');
    head.append(icon('shield'), el('strong', '允许执行这条命令？'), link);
    card.append(head);
    if (reason) card.append(el('p', reason));
    const path = el('div', '', 'command-path');
    path.append(icon('folder'), el('span', cwd));
    const code = el('pre', command);
    code.dir = 'ltr';
    code.tabIndex = 0;
    const actions = el('div', '', 'command-choices');
    status.textContent = '';
    actions.append(status);
    for (const [choice, label] of [['cancel', '取消本轮'], ['decline', '拒绝'], ['accept', '仅允许这次']]) {
      if (decisions.includes(choice)) actions.append(button(label, () => decide(choice), choice === 'accept' ? 'primary' : 'subtle'));
    }
    card.append(path, code, actions);
    const scroll = slot.closest('#chat-scroll, #hub-scroll, #hub-thread');
    const pinned = scroll && scroll.scrollHeight - scroll.clientHeight - scroll.scrollTop < 48;
    slot.replaceChildren(card);
    if (pinned) scroll.scrollTop = scroll.scrollHeight;

    async function decide(decision) {
      if (!current() || busy.has(token)) return;
      busy.add(token);
      for (const control of actions.querySelectorAll('button')) control.disabled = true;
      status.textContent = '正在提交…';
      try {
        const result = await invoke(session, { action: 'decide', decision, token, revision }, signal);
        if (!current()) return;
        if (!result.resolved) throw new Error();
        status.textContent = '请求已处理';
        actions.replaceChildren(status);
        // A second command can immediately follow the first without any
        // intervening busy snapshot. Always obtain its own fresh token.
        setTimeout(() => { if (current() && card.isConnected) void render(slot, session, terminal, refresh); }, 650);
      } catch {
        if (current()) {
          status.textContent = '请求已变化或结果未确认，请查看终端。';
          actions.replaceChildren(status);
        }
      } finally {
        busy.delete(token);
        if (!signal.aborted) refresh();
      }
    }
  }
  register(render, signal);
}
