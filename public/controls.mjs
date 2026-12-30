import { ui, translateLabel } from './i18n.mjs';
const byId = id => document.getElementById(id);
const shapes = {
  '': 'M3 7 12 2l9 5-9 5zM3 12l9 5 9-5M3 17l9 5 9-5',
  follow: 'M3 6h18M3 12h10M3 18h10m3-10 5 5-5 5',
  inbox: 'M3 7 12 2l9 5-9 5zM3 12l9 5 9-5M3 17l9 5 9-5',
  current: 'M6 18H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2h-8l-5 3z',
  shield: 'M12 2 3.5 5v6c0 5 4 8.5 8.5 11 4.5-2.5 8.5-6 8.5-11V5zM12 7v5m0 4v.1',
  shell: 'M4 6l6 6-6 6m9 0h7',
  folder: 'M3 18V5q0-1 1-1h6l3 3h7q1 0 1 1v10q0 2-2 2H5q-2 0-2-2ZM3 10h18',
  // Symbol from the Codex lockup at https://openai.com/brand/ (original SVG coordinates).
  codex: 'M252.696 108.76C289.08 99.0102 326.139 110.262 351.012 135.082C384.964 126.023 422.686 134.81 449.319 161.442C475.953 188.076 484.738 225.801 475.679 259.75V259.753C500.503 284.626 511.752 321.686 502.005 358.069C492.257 394.45 463.982 420.921 430.049 430.052C420.92 463.983 394.451 492.258 358.068 502.006C321.687 511.753 284.624 500.5 259.752 475.68C225.799 484.74 188.077 475.954 161.445 449.321C134.812 422.688 126.024 384.963 135.084 351.014C110.261 326.14 99.0114 289.081 108.759 252.697C118.506 216.317 146.783 189.845 180.714 180.715C189.843 146.784 216.313 118.508 252.696 108.76ZM374.148 406.988C374.148 411.112 371.948 414.926 368.375 416.987L283.614 465.922C302.37 480.4 327.428 486.272 352.081 479.667C386.848 470.35 409.91 439.142 410.396 404.85V317.594C410.396 314.958 408.967 312.501 406.686 311.183L374.148 292.396V406.988ZM251.77 415.736C248.2 417.798 243.798 417.798 240.225 415.736L155.466 366.801C152.307 390.285 159.749 414.92 177.797 432.969H177.794C203.246 458.417 241.803 462.784 271.745 446.06L347.315 402.431C349.6 401.113 351.012 398.647 351.012 396.011V358.441L251.77 415.736ZM368.459 220.543C366.178 219.225 363.333 219.234 361.052 220.552L328.514 239.339L427.756 296.634C431.33 298.696 433.529 302.51 433.529 306.634V404.505C455.446 395.501 473.061 376.736 479.666 352.083C488.98 317.319 473.485 281.741 444.029 264.172L368.459 220.543ZM177.234 206.261C155.317 215.265 137.703 234.031 131.098 258.683C121.784 293.447 137.278 329.026 166.734 346.593L242.304 390.223C244.586 391.541 247.429 391.533 249.711 390.215L282.249 371.428L183.008 314.132C179.435 312.069 177.234 308.257 177.234 304.133V206.261ZM259.749 279.037V331.73L305.382 358.075L351.015 331.73V279.037L305.382 252.692L259.749 279.037ZM327.15 144.844C308.393 130.367 283.335 124.495 258.682 131.1C223.916 140.416 200.854 171.625 200.367 205.916V293.173C200.368 295.809 201.797 298.266 204.079 299.584L236.616 318.37V203.777C236.616 199.654 238.816 195.84 242.389 193.779L327.15 144.844ZM432.97 177.798C407.517 152.348 368.961 147.981 339.018 164.705L263.448 208.335C261.164 209.653 259.752 212.12 259.752 214.755V252.326L358.993 195.029C362.563 192.967 366.966 192.967 370.539 195.029L455.297 243.966C458.458 220.482 451.015 195.847 432.967 177.798H432.97Z',
  // Claude logomark from the claude.ai favicon (original SVG coordinates).
  claude: 'M52.4285 162.873L98.7844 136.879L99.5485 134.602L98.7844 133.334H96.4921L88.7237 132.862L62.2346 132.153L39.3113 131.207L17.0249 130.026L11.4214 128.844L6.2 121.873L6.7094 118.447L11.4214 115.257L18.171 115.847L33.0711 116.911L55.485 118.447L71.6586 119.392L95.728 121.873H99.5485L100.058 120.337L98.7844 119.392L97.7656 118.447L74.5877 102.732L49.4995 86.1905L36.3823 76.62L29.3779 71.7757L25.8121 67.2858L24.2839 57.3608L30.6515 50.2716L39.3113 50.8623L41.4763 51.4531L50.2636 58.1879L68.9842 72.7209L93.4357 90.6804L97.0015 93.6343L98.4374 92.6652L98.6571 91.9801L97.0015 89.2625L83.757 65.2772L69.621 40.8192L63.2534 30.6579L61.5978 24.632C60.9565 22.1032 60.579 20.0111 60.579 17.4246L67.8381 7.49965L71.9133 6.19995L81.7193 7.49965L85.7946 11.0443L91.9074 24.9865L101.714 46.8451L116.996 76.62L121.453 85.4816L123.873 93.6343L124.764 96.1155H126.292V94.6976L127.566 77.9197L129.858 57.3608L132.15 30.8942L132.915 23.4505L136.608 14.4708L143.994 9.62643L149.725 12.344L154.437 19.0788L153.8 23.4505L150.998 41.6463L145.522 70.1215L141.957 89.2625H143.994L146.414 86.7813L156.093 74.0206L172.266 53.698L179.398 45.6635L187.803 36.802L193.152 32.5484H203.34L210.726 43.6549L207.415 55.1159L196.972 68.3492L188.312 79.5739L175.896 96.2095L168.191 109.585L168.882 110.689L170.738 110.53L198.755 104.504L213.91 101.787L231.994 98.7149L240.144 102.496L241.036 106.395L237.852 114.311L218.495 119.037L195.826 123.645L162.07 131.592L161.696 131.893L162.137 132.547L177.36 133.925L183.855 134.279H199.774L229.447 136.524L237.215 141.605L241.8 147.867L241.036 152.711L229.065 158.737L213.019 154.956L175.45 145.977L162.587 142.787H160.805V143.85L171.502 154.366L191.242 172.089L215.82 195.011L217.094 200.682L213.91 205.172L210.599 204.699L188.949 188.394L180.544 181.069L161.696 165.118H160.422V166.772L164.752 173.152L187.803 207.771L188.949 218.405L187.294 221.832L181.308 223.959L174.813 222.777L161.187 203.754L147.305 182.486L136.098 163.345L134.745 164.2L128.075 235.42L125.019 239.082L117.887 241.8L111.902 237.31L108.718 229.984L111.902 215.452L115.722 196.547L118.779 181.541L121.58 162.873L123.291 156.636L123.14 156.219L121.773 156.449L107.699 175.752L86.304 204.699L69.3663 222.777L65.291 224.431L58.2867 220.768L58.9235 214.27L62.8713 208.48L86.304 178.705L100.44 160.155L109.551 149.507L109.462 147.967L108.959 147.924L46.6977 188.512L35.6182 189.93L30.7788 185.44L31.4156 178.115L33.7079 175.752L52.4285 162.873Z',
  trae: 'M3 4h18v5h-6v11H9V9H3z',
  minimax: 'M2 12h2l3-8 4 16 3-14 3 11 2-5h3',
  cloud: 'M6 19a5 5 0 0 1-.5-10 7 7 0 0 1 13.4 1.2A4.5 4.5 0 0 1 18 19Z',
  antigravity: 'M2 19C6 19 7 4 12 4s6 15 10 15M6 20c3 0 4-5 6-5s3 5 6 5',
  gemini: 'M12 2Q13 11 22 12Q13 13 12 22Q11 13 2 12Q11 11 12 2Z',
  pi: 'M3 8c2-3 4-3 8-3h10M9 5c0 9-2 13-3 15M16 5v12c0 4 4 4 5 1',
  dsh: 'M3 7 12 2l9 5-9 5zM3 12l9 5 9-5M3 17l9 5 9-5',
  api: 'M12 2 3 7v10l9 5 9-5V7zM3 7l9 5 9-5M12 12v10',
  check: 'm5 12 4 4 10-10',
  down: 'm6 9 6 6 6-6',
  search: 'M18 10.5a7.5 7.5 0 1 1-15 0 7.5 7.5 0 0 1 15 0ZM16 16l5 5',
  open: 'M14 4h6v6M10 14 20 4M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5',
  handoff: 'M5 5v9a3 3 0 0 0 3 3h12m-5-5 5 5-5 5',
  command: 'M4 5l7 7-7 7m9 0h7',
  file: 'M14 3H6q-1 0-1 1v16q0 1 1 1h12q1 0 1-1V8zM14 3v5h5M9 12h6M9 16h4',
  tool: 'm14 7 3 3 4-4a6 6 0 0 1-7 8l-7 7-4-4 7-7a6 6 0 0 1 8-7z',
};
// Replacing a pressed DOM node between down and up loses its native click.
// Keep the list still through activation (including Space and delayed touch
// clicks), then paint once from the latest data. Never synthesize a click.
export function keepPressTarget(list, paint) {
  const doc = list.ownerDocument;
  const host = doc.defaultView;
  let pressed, timer, pending = false, forced = false;

  function flush() {
    clearTimeout(timer);
    pressed = undefined;
    const refresh = pending, force = forced;
    pending = forced = false;
    if (refresh) paint(force);
  }
  function release(delay = 0) {
    clearTimeout(timer);
    timer = setTimeout(flush, delay);
  }
  function hold(key) {
    pressed = key;
    release(10000); // Missing up event, e.g. pointer released outside WebKit.
  }
  list.addEventListener('pointerdown', event => {
    if (event.isPrimary && event.button === 0) hold(event.pointerId);
  }, true);
  list.addEventListener('keydown', event => {
    if (event.key === ' ' && !event.repeat) hold('space');
  }, true);
  host.addEventListener('pointerup', event => {
    if (pressed === event.pointerId) release(event.pointerType === 'touch' ? 450 : 120);
  }, true);
  host.addEventListener('keyup', event => {
    if (pressed === 'space' && event.key === ' ') release();
  }, true);
  list.addEventListener('click', () => {
    if (pressed !== undefined) release();
  }, true);
  host.addEventListener('pointercancel', event => {
    if (pressed === event.pointerId) flush();
  }, true);
  host.addEventListener('blur', flush);
  doc.addEventListener('visibilitychange', () => { if (doc.hidden) flush(); });

  return (force = false) => {
    if (pressed === undefined) return paint(force);
    pending = true;
    forced ||= force;
  };
}

