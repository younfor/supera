import { bindPopover } from './controls.mjs';
import { ui } from './i18n.mjs';

const minute = 60_000;
const names = { codex: 'Codex', claude: 'Claude Code' };
const node = (tag, cls = '', text = '') => {
  const el = document.createElement(tag);
  el.className = cls;
  el.textContent = text;
  return el;
};

function stamp(ms) {
  const d = new Date(ms);
  const pad = n => String(n).padStart(2, '0');
  return (d.getMonth() + 1) + '/' + d.getDate() + ' ' + pad(d.getHours()) + ':' + pad(d.getMinutes());
}

function period(minutes) {
  if (!minutes) return ['本期', 'Current period', ''];
  const [n, cn, en, unit] = minutes % 1440 === 0 ? [minutes / 1440, '天', 'day', 'd'] :
    minutes % 60 === 0 ? [minutes / 60, '小时', 'hour', 'h'] : [minutes, '分钟', 'minute', 'm'];
  return [n + ' ' + cn, n + ' ' + en + (n === 1 ? '' : 's'), n + unit];
}

export function currentGroups(data, now) {
  return (data?.groups || []).map(({ name, windows }) => ({
    name, windows: windows.filter(w => !w.resetsAt || w.resetsAt > now),
  })).filter(group => group.windows.length);
}

function meter({ minutes, remaining, resetsAt }) {
  const row = node('div');
  row.toggleAttribute('data-low', remaining <= 10);
  const label = node('div', 'quota-label');
  const [zh, en] = period(minutes);
  label.append(ui(node('span'), zh, '', en), ui(node('b'), '剩余 ' + remaining + '%', '', remaining + '% left'));
  const track = node('div', 'quota-track');
  const fill = node('span');
  fill.style.width = remaining + '%';
  track.append(fill);
  row.append(label, track);
  if (resetsAt) row.append(ui(node('small', 'quota-reset'), stamp(resetsAt) + ' 重置', '', 'Resets ' + stamp(resetsAt)));
  return row;
}

export function installSubscription(request) {
  const trigger = document.getElementById('subscription');
  const panel = document.getElementById('subscription-panel');
  const summary = document.getElementById('subscription-summary');
  const contents = document.getElementById('subscription-data');
  const refresh = document.getElementById('subscription-refresh');
  const position = bindPopover(trigger, panel, 'rail', () => update());
  let pending = false, nextRead = 0, tools, snapshot;

  function render() {
    const now = Date.now();
    const sections = [];
    summary.replaceChildren();
    summary.removeAttribute('data-low');
    for (const [id, name] of Object.entries(names)) {
      if (!tools.get(id)?.available) continue;
      const data = snapshot?.[id];
      const groups = currentGroups(data, now);
      if (!groups.length) {
        const section = node('section');
        section.append(node('strong', '', name));
        section.append(id === 'codex'
          ? ui(node('p'), '暂无额度数据。请在 Codex 终端用 /status 核对登录和套餐。', '', 'No limits available. Check your sign-in and plan with /status in Codex.')
          : ui(node('p'), '本机暂无额度缓存。可在 Claude Code 终端用 /usage 查看。', '', 'No cached limits. Run /usage in Claude Code to check your plan.'));
        sections.push(section);
        continue;
      }
      for (const group of groups) {
        const section = node('section');
        section.dataset.provider = id;
        const heading = node('div', 'quota-title');
        const title = group.name === 'Codex' && data.plan ? 'Codex · ' + data.plan[0].toUpperCase() + data.plan.slice(1) : group.name;
        const time = stamp(data.checkedAt);
        heading.append(node('strong', '', title), id === 'claude'
          ? ui(node('small'), '缓存于 ' + time, '', 'Cached ' + time)
          : ui(node('small'), '更新于 ' + time, '', 'Updated ' + time));
        section.append(heading, ...group.windows.map(meter));
        sections.push(section);
        if (summary.childElementCount || group.name !== name || now - data.checkedAt > 15 * minute) continue;
        const { remaining, minutes } = group.windows.reduce((a, b) => a.remaining <= b.remaining ? a : b);
        const short = period(minutes)[2];
        summary.append(node('span', 'quota-tool', (id === 'claude' ? 'Claude' : name) + ' '),
          node('span', 'quota-period', short && short + ' '), ui(node('span'), '剩 ' + remaining + '%', '', remaining + '% left'));
        summary.toggleAttribute('data-low', remaining <= 10);
      }
    }
    contents.replaceChildren(...sections);
    position();
  }

  async function update(manual = false) {
    if (pending || !tools || document.hidden || (!manual && Date.now() < nextRead)) return;
    pending = true;
    refresh.setAttribute('aria-busy', 'true');
    try {
      snapshot = await request('/api/subscription' + (manual ? '?refresh=1' : ''), { headers: { 'X-SuperA-Local': '1' } });
      render();
      nextRead = snapshot.expiresAt;
    } catch {
      nextRead = Date.now() + minute;
      summary.replaceChildren();
      contents.replaceChildren(ui(node('p'), '暂时无法读取额度，请稍后刷新。', '', 'Could not read limits. Try refreshing later.'));
      position();
    } finally {
      pending = false;
      refresh.removeAttribute('aria-busy');
    }
  }
  refresh.addEventListener('click', () => update(true));
  return available => {
    tools = available;
    trigger.hidden = !Object.keys(names).some(id => tools.get(id)?.available);
    if (!trigger.hidden) void update();
  };
}
