import { durationLabel } from './workspace.mjs';
import { ui, translateLabel } from './i18n.mjs';

const positive = n => Number.isSafeInteger(n) && n > 0;
const time = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });

export function replyTime(turn) {
  if (turn?.status !== 'completed') return;
  if (positive(turn.completedAt) && turn.completedAt < 1e14) return turn.completedAt;
  if (positive(turn.startedAt) && Number.isSafeInteger(turn.durationMs) && turn.durationMs >= 0 &&
    turn.startedAt + turn.durationMs < 1e14) return turn.startedAt + turn.durationMs;
}

export function replyStamp(turn) {
  if (turn?.status !== 'completed') return;
  const end = replyTime(turn);
  const duration = durationLabel(turn.durationMs);
  if (!end && !duration) return;
  const stamp = document.createElement(end ? 'time' : 'span');
  stamp.className = 'reply-stamp';
  if (end) {
    const date = new Date(end);
    stamp.dateTime = date.toISOString();
    ui(stamp, date.toLocaleString('zh-CN', { hour12: false }), 'title', date.toLocaleString('en-GB'));
  }
  const label = [end && time.format(end), duration].filter(Boolean).join(' · ');
  return ui(stamp, label, '', translateLabel(label));
}

function compact(n) {
  const unit = n >= 1e6 ? 1e6 : n >= 1e3 ? 1e3 : 1;
  return Number((n / unit).toFixed(n < 100 * unit ? 1 : 0)) + (unit === 1e6 ? 'M' : unit === 1e3 ? 'K' : '');
}

export function usageLabels(usage, turn, now = Date.now()) {
  const { used, limit, output } = usage || {};
  const live = turn?.status === 'inProgress';
  const ms = live && positive(turn.startedAt) ? now - turn.startedAt : 0;
  const rate = live ? (ms >= 1000 && positive(output) ? output * 1000 / ms : null) : usage?.rate;
  const speed = Number.isFinite(rate) && rate > 0
    ? (rate < 0.1 ? '<0.1' : '≈' + Number(rate.toFixed(1))) + ' token/s' : '— token/s';
  const percent = positive(used) && positive(limit) ? Math.min(100, Math.round(100 * used / limit)) : null;
  const context = !positive(used) ? '—' : percent === null ? compact(used) + ' tokens'
    : compact(used) + ' / ' + compact(limit) + ' · ' + percent + '%';
  return { speed, percent, context };
}

export function renderUsage(node, snapshot) {
  const turn = snapshot?.trace?.at(-1);
  node.hidden = !turn;
  if (!turn) return;
  const { used, limit, output } = snapshot.usage || {};
  const { speed, context, percent } = usageLabels(snapshot.usage, turn);
  const rate = node.querySelector('.chat-speed');
  const meter = node.querySelector('.chat-context');
  ui(rate, speed);
  const tokens = positive(output) ? output.toLocaleString() : '';
  if (tokens) ui(rate, '本轮输出 ' + tokens + ' tokens，平均速度包含工具和等待时间', 'title',
    tokens + ' output tokens this turn. Average includes tools and waiting time.');
  else ui(rate, '等待本轮输出统计', 'title', 'No output count yet for this turn');
  ui(meter.querySelector('span'), '上下文 ' + context, '', 'Context ' + context);
  meter.classList.toggle('near-limit', percent !== null && percent >= 85);
  meter.style.setProperty('--used', (percent ?? 0) + '%');
  meter.querySelector('i').hidden = percent === null;
  const counts = positive(used) ? used.toLocaleString() + (percent === null ? '' : ' / ' + limit.toLocaleString()) + ' tokens' : '';
  if (counts) ui(meter, '最近一次调用占用 ' + counts + (percent === null ? '，未报告上限' : ''), 'title',
    'Latest call used ' + counts + (percent === null ? '. Limit not reported.' : ''));
  else ui(meter, '本轮暂无上下文用量', 'title', 'No context usage reported for this turn');
}
