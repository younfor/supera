import { ui } from '../i18n.mjs';
import { icon } from '../controls.mjs';

function el(tag, text, name) {
  const node = document.createElement(tag);
  if (text) node.textContent = text;
  if (name) node.className = name;
  return node;
}
function button(label, run, style = 'subtle') {
  const node = ui(el('button', '', 'button ' + style), label);
  node.type = 'button';
  node.addEventListener('click', run);
  return node;
}

export function activate({ register, invoke, signal }) {
  // An uncertain response may have reached Codex. Never replay a submitted
  // decision from this UI, even if another pane still has the old prompt.
  const attempted = new Set();

  async function render(slot, session, terminal, refresh) {
    const id = session.id;
    const revision = session.revision || '';
    const link = button('查看终端 ↗', terminal);
    const status = ui(el('span'), '正在读取确认请求…');
    status.setAttribute('role', 'status');
    const fallback = el('div', '', 'approval-fallback');
    let displayed = fallback;
    const current = () => !signal.aborted && slot.isConnected && slot.firstElementChild === displayed &&
      session.id === id && (session.revision || '') === revision;
    const reread = button('重新读取', () => {
      if (!current() || reread.disabled) return;
      reread.disabled = true;
      return render(slot, session, terminal, refresh);
    });
    function unavailable(message) {
      ui(status, message);
      reread.disabled = false;
      displayed = fallback;
      fallback.replaceChildren(status, reread, link);
      slot.replaceChildren(fallback);
    }
    fallback.append(status, link);
    slot.replaceChildren(fallback);
    let approval;
    try {
      ({ approval } = await invoke(session, { action: 'inspect', revision }, signal));
    } catch {
      if (current()) unavailable('未能读取确认请求');
      return;
    }
    if (!current()) return;
    if (!approval) return unavailable('暂无可用的确认卡片');
    if (attempted.has(approval.token)) return unavailable('已提交过此请求，请先查看终端');

    const { token, reason, command, cwd, decisions } = approval;
    const card = el('section', '', 'command-card');
    ui(card, '确认本机命令', 'aria-label');
    const head = el('div', '', 'command-head');
    head.append(icon('shield'), ui(el('strong'), '允许执行这条命令？'), link);
    card.append(head);
    if (reason) card.append(el('p', reason));
    const path = el('div', '', 'command-path');
    path.append(icon('folder'), el('span', cwd));
    const code = el('pre', command);
    code.dir = 'ltr';
    code.tabIndex = 0;
    const actions = el('div', '', 'command-choices');
    ui(status, '');
    actions.append(status, reread);
    for (const [choice, label] of [['cancel', '取消本轮'], ['decline', '拒绝'], ['accept', '仅允许这次']]) {
      if (decisions.includes(choice)) actions.append(button(label, () => decide(choice), choice === 'accept' ? 'primary' : 'subtle'));
    }
    card.append(path, code, actions);
    const scroll = slot.closest('#chat-scroll, #hub-scroll, #hub-thread');
    const pinned = scroll && scroll.scrollHeight - scroll.clientHeight - scroll.scrollTop < 48;
    displayed = card;
    slot.replaceChildren(card);
    slot.dispatchEvent?.(new Event('supera:approval-card', { bubbles: true }));
    if (pinned) scroll.scrollTop = scroll.scrollHeight;

    async function decide(decision) {
      if (!current() || attempted.has(token)) return;
      attempted.add(token);
      if (attempted.size > 128) attempted.delete(attempted.values().next().value);
      for (const control of actions.querySelectorAll('button')) control.disabled = true;
      ui(status, '正在提交…');
      try {
        const result = await invoke(session, { action: 'decide', decision, token, revision }, signal);
        if (!current()) return;
        if (!result.resolved) throw new Error();
        ui(status, '请求已处理');
        actions.replaceChildren(status);
        // A second command can immediately follow the first without any
        // intervening busy snapshot. Always obtain its own fresh token.
        setTimeout(() => { if (current()) void render(slot, session, terminal, refresh); }, 650);
      } catch {
        if (current()) unavailable('请求已变化或结果未确认');
      } finally {
        if (current()) refresh();
      }
    }
  }
  register(render, signal);
}
