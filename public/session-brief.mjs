import { replyTime } from './chat-usage.mjs';
import { bindPopover, popoverOpen } from './controls.mjs';
import { draftKeyFor, readChatSnapshot } from './inbox.mjs';
import { ui } from './i18n.mjs';

const followUp = /^(?:(?:嗯|好|好的|行|可以|继续|接着来|搞|确认|[1-9A-F])\s*(?:吧|啊|呀|的)?|ok(?:ay)?|yes|continue|go ahead)[。.!！\s]*$/i;
// Operational follow-ups can describe the current step without naming the
// task. Keep their progress, but prefer the request that gave it context.
const nextStep = /^(?:[你再先就那去请帮我\s]*(?:找|让|用|叫|派).{0,35}(?:\bcr\b|评审|审查|复核|review)|(?:再|你|那|先|顺便|直接|记得|请|\s)*(?:跑下|跑一下|测试一下|重启|提交|合入|发版|继续|进度|怎么样了|还有呢|然后呢|push|merge|ship it|run the tests|review it))/i;
const pending = /待处理|待确认|待办|待审批|等待|阻塞|卡在|还需|尚未|未能|仍需|需要你|请(?:你)?(?:确认|选择|提供|授权)|下一步|才能继续|\b(?:pending|blocked|waiting for|still need|next steps?|please (?:confirm|choose|approve|provide))\b|[?？]$/i;
const completed = /已(?:经)?(?:完成|通过|修复|解决|合入|移除|更新|添加|安装|打包|发布|提交|推送|验证)|完成了|修好了|\b(?:completed|passed|fixed|merged|shipped|done)\b/i;
const clock = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });

function excerpt(text, limit) {
  const chars = Array.from(text.trim().replace(/\s+/g, ' '));
  return chars.length > limit ? chars.slice(0, limit - 1).join('') + '…' : chars.join('');
}