// Official logomarks are filled shapes drawn in their own coordinate systems.
const logomarks = {
  codex: { viewBox: '94 94 423 423', d: shapes.codex, fillRule: true },
  claude: { viewBox: '0 0 248 248', d: shapes.claude },
};

export function icon(type) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  const path = document.createElementNS(svg.namespaceURI, 'path');
  const mark = Object.hasOwn(logomarks, type) ? logomarks[type] : null;
  svg.setAttribute('viewBox', mark ? mark.viewBox : '0 0 24 24');
  if (mark) {
    path.setAttribute('fill', 'currentColor');
    path.setAttribute('stroke', 'none');
    if (mark.fillRule) path.setAttribute('fill-rule', 'evenodd');
  }
  svg.setAttribute('aria-hidden', 'true');
  path.setAttribute('d', mark ? mark.d : (shapes[type] || shapes.api));
  svg.append(path);
  return svg;
}

// Use the agent's catalog as the source of truth. Saved IDs may no longer
// exist, or be available only in a different provider's catalog.
export function matchingModels(models, query, priority = []) {
  const normalize = value => value.toLowerCase().replace(/[\s._/-]+/g, '');
  const terms = query.trim().split(/[\s_/-]+/).map(normalize).filter(Boolean);
  if (terms.length) {
    const matches = models.filter(({ label, id, source }) => {
      const name = normalize(label), key = normalize(id);
      const origin = source ? normalize(source.name + (source.magpie ? ' magpie' : '')) : '';
      return terms.every(term => name.includes(term) || key.includes(term) || origin.includes(term));
    });
    // Pasting a complete ID then pressing Enter must not pick a longer prefix match.
    const exact = matches.findIndex(model => model.id === query.trim());
    if (exact > 0) matches.unshift(...matches.splice(exact, 1));
    return matches;
  }
  if (!priority.length) return models;
  // Configured profiles can share an ID with a live model. Keep both
  // sources, and only pin the actual session option.
  const order = [...new Set(priority)];
  const rank = model => {
    const index = model.origin ? -1 : order.indexOf(model.id);
    return index < 0 ? order.length : index;
  };
  return [...models].sort((a, b) => rank(a) - rank(b));
}

