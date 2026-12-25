import { bindPopover, icon } from './controls.mjs';
import { ui } from './i18n.mjs';

const minute = 60_000;
const names = { codex: 'Codex', claude: 'Claude Code', gemini: 'Gemini', minimax: 'MiniMax' };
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

// Select a real window so the reset time, amount and percentage always match.
export function lowestWindow(windows) {
  return windows.reduce((lowest, next) =>
    (next.remaining ?? Infinity) < (lowest.remaining ?? Infinity) ? next : lowest);
}

function windowLabel({ name, minutes, resetsAt, unlimited }) {
  const [zh, en] = unlimited && /^limit$/i.test(name) ? ['订阅额度', 'Plan limits'] :
    name ? [name, name] : period(minutes);
  const label = node('span', 'quota-window');
  label.append(ui(node('span'), zh, '', en));
  if (resetsAt) {
    const time = stamp(resetsAt);
    label.append(ui(node('span'), time + ' 重置', '', 'Resets ' + time));
  }
  return label;
}

function value(limit, compact = false) {
  if (limit.unlimited) return ui(node('b'), '不限量', '', 'Unlimited');
  const number = node('b', '', limit.remaining + '%');
  if (limit.remaining <= 10) number.dataset.level = limit.remaining === 0 ? 'empty' : 'low';
  if (compact) {
    const ticks = node('span', 'quota-ticks');
    ticks.style.setProperty('--remaining', limit.remaining + '%');
    number.append(ticks);
  }
  return number;
}

function markFor(group, provider) {
  if (provider !== 'magpie') return provider;
  if (/^claude/i.test(group.name)) return 'claude';
  if (/^(chatgpt|codex|openai)/i.test(group.name)) return 'codex';
  if (/^trae/i.test(group.name)) return 'trae';
  if (/^minimax/i.test(group.name)) return 'minimax';
  if (/^gemini/i.test(group.name)) return 'gemini';
  return group.remote ? 'cloud' : 'api';
}

