import { execFile } from 'node:child_process';
import { lstat } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseEnv, promisify } from 'node:util';
import { createMagpieGateway, MAGPIE_MODEL } from './magpie.mjs';
import { deepseekCatalog } from './deepseek-catalog.mjs';
import { readBounded } from '../native/native-model.mjs';
import { createRouter, readBoundedJson } from './router.mjs';

const execute = promisify(execFile);
const validId = name => typeof name === 'string' && /^[a-z0-9][a-z0-9._:+/-]{0,99}$/i.test(name);
const localServices = [
  ['ollama', 'http://127.0.0.1:11434/v1'],
  ['studio', 'http://127.0.0.1:1234/v1'],
];

async function loggedIn(executable) {
  try {
    await execute(executable, ['login', 'status'], { cwd: tmpdir(), timeout: 2500, maxBuffer: 8192 });
    return true;
  } catch { return false; }
}

// Use only the visible text models that support the classifier's low effort.
// Nothing else from the account-specific catalog goes to the browser.
async function codexModels(directory) {
  const raw = await readBounded(join(directory, 'models_cache.json'), 8 * 1024 * 1024);
  const models = JSON.parse(raw).models;
  return models.filter(m => m?.visibility === 'list' && validId(m.slug) &&
    m.supported_in_api !== false && m.supported_reasoning_levels?.some(e => e?.effort === 'low'))
    .slice(0, 48).map(m => m.slug);
}

async function localModels(base, fetchImpl) {
  const signal = AbortSignal.timeout(700);
  const result = await fetchImpl(base + '/models', { redirect: 'error', signal });
  if (!result.ok) { await result.body?.cancel(); return []; }
  const data = await readBoundedJson(result, signal);
  return data.data.map(m => m?.id).filter(id => validId(id) && !/embed|rerank/i.test(id)).slice(0, 24);
}

async function userConfig(env, home) {
  // Never load a project's .env or execute a shell. Treat each endpoint and
  // its credentials as one unit so a key cannot leak across services.
  const file = join(env.XDG_CONFIG_HOME || join(home, '.config'), 'supera', '.env');
  const content = await readBounded(file, 64 * 1024);
  const values = content ? parseEnv(content) : {};
  return {
    DEEPSEEK_API_KEY: values.DEEPSEEK_API_KEY,
    SUPERA_ROUTE_BASE_URL: values.SUPERA_ROUTE_BASE_URL,
    SUPERA_ROUTE_MODEL: values.SUPERA_ROUTE_MODEL,
    SUPERA_ROUTE_API_KEY: values.SUPERA_ROUTE_API_KEY,
  };
}