// Antigravity exposes effort as separate catalog IDs. Only combine unambiguous
// variants from the same source. Never manufacture an ID from a display name.
export function agyEffortCatalog(catalog) {
  const groups = new Map();
  const order = ['default', 'none', 'low', 'medium', 'high', 'xhigh', 'max'];
  const explicit = new Set(['none', 'low', 'medium', 'high', 'xhigh', 'max']);
  const bases = new Map();
  const parseParen = value => {
    const match = /^(.+?)\s+\((\w+)\)$/i.exec(value || '');
    const effort = match?.[2].toLowerCase();
    return match && explicit.has(effort) ? { base: match[1], effort } : null;
  };
  for (const item of catalog.values()) {
    const { title, name, detail, magpie } = item.source;
    const fromDetail = parseParen(detail);
    const fromName = !fromDetail ? parseParen(name) : null;
    const fromTitle = !fromDetail && !fromName ? parseParen(title) : null;
    const colon = !fromDetail && !fromName && !fromTitle ? /^(.+?):(none|low|medium|high|xhigh|max)$/i.exec(title || '') : null;
    if (!fromDetail && !fromName && !fromTitle && !colon) {
      const baseKey = JSON.stringify([title, item.provider, name, detail, magpie]);
      bases.set(baseKey, bases.has(baseKey) ? null : item);
      continue;
    }
    const baseTitle = fromTitle ? fromTitle.base : colon ? colon[1] : title;
    const baseName = fromName ? fromName.base : name;
    const baseDetail = fromDetail ? fromDetail.base : detail;
    const effort = (fromDetail || fromName || fromTitle)?.effort || colon[2].toLowerCase();
    const key = JSON.stringify([baseTitle, item.provider, baseName, baseDetail, magpie]);
    if (!groups.has(key)) groups.set(key, { title: baseTitle, name: baseName, detail: baseDetail, colon: Boolean(colon), variants: new Map() });
    const group = groups.get(key);
    if (group.variants.has(effort)) group.ambiguous = true;
    group.variants.set(effort, item);
  }
  for (const [key, { title, name, detail, colon, variants, ambiguous }] of groups) {
    if (ambiguous) continue;
    if (colon) {
      const baseItem = bases.get(key);
      if (baseItem) variants.set('default', baseItem);
    }
    const efforts = order.filter(level => variants.has(level));
    for (const [defaultEffort, item] of variants) {
      catalog.set(item.id, { ...item, source: { ...item.source, title, name, detail }, variants, efforts, defaultEffort });
    }
  }
  return catalog;
}

// Match before collapsing so exact IDs remain searchable. Prefer the current
// selection, then the same effort on a different model, then catalog order.
export function agyModelRows(entries, query, priority, current, effort) {
  const rows = new Map();
  const exact = query.trim();
  const rank = item => item.id === exact ? 3 : item.id === current ? 2 : item.defaultEffort === effort ? 1 : 0;
  for (const item of matchingModels(entries, query, priority)) {
    const key = item.variants || item;
    const previous = rows.get(key);
    if (!previous || rank(item) > rank(previous)) rows.set(key, item);
  }
  return [...rows.values()];
}

// A title only groups rows visually. Keep the original objects so that
// selecting a source can never fall back to a different route or profile.
export function modelChoices(entries, query = '', priority = []) {
  const choices = new Map();
  for (const entry of matchingModels(entries, query, priority)) {
    const title = entry.source.title.trim();
    const key = title.toLowerCase();
    if (!choices.has(key)) choices.set(key, { key, title, options: [] });
    choices.get(key).options.push(entry);
  }
  return [...choices.values()];
}