function providerSection(group, provider, index) {
  const section = node('section');
  section.dataset.provider = provider;
  const button = node('button', 'quota-row');
  button.type = 'button';
  const mark = node('span', 'quota-mark');
  mark.dataset.icon = markFor(group, provider);
  mark.append(icon(mark.dataset.icon));
  const info = node('span', 'quota-info');
  const title = node('span', 'quota-title');
  const remoteName = group.remote && /^(.+?) · Remote (.+)$/i.exec(group.name);
  const name = remoteName ? remoteName[1] : group.name;
  title.append(node('strong', '', name.replace(/^traex-cn$/i, 'TraeX CN')));
  if (group.plan) title.append(node('span', 'quota-plan', group.plan));
  if (provider === 'gemini') title.append(node('span', 'quota-plan', 'Antigravity'));
  if (group.remote) {
    const remote = ui(node('span', 'quota-remote'), '远端', 'title', 'Remote');
    remote.append(icon('cloud'));
    if (remoteName) remote.append(node('span', '', remoteName[2]));
    title.append(remote);
  }
  if (group.recent) title.append(ui(node('span', 'quota-recent'), '最近使用', 'title', 'Last used'));
  const lowest = lowestWindow(group.windows);
  info.append(title, windowLabel(lowest));
  button.title = group.name;
  button.append(mark, info, value(lowest, true), icon('down'));

  const detail = node('div', 'quota-detail');
  detail.id = 'quota-detail-' + index;
  detail.hidden = true;
  button.setAttribute('aria-controls', detail.id);
  button.setAttribute('aria-expanded', 'false');
  for (const limit of group.windows) {
    const row = node('div', 'quota-limit');
    row.append(windowLabel(limit));
    if (limit.amount) row.append(node('span', 'quota-amount', limit.amount));
    row.append(value(limit));
    detail.append(row);
  }
  const meta = node('div', 'quota-meta');
  meta.append(node('span', '', group.name));
  if (group.remote) meta.append(ui(node('span'), '远端', '', 'Remote'));
  if (group.recent) meta.append(ui(node('span'), '最近使用', '', 'Last used'));
  const time = stamp(group.checkedAt);
  meta.append(provider === 'claude'
    ? ui(node('span'), '缓存于 ' + time, '', 'Cached ' + time)
    : ui(node('span'), '更新于 ' + time, '', 'Updated ' + time));
  detail.append(meta);
  section.append(button, detail);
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
  let gemini, pendingGemini = false, nextGemini = 0;
  const caption = document.getElementById('quota-caption');
  let preferMagpie = true;

  function expand(button, open) {
    button.setAttribute('aria-expanded', String(open));
    button.nextElementSibling.hidden = !open;
  }
  panel.addEventListener('beforetoggle', event => {
    if (event.newState !== 'open') return;
    const open = contents.querySelector('[aria-expanded="true"]');
    if (open) expand(open, false);
    contents.scrollTop = 0;
  });
  contents.addEventListener('click', event => {
    const button = event.target.closest('.quota-row');
    if (!button) return;
    const previous = contents.querySelector('[aria-expanded="true"]');
    if (previous) expand(previous, false);
    if (previous !== button) expand(button, true);
    position();
    const section = button.parentElement;
    section.scrollIntoView({ block: section.offsetHeight > contents.clientHeight ? 'start' : 'nearest' });
  });
  magpie.addEventListener('click', () => { preferMagpie = true; contents.scrollTop = 0; render(); });
  local.addEventListener('click', () => { preferMagpie = false; contents.scrollTop = 0; render(); });

  function render() {
    const now = Date.now();
    const sections = [];
    const open = contents.querySelector('[aria-expanded="true"]');
    summary.replaceChildren();
    summary.removeAttribute('data-low');
    for (const [id, name] of Object.entries(names)) {
      // Gemini quota comes from Antigravity, MiniMax from the local gateway.
      if (id === 'gemini' ? !snapshot?.geminiAvailable
        : id === 'minimax' ? !snapshot?.minimax : !tools.get(id)?.available) continue;
      const data = id === 'gemini' ? gemini : snapshot?.[id];
      const groups = currentGroups(data, now);
      if (!groups.length) {
        const section = node('section');
        section.append(node('strong', '', name));
        if (id === 'minimax') {
          section.append(ui(node('p'), '本机暂无 MiniMax 额度。请检查 MiniMax 是否已登录。', '', 'No MiniMax limits. Check that MiniMax is signed in.'));
        } else if (id === 'gemini') {
          section.append(pendingGemini
            ? ui(node('p'), '正在读取 Antigravity 额度…', '', 'Checking Antigravity limits…')
            : ui(node('p'), '暂无额度。请运行 agy usage 检查版本和登录状态。', '', 'No limits available. Run agy usage to check your version and sign-in.'));
        } else {
          section.append(id === 'codex'
            ? ui(node('p'), '暂无额度数据。请在 Codex 终端用 /status 核对登录和套餐。', '', 'No limits available. Check your sign-in and plan with /status in Codex.')
            : ui(node('p'), '本机暂无额度缓存。可在 Claude Code 终端用 /usage 查看。', '', 'No cached limits. Run /usage in Claude Code to check your plan.'));
        }
        sections.push(section);
        continue;
      }
      for (const group of groups) {
        const plan = group.name === 'Codex' ? data.plan : null;
        sections.push(providerSection({ ...group, plan, checkedAt: data.checkedAt }, id, sections.length));
        if (summary.childElementCount || group.name !== name || now - data.checkedAt > 15 * minute) continue;
        const { remaining, minutes } = lowestWindow(group.windows);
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
    magpie.firstElementChild.textContent = cards.length;
    magpie.setAttribute('aria-pressed', String(showMagpie));
    local.setAttribute('aria-pressed', String(!showMagpie));
    if (cards.length && !summary.childElementCount) summary.append(node('span', '', 'Magpie · ' + cards.length));
    const rows = showMagpie ? cards.map((group, i) => providerSection(group, 'magpie', i)) : sections;
    caption.hidden = !rows.some(row => row.dataset.provider);
    // A background refresh must not collapse the account being inspected.
    const previous = open && rows.find(row => row.dataset.provider === open.parentElement.dataset.provider &&
      row.firstElementChild.title === open.title);
    const focused = open && document.activeElement === open;
    if (previous) expand(previous.firstElementChild, true);
    contents.replaceChildren(...rows);
    if (focused) (previous?.firstElementChild || refresh).focus({ preventScroll: true });
    position();
  }

  async function updateGemini(manual) {
    if (!snapshot?.geminiAvailable || pendingGemini || (!manual && Date.now() < nextGemini)) return;
    pendingGemini = true;
    refresh.setAttribute('aria-busy', 'true');
    if (!pending && !gemini) render();
    try {
      const data = await request('/api/subscription?source=gemini' + (manual ? '&refresh=1' : ''),
        { headers: { 'X-SuperA-Local': '1' } }, 38000);
      gemini = data.gemini;
      nextGemini = data.expiresAt;
    } catch {
      gemini = null;
      nextGemini = Date.now() + minute;
    } finally {
      pendingGemini = false;
      if (!pending) refresh.removeAttribute('aria-busy');
      render();
    }
  }

  async function update(manual = false) {
    if (pending || !tools || document.hidden) return;
    if (!manual && Date.now() < nextRead) return updateGemini(false);
    pending = true;
    refresh.setAttribute('aria-busy', 'true');
    try {
      snapshot = await request('/api/subscription' + (manual ? '?refresh=1' : ''), { headers: { 'X-SuperA-Local': '1' } });
      nextRead = snapshot.expiresAt;
      void updateGemini(manual);
      render();
    } catch {
      nextRead = Date.now() + minute;
      sources.hidden = caption.hidden = true;
      summary.replaceChildren();
      contents.replaceChildren(ui(node('p'), '暂时无法读取额度，请稍后刷新。', '', 'Could not read limits. Try refreshing later.'));
      position();
    } finally {
      pending = false;
      if (!pendingGemini) refresh.removeAttribute('aria-busy');
    }
  }
  refresh.addEventListener('click', () => update(true));
  return available => {
    tools = available;
    if (!snapshot) trigger.hidden = !tools.get('codex')?.available && !tools.get('claude')?.available;
    void update();
  };
}
