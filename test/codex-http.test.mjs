import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { coreEnvironment, createSuperA } from '../server.mjs';
import { HerdrClient } from '../src/native/herdr.mjs';
import { checkCodexHttp, httpServerArgs, verifyHttpConfig } from '../src/native/codex-http.mjs';

const native = {
  model_provider: null, model_providers: {}, openai_base_url: null,
  chatgpt_base_url: 'https://chatgpt.com/backend-api/',
};
const user = { name: { type: 'user' }, config: {} };
const unmanaged = { requirements: null };
const managedHooks = {
  hooks: { PreToolUse: [] }, featureRequirements: { hooks: true },
  allowedLoginMethods: ['api', 'chatgpt'], allowLocal: true, network: null,
};
const snapshot = { config: native, layers: [user] };

test('HTTP mode accepts managed hooks with only default login and local access', async () => {
  for (const requirements of [
    managedHooks, { hooks: {} }, { featureRequirements: { hooks: true } },
    { hooks: managedHooks.hooks, allowedLoginMethods: ['chatgpt', 'api'] },
    { featureRequirements: { hooks: true, other: null }, hooks: null, allowLocal: null, allowedLoginMethods: null, other: null },
  ]) await verifyHttpConfig(snapshot, { requirements });
});

test('managed hooks cannot override restrictions or unknown policy fields', async () => {
  for (const policy of [
    { allowLocal: false }, { allowedLoginMethods: ['api'] }, { allowedLoginMethods: ['chatgpt', 'chatgpt'] },
    { allowedLoginMethods: ['api', 'chatgpt', 'other'] }, { network: {} }, { unknown: false },
    { featureRequirements: { hooks: false } }, { featureRequirements: { hooks: true, other: false } },
  ]) await assert.rejects(verifyHttpConfig(snapshot, { requirements: { ...managedHooks, ...policy } }), { status: 409 });
});

test('HTTP mode rejects missing, empty and malformed managed requirements', async () => {
  for (const requirements of [
    undefined, false, 'hooks', [], {}, { hooks: null, network: null },
    { allowLocal: true, allowedLoginMethods: ['api', 'chatgpt'] },
    { hooks: [] }, { hooks: true }, { hooks: 'enabled', featureRequirements: { hooks: true } },
    { featureRequirements: {} }, { featureRequirements: [] }, { featureRequirements: { hooks: 1 } },
    { hooks: {}, allowLocal: 1 }, { hooks: {}, allowedLoginMethods: 'api,chatgpt' },
  ]) await assert.rejects(verifyHttpConfig(snapshot, { requirements }), { status: 409 });
});

test('HTTP mode requires a verifiable default provider and unrestricted config layers', async () => {
  const check = (config, layers = [user], requirements = unmanaged) =>
    verifyHttpConfig({ config: { ...native, ...config }, layers }, requirements);
  await check({});
  await check({ model_provider: 'openai' });
  for (const config of [
    { model_provider: 'other' }, { model_providers: { hidden: {} } }, { openai_base_url: 'http://localhost/' },
    { chatgpt_base_url: 'https://example.invalid/' }, { profile: 'work' }, { features: { network_proxy: true } },
    { forced_login_method: 'chatgpt' }, { forced_chatgpt_workspace_id: 'private' },
  ]) await assert.rejects(check(config), { status: 409 });
  for (const layer of [
    { name: { type: 'mdm' }, config: {} },
    { name: { type: 'system' }, config: { model: 'managed' } },
    { name: { type: 'project' }, config: { model_provider: 'third-party' } },
    { name: { type: 'user' }, config: { profiles: { work: {} } } },
    { name: { type: 'user' }, config: { permissions: { work: { network: { proxy_url: 'private' } } } } },
  ]) await assert.rejects(check({}, [user, layer]), { status: 409 });
  await assert.rejects(check({}, []), { status: 409 });
  await assert.rejects(check({}, [user], { requirements: {} }), { status: 409 });
  await assert.rejects(check({}, [user], {}), { status: 409 });
  for (const name of ['OPENAI_BASE_URL', 'OPENAI_API_BASE', 'OPENAI_PROJECT', 'CODEX_MODEL_PROVIDER',
    'CHATGPT_BASE_URL', 'https_proxy', 'HTTP_PROXY', 'ALL_PROXY']) {
    assert.throws(() => httpServerArgs({ [name]: 'private' }), { status: 409 });
  }
});