// The serving account and the gateway are independent. A GPT model name
// alone says nothing about whether it uses a ChatGPT subscription.
export function modelSource({ harness, provider, subscription, magpie }, model) {
  if (model.origin) {
    const plan = model.subscription;
    const third = model.origin === 'custom' || (harness === 'codex' && model.provider && model.provider !== 'openai');
    return {
      name: plan || (harness === 'claude' ? 'Claude Code' : third ? model.provider : 'Codex'),
      kind: plan ? 'plan' : third ? 'third' : 'configured',
      title: model.label, detail: '', symbol: harness, magpie: model.magpie === true, origin: model.origin,
    };
  }
  if (harness === 'antigravity' && model.gateway) {
    return { kind: 'third', name: model.gateway, detail: '', symbol: harness,
      title: model.label, gateway: model.gateway, magpie: false };
  }
  const via = magpie === true || model.magpie === true;
  const parts = model.label.split(' · ');
  const channel = parts[1] || '';
  const configured = model.provider || provider || '';
  const route = via && /^routing group$/i.test(channel);
  const plan = subscription || (via && ['Claude Code', 'ChatGPT', 'Gemini CLI', 'Antigravity CLI'].includes(channel) ? channel : '');
  const name = route ? '自动路由组' : plan || channel || (via ? 'Magpie' : configured || '自定义模型');
  const detail = parts.slice(2).join(' · ');
  const brand = { 'Claude Code': 'claude', ChatGPT: 'codex', 'Gemini CLI': 'gemini', 'Antigravity CLI': 'antigravity' };
  // A gateway alone is not a provider. Unattributed entries stay in Other.
  const thirdParty = (channel && !Object.hasOwn(brand, channel) && !/^(magpie|routing group)$/i.test(channel)) ||
    (!channel && harness === 'pi' && model.provider && !via);
  const kind = route ? 'route' : plan ? 'plan' : thirdParty ? 'third' : 'configured';
  const symbol = route ? 'inbox' : plan ? brand[plan] : !channel && harness === 'codex' ? 'codex' : 'api';
  return { kind, name, detail, symbol, magpie: via, title: channel ? parts[0] : model.label };
}

