import { spawn } from 'node:child_process';
import { lstat } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';

// The built-in "openai" ID ignores supports_websockets=false. Give only
// this app server an OpenAI alias. Codex selects its endpoint and credentials.
const id = 'supera_openai_http';
const provider = {
  name: 'OpenAI', wire_api: 'responses', requires_openai_auth: true,
  supports_websockets: false, supports_standalone_web_search: true,
};
const toml = Object.entries(provider).map(([k, v]) => k + '=' + JSON.stringify(v)).join(',');
const unavailable = '无法确认 Codex 的默认连接配置，请关闭 HTTP 兼容模式后重试。';
const customized = '检测到自定义 Codex 服务或配置，HTTP 兼容模式仅支持默认 OpenAI 连接。';
const managed = 'Codex 使用受管配置，无法启用 HTTP 兼容模式。';
const proxy = '检测到代理或自定义服务地址，无法启用 Codex HTTP 兼容模式。';

class CompatibilityError extends Error {
  status = 409;
}

function reject(message = unavailable) { throw new CompatibilityError(message); }
const empty = object => isDeepStrictEqual(object, {});
const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const nonNull = object => Object.fromEntries(Object.entries(object).filter(([, v]) => v !== null));

function verifyRequirements(policy) {
  if (policy === null) return;
  if (!isObject(policy)) reject(managed);
  let hasHooks = false;
  for (const [key, value] of Object.entries(policy)) {
    if (value === null) continue;
    if (key === 'allowLocal' && value === true) continue;
    if (key === 'allowedLoginMethods' && Array.isArray(value) && value.length === 2 &&
        value.includes('api') && value.includes('chatgpt')) continue;
    if (key === 'hooks' && isObject(value)) hasHooks = true;
    else if (key === 'featureRequirements' && isObject(value) &&
             isDeepStrictEqual(nonNull(value), { hooks: true })) hasHooks = true;
    else reject(managed);
  }
  if (!hasHooks) reject(managed);
}

export function httpServerArgs(env = process.env) {
  for (const [key, value] of Object.entries(env)) {
    if (!value) continue;
    if (/^(?:https?|all)_proxy$/i.test(key) ||
        /^(?:openai|codex|chatgpt)_(?:.*(?:url|endpoint|proxy|provider|api_base)|(?:organization|org|project)(?:_id)?)$/i.test(key)) reject(proxy);
  }
  return ['-c', 'model_provider="' + id + '"', '-c', 'model_providers.' + id + '={' + toml + '}'];
}

export async function verifyHttpConfig({ config, layers }, requirements, applied = false) {
  if (!config || !Array.isArray(layers) || !layers.some(l => l.name?.type === 'user')) reject();
  verifyRequirements(requirements?.requirements);
  if (config.forced_login_method || config.forced_chatgpt_workspace_id) reject(managed);
  if (config.openai_base_url !== null || config.chatgpt_base_url !== 'https://chatgpt.com/backend-api/' ||
      config.profile || config.cloud || config.features?.network_proxy || config.model_catalog_json ||
      config.experimental_thread_store_endpoint) reject(customized);

  let overrides = 0;
  for (const { name, config: raw, disabledReason } of layers) {
    if (!raw || !name) reject();
    if (name.type === 'sessionFlags' && applied) {
      if (!isDeepStrictEqual(raw, { model_provider: id, model_providers: { [id]: provider } })) reject(customized);
      overrides++;
      continue;
    }
    if (name.type === 'system' && empty(raw)) continue;
    if (name.type === 'project') {
      // A disabled project layer can take effect when the user grants trust.
      if (disabledReason) {
        if (!isAbsolute(name.dotCodexFolder || '')) reject();
        const file = join(name.dotCodexFolder, 'config.toml');
        if (await lstat(file).then(() => true, e => e.code !== 'ENOENT')) reject(customized);
      }
    } else if (name.type !== 'user') reject(managed);
    if (Object.values(raw.permissions || {}).some(p => p?.network?.proxy_url)) reject(proxy);
    if (name.profile || raw.profile || raw.profiles || raw.model_providers ||
        (raw.model_provider != null && raw.model_provider !== 'openai') ||
        raw.openai_base_url || raw.chatgpt_base_url || raw.features?.network_proxy) reject(customized);
  }
  if (applied) {
    const entry = config.model_providers?.[id];
    if (overrides !== 1 || config.model_provider !== id || !entry || Object.keys(config.model_providers).length !== 1 ||
        !isDeepStrictEqual(nonNull(entry), provider)) reject(customized);
  } else if (!empty(config.model_providers) || ![null, 'openai'].includes(config.model_provider)) reject(customized);
}

// Use the native parser in the requested project, including managed layers.
// No thread, prompt, auth file, diagnostic output or cached configuration.
export async function checkCodexHttp(executable, cwd, env = process.env) {
  if (!executable) reject('当前 Codex 版本不支持 HTTP 兼容模式。');
  httpServerArgs(env);
  const child = spawn(executable, ['app-server', '--strict-config', '--stdio'], {
    cwd, env, stdio: ['pipe', 'pipe', 'ignore'], shell: false,
  });
  // A CLI launcher may delegate to a subprocess that keeps stdout open.
  const stopReading = () => child.stdout.destroy(new CompatibilityError(unavailable));
  const timer = setTimeout(stopReading, 4500);
  child.on('error', stopReading);
  child.stdin.on('error', stopReading);
  const send = message => child.stdin.write(JSON.stringify(message) + '\n');
  try {
    send({ id: 1, method: 'initialize', params: { clientInfo: { name: 'supera', version: '0.1.0' } } });
    let buffer = '', remaining = 2 * 1024 * 1024;
    let snapshot, requirements;
    child.stdout.setEncoding('utf8');
    for await (const chunk of child.stdout) {
      remaining -= chunk.length;
      if (remaining < 0) reject();
      buffer += chunk;
      const lines = buffer.split('\n');
      buffer = lines.pop();
      for (const line of lines) {
        const { id, result, error } = JSON.parse(line);
        if (error) reject();
        if (id === 1 && result) {
          send({ method: 'initialized' });
          send({ id: 2, method: 'config/read', params: { includeLayers: true, cwd } });
          send({ id: 3, method: 'configRequirements/read', params: {} });
        } else if (id === 2) snapshot = result;
        else if (id === 3) requirements = result;
        if (snapshot && requirements) return await verifyHttpConfig(snapshot, requirements);
      }
    }
    reject();
  } catch (error) {
    if (error instanceof CompatibilityError) throw error;
    reject();
  } finally {
    clearTimeout(timer);
    child.stdin.end();
    child.kill();
    const force = setTimeout(() => child.kill('SIGKILL'), 1000).unref();
    child.once('close', () => clearTimeout(force));
  }
}
