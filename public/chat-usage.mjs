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

function placeUsage(node, panel) {
  const box = node.getBoundingClientRect();
  panel.style.left = Math.max(8, Math.min(innerWidth - panel.offsetWidth - 8,
    box.left + (box.width - panel.offsetWidth) / 2)) + 'px';
  panel.style.bottom = Math.max(8, innerHeight - box.top + 6) + 'px';
}

function usageDetail(node, snapshot, percent) {
  const panel = document.getElementById('usage-detail');
  if (!panel) return;
  if (!panel.ontoggle) {
    const position = () => {
      if (panel.matches(':popover-open')) placeUsage(node, panel);
    };
    panel.ontoggle = position;
    window.addEventListener('resize', position);
  }
  const { used, limit, reference, parts } = snapshot.usage || {};
  const size = positive(limit) ? limit : reference;
  const fmt = value => value.toLocaleString();
  const list = [];
  function line(zh, en, value, part, tag = 'div') {
    const row = document.createElement(tag);
    const label = document.createElement('span');
    if (part) {
      const dot = document.createElement('em');
      dot.dataset.part = part;
      label.append(dot);
    }
    label.append(ui(document.createElement('span'), zh, '', en));
    row.append(label);
    if (value) {
      const n = document.createElement('b');
      n.textContent = value;
      row.append(n);
    }
    list.push(row);
  }
  line('上下文', 'Context', percent === null ? '' : (limit ? '' : '≈') + percent + '%', null, 'strong');
  if (positive(used)) {
    const bar = document.createElement('div');
    bar.className = 'context-bar';
    const rows = parts ? [['cached', '缓存读取', 'Cache read'], ['written', '缓存写入', 'Cache write'],
      ['input', '新输入', 'New input'], ['generated', '输出', 'Output']] : [['used', '已用', 'Used']];
    list.push(bar);
    for (const [key, zh, en] of rows) {
      const n = parts ? parts[key] : used;
      if (!positive(n)) continue;
      const slice = document.createElement('span');
      slice.dataset.part = key;
      slice.style.width = 100 * n / Math.max(used, size || 0) + '%';
      bar.append(slice);
      line(zh, en, fmt(n), key);
    }
    if (parts) line('已用', 'Used', fmt(used));
    if (positive(limit)) {
      line('剩余', 'Available', fmt(Math.max(0, limit - used)));
      line('总容量', 'Window', fmt(limit));
    } else if (positive(reference)) line('模型标称上限', 'Published maximum', compact(reference));
    else line('总容量', 'Window', '—');
    const ref = !positive(limit) && positive(reference);
    line(ref ? '最近一次调用的 token 数。实际窗口可能低于标称上限。' : '最近一次调用的 token 数。',
      ref ? 'Latest call in tokens. The actual window may be smaller.' : 'Latest call in tokens.', '', null, 'small');
  }
  const count = document.getElementById('chat-count')?.textContent;
  const speed = node.querySelector('.chat-speed');
  const note = [count, !speed.hidden && speed.title].filter(Boolean).join(' · ');
  if (note) line(note, note, '', null, 'small');
  panel.replaceChildren(...list);
  if (panel.matches(':popover-open')) placeUsage(node, panel);
}

export function renderUsage(node, snapshot) {
  const turn = snapshot?.trace?.at(-1);
  const { speed } = usageLabels(snapshot?.usage, turn);
  node.hidden = !positive(snapshot?.usage?.used) && speed.startsWith('—');
  if (node.hidden) {
    document.getElementById('usage-detail')?.hidePopover();
    return;
  }
  const { used, limit, output, timing } = snapshot.usage || {};
  const size = positive(limit) ? limit : snapshot.usage.reference;
  const percent = positive(used) && positive(size) ? Math.min(100, Math.round(100 * used / size)) : null;
  const rate = node.querySelector('.chat-speed');
  const meter = node.querySelector('.chat-context');
  const average = turn?.status !== 'inProgress' && snapshot.usage.rate;
  const total = positive(output) ? output.toLocaleString() : '';
  if (hasTiming(timing)) {
    const request = timing.kind === 'request';
    const sample = timing.tokens.toLocaleString() + ' tokens / ' + timing.ms / 1000 + ' s';
    const zh = request ? '调用均速，含首字等待，扣除工具执行时间' : '生成速度，仅统计有计时的回复正文';
    const en = request ? 'Request average including first-token latency, excluding tool execution' : 'Generation speed for timed reply text only';
    ui(rate, zh + ' · ' + sample + (average ? '\n整轮均速 ' + formatSpeed(average) + ' · ' + total + ' tokens' : ''), 'title',
      en + ' · ' + sample + (average ? '\nTurn average ' + formatSpeed(average) + ' · ' + total + ' tokens' : ''));
  } else if (average) {
    ui(rate, '缺少分段计时，整轮均速含工具和等待时间 · ' + total + ' tokens', 'title',
      'No step timings. Turn average includes tools and waiting · ' + total + ' tokens');
  } else {
    ui(rate, '等待可计时的输出' + (total ? ' · 本轮 ' + total + ' tokens' : ''), 'title',
      'Waiting for timed output' + (total ? ' · ' + total + ' tokens this turn' : ''));
  }
  rate.hidden = speed.startsWith('—');
  ui(rate, speed.replace('≈', '').replace('token/s', 't/s'));
  meter.hidden = !positive(used);
  const context = positive(used) ? compact(used) + (positive(size) ? ' / ' + (limit ? '' : '≈') + compact(size) : '') : '';
  ui(meter.querySelector('span'), context);
  ui(node, '上下文明细 ' + context, 'aria-label', 'Context details ' + context);
  meter.classList.toggle('near-limit', percent !== null && percent >= 85);
  meter.style.setProperty('--used', (percent ?? 0) + '%');
  meter.querySelector('i').hidden = percent === null;
  ui(meter, '查看上下文明细', 'title', 'Show context details');
  usageDetail(node, snapshot, percent);
}