// Resolve through the current session's allowlist. A display name, family
// or arbitrary ID suffix does not tell us which provider will execute a turn.
function routeId(harness, id) {
  // Normalize only the wrapper. Always apply the original session ID.
  return harness === 'pi' ? id.replace(/^magpie\//i, '')
    : harness === 'claude' ? id.replace(/\[1m\]$/i, '') : id;
}

function catalogKey(harness, model) {
  const { id, source } = model;
  if (source.magpie) {
    const route = routeId(harness, id);
    if (/^codex\/[^/]+$/.test(route) && source.name === 'ChatGPT') return route;
    return 'magpie:' + route;
  }
  if (harness === 'codex' && (model.cached || source.name === 'ChatGPT')) return 'codex/' + id;
  return JSON.stringify([source.name, source.detail, id]);
}

// Native agy IDs include the effort. Only unwrap an attributed provider,
// never an arbitrary suffix, a routing group or a similar display label.
const agyProvider = /^(?:agy-cli|antigravity(?:[ -]cli)?|google-antigravity)$/i;
function agyRoute(harness, { id, provider, source, cached }) {
  if (cached || source.kind === 'route') return null;
  const parts = routeId(harness, id).split('/');
  const explicit = agyProvider.test(source.name) || agyProvider.test(provider);
  if (!explicit && !(source.magpie && source.name === 'Magpie')) return null;
  if (parts.length === 1) return explicit ? parts[0] : null;
  // A remote Magpie connection adds one namespace before the provider.
  if (parts.length === 3 && explicit && source.magpie && !/^(?:auto|group)$/i.test(parts[0])) parts.shift();
  return parts.length === 2 && agyProvider.test(parts[0]) ? parts[1] : null;
}

// These are independent choices from the owner's own picker. A name can
// help discover another source, but never authorizes a native route match.
export function alternateModels(owner, models, entries) {
  const title = name => name.replace(/ \((?:low|medium|high|xhigh|max|none)\)$/i, '').toLowerCase();
  const names = new Set(entries.map(entry => title(entry.source.title)));
  return models.filter(model => !model.cached && !agyRoute(owner, model) &&
    names.has(title(model.source.title))).map(model => ({ ...model, targetId: model.id }));
}

export function catalogRows(owner, models, directory, entries) {
  if (directory === owner) return models.map(model => ({ ...model, targetId: model.id }));
  const agy = directory === 'antigravity';
  const byKey = new Map();
  for (const model of models) {
    const key = agy ? agyRoute(owner, model) : catalogKey(owner, model);
    if (key) byKey.set(key, byKey.has(key) ? null : model);
  }
  return entries.map(entry => {
    const target = byKey.get(agy ? entry.id : catalogKey(directory, entry));
    if (agy) {
      const source = { ...entry.source, symbol: 'antigravity', magpie: !!target?.source.magpie,
        detail: target?.source.detail || '' };
      return { ...entry, source, targetId: target?.id ?? null, ambiguous: target === null };
    }
    // A cache has no billing information. When it maps to a known session
    // route, show that route's source instead of inferring one from a slug.
    const source = target && (entry.cached || directory === 'codex' && target.source.magpie) ? target.source : entry.source;
    return { ...entry, source, targetId: target?.id ?? null };
  });
}

// A discovered entry only names a model found in local configuration. It
// is not offered by this session, so the default list leaves it out. The
// "configured" source tab still shows it, and a search still finds it.
export function unavailableConfigured(model) {
  return model.source.origin === 'settings' && !model.targetId;
}

export function modelGroups(models, query, priority, filter = 'all') {
  const visible = filter === 'all' ? models.filter(model => !unavailableConfigured(model))
    : models.filter(model => model.source.kind === filter);
  const matches = matchingModels(visible, query, priority);
  const groups = new Map();
  for (const model of matches) {
    const { name, detail, kind, magpie, origin } = model.source;
    const key = JSON.stringify([kind, name, detail, magpie, origin]);
    if (!groups.has(key)) groups.set(key, { source: model.source, models: [] });
    groups.get(key).models.push(model);
  }
  const list = [...groups.values()];
  // Preserve a pasted ID as the first keyboard target even across groups.
  if (!query.trim()) {
    const rank = group => priority.includes(group.models[0].id) ? -1 :
      ['plan', 'third', 'route', 'configured'].indexOf(group.source.kind);
    list.sort((a, b) => rank(a) - rank(b));
  }
  return list;
}

// A pixel offset alone drifts when a narrower window wraps earlier replies.
// Keep only the visible message ID and a position inside it, never DOM nodes.
export function readingAnchor(scroller, messages) {
  const rows = [...messages];
  return firstVisible(scroller, rows.length, i => rows[i][1], i => rows[i][0]);
}

// Merged histories can arrive out of order. Search DOM order, not the
// insertion order of the view cache, without copying the whole transcript.
export function turnAnchor(scroller, rows) {
  return firstVisible(scroller, rows.length, i => rows[i], i => rows[i].dataset.key);
}

function firstVisible(scroller, length, nodeAt, keyAt) {
  const edge = scroller.getBoundingClientRect().top;
  let low = 0, high = length;
  while (low < high) {
    const mid = (low + high) >>> 1;
    if (nodeAt(mid).getBoundingClientRect().bottom <= edge) low = mid + 1;
    else high = mid;
  }
  if (low === length) return;
  const rect = nodeAt(low).getBoundingClientRect();
  return { id: keyAt(low), offset: edge - rect.top, height: rect.height };
}

export function restoreReadingAnchor(scroller, messages, anchor) {
  const row = messages.get(anchor.id);
  // A rolling transcript may have evicted the entire exchange.
  if (!row) {
    scroller.scrollTop = 0;
    return;
  }
  restoreRowOffset(scroller, row, anchor, true);
}

export function restoreRowOffset(scroller, row, anchor, reflow) {
  const rect = row.getBoundingClientRect();
  // A growing live reply must not move the paragraph being read. Use
  // proportional offsets only for text that wrapped at a different width.
  const offset = reflow && anchor.height && anchor.offset > 0
    ? anchor.offset * rect.height / anchor.height : anchor.offset;
  const delta = Math.round(rect.top - scroller.getBoundingClientRect().top + offset);
  if (delta) scroller.scrollTop += delta;
}

// The native history window advances by dropping old turns. Remove those
// rows first so inserting the tail never detaches the surviving selection.
// Only a reader away from the bottom needs an anchor when the head changes.
export function trimChatRows(previous, records, scroller) {
  if (!previous.size) return;
  const keep = new Set(records.map(record => record.id));
  let anchor;
  if (scroller && previous.keys().next().value !== records[0]?.id) {
    const edge = scroller.getBoundingClientRect().top;
    for (const [id, row] of previous) {
      if (!keep.has(id)) continue;
      const rect = row.getBoundingClientRect();
      if (rect.bottom <= edge) continue;
      anchor = { row, top: rect.top };
      break;
    }
  }
  for (const [id, row] of previous) if (!keep.has(id)) row.remove();
  if (!anchor) return;
  return () => {
    // Account for any native scroll anchoring already applied by the browser.
    const delta = Math.round(anchor.row.getBoundingClientRect().top) - Math.round(anchor.top);
    if (delta) scroller.scrollTop += delta;
  };
}

export function taskDirectory(path) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'task-directory';
  button.title = path;
  button.dataset.path = path;
  ui(button, '工作目录 ' + path, 'aria-label');
  button.setAttribute('popovertarget', 'session-path');
  const name = document.createElement('span');
  name.textContent = path.split('/').filter(Boolean).at(-1) || '/';
  button.append(icon('folder'), name);
  return button;
}

