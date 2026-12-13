import { icon } from '../controls.mjs';
import { ui } from '../i18n.mjs';
import { durationLabel } from '../workspace.mjs';

export const apiVersion = 1;
const uuid = /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i;
const tools = { codex: 'Codex', claude: 'Claude Code' };

function ordinary(session) {
  return session?.chat && Object.hasOwn(tools, session.harness) && !session.temporary && !session.archived &&
    !session.stale && !session.revision && session.state !== 'finished' && Number.isSafeInteger(session.createdAt);
}

function verified({ session, checked, snapshot }) {
  return ordinary(checked) && ['id', 'cwd', 'harness', 'createdAt', 'updatedAt', 'state'].every(k => session[k] === checked[k]) &&
    ['done', 'idle'].includes(session.state) && snapshot?.status === 'ready' && uuid.test(snapshot.threadId);
}

export function comparisonState(main, pair) {
  if (!ordinary(main?.session) || !ordinary(pair?.session) || main.session.id === pair.session.id) return null;
  if (!verified(main)) return 'left';
  if (!verified(pair)) return 'right';
  if (main.snapshot.threadId.toLowerCase() === pair.snapshot.threadId.toLowerCase()) return null;
  return 'ready';
}

// The main view indexes trace entries by prompt/answer IDs. The pinned
// view instead renders turns. Neither path needs to read a session again.
function displayed(rendered, message) {
  const node = rendered?.get(message.id);
  return node?.isConnected && node.parentNode?.id === 'chat-history' &&
    node.querySelector(':scope > .chat-message-body')?.dataset.source === message.text;
}

