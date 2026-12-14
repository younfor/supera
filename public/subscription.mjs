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
  return (data?.groups || []).map(({ windows, ...group }) => ({
    ...group, windows: windows.filter(w => !w.resetsAt || w.resetsAt > now),
  })).filter(group => group.windows.length);
}

function meter({ minutes, name, remaining, resetsAt, unlimited, amount }) {
  const row = node('div');
  row.toggleAttribute('data-low', remaining <= 10);
  const label = node('div', 'quota-label');
  const [zh, en] = period(minutes);
  label.append(name ? node('span', '', name) : ui(node('span'), zh, '', en));
  row.append(label);
  if (unlimited) {
    label.append(ui(node('b'), '不限量', '', 'Unlimited'));
    return row;
  }
  const value = (amount ? amount + ' · ' : '') + remaining + '%';
  label.append(ui(node('b'), '剩余 ' + value, '', value + ' left'));
  const track = node('div', 'quota-track');
  const fill = node('span');
  fill.style.width = remaining + '%';
  track.append(fill);
  row.append(track);
  if (resetsAt) row.append(ui(node('small', 'quota-reset'), stamp(resetsAt) + ' 重置', '', 'Resets ' + stamp(resetsAt)));
  return row;
}

function magpieSection(group) {
  const section = node('section');
  section.dataset.provider = 'magpie';
  const heading = node('div', 'quota-title');
  const title = node('strong', '', group.name);
  if (group.plan) title.append(node('span', 'quota-plan', ' · ' + group.plan));
  heading.append(title);
  if (group.remote) heading.append(ui(node('small', 'quota-badge'), '远端', '', 'Remote'));
  if (group.recent) heading.append(ui(node('small', 'quota-badge'), '最近使用', '', 'Last used'));
  heading.append(node('small', 'quota-time', stamp(group.checkedAt)));
  section.append(heading, ...group.windows.map(meter));
  return section;
}

export function installSubscription(request) {
  const trigger = document.getElementById('subscription');
  const panel = document.getElementById('subscription-panel');
  const summary = document.getElementById('subscription-summary');
  const contents = document.getElementById('subscription-data');
  const refresh = document.getElementById('subscription-refresh');
  const sources = document.getElementById('subscription-sources');
  const magpie = document.getElementById('quota-magpie');
  const local = document.getElementById('quota-local');
  const position = bindPopover(trigger, panel, 'rail', () => update());
  let pending = false, nextRead = 0, tools, snapshot;
  let preferMagpie = true;
  magpie.addEventListener('click', () => { preferMagpie = true; contents.scrollTop = 0; render(); });
  local.addEventListener('click', () => { preferMagpie = false; contents.scrollTop = 0; render(); });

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
    const cards = currentGroups(snapshot?.magpie, now);
    const showMagpie = cards.length > 0 && (preferMagpie || !sections.length);
    trigger.hidden = !cards.length && !sections.length;
    if (trigger.hidden) panel.hidePopover();
    sources.hidden = !cards.length;
    local.hidden = !sections.length;
    magpie.textContent = 'Magpie · ' + cards.length;
    magpie.setAttribute('aria-pressed', String(showMagpie));
    local.setAttribute('aria-pressed', String(!showMagpie));
    panel.toggleAttribute('data-magpie', showMagpie);
    if (cards.length && !summary.childElementCount) summary.append(node('span', '', magpie.textContent));
    contents.replaceChildren(...(showMagpie ? cards.map(magpieSection) : sections));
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
      sources.hidden = true;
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
    if (!snapshot) trigger.hidden = !Object.keys(names).some(id => tools.get(id)?.available);
    void update();
  };
}