export function choiceControl(select, kind, openPicker) {
  const group = select.parentElement;
  const trigger = document.createElement('button');
  trigger.id = select.id + '-button';
  trigger.className = 'choice-trigger';
  trigger.type = 'button';
  trigger.setAttribute('aria-haspopup', openPicker ? 'dialog' : 'menu');
  trigger.setAttribute('aria-expanded', 'false');
  const name = document.createElement('span');
  const label = kind === 'view' ? '对话显示方式' : '自动分类模型';
  group.append(trigger);
  select.hidden = true;

  function englishOption(option) {
    const text = option?.textContent ?? '选择模型';
    if (kind === 'category' && !option?.value && text.startsWith('默认模型 · ')) {
      return translateLabel('默认模型') + text.slice('默认模型'.length);
    }
    const model = option?.value && openPicker && !option.disabled;
    return model ? text : translateLabel(text);
  }
  function sync() {
    const option = select.selectedOptions[0];
    const text = option?.textContent ?? '选择模型';
    const english = englishOption(option);
    ui(trigger, label + '，' + text, 'aria-label', translateLabel(label) + ', ' + english);
    trigger.disabled = select.disabled;
    if (kind === 'view') ui(name, text.slice(0, 2));
    else ui(name, text, '', english);
    trigger.replaceChildren(name, icon('down'));
  }
  select.addEventListener('change', sync);
  sync();
  if (openPicker) {
    trigger.setAttribute('aria-controls', 'model-picker');
    const open = () => openPicker(select, trigger, label);
    trigger.addEventListener('click', open);
    trigger.addEventListener('keydown', event => {
      if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
      event.preventDefault();
      open();
    });
    return sync;
  }

  const menu = document.createElement('div');
  menu.id = select.id + '-menu';
  menu.className = 'choice-menu';
  menu.popover = 'auto';
  menu.setAttribute('role', 'menu');
  ui(menu, label, 'aria-label');
  trigger.setAttribute('aria-controls', menu.id);
  trigger.popoverTargetElement = menu;
  group.append(menu);
  function heading(text) {
    const row = document.createElement('div');
    row.className = 'choice-heading';
    ui(row, text);
    menu.append(row);
  }
  function build() {
    menu.replaceChildren();
    const options = [...select.options].filter(option => !option.disabled && !option.hidden);
    if (!select.querySelector('[data-source]')) heading(label);
    let source;
    for (const option of options) {
      if (option.dataset.source && source !== option.dataset.source) {
        source = option.dataset.source;
        heading(source);
      }
      const row = document.createElement('button');
      row.className = 'choice-row';
      row.type = 'button';
      row.tabIndex = -1;
      row.dataset.value = option.value;
      row.setAttribute('role', 'menuitemradio');
      row.setAttribute('aria-checked', String(option.selected));
      const text = document.createElement('span');
      ui(text, option.textContent, '', englishOption(option));
      if (kind === 'view') {
        const detail = document.createElement('small');
        ui(detail, option.value === 'follow' ? '自动切到实际执行的会话' : '汇总消息，自动展开任务详情');
        text.append(detail);
      }
      row.append(icon(option.value.split(':')[0]), text);
      if (option.selected) row.append(icon('check'));
      row.addEventListener('click', () => {
        // A background detection can replace the catalog while this menu is open.
        if (!select.contains(option)) return menu.hidePopover();
        select.value = option.value;
        select.dispatchEvent(new Event('change', { bubbles: true }));
        menu.hidePopover();
        trigger.focus({ preventScroll: true });
      });
      menu.append(row);
    }
  }
  bindPopover(trigger, menu, kind, build);
  return sync;
}

// Some embedded WebKit versions expose dialogs but not Popover. Keep the
// fallback local to our controls so terminal input and page globals are untouched.
let dismissMenu;
export function popoverOpen(menu) {
  return menu.dataset.popup === 'open' || (menu.dataset.popup == null && menu.matches(':popover-open'));
}

export function preparePopover(menu, trigger, signal) {
  if (typeof menu.showPopover === 'function') return;
  menu.dataset.popup = 'closed';
  let active;
  function event(newState) {
    const change = new Event('beforetoggle', { cancelable: newState === 'open' });
    Object.defineProperty(change, 'newState', { value: newState });
    return menu.dispatchEvent(change);
  }
  menu.hidePopover = () => {
    if (!active) return;
    active.abort();
    active = null;
    dismissMenu = null;
    menu.dataset.popup = 'closed';
    event('closed');
  };
  menu.showPopover = (anchor = trigger) => {
    if (active || signal?.aborted) return;
    dismissMenu?.();
    if (!event('open')) return;
    dismissMenu = menu.hidePopover;
    active = new AbortController();
    const options = { signal: active.signal, capture: true };
    const dialog = anchor.closest('dialog');
    const parent = dialog || document.body;
    if (menu.parentElement !== parent) parent.append(menu);
    menu.dataset.popup = 'open';
    const dismiss = e => {
      if (!menu.contains(e.target) && !anchor.contains(e.target)) menu.hidePopover();
    };
    document.addEventListener('pointerdown', dismiss, options);
    document.addEventListener('focusin', dismiss, options);
    dialog?.addEventListener('close', menu.hidePopover, options);
    document.addEventListener('keydown', e => {
      if (e.key !== 'Escape' || e.isComposing) return;
      e.preventDefault();
      e.stopPropagation();
      menu.hidePopover();
      anchor.focus({ preventScroll: true });
    }, options);
  };
  (trigger || document).addEventListener('click', e => {
    const anchor = trigger || e.target.closest('[popovertarget="session-path"]');
    if (!anchor) return;
    if (active) menu.hidePopover();
    else menu.showPopover(anchor);
  }, { signal });
  signal?.addEventListener('abort', menu.hidePopover, { once: true });
}

