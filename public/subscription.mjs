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
    ...group, windows: (windows || []).filter(w => (w?.unlimited || (Number.isFinite(w?.remaining) &&
      w.remaining >= 0 && w.remaining <= 100)) && (!w.resetsAt || w.resetsAt > now)),
  })).filter(group => group.windows.length);
}

// Select a real window so the reset time, amount and percentage always match.
export function lowestWindow(windows) {
  return windows.reduce((lowest, next) =>
    (next.remaining ?? Infinity) < (lowest.remaining ?? Infinity) ? next : lowest);
}

// Antigravity reports its native limits under Gemini. Never substitute a
// model-specific bucket (e.g. Opus) for the tool's general allowance.
export function preferredQuota(harness, snapshot, gemini, tools, now) {
  const preferred = harness === 'antigravity' ? 'gemini' : harness;
  const ids = Object.keys(names);
  if (ids.includes(preferred)) ids.unshift(...ids.splice(ids.indexOf(preferred), 1));
  for (const id of ids) {
    if (id === 'gemini' ? !snapshot?.geminiAvailable : id === 'minimax' ? !snapshot?.minimax : !tools.get(id)?.available) continue;
    const data = id === 'gemini' ? gemini : snapshot?.[id];
    if (!Number.isFinite(data?.checkedAt) || now - data.checkedAt > 15 * minute) continue;
    const group = currentGroups(data, now).find(group => group.name === names[id]);
    if (!group) continue;
    const { remaining, minutes } = lowestWindow(group.windows);
    if (Number.isFinite(remaining)) return { id, remaining, minutes };
  }
  return null;
}

function harnessMatchesMark(harness, mark) {
  if (!harness || !mark) return false;
  if (harness === 'antigravity') return mark === 'gemini' || mark === 'antigravity';
  return mark === harness;
}