test('only the local OpenAI transport changes and the resulting provider is checked before the TUI runs', async () => {
  const args = httpServerArgs({});
  assert.equal(args[1], 'model_provider="supera_openai_http"');
  assert.match(args[3], /name="OpenAI".*requires_openai_auth=true.*supports_websockets=false/);
  assert.doesNotMatch(args.join(' '), /url|key|token|approval|sandbox/);
  const provider = { name: 'OpenAI', wire_api: 'responses', requires_openai_auth: true,
    supports_websockets: false, supports_standalone_web_search: true };
  const overrides = { model_provider: 'supera_openai_http', model_providers: { supera_openai_http: provider } };
  const layers = [user, { name: { type: 'sessionFlags' }, config: overrides }];
  const config = { ...native, ...structuredClone(overrides) };
  const check = (requirements = managedHooks) => verifyHttpConfig({ config, layers }, { requirements }, true);
  await check(null);
  await check();
  overrides.approvals_reviewer = 'auto_review';
  await assert.rejects(check(), { status: 409 });
  await verifyHttpConfig({ config, layers }, { requirements: managedHooks }, true, true);
  const selection = { service_tier: 'priority', model_reasoning_effort: 'high' };
  Object.assign(overrides, selection);
  await assert.rejects(verifyHttpConfig({ config, layers }, unmanaged, true, true), { status: 409 });
  await verifyHttpConfig({ config, layers }, unmanaged, true, true, selection);
  delete overrides.service_tier;
  delete overrides.model_reasoning_effort;
  overrides.approvals_reviewer = 'user';
  await assert.rejects(verifyHttpConfig({ config, layers }, unmanaged, true, true), { status: 409 });
  delete overrides.approvals_reviewer;
  await assert.rejects(check({ ...managedHooks, network: {} }), { status: 409 });
  config.forced_login_method = 'api';
  await assert.rejects(check(), { status: 409 });
  delete config.forced_login_method;
  config.model_providers.supera_openai_http.base_url = 'https://example.invalid';
  await assert.rejects(check(), { status: 409 });
  delete config.model_providers.supera_openai_http.base_url;
  layers.push({ name: { type: 'project' }, config: { model_provider: 'other' } });
  await assert.rejects(check(), { status: 409 });
});