export function answers({ snapshot, rendered, mounted }) {
  const rows = [];
  const index = mounted ? null : new Map(snapshot.messages?.map(message => [message.id, message]));
  for (const turn of (mounted ? snapshot.timeline : snapshot.trace) || []) {
    if (turn.status !== 'completed' || turn.handoff || turn.approval) continue;
    const question = mounted ? turn.messages?.find(m => m.role === 'user') : index.get(turn.promptId);
    const answer = mounted ? turn.messages?.at(-1) : index.get(turn.answerId);
    if (question?.role !== 'user' || answer?.role !== 'assistant' || !question.id || !answer.id ||
        !question.text?.trim() || !answer.text?.trim() || question.referenced || question.handoff ||
        answer.phase === 'commentary' || /^(?:<hc[ >]|\[SuperA · |\[图片 ×)/u.test(question.text)) continue;
    if (mounted ? !mounted(turn) : !displayed(rendered, question) || !displayed(rendered, answer)) continue;
    // Only a model attached to this answer or this turn can identify it.
    // A session's current selection or most recent model can be different.
    const reported = answer.model ?? turn.model;
    const model = typeof reported === 'string' && /^[\da-z][\da-z_.:/+-]{0,127}$/i.test(reported) &&
      !/^(?:unknown|none|synthetic|no-model)$/i.test(reported) ? reported : null;
    rows.push({ question: question.text, answer: answer.text, model, durationMs: turn.durationMs });
  }
  return rows;
}

export function initialPair(left, right) {
  const latest = new Map(right.map((row, i) => [row.question, i]));
  for (let i = left.length - 1; i >= 0; i--) {
    const j = latest.get(left[i].question);
    if (j !== undefined) return [i, j];
  }
  return [left.length - 1, right.length - 1];
}

function node(tag, cls, zh, en) {
  const el = document.createElement(tag);
  el.className = cls;
  if (tag === 'button') el.type = 'button';
  return zh ? ui(el, zh, '', en) : el;
}

function question(text) {
  const details = node('details', 'compare-question');
  const summary = node('summary', '');
  const label = node('span', '');
  label.textContent = text;
  summary.append(icon('down'), label);
  details.append(summary);
  return details;
}

function review(sides, rows, markdown) {
  const dialog = node('dialog', 'session-dialog answer-compare');
  const title = node('h2', '', '答复对照', 'Compare replies');
  title.id = 'compare-title';
  dialog.setAttribute('aria-labelledby', title.id);
  const bar = node('div', 'compare-bar');
  const hint = node('span', '');
  hint.role = 'status';
  const close = node('button', 'button subtle icon-button', '×');
  ui(close, '关闭', 'aria-label', 'Close');
  close.onclick = () => dialog.close();
  bar.append(title, hint, close);
  const shared = node('div', 'compare-shared');
  const columns = node('div', 'compare-columns');
  const indices = initialPair(...rows);
  const panes = sides.map(({ session }, side) => {
    const pane = node('section', 'compare-pane');
    const header = node('div', 'compare-heading');
    const name = node('bdi', '');
    name.title = name.textContent = session.title;
    const prev = node('button', 'button subtle compare-prev'), next = node('button', 'button subtle compare-next');
    ui(prev, '上一轮', 'aria-label', 'Previous turn');
    ui(next, '下一轮', 'aria-label', 'Next turn');
    prev.append(icon('down'));
    next.append(icon('down'));
    const count = node('small', '');
    header.append(icon(session.harness), name, prev, count, next);
    const meta = node('div', 'compare-meta');
    const prompt = node('div', '');
    const body = node('div', 'chat-message-body');
    const scroll = node('div', 'compare-scroll');
    scroll.tabIndex = 0;
    scroll.append(body);
    pane.append(header, meta, prompt, scroll);
    columns.append(pane);
    prev.onclick = () => { indices[side]--; paint(side); };
    next.onclick = () => { indices[side]++; paint(side); };
    return { prev, count, next, meta, prompt, scroll, body };
  });

  function paint(changed) {
    const selected = rows.map((items, side) => items[indices[side]]);
    const same = selected[0].question === selected[1].question;
    if (same) ui(hint, '提问文字相同 · 只读', '', 'Same prompt text · Read only');
    else ui(hint, '两边提问不同 · 只读', '', 'Different prompts · Read only');
    shared.replaceChildren(...(same ? [question(selected[0].question)] : []));
    for (const [i, pane] of panes.entries()) {
      const row = selected[i];
      pane.prompt.replaceChildren(...(same ? [] : [question(row.question)]));
      if (changed !== undefined && changed !== i) continue;
      pane.prev.disabled = !indices[i];
      pane.next.disabled = indices[i] === rows[i].length - 1;
      pane.count.textContent = (indices[i] + 1) + ' / ' + rows[i].length;
      const { harness, id } = sides[i].session;
      pane.meta.textContent = [tools[harness], id, row.model].filter(Boolean).join(' · ');
      const time = durationLabel(row.durationMs);
      if (time) pane.meta.append(' · ', ui(node('span', ''), time));
      markdown(pane.body, row.answer);
      pane.scroll.scrollTop = 0;
    }
  }
  paint();
  dialog.append(bar, shared, columns);
  document.body.append(dialog);
  dialog.showModal();
  return dialog;
}

export async function activate({ host, register, signal }) {
  const { markdown } = await import('../markdown.mjs');
  if (signal.aborted) return;
  const style = node('link', '');
  style.rel = 'stylesheet';
  style.href = '/extensions/compare.css';
  document.head.append(style);
  const open = node('button', 'button subtle compare-open', '对照', 'Compare');
  open.setAttribute('aria-haspopup', 'dialog');
  open.hidden = true;
  const hint = node('p', 'compare-hint');
  hint.role = 'status';
  hint.hidden = true;
  document.getElementById('hub-activity-tab').after(open);
  document.getElementById('hub-process').after(hint);
  let dialog, originals;
  function update(showHint = false) {
    const pair = host.paired();
    const main = pair && host.current();
    const state = comparisonState(main, pair);
    open.hidden = !state;
    if (dialog && (state !== 'ready' || main.snapshot !== originals[0] || pair.snapshot !== originals[1])) dialog.close();
    if (!state) { hint.hidden = true; return; }
    if (state === 'left') ui(hint, '等待主栏的已完成答复。', '', 'Waiting for a completed reply in the main session.');
    if (state === 'right') ui(hint, '等待并排会话的已完成答复。', '', 'Waiting for a completed reply in the pinned session.');
    if (state !== 'ready') {
      ui(open, '等待两边完成答复', 'title', 'Waiting for both replies');
      if (showHint) hint.hidden = false;
      return;
    }
    ui(open, '只读对照两份答复，不调用模型', 'title', 'Compare existing replies without calling a model');
    hint.hidden = true;
    if (!showHint || dialog?.open) return;
    const rows = [answers(main), answers(pair)];
    if (!rows[0].length || !rows[1].length) {
      ui(hint, '两栏各需要一组已显示的完整问答。', '', 'Each pane needs one complete, visible exchange.');
      hint.hidden = false;
      return;
    }
    originals = [main.snapshot, pair.snapshot];
    const current = dialog = review([main, pair], rows, markdown);
    current.onclose = () => {
      if (current === dialog) { dialog = null; originals = null; }
      current.remove();
    };
  }
  open.onclick = () => update(true);
  register(() => update());
  signal.addEventListener('abort', () => {
    dialog?.close();
    style.remove();
    open.remove();
    hint.remove();
  }, { once: true });
}
