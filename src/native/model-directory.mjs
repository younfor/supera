import { lstat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { isAbsolute, join } from 'node:path';
import { claudeChoices, claudeModelDisplay, readClaudeSettings } from './claude-picker.mjs';
import { readCodex } from './codex-stdio.mjs';
import { codexCapabilities, readBounded, readCodexChoices } from './native-model.mjs';
import { claudeLimits } from './subscription.mjs';

// 'models' are supplied by a picker or CLI. 'discovered' is display-only.
// Keep configuration hints out of terminal writes, even when IDs look alike.
const safeId = id => typeof id === 'string' && /^[a-z0-9][a-z0-9._:/+-]{0,127}(?:\[1m\])?$/i.test(id) &&
  !/(?:^|\/)sk-|:\/\/|\.{2}|^(?:null|none|unknown)$/i.test(id);
const labelFor = (label, id) => typeof label === 'string' && label.trim() && label.length <= 120 &&
  !/[\p{C}\p{Zl}\p{Zp}]|:\/\/|(?:^|\s)sk-/u.test(label) ? label.trim() : id;
const providerId = name => safeId(name) && /^[a-z0-9_.-]{1,64}$/i.test(name);

async function localJSON(file) {
  try { return JSON.parse(await readBounded(file, 4 * 1024 * 1024)) ?? {}; }
  catch { return {}; }
}

async function projectSettings(cwd) {
  if (!cwd || !isAbsolute(cwd)) return {};
  const dir = join(cwd, '.claude');
  const info = await lstat(dir).catch(() => null);
  if (!info?.isDirectory() || (process.getuid && info.uid !== process.getuid())) return {};
  // Project data is never applied to process.env or to the native picker.
  const [project, local] = await Promise.all([readClaudeSettings(dir), localJSON(join(dir, 'settings.local.json'))]);
  return { ...project, ...local, env: { ...project.env, ...local.env } };
}

// A configuration hint is never proof of the model running in a terminal.
// Do not inspect a transcript, fetch a catalog, or return any other settings.
export async function claudeDefaultLabel(cwd, env = process.env) {
  const dir = env.CLAUDE_CONFIG_DIR || join(env.HOME || homedir(), '.claude');
  const [settings, project] = await Promise.all([readClaudeSettings(dir), projectSettings(cwd)]);
  const get = key => project.env?.[key] ?? settings.env?.[key] ?? env[key];
  const name = get('ANTHROPIC_MODEL') ?? project.model ?? settings.model;
  if (!safeId(name) || /^(?:synthetic|no-model)$/i.test(name)) return;
  const family = name.replace(/\[1m\]$/i, '');
  const target = /^(opus|sonnet|haiku|fable)$/i.test(family) && get('ANTHROPIC_DEFAULT_' + family.toUpperCase() + '_MODEL');
  const id = target || name;
  if (!safeId(id)) return;
  const match = claudeModelDisplay(id, claudeChoices(settings));
  const blocked = new Set([settings, project].flatMap(s => Array.isArray(s.deniedModels) ? s.deniedModels : []));
  if (blocked.has(name) || blocked.has(id) || (match && blocked.has(match.id))) return;
  return match?.label ?? id;
}

export async function claudeDirectory(cwd, env = process.env, { launch = false } = {}) {
  const home = env.HOME || homedir();
  const dir = env.CLAUDE_CONFIG_DIR || join(home, '.claude');
  if (!isAbsolute(dir)) return { models: [], discovered: [] };
  const [settings, project, state] = await Promise.all([
    readClaudeSettings(dir), projectSettings(cwd), localJSON(join(env.CLAUDE_CONFIG_DIR || home, '.claude.json')),
  ]);
  const models = claudeChoices(settings);
  const discovered = [];
  const seen = new Set(models.map(m => m.id));
  const base = id => id.replace(/\[1m\]$/i, '');
  const known = new Set(models.map(m => base(m.id)));
  const blocked = new Set([settings, project].flatMap(s => Array.isArray(s.deniedModels) ? s.deniedModels : []));
  function add(id, origin, label, plan = false) {
    if (!safeId(id) || seen.has(id) || blocked.has(id) || discovered.length >= 200) return;
    seen.add(id);
    known.add(base(id));
    discovered.push({ id, label: labelFor(label, id), origin, ...(plan && { subscription: 'Claude Code' }) });
  }
  const variables = { ...settings.env, ...project.env };
  const get = name => variables[name] ?? env[name];
  const custom = ['ANTHROPIC_BASE_URL', 'ANTHROPIC_AUTH_TOKEN', 'ANTHROPIC_API_KEY', 'CLAUDE_CODE_USE_BEDROCK',
    'CLAUDE_CODE_USE_VERTEX', 'CLAUDE_CODE_USE_FOUNDRY'].some(key => !!get(key));
  const plan = !custom && !!state.oauthAccount?.accountUuid &&
    state.cachedUsageUtilization?.accountUuid === state.oauthAccount.accountUuid && !!claudeLimits(state);
  const allowed = project.availableModels ?? settings.availableModels;
  const replace = settings.modelPicker?.replaceBuiltInOptions === true;
  const defaults = new Map();
  for (const family of ['opus', 'sonnet', 'haiku', 'fable']) {
    const id = get('ANTHROPIC_DEFAULT_' + family.toUpperCase() + '_MODEL');
    if (safeId(id)) defaults.set(family, id);
  }
  const aliases = ['sonnet', 'opus', 'haiku'];
  if (launch) {
    // --model accepts the built-in selectors without opening a session.
    // Never convert a discovered project setting or provider hint into argv.
    if (!replace && !custom && !Array.isArray(allowed)) {
      for (const id of aliases) {
        if (!known.has(id) && !blocked.has(id) && !defaults.has(id)) {
          models.push({ id, label: id[0].toUpperCase() + id.slice(1), origin: 'alias', ...(plan && { subscription: 'Claude Code' }) });
        }
      }
    }
    const visible = models.filter(model => !blocked.has(model.id) && !blocked.has(base(model.id)));
    const name = get('ANTHROPIC_MODEL') ?? project.model ?? settings.model;
    const id = safeId(name) && !blocked.has(name) && (defaults.get(base(name)) || name);
    const match = id && claudeModelDisplay(id, visible);
    return { models: visible, ...(match && { defaultModel: match.id }) };
  }
  function configured(id, origin) {
    if (!safeId(id)) return;
    const alias = base(id).toLowerCase();
    const target = defaults.get(alias);
    if (target && !known.has(base(target))) add(target, origin);
    if (!target && !known.has(base(id))) {
      const label = origin === 'alias' ? alias[0].toUpperCase() + alias.slice(1) : undefined;
      add(id, origin, label, plan && origin !== 'custom' && /^(?:(?:opus|sonnet|haiku|fable)$|claude-)/i.test(id));
    }
  }
  configured(get('ANTHROPIC_MODEL'), 'settings');
  configured(project.model ?? settings.model, 'settings');
  add(get('ANTHROPIC_CUSTOM_MODEL_OPTION'), 'custom', get('ANTHROPIC_CUSTOM_MODEL_OPTION_NAME'));
  for (const id of defaults.values()) configured(id, 'settings');
  configured(get('ANTHROPIC_SMALL_FAST_MODEL'), 'settings');
  for (const source of [settings, project]) {
    if (source.modelOverrides && typeof source.modelOverrides === 'object') {
      for (const id of Object.values(source.modelOverrides)) configured(id, 'custom');
    }
  }
  if (Array.isArray(allowed)) {
    for (const id of allowed) configured(id, 'allowed');
  } else if (!replace && !custom) {
    // These are native selectors, not a claim about versions or entitlements.
    for (const alias of aliases) configured(alias, 'alias');
  }
  if (!replace && Array.isArray(state.additionalModelOptionsCache)) {
    for (const item of state.additionalModelOptionsCache) {
      if (item && !item.disabled && safeId(item.value) && !known.has(base(item.value))) {
        add(item.value, 'cache', item.label);
      }
    }
  }
  if (settings.modelSettings && typeof settings.modelSettings === 'object') {
    for (const id of Object.keys(settings.modelSettings)) configured(id, 'settings');
  }
  return { models, discovered };
}

// Ask Codex to interpret TOML and profiles. Never follow provider URLs or
// send credentials, commands, config layers or account information to the UI.
export function codexDirectory({ config, account, list }) {
  const provider = config?.model_provider ?? 'openai';
  const services = config?.model_providers;
  // The batch explicitly requests the native catalog regardless of the active profile.
  const native = 'openai';
  const identity = name => {
    if (/^magpie$/i.test(name) || /^magpie$/i.test(services?.[name]?.name)) return { magpie: true };
    if (name === 'openai' && account?.type === 'chatgpt' && !services?.openai?.base_url && !config?.openai_base_url) {
      return { subscription: 'ChatGPT' };
    }
    return {};
  };
  const result = { models: [], discovered: [] };
  const seen = new Set();
  const key = (name, id) => JSON.stringify([name, id]);
  function add(id, name, origin, label) {
    if (!safeId(id) || !providerId(name) || seen.has(key(name, id)) || result.discovered.length >= 200) return;
    seen.add(key(name, id));
    result.discovered.push({ id, label: labelFor(label, id), provider: name, origin,
      ...(origin === 'cli' ? identity(name) : identity(name).magpie ? { magpie: true } : {}) });
  }
  if (config && Array.isArray(list?.data)) {
    const ids = new Set();
    const models = [];
    for (const entry of list.data) {
      const id = entry?.model;
      if (!safeId(id) || entry.hidden || ids.has(id) || ids.size >= 200) continue;
      ids.add(id);
      models.push({ id, label: labelFor(entry.displayName, id), ...codexCapabilities(entry) });
    }
    if (models.length && !services?.openai?.base_url && !config.openai_base_url) {
      Object.assign(result, { models, provider: native, cached: false }, identity(native));
      for (const m of models) seen.add(key(native, m.id));
      if (provider === native) {
        const defaults = list.data.filter(m => m?.isDefault && !m.hidden);
        const id = config.model ?? (defaults.length === 1 ? defaults[0].model : null);
        if (ids.has(id)) result.defaultModel = id;
        result.defaultFast = ['fast', 'priority'].includes(config.service_tier);
        for (const m of models) {
          if (m.efforts?.includes(config.model_reasoning_effort)) m.defaultEffort = config.model_reasoning_effort;
        }
      }
    } else {
      for (const m of models) add(m.id, native, 'cli', m.label);
    }
  }
  add(config?.model, provider, 'settings');
  for (const profile of Object.values(config?.profiles || {})) {
    add(profile?.model, profile?.model_provider ?? provider, 'profile');
  }
  return result;
}

export function codexDiscovery(executable, home, { read = readCodex, env = process.env, now = Date.now } = {}) {
  const childEnv = { ...env };
  delete childEnv.SUPERA_ROUTE_API_KEY;
  delete childEnv.DEEPSEEK_API_KEY;
  let last;
  async function query(cwd) {
    const [settings, user, list] = await read(executable, home, childEnv, [
      { method: 'config/read', params: { cwd, includeLayers: false } },
      { method: 'account/read', params: { refreshToken: false }, optional: true },
      { method: 'model/list', params: { modelProvider: 'openai', includeHidden: false, limit: 200 }, optional: true },
    ], { timeout: 7200 });
    return codexDirectory({ config: settings?.config, account: user?.account, list });
  }
  return async (cwd, live, preview = false) => {
    if (!executable) return live ?? { models: [], cached: true };
    if (!last || last.cwd !== cwd || now() >= last.until) {
      const item = { cwd, until: Infinity };
      item.read = query(cwd).catch(() => null).then(data => {
        item.until = now() + (data ? 30000 : 3000);
        return data;
      });
      last = item;
    }
    const lookup = last;
    const primary = live ?? { models: await readCodexChoices(env.CODEX_HOME), cached: true };
    if (preview && lookup.until === Infinity && primary.models.length) return { ...primary, refreshing: true };
    const extra = await lookup.read;
    if (!live && extra?.models.length) return extra;
    if (!extra) return primary;
    const seen = new Set(primary.models.map(m => JSON.stringify([primary.provider || 'openai', m.id])));
    const cli = extra.models.map(m => ({ ...m, origin: 'cli', provider: extra.provider, subscription: extra.subscription }));
    return { ...primary, discovered: [...cli, ...extra.discovered].filter(m => !seen.has(JSON.stringify([m.provider, m.id]))) };
  };
}