export function bindPopover(trigger, menu, kind, build = () => {}, signal) {
  preparePopover(menu, trigger, signal);
  const group = trigger.parentElement;
  const shown = () => popoverOpen(menu);
  function position(anchor = trigger) {
    if (!shown()) return;
    const host = anchor?.getClientRects().length ? anchor : trigger;
    if (!host.getClientRects().length) return menu.hidePopover();
    const rect = host.getBoundingClientRect();
    const alignStart = kind === 'session-tool';
    const left = kind === 'rail' ? rect.left : kind === 'view' ? group.parentElement.getBoundingClientRect().left
      : alignStart ? rect.left - 3 : rect.right - menu.offsetWidth;
    const frame = window.visualViewport;
    const inset = kind === 'rail' ? parseFloat(getComputedStyle(menu).getPropertyValue('--mac-head')) || 0 : 0;
    const top = (frame?.offsetTop || 0) + 8 + inset;
    const bottom = (frame?.offsetTop || 0) + (frame?.height || innerHeight) - 8;
    const above = rect.top - top > bottom - rect.bottom;
    menu.style.maxHeight = Math.max(80, (above ? rect.top - top : bottom - rect.bottom) - 8) + 'px';
    menu.style.left = Math.max(8, Math.min(left, innerWidth - menu.offsetWidth - 8)) + 'px';
    menu.style.top = (above ? rect.top - menu.offsetHeight - 7 : rect.bottom + 7) + 'px';
    menu.style.transformOrigin = (above ? 'bottom ' : 'top ') + (alignStart ? 'left' : 'right');
  }
  let activeAnchor = trigger;
  const nativeShow = menu.showPopover?.bind(menu);
  if (nativeShow) {
    menu.showPopover = (anchor = trigger) => {
      activeAnchor = anchor || trigger;
      return nativeShow();
    };
  }
  menu.addEventListener('beforetoggle', event => {
    const show = event.newState === 'open';
    trigger.setAttribute('aria-expanded', String(show));
    if (!show) { activeAnchor = trigger; return; }
    build();
    menu.style.visibility = 'hidden';
    requestAnimationFrame(() => {
      if (!shown()) return;
      position(activeAnchor);
      menu.style.visibility = '';
      const current = menu.querySelector('[aria-checked="true"]') ||
        [...menu.querySelectorAll('button:enabled')].find(button => button.getClientRects().length);
      current?.focus({ preventScroll: true });
      current?.scrollIntoView({ block: 'nearest' });
    });
  });
  trigger.addEventListener('keydown', event => {
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
    event.preventDefault();
    menu.showPopover();
  });
  menu.addEventListener('keydown', event => {
    if (event.key === 'Tab') {
      if (menu.getAttribute('role') !== 'dialog') menu.hidePopover();
      return;
    }
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      menu.hidePopover();
      trigger.focus({ preventScroll: true });
      return;
    }
    if (event.isComposing || event.target.tagName === 'SELECT') return;
    if (event.target.tagName === 'INPUT' && !['ArrowUp', 'ArrowDown'].includes(event.key)) return;
    if (!['ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key)) return;
    event.preventDefault();
    const rows = [...menu.querySelectorAll('button:enabled')].filter(button => button.getClientRects().length);
    const index = rows.indexOf(document.activeElement);
    const next = event.key === 'ArrowDown' ? index + 1 : index < 0 ? -1 : index - 1;
    rows[event.key === 'Home' ? 0 : event.key === 'End' ? rows.length - 1 : (next + rows.length) % rows.length]?.focus();
  });
  window.addEventListener('resize', () => position(activeAnchor), { signal });
  window.visualViewport?.addEventListener('resize', () => position(activeAnchor), { signal });
  group.closest('dialog')?.addEventListener('scroll', () => position(activeAnchor), { signal });
  const panel = group.closest('#settings-dialog [role="tabpanel"]');
  panel?.addEventListener('scroll', () => {
    if (!shown()) return;
    const bounds = panel.getBoundingClientRect();
    const triggerRect = (activeAnchor?.getClientRects().length ? activeAnchor : trigger).getBoundingClientRect();
    if (triggerRect.bottom <= bounds.top || triggerRect.top >= bounds.bottom) menu.hidePopover();
    else position(activeAnchor);
  }, { passive: true, signal });
  return anchor => position(anchor || activeAnchor);
}

// The usable space excludes the main composer and changes with the software keyboard.
// Keep the preferred fraction intact when a short viewport temporarily limits it.
export function inlinePanelSize(total, ratio) {
  const min = Math.min(200, Math.round(total * .68));
  const max = total - Math.min(108, Math.round(total * .22));
  const preferred = ratio > 0 && ratio < 1 ? ratio : 5 / 11;
  return { min, max, size: Math.max(min, Math.min(max, Math.round(total * preferred))) };
}

// Match --side-space in styles.css. A drag spends only the space left by
// the other visible pane, including when its preference is temporarily clamped.
export function panelWidthBounds(total, opposite, left) {
  const min = left ? 196 : 250;
  const main = Math.max(320, Math.min(480, total * .4));
  return { min, max: Math.max(min, Math.floor(total - opposite - main)) };
}

export function resizablePanels(workspace) {
  for (const edge of ['left', 'right', 'bottom']) {
    const left = edge === 'left';
    const stacked = edge === 'bottom';
    const panel = byId(left ? 'session-rail' : 'hub-side');
    const opposite = byId(left ? 'hub-side' : 'session-rail');
    let container = stacked ? byId('empty') : workspace;
    const key = (stacked ? 'supera.height.' : 'supera.width.') + panel.id;
    const prop = stacked ? '--activity-height' : left ? '--task-width' : '--activity-width';
    const handle = document.createElement('div');
    handle.className = 'pane-split ' + edge;
    handle.setAttribute('role', 'separator');
    ui(handle, stacked ? '调整任务面板高度' : left ? '调整侧栏宽度' : '调整任务面板宽度', 'aria-label');
    handle.setAttribute('aria-controls', panel.id);
    handle.setAttribute('aria-orientation', stacked ? 'horizontal' : 'vertical');
    handle.tabIndex = 0;
    ui(handle, stacked ? '上下拖动调整高度，双击恢复默认' : '拖动调整宽度，双击恢复默认', 'title');
    container.append(handle);

    const coordinate = event => stacked ? event.clientY : event.clientX;
    const measure = () => stacked ? panel.offsetHeight : panel.offsetWidth;
    const decrease = stacked ? 'ArrowDown' : left ? 'ArrowLeft' : 'ArrowRight';
    const increase = stacked ? 'ArrowUp' : left ? 'ArrowRight' : 'ArrowLeft';
    let preference = '';
    let drag;
    try {
      const saved = localStorage.getItem(key);
      if (stacked ? Number(saved) > 0 && Number(saved) < 1 : /^[0-9]{3,5}px$/.test(saved)) preference = saved;
    } catch { /* Use the responsive default. */ }
    function persist() {
      try {
        if (preference) localStorage.setItem(key, preference);
        else localStorage.removeItem(key);
      } catch { /* Sizing still works in this tab. */ }
    }
    function availableHeight() {
      if (!panel.dataset.paired || !container.classList.contains('main-area')) return container.clientHeight;
      return Math.max(0, container.clientHeight - byId('session-bar').offsetHeight - byId('route-panel').offsetHeight);
    }
    function bounds() {
      if (stacked) return inlinePanelSize(availableHeight(), Number(preference));
      const visible = left ? workspace.dataset.panel === 'true' : workspace.dataset.collapsed !== 'true';
      return panelWidthBounds(workspace.clientWidth, visible ? opposite.getBoundingClientRect().width : 0, left);
    }
    function apply() {
      if (stacked) {
        if (container.clientHeight) container.style.setProperty(prop, bounds().size + 'px');
      } else if (preference) container.style.setProperty(prop, preference);
      else container.style.removeProperty(prop);
    }
    function set(value) {
      if (value === null) preference = '';
      else {
        const { min, max } = bounds();
        if (!max) return;
        const size = Math.round(Math.max(min, Math.min(value, max)));
        preference = stacked ? String(size / availableHeight()) : size + 'px';
      }
      apply();
    }
    if (stacked) {
      const resize = new ResizeObserver(() => {
        container = handle.parentElement;
        apply();
      });
      resize.observe(container);
      resize.observe(byId('active-workspace'));
      resize.observe(handle);
    }
    apply();
    const observer = new ResizeObserver(() => {
      if (!handle.getClientRects().length || !container.clientHeight) return;
      const { min, max } = bounds();
      handle.setAttribute('aria-valuemin', min);
      handle.setAttribute('aria-valuemax', max);
      handle.setAttribute('aria-valuenow', measure());
      if (stacked) handle.setAttribute('aria-valuetext', Math.round(measure() / Math.max(1, availableHeight()) * 100) + '%');
    });
    observer.observe(panel);
    observer.observe(container);
    if (!stacked) observer.observe(opposite);
    handle.addEventListener('pointerdown', event => {
      if (event.button !== 0 || !event.isPrimary || drag) return;
      event.preventDefault(); // Don't select terminal text or blur the composer.
      drag = { id: event.pointerId, start: coordinate(event), size: measure(), before: preference };
      handle.setPointerCapture(drag.id);
      workspace.classList.add('resizing');
    });
    function resize(event) {
      if (!drag || event.pointerId !== drag.id) return;
      const delta = coordinate(event) - drag.start;
      if (delta || preference !== drag.before) set(drag.size + (left ? delta : -delta));
    }
    function finish(event) {
      if (!drag || event.pointerId !== drag.id) return;
      if (event.type === 'pointercancel') {
        preference = drag.before;
        apply();
      } else {
        if (event.type === 'pointerup') resize(event);
        persist();
      }
      drag = null;
      workspace.classList.remove('resizing');
    }
    handle.addEventListener('pointermove', resize);
    for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) handle.addEventListener(type, finish);
    handle.addEventListener('dblclick', () => { set(null); persist(); });
    handle.addEventListener('keydown', event => {
      if (![decrease, increase, 'Home', 'End', 'Enter'].includes(event.key)) return;
      event.preventDefault();
      const step = event.shiftKey ? 32 : 8;
      const { min, max } = bounds();
      set(event.key === 'Enter' ? null : event.key === 'Home' ? min : event.key === 'End' ? max :
        measure() + (event.key === increase ? step : -step));
      persist();
    });
  }
}