function prose(text) {
  return text.slice(0, 6000)
    .replace(/(?:^|\n)[ \t]*(\x60{3,}|~{3,})[\s\S]*?(?:\n[ \t]*\1|$)/g, '\n')
    .replace(/^[ \t]*(?:>|\||\$ ).*$/gm, '')
    .replace(/!\[[^\]\n]*\]\([^)\n]*\)|\[(?:图片|Image)\s*[×#]?\d+\]/gi, '')
    .replace(/\[([^\]\n]+)\]\([^)\n]*\)/g, '$1')
    .replace(/https?:\/\/[^\s，。！？]+/gi, '')
    .replace(/^[ \t]*(?:#{1,6}\s+|[-*•]\s+|\d+[.)、]\s*)/gm, '')
    .replace(/\*\*|__|\x60/g, '').trim();
}

function replyExcerpts(text) {
  const lines = prose(text).split(/\n+|(?<=[。！？])|(?<=[.!?])\s+/);
  const updates = [], tasks = [];
  let taskList = false;
  for (const line of lines) {
    const value = line.trim();
    if (!value) continue;
    const heading = /^(待处理|待办|下一步|next steps?|pending)(?:[:：]\s*|$)/i.exec(value);
    if (heading) {
      taskList = true;
      if (value.length > heading[0].length) tasks.push(value.slice(heading[0].length));
    } else if (/^(?:已完成|进展|结论|summary|completed)[:：]?$/i.test(value)) {
      taskList = false;
    } else if (!/^(?:无待|无需|不需要|no pending)/i.test(value)) {
      (taskList || pending.test(value) ? tasks : updates).push(value);
    }
  }
  return {
    progress: updates.slice(0, 2).join(' '),
    todo: tasks.filter(item => !/^(?:暂无|无|none)[。.]?$/i.test(item)).slice(-2).join(' '),
  };
}

function taskRequest(messages, title) {
  const requests = messages.filter(m => m.role === 'user').map(m => ({ id: m.id, text: prose(m.text) }));
  const topics = requests.filter(q => q.text && !followUp.test(q.text) && !nextStep.test(q.text));
  const heading = prose(title);
  const anchor = topics.at(-1);
  const source = anchor || requests.at(-1);
  return { requestId: source.id, goal: excerpt(anchor?.text || heading || source.text, 88) };
}

// This local outline is also available with all model providers turned off.
export function summarizeChat(snapshot, title = '') {
  if (!snapshot || snapshot.status === 'unavailable') return null;
  const messages = snapshot.messages || [];
  const latest = messages.findLastIndex(m => m.role === 'user');
  if (latest < 0) return null;
  const answer = messages.slice(latest + 1).findLast(m => m.role === 'assistant' && m.text.trim());
  const turn = snapshot.trace?.at(-1);
  const { progress, todo } = replyExcerpts(answer?.text || '');
  const failure = turn?.status === 'failed' ? '执行失败' : turn?.status === 'interrupted' ? '已中断' : '';
  const running = snapshot.status === 'busy' || turn?.status === 'inProgress';
  const approval = snapshot.status === 'approval';
  const done = !failure && !running && !approval && completed.test(progress) &&
    !/失败|未完成|未通过|未解决|未修复|未成功|尚未|\b(?:not|failed)\b/i.test(progress);
  let label = progress ? (done ? '已完成' : '最新进展') : '';
  if (!answer && !approval) label = '等待回复';
  if (running && !approval) label = '正在处理';
  if (failure) label = failure;
  return {
    ...taskRequest(messages, title),
    label,
    progress: excerpt(progress, 130),
    pending: excerpt(todo, 110), approval,
    answerId: answer?.id, threadId: snapshot.threadId,
    updatedAt: replyTime(turn) || turn?.startedAt || messages[latest].startedAt,
  };
}

export function installSessionBrief({ current, active, snapshots, model, request, jump }) {
  const trigger = document.getElementById('session-brief');
  const get = name => document.getElementById('brief-' + name);
  const panel = get('panel'), progress = get('progress'), pending = get('pending');
  ui(pending.querySelector('h3'), '待处理', '', 'Pending');
  let key, brief, read, notice;
  const close = () => { if (popoverOpen(panel)) panel.hidePopover(); };

  function paint() {
    get('notice').hidden = !notice;
    ui(get('notice'), notice || '');
    get('goal').hidden = !brief?.goal;
    get('goal').textContent = brief?.goal || '';
    const stamp = brief && (brief.updatedAt || current()?.updatedAt);
    const time = stamp > 0 && stamp < 1e14 ? clock.format(stamp) : '';
    ui(get('time'), time ? '更新于 ' + time : '', '', time ? 'Updated ' + time : '');
    progress.hidden = !brief?.label;
    progress.toggleAttribute('data-done', brief?.label === '已完成');
    progress.toggleAttribute('data-error', ['执行失败', '已中断'].includes(brief?.label));
    ui(progress.querySelector('h3'), brief?.label || '');
    progress.querySelector('p').textContent = brief?.progress || '';
    pending.hidden = !brief?.pending && !brief?.approval;
    const todo = pending.querySelector('p');
    if (brief?.approval) ui(todo, '请在会话中确认后继续。');
    else todo.textContent = brief?.pending || '';
    get('links').hidden = !brief;
    get('request').hidden = !brief?.requestId;
    get('answer').hidden = !brief?.answerId;
  }

  function cancelRead() {
    read?.abort();
    read = null;
  }

  // Only opening the popover may trigger inference. A chat poll, a tool
  // update, a reconnect or a change of tab must never submit a new request.
  async function open() {
    const session = current();
    if (!session || key !== draftKeyFor(session)) return;
    cancelRead();
    const controller = read = new AbortController();
    const profile = model();
    const path = '/api/sessions/' + encodeURIComponent(session.id);
    brief = null;
    notice = profile ? '正在总结会话…' : '正在读取会话…';
    paint();
    try {
      if (profile) {
        const { createdAt, revision, cwd, harness } = session;
        const { model, provider } = profile;
        const result = await request(path + '/summary', {
          method: 'POST', signal: controller.signal, headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ createdAt, revision, cwd, harness, model, provider }),
        }, 25000);
        if (read !== controller) return;
        notice = result.status === 'empty' ? '暂无可摘要的对话。' :
          result.status === 'unavailable' ? '暂时无法核实对话记录，请在终端查看。' : '';
        const labels = { failed: '执行失败', interrupted: '已中断', approval: '等待确认', busy: '正在处理' };
        if (result.goal) brief = { ...result, label: labels[result.status] || (result.progress ? '最新进展' : '') };
      } else {
        const view = active();
        const snapshot = view?.verified ? view.snapshot :
          await readChatSnapshot(path + '/chat', snapshots.get(session), controller.signal);
        if (read !== controller) return;
        brief = summarizeChat(snapshot, session.title);
        notice = snapshot.status === 'unavailable' ? '暂时无法核实对话记录，请在终端查看。' :
          brief ? '未设置分类模型，仅显示本机摘录。' : '暂无可摘要的对话。';
      }
    } catch {
      if (read === controller) notice = profile ? '生成失败，请重新打开摘要再试。' : '暂时无法核实对话记录，请在终端查看。';
    } finally {
      if (read === controller) {
        read = null;
        paint();
      }
    }
  }

  const position = bindPopover(trigger, panel, 'brief', open);
  panel.addEventListener('beforetoggle', event => {
    if (event.newState === 'closed') cancelRead();
  });
  get('close').onclick = () => { close(); trigger.focus({ preventScroll: true }); };
  for (const name of ['request', 'answer']) get(name).onclick = () => {
    if (!brief || key !== draftKeyFor(current())) return;
    close();
    jump(brief[name + 'Id'], brief.threadId);
  };
  return {
    close,
    get hidden() { return trigger.hidden; },
    open(anchor) {
      if (trigger.hidden) return;
      if (popoverOpen(panel)) { close(); return; }
      panel.showPopover(anchor || trigger);
      position?.();
    },
    sync() {
      const session = current();
      trigger.hidden = !session?.chat || Boolean(session.temporary || session.archived);
      const next = trigger.hidden ? null : draftKeyFor(session);
      if (key !== next) {
        close();
        cancelRead();
        key = next;
        brief = notice = null;
        paint();
      }
    },
  };
}
