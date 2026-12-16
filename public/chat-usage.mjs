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

function hasTiming(timing) {
  return positive(timing?.tokens) && positive(timing.ms) && ['message', 'request'].includes(timing.kind);
}

function formatSpeed(rate) {
  return Number.isFinite(rate) && rate > 0
    ? (rate < 0.1 ? '<0.1' : '≈' + Number(rate.toFixed(1))) + ' token/s' : '— token/s';
}

export function usageLabels(usage, turn) {
  const { used, limit, timing } = usage || {};
  const average = turn?.status === 'inProgress' ? null : usage?.rate;
  const rate = hasTiming(timing) ? timing.tokens * 1000 / timing.ms : average;
  const speed = formatSpeed(rate);
  const percent = positive(used) && positive(limit) ? Math.min(100, Math.round(100 * used / limit)) : null;
  const context = !positive(used) ? '—' : percent === null ? compact(used) + ' tokens'
    : compact(used) + ' / ' + compact(limit) + ' · ' + percent + '%';
  return { speed, percent, context };
}

export function renderUsage(node, snapshot) {
  const turn = snapshot?.trace?.at(-1);
  node.hidden = !turn;
  if (!turn) return;
  const { used, limit, output, timing } = snapshot.usage || {};
  const { speed, context, percent } = usageLabels(snapshot.usage, turn);
  const rate = node.querySelector('.chat-speed');
  const meter = node.querySelector('.chat-context');
  const average = turn.status === 'completed' && snapshot.usage?.rate;
  const total = positive(output) ? output.toLocaleString() : '';
  if (hasTiming(timing)) {
    const request = timing.kind === 'request';
    const sample = timing.tokens.toLocaleString() + ' tokens / ' + timing.ms / 1000 + ' s';
    ui(rate, request ? '调用 ' + speed : speed, '', request ? 'Request ' + speed : speed);
    const zh = request ? '调用均速，含首字等待，扣除工具执行时间' : '生成速度，仅统计有计时的回复正文';
    const en = request ? 'Request average including first-token latency, excluding tool execution' : 'Generation speed for timed reply text only';
    ui(rate, zh + ' · ' + sample + (average ? '\n整轮均速 ' + formatSpeed(average) + ' · ' + total + ' tokens' : ''), 'title',
      en + ' · ' + sample + (average ? '\nTurn average ' + formatSpeed(average) + ' · ' + total + ' tokens' : ''));
  } else if (average) {
    ui(rate, '整轮 ' + speed, '', 'Turn ' + speed);
    ui(rate, '缺少分段计时，整轮均速含工具和等待时间 · ' + total + ' tokens', 'title',
      'No step timings. Turn average includes tools and waiting · ' + total + ' tokens');
  } else {
    ui(rate, speed);
    ui(rate, '等待可计时的输出' + (total ? ' · 本轮 ' + total + ' tokens' : ''), 'title',
      'Waiting for timed output' + (total ? ' · ' + total + ' tokens this turn' : ''));
  }
  ui(meter.querySelector('span'), '上下文 ' + context, '', 'Context ' + context);
  meter.classList.toggle('near-limit', percent !== null && percent >= 85);
  meter.style.setProperty('--used', (percent ?? 0) + '%');
  meter.querySelector('i').hidden = percent === null;
  const counts = positive(used) ? used.toLocaleString() + (percent === null ? '' : ' / ' + limit.toLocaleString()) + ' tokens' : '';
  if (counts) ui(meter, '最近一次调用占用 ' + counts + (percent === null ? '，未报告上限' : ''), 'title',
    'Latest call used ' + counts + (percent === null ? '. Limit not reported.' : ''));
  else ui(meter, '本轮暂无上下文用量', 'title', 'No context usage reported for this turn');
}