// xterm 6 reduces small trackpad deltas to 30% and sends at most one mouse
// report per event. Codex scrolls one row per report in its full-screen UI.
// Normalize by actual CSS row height and let xterm encode each mouse report.
export function codexWheel(terminal) {
  const screen = terminal.element.querySelector('.xterm-screen');
  let remainder = 0;
  let lastTime = 0;
  let forwarding = false;
  terminal.attachCustomWheelEventHandler(event => {
    if (forwarding) return true;
    const mode = terminal.modes.mouseTrackingMode;
    if (terminal.buffer.active.type !== 'alternate' || mode === 'none' || mode === 'x10' ||
        event.ctrlKey || event.shiftKey || event.metaKey || event.altKey || !event.deltaY) {
      remainder = 0;
      return true;
    }
    const height = screen?.clientHeight / terminal.rows;
    if (!height) return true;
    if (event.timeStamp - lastTime > 180 || event.deltaY * remainder < 0) remainder = 0;
    lastTime = event.timeStamp;
    const unit = event.deltaMode === 0 ? 1 / height : event.deltaMode === 1 ? 1 : terminal.rows;
    remainder += event.deltaY * unit;
    const rows = Math.trunc(remainder);
    remainder -= rows;
    if (!rows) return false;

    // Bound large momentum bursts. Never synthesize arrow keys or bypass
    // xterm's native mouse protocol, column, row or input guards.
    const line = new WheelEvent('wheel', {
      clientX: event.clientX, clientY: event.clientY, deltaMode: WheelEvent.DOM_DELTA_LINE,
      deltaY: Math.sign(rows), cancelable: true,
    });
    forwarding = true;
    try {
      const limit = event.deltaMode === 2 ? terminal.rows : Math.min(12, terminal.rows);
      for (let i = 0; i < Math.min(limit, Math.abs(rows)); i++) terminal.element.dispatchEvent(line);
    } finally {
      forwarding = false;
    }
    return false;
  });
}