export function summaryQuota(harness, snapshot, gemini, tools, now) {
  const freshGroups = subscriptionGroups(snapshot, gemini, tools, now).filter(group =>
    Number.isFinite(group.checkedAt) && now - group.checkedAt <= 15 * minute &&
    Number.isFinite(lowestWindow(group.windows).remaining));

  const fromDirect = direct => {
    const label = direct.id === 'claude' ? 'Claude' : names[direct.id];
    const iconId = harness === 'antigravity' && direct.id === 'gemini' ? 'antigravity' : direct.id;
    return { id: direct.id, iconId, label, remaining: direct.remaining, minutes: direct.minutes };
  };
  const fromGroup = group => {
    const { remaining, minutes } = lowestWindow(group.windows);
    const mark = markFor(group, group.provider);
    const iconId = harness === 'antigravity' && mark === 'gemini' ? 'antigravity' : mark;
    const remoteName = group.remote && /^(.+?) · Remote (.+)$/i.exec(group.name);
    const baseName = (remoteName ? remoteName[1] : group.name).replace(/^traex-cn$/i, 'TraeX CN');
    const label = mark === 'claude' && /^claude code$/i.test(baseName) ? 'Claude' : baseName;
    return { id: mark, iconId, label, remaining, minutes };
  };

  const direct = preferredQuota(harness, snapshot, gemini, tools, now);
  if (harness) {
    if (direct && harnessMatchesMark(harness, direct.id)) return fromDirect(direct);
    const matchedGroups = freshGroups.filter(group => harnessMatchesMark(harness, markFor(group, group.provider)));
    if (matchedGroups.length) {
      const preferred = matchedGroups.find(g => g.recent) || matchedGroups.find(g => !g.remote) || matchedGroups[0];
      return fromGroup(preferred);
    }
  }
  if (direct) return fromDirect(direct);
  if (freshGroups.length) {
    const fallback = freshGroups.find(g => g.recent) || freshGroups[0];
    return fromGroup(fallback);
  }
  return null;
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

export function subscriptionGroups(snapshot, gemini, tools, now) {
  const groups = [];
  for (const provider of Object.keys(names)) {
    if (provider === 'gemini' ? !snapshot?.geminiAvailable : provider === 'minimax' ? !snapshot?.minimax : !tools.get(provider)?.available) continue;
    const data = provider === 'gemini' ? gemini : snapshot?.[provider];
    for (const group of currentGroups(data, now)) {
      groups.push({ ...group, provider, checkedAt: data.checkedAt, plan: group.name === 'Codex' ? data.plan : null });
    }
  }
  // Only deduplicate matching local readings. Independent accounts, numbered
  // subscriptions and remote balances must retain their own reset windows.
  const canonicalAlias = value => {
    const lower = value.toLowerCase();
    return lower === 'chatgpt' || lower === 'openai' ? 'codex' : lower;
  };
  const windowSignature = group => group.windows.map(w =>
    JSON.stringify([w.minutes, w.name, w.resetsAt, w.unlimited])).sort().join('|');
  for (const group of currentGroups(snapshot?.magpie, now)) {
    const name = group.name.replace(/\bmagpie\b/ig, '').replace(/^[ /·:-]+|[ /·:-]+$/g, '').trim();
    if (!name) continue;
    const match = !group.remote && groups.find(g => !g.remote &&
      canonicalAlias(g.name) === canonicalAlias(name) &&
      (!group.plan || !g.plan || group.plan === g.plan) &&
      windowSignature(g) === windowSignature(group));
    if (match) {
      match.plan ||= group.plan;
      match.checkedAt = Math.max(match.checkedAt, group.checkedAt);
      match.recent ||= group.recent;
    } else groups.push({ ...group, name, provider: 'magpie' });
  }
  return groups;
}

export function installSubscription(request) {
  const trigger = document.getElementById('subscription');
  const panel = document.getElementById('subscription-panel');
  const summary = document.getElementById('subscription-summary');
  const contents = document.getElementById('subscription-data');
  const refresh = document.getElementById('subscription-refresh');
  const position = bindPopover(trigger, panel, 'rail', () => update());
  let pending = false, nextRead = 0, tools, snapshot;
  let gemini, pendingGemini = false, nextGemini = 0;
  const caption = document.getElementById('quota-caption');
  let activeHarness;

  function renderSummary(now) {
    summary.replaceChildren();
    summary.removeAttribute('data-low');
    if (!snapshot || !tools) return;
    const item = summaryQuota(activeHarness, snapshot, gemini, tools, now);
    if (!item) return;
    const short = period(item.minutes)[2];
    const badge = node('span', 'quota-summary-icon');
    badge.dataset.icon = item.iconId;
    badge.setAttribute('aria-hidden', 'true');
    badge.append(icon(item.iconId));
    summary.append(
      badge,
      node('span', 'quota-tool', item.label + ' '),
      short ? node('span', 'quota-period', short + ' ') : '',
      ui(node('span'), '剩 ' + item.remaining + '%', '', item.remaining + '% left'),
    );
    summary.toggleAttribute('data-low', item.remaining <= 10);
  }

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
  function render() {
    const now = Date.now();
    const open = contents.querySelector('[aria-expanded="true"]');
    renderSummary(now);
    const groups = subscriptionGroups(snapshot, gemini, tools, now);
    const rows = groups.map((group, i) => providerSection(group, group.provider, i));
    trigger.hidden = !rows.length;
    if (trigger.hidden) panel.hidePopover();
    caption.hidden = !rows.length;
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
      // Keep only still-valid readings when a refresh fails.
      render();
    } finally {
      pending = false;
      if (!pendingGemini) refresh.removeAttribute('aria-busy');
    }
  }
  refresh.addEventListener('click', () => update(true));
  return {
    refresh(available) {
      tools = available;
      void update();
    },
    select(harness) {
      if (harness === activeHarness) return;
      activeHarness = harness;
      // Switching tabs never starts a quota read or rebuilds the open popover.
      renderSummary(Date.now());
    },
  };
}