test('workspace opt-in accepts managed hooks and rechecks each new Codex launch', async t => {
  const home = await mkdtemp(join(tmpdir(), 'supera-http-'));
  const saved = process.env;
  process.env = {
    HOME: home, PATH: home, SUPERA_HC: process.execPath, SHELL: '/bin/sh',
    SUPERA_ROUTE_PROVIDER: 'http', SUPERA_ROUTE_ALTERNATES: '',
  };
  let app;
  const env = await coreEnvironment(home);
  t.after(async () => {
    process.env = saved;
    await app?.close();
    await rm(env.XDG_RUNTIME_DIR, { recursive: true, force: true });
    await rm(home, { recursive: true, force: true });
  });
  const codex = join(home, 'codex');
  const project = join(home, 'project');
  await mkdir(project);
  const restricted = join(home, 'restricted');
  await mkdir(restricted);
  const fixture = [
    '#!' + process.execPath,
    'if (process.argv.includes("--help")) { console.log("unix://PATH"); process.exit(0); }',
    'if (!process.argv.includes("--stdio")) process.exit(1);',
    'const config=' + JSON.stringify(native) + ';',
    'if (process.cwd().endsWith("/project")) config.model_provider="private-provider";',
    'const requirements=' + JSON.stringify(managedHooks) + ';',
    'if (process.cwd().endsWith("/restricted")) requirements.allowLocal=false;',
    'const reply={initialize:{}, "config/read":{config,layers:[' + JSON.stringify(user) + ']}, "configRequirements/read":{requirements}};',
    'require("node:readline").createInterface({input:process.stdin}).on("line",line=>{',
    'const {method,id}=JSON.parse(line); if(method==="initialized")return;',
    'if(!reply[method])process.exit(1);console.log(JSON.stringify({id,result:reply[method]}));});',
  ].join('\n');
  await writeFile(codex, fixture, { mode: 0o700 });
  await t.test('stdio preflight reads managed requirements for the requested directory', async () => {
    await checkCodexHttp(codex, home);
    await assert.rejects(checkCodexHttp(codex, restricted), { status: 409 });
  });
  const launches = [];
  t.mock.method(HerdrClient.prototype, 'connect', async () => {});
  t.mock.method(HerdrClient.prototype, 'request', async (method, params) => {
    if (method === 'terminal.list') return { terminals: [] };
    assert.equal(method, 'terminal.run');
    launches.push(params.argv);
    return { ...params, address: 't' + launches.length, state: 'live' };
  });
  app = await createSuperA({ home, port: 0, defaultCwd: home });
  async function call(path, method, body, local = false) {
    const res = await fetch(app.url + '/api/' + path, {
      method, headers: { Origin: app.url, 'Content-Type': 'application/json', ...(local && { 'X-SuperA-Local': '1' }) },
      body: JSON.stringify(body),
    });
    return { status: res.status, ...await res.json() };
  }
  const toggle = enabled => call('settings/extensions/codex-http', 'PATCH', { enabled });
  const launch = (harness, cwd = home) => call('sessions', 'POST', { harness, cwd });
  assert.equal((await call('sessions', 'GET')).extensions['codex-http'], false);
  assert.equal((await call('sessions', 'GET')).extensions['codex-auto-review'], true);
  assert.equal((await launch('codex')).status, 201);
  const review = (enabled, local = true) => call('settings/extensions/codex-auto-review', 'PATCH', { enabled }, local);
  assert.equal((await review(false, false)).status, 403);
  assert.equal((await review(false))['codex-auto-review'], false);
  assert.equal((await review(true))['codex-auto-review'], true);
  process.env.HTTPS_PROXY = 'http://private.invalid/';
  assert.equal((await toggle(true)).status, 409);
  delete process.env.HTTPS_PROXY;
  assert.equal((await toggle(true))['codex-http'], true);
  assert.equal((await launch('shell')).status, 201);
  assert.equal((await launch('codex')).status, 201);
  assert.equal((await launch('codex', restricted)).status, 409);
  const denied = await launch('codex', project);
  assert.equal(denied.status, 409);
  assert.doesNotMatch(denied.error, /private-provider/);
  assert.equal((await toggle(false))['codex-http'], false);
  assert.equal((await launch('codex', project)).status, 201);
  assert.deepEqual(launches.map(args => args.includes('--openai-http')), [false, false, true, false]);
  assert.deepEqual(launches.map(args => args.includes('--auto-review')), [true, false, true, true]);
  assert.equal((await review(false))['codex-auto-review'], false);
  assert.equal((await launch('codex')).status, 201);
  assert.equal(launches.at(-1).includes('--auto-review'), false);
  await writeFile(codex, '#!/bin/sh\necho private-invalid-json\n');
  await assert.rejects(checkCodexHttp(codex, home), err => err.status === 409 && !err.message.includes('private'));
  await assert.rejects(checkCodexHttp(join(home, 'missing'), home), { status: 409 });
});