export function createRouteProfiles({ environment: env, findExecutable, home = homedir(), login = loggedIn, fetchImpl = fetch }) {
  const primary = env.SUPERA_ROUTE_PROVIDER || 'http';
  const gateway = createMagpieGateway({ ...env, HOME: home }, fetchImpl, refresh);
  const flash = gateway.select();
  const router = createRouter({ environment: env, gateway: flash });
  const alternatives = new Map();
  const enabled = new Set((env.SUPERA_ROUTE_ALTERNATES ?? 'dsh,codex,deepseek,http,magpie').split(',').map(s => s.trim()));
  const restrict = env.SUPERA_ROUTE_ALTERNATES !== undefined;
  const allow = source => source === primary || enabled.has(source);
  const discoverLocal = !restrict || enabled.has('http');
  let snapshot;
  let request;

  async function discover() {
    const codex = allow('codex') && await findExecutable(env.SUPERA_CODEX || 'codex');
    const dsh = allow('dsh') && (await findExecutable(env.SUPERA_DSH || 'dsh') ||
      (!env.SUPERA_DSH && process.platform === 'darwin' &&
        await findExecutable('/Applications/DeepSeek Harness.app/Contents/Resources/runtime/cli/bin/dsh')));
    const [signedIn, catalog, account, config, local, names, magpie] = await Promise.all([
      codex && login(codex),
      codex && codexModels(env.CODEX_HOME || join(home, '.codex')).catch(() => []),
      dsh && lstat(join(env.DSH_HOME || join(home, '.dsh'), '.credentials.yaml'))
        .then(stat => stat.isFile() && stat.size > 0).catch(() => false),
      userConfig(env, home).catch(() => ({})),
      discoverLocal ? Promise.all(localServices.map(([, base]) => localModels(base, fetchImpl).catch(() => []))) : [],
      dsh ? deepseekCatalog(dsh).catch(() => ({})) : {},
      allow('magpie') && gateway.discover(),
    ]);
    const next = new Map();
    const add = (id, environment, model) => {
      const entry = createRouter({ environment, gateway: id === 'magpie' ? flash : model && gateway.select(model) });
      if (!entry.configured || id === primary || (restrict && !enabled.has(environment.SUPERA_ROUTE_PROVIDER))) return;
      next.set(id, entry);
    };
    for (const model of magpie || []) {
      // Keep a previously pinned date addressable separately from the default.
      if (model === flash.model) add('magpie', { SUPERA_ROUTE_PROVIDER: 'magpie' });
      if (model !== MAGPIE_MODEL) add('magpie:' + model, { SUPERA_ROUTE_PROVIDER: 'magpie' }, model);
    }
    if (dsh && account) {
      const base = { SUPERA_ROUTE_PROVIDER: 'dsh', SUPERA_DSH: dsh };
      if (primary === 'dsh' && router.model !== 'deepseek-flash') add('dsh:deepseek-flash', base);
      else add('dsh', base);
      if (names['deepseek-v4-pro'] && !(primary === 'dsh' && router.model === 'deepseek-v4-pro')) {
        add('dsh:deepseek-v4-pro', { ...base, SUPERA_ROUTE_MODEL: 'deepseek-v4-pro' });
      }
    }
    if (signedIn) {
      const base = { SUPERA_ROUTE_PROVIDER: 'codex', SUPERA_CODEX: codex };
      const usual = primary === 'codex' ? router.model : createRouter({ environment: base }).model;
      for (const model of new Set(catalog.length ? catalog : [usual])) {
        add(model === usual ? 'codex' : 'codex:' + model, { ...base, SUPERA_ROUTE_MODEL: model });
      }
    }
    if (allow('deepseek')) {
      add(primary === 'deepseek' && !router.configured ? 'deepseek:api' : 'deepseek',
        { SUPERA_ROUTE_PROVIDER: 'deepseek', DEEPSEEK_API_KEY: env.DEEPSEEK_API_KEY || config.DEEPSEEK_API_KEY });
    }
    if (allow('http')) {
      if (env.SUPERA_ROUTE_BASE_URL) add('http', { ...env, SUPERA_ROUTE_PROVIDER: 'http' });
      else if (config.SUPERA_ROUTE_BASE_URL && validId(config.SUPERA_ROUTE_MODEL)) {
        add('http:custom', { ...config, SUPERA_ROUTE_PROVIDER: 'http' });
      }
      for (const [i, models] of local.entries()) {
        const [name, url] = localServices[i];
        for (const model of models) {
          if (env.SUPERA_ROUTE_BASE_URL === url && env.SUPERA_ROUTE_MODEL === model) continue;
          add(name + ':' + model, { SUPERA_ROUTE_PROVIDER: 'http', SUPERA_ROUTE_BASE_URL: url, SUPERA_ROUTE_MODEL: model });
        }
      }
    }
    const configured = Boolean(router.configured && (primary !== 'codex' || signedIn) && (primary !== 'dsh' || account));
    const needsLogin = [];
    if (codex && !signedIn) needsLogin.push('Codex');
    if (dsh && !account) needsLogin.push('DeepSeek');
    alternatives.clear();
    for (const [id, entry] of next) alternatives.set(id, entry);
    function profile(provider, { model }) {
      const type = provider.split(':')[0];
      const displayName = type === 'magpie' ? gateway.details(model)?.displayName : type === 'dsh' && names[model];
      return { provider, model, ...(displayName && { displayName }) };
    }
    snapshot = {
      detectedAt: Date.now(), configured, ...profile(primary, router), needsLogin, codexCatalog: Boolean(signedIn && catalog.length),
      ...(router.canGenerateTitle && { backgroundCategoryModel: router.model }),
      alternatives: [...next].map(([provider, entry]) => profile(provider, entry)),
    };
    return snapshot;
  }

  function refresh() {
    request ??= discover().finally(() => { request = null; });
    return request;
  }
  return { router, alternatives, current: () => snapshot, refresh,
    // A session can report a model that is missing from the native picker.
    displayName: id => gateway.details(id)?.displayName };
}
