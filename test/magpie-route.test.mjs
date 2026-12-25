import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRouteProfiles } from '../src/routing/route-profiles.mjs';
import { createRouteControl } from '../src/routing/route-control.mjs';
import { retrieveRecent } from '../src/routing/recent-routes.mjs';

const id = 'traex/deepseek-v4.1-flash';
const model = { id };
const endpoint = 'http://127.0.0.1:3426/v1/';
const answer = { action: 'continue', sessionId: 'a', match: 'topic', evidence: '日落摄影' };

function stream(result = answer, stop = 'end_turn', done = true) {
  const text = JSON.stringify(result);
  const events = [
    { type: 'content_block_delta', delta: { type: 'thinking_delta', thinking: 'ignored' } },
    { type: 'content_block_start', content_block: { type: 'text', text: '' } },
    ...[text.slice(0, 6), text.slice(6)].map(text => ({ type: 'content_block_delta', delta: { type: 'text_delta', text } })),
    { type: 'message_delta', delta: { stop_reason: stop } },
    ...(done ? [{ type: 'message_stop' }] : []),
  ];
  const buffer = Buffer.from(events.map(e => 'event: ' + e.type + '\ndata: ' + JSON.stringify(e) + '\n\n').join(''));
  return new Response(new ReadableStream({ start(controller) {
    for (let i = 0; i < buffer.length; i += 11) controller.enqueue(buffer.subarray(i, i + 11));
    controller.close();
  } }), { headers: { 'content-type': 'text/event-stream' } });
}

async function setup(t, env = {}) {
  const home = await mkdtemp(join(tmpdir(), 'supera-magpie-route-'));
  t.after(() => rm(home, { recursive: true, force: true }));
  const directory = join(home, '.config', 'magpie');
  await mkdir(directory, { recursive: true });
  const gateway = addr => writeFile(join(directory, 'gateway.json'), JSON.stringify({
    addr, pid: process.pid, serves: 'app', version: '1',
  }));
  await gateway('127.0.0.1:3426');
  const logs = [], service = { models: [model], check: () => stream({ followup: false }), respond: () => stream() };
  const profiles = createRouteProfiles({
    home, environment: {
      SUPERA_ROUTE_PROVIDER: 'magpie', SUPERA_ROUTE_ALTERNATES: '',
      DEEPSEEK_API_KEY: 'fixture-key', SUPERA_ROUTE_API_KEY: 'fixture-key',
      SUPERA_ROUTE_BASE_URL: 'https://private.invalid', SUPERA_ROUTE_MODEL: 'unrelated', ...env,
    },
    findExecutable: () => null,
    async fetchImpl(url, opts) {
      logs.push({ url, opts });
      if (url === endpoint + 'models') return Response.json({ data: service.models });
      const data = JSON.parse(JSON.parse(opts.body).messages[0].content[0].text);
      return data.current ? service.check() : service.respond();
    },
  });
  const list = [
    { id: 'a', title: '日落摄影', category: '旅行', summary: '西湖日落', recap: 'private', cwd: '/private' },
    { id: 'b', title: '冰拿铁' },
    { id: 'c', title: '其他', summary: 'private' },
  ].map(s => ({ ...s, harness: 'codex', updatedAt: Date.now() }));
  const control = createRouteControl({
    router: profiles.router, alternatives: profiles.alternatives, primaryProvider: env.SUPERA_ROUTE_PROVIDER || 'magpie',
    harnesses: [{ id: 'codex', executable: 'codex' }],
    inventory: async () => ({ sessions: list, retrieve: retrieveRecent, loadRecaps: assert.fail }),
    readProject: assert.fail, deliver: assert.fail, launch: assert.fail,
  });
  const plan = selection => control.plan({ text: '上次日落摄影在哪？', currentSessionId: 'b', inbox: true, ...selection });
  return { gateway, logs, profiles, service, plan };
}

test('Magpie is opt-in and uses the exact gateway model, low effort and validated streaming text only', async t => {
  const { logs, profiles, plan } = await setup(t, { SUPERA_ROUTE_PROVIDER: 'http', SUPERA_ROUTE_ALTERNATES: 'magpie' });
  const snapshot = await profiles.refresh();
  assert.deepEqual(snapshot.alternatives, [{ provider: 'magpie', model: id }]);
  assert.equal(logs.length, 1);
  assert.equal(profiles.alternatives.get('magpie').canGenerateTitle, false);
  const result = await plan({ provider: 'magpie' });
  assert.equal(result.sessionId, 'a');
  assert.equal(result.timing.provider, 'magpie');
  assert.deepEqual(logs.map(call => call.url), [endpoint + 'models', endpoint + 'messages', endpoint + 'messages']);
  const first = JSON.parse(logs[1].opts.body);
  assert.equal(first.model, id);
  assert.deepEqual(JSON.parse(first.messages[0].content[0].text), { text: '上次日落摄影在哪？', current: { title: '冰拿铁' } });
  const { opts } = logs[2];
  assert.equal(opts.redirect, 'error');
  assert.equal(opts.method, 'POST');
  assert.doesNotMatch(JSON.stringify(logs), /fixture-key|private|Authorization|unrelated/);
  const payload = JSON.parse(opts.body);
  assert.equal(payload.model, id);
  assert.deepEqual(payload.output_config, { effort: 'low' });
  assert.equal(payload.stream, true);
  assert.equal(payload.thinking.type, 'adaptive');
  const data = JSON.parse(payload.messages[0].content[0].text);
  assert.deepEqual(data.sessions.map(s => s.id), ['a']);
  assert.equal(data.currentSessionId, null);
  assert.equal(data.project, undefined);
});

test('Magpie cannot silently fall through to direct credentials or retry a failed or truncated stream', async t => {
  const { logs, profiles, plan, service, gateway } = await setup(t);
  assert.equal((await profiles.refresh()).configured, true);
  assert.equal((await plan({ text: '好吧' })).source, 'context');
  assert.equal(logs.length, 1);
  for (const respond of [
    () => new Response('', { status: 429 }), () => stream(answer, 'max_tokens'), () => stream(answer, 'end_turn', false),
    () => stream({ ...answer, sessionId: 'not-listed' }), () => stream({ ...answer, evidence: 'fake' }),
    () => Response.json({ stop_reason: 'end_turn', content: [{ type: 'text', text: 'malformed' }] }),
    () => { throw new Error('private'); },
  ]) {
    const before = logs.length;
    service.check = respond;
    const result = await plan();
    assert.equal(result.mode, 'manual');
    assert.equal(result.action, 'clarify');
    assert.doesNotMatch(JSON.stringify(result), /private/);
    assert.equal(logs.length, before + 1);
    assert.equal(logs.at(-1).url, endpoint + 'messages');
  }
  const count = logs.length;
  service.check = () => stream({ followup: false });
  await gateway('127.0.0.1:3427');
  assert.equal((await plan()).mode, 'manual');
  assert.equal(logs.length, count);
  await gateway('127.0.0.1:3426');
  service.models = [{ id: 'auto/deepseek-v4.1-flash' }];
  assert.equal((await profiles.refresh()).configured, false);
  assert.equal((await plan()).mode, 'manual');
  assert.equal(logs.length, count + 1);
});

test('refresh detects the exact model again, and an explicit allowlist can disable discovery', async t => {
  const { service, profiles, plan } = await setup(t);
  service.models = [];
  assert.equal((await profiles.refresh()).configured, false);
  service.models = [model];
  assert.equal((await profiles.refresh()).configured, true);
  service.respond = () => Response.json({ stop_reason: 'end_turn', content: [
    { type: 'thinking', thinking: 'ignored' }, { type: 'text', text: JSON.stringify({ action: 'create', title: '新任务' }) },
  ] });
  assert.equal((await plan()).action, 'create');
  const other = await setup(t, { SUPERA_ROUTE_PROVIDER: 'codex', SUPERA_ROUTE_ALTERNATES: '' });
  await other.profiles.refresh();
  assert.deepEqual(other.logs, []);
  await assert.rejects(other.plan({ provider: 'magpie' }), { status: 400 });
});

test('different Magpie providers with the same display name are routed by exact ID, including after refresh', async t => {
  const { logs, profiles, service, plan } = await setup(t, { SUPERA_ROUTE_ALTERNATES: 'magpie' });
  const first = { id: 'codex/gpt-test', display_name: 'Sample', reasoning_levels: ['low', 'high'] };
  const second = { id: 'partner/gpt-test', display_name: 'Sample', reasoning: false };
  service.models = [first, second, model, first, { id: 'auto/gpt-test' },
    { id: 'other/group', magpie_label: 'Group · routing group' }, { id: 'partner/embedding' },
    { id: 'partner/paint', modalities: { output: ['image'] } }, { id: 'bad\n/name' }, null];
  const info = await profiles.refresh();
  assert.equal(info.model, id);
  const provider = 'magpie:' + first.id;
  const alternate = 'magpie:' + second.id;
  assert.deepEqual(info.alternatives, [
    { provider, model: first.id, displayName: 'Sample' },
    { provider: alternate, model: second.id, displayName: 'Sample' },
  ]);
  assert.equal((await plan({ provider, text: '好吧' })).source, 'context');
  assert.equal(logs.length, 1);
  for (const [key, item] of [[provider, first], [alternate, second], [undefined, model]]) {
    const result = await plan({ provider: key });
    assert.equal(result.sessionId, 'a');
    assert.equal(result.timing.bm25, true);
    assert.equal(result.timing.model, item.id);
    assert.equal(result.timing.provider, key || 'magpie');
    const body = JSON.parse(logs.at(-1).opts.body);
    assert.equal(JSON.parse(logs.at(-2).opts.body).model, item.id);
    assert.equal(body.model, item.id);
    assert.equal(body.output_config?.effort, item === second ? undefined : 'low');
    assert.equal(Boolean(body.thinking), item !== second);
  }
  service.respond = () => stream({ category: '旅行' });
  assert.equal(await profiles.alternatives.get(alternate).classifyMessage('西湖拍摄', ['旅行']), '旅行');
  assert.equal(JSON.parse(logs.at(-1).opts.body).model, second.id);
  service.respond = () => stream();
  const stale = profiles.alternatives.get(provider);
  service.models = [second];
  const updated = await profiles.refresh();
  assert.equal(updated.configured, false);
  assert.equal(stale.configured, false);
  const previous = logs.length;
  await assert.rejects(plan({ provider }), { status: 400 });
  await assert.rejects(plan({ provider: 'magpie:auto/gpt-test' }), { status: 400 });
  assert.equal((await plan()).mode, 'manual');
  assert.equal(logs.length, previous);
  assert.equal((await plan({ provider: alternate })).sessionId, 'a');
  assert.equal(JSON.parse(logs.at(-1).opts.body).model, second.id);
});

test('the default tracks only a unique dated release of the same Flash model', async t => {
  const { profiles, service, logs, plan } = await setup(t, { SUPERA_ROUTE_ALTERNATES: 'magpie' });
  const dated = { id: id + '-1214', display_name: 'DeepSeek Flash 1214' };
  const other = { id: id + '-20261215' };
  const unrelated = [
    { id: 'other/deepseek-v4.1-flash-1214' }, { id: id + '-0231' }, { id: id + '-1214-preview' },
    { id: id + '-1201', magpie_label: 'routing group' }, { id: id + '-1220', modalities: { input: ['audio'] } },
  ];
  service.models = [...unrelated, dated, dated];
  const info = await profiles.refresh();
  assert.equal(info.configured, true);
  assert.equal(info.model, dated.id);
  assert.equal(info.displayName, dated.display_name);
  assert.equal((await plan()).timing.model, dated.id);
  assert.deepEqual(JSON.parse(logs.at(-1).opts.body).output_config, { effort: 'low' });
  service.models = [other, dated, model];
  assert.equal((await profiles.refresh()).model, id);
  service.models = [dated, other, ...unrelated];
  assert.equal((await profiles.refresh()).configured, false);
  assert.equal((await plan()).mode, 'manual');
  assert.equal((await plan({ provider: 'magpie:' + dated.id })).timing.model, dated.id);
  service.models = unrelated;
  assert.equal((await profiles.refresh()).configured, false);
});

test('a display name keeps its gateway separator', async t => {
  const { profiles, service } = await setup(t, { SUPERA_ROUTE_ALTERNATES: 'magpie' });
  const named = { id: 'ark/endpoint', display_name: 'GLM-5.4 261123 · Ark f95dw', reasoning: false };
  service.models = [model, named];
  await profiles.refresh();
  const entry = profiles.current().alternatives.find(item => item.model === named.id);
  assert.equal(entry.displayName, named.display_name);
  assert.equal(profiles.displayName(named.id), named.display_name);
});

test('a stale default refreshes on 404 and retries only the same classification once', async t => {
  for (const primary of ['http', 'magpie']) {
    const { profiles, service, logs, plan } = await setup(t, { SUPERA_ROUTE_PROVIDER: primary, SUPERA_ROUTE_ALTERNATES: 'magpie' });
    await profiles.refresh();
    service.models = [{ id: id + '-1214' }];
    let attempts = 0;
    service.check = () => ++attempts === 1 ? new Response('', { status: 404 }) : stream({ followup: true });
    const result = await plan(primary === 'http' ? { provider: 'magpie' } : {});
    assert.equal(result.sessionId, 'b');
    assert.equal(result.timing.model, id + '-1214');
    assert.equal(result.source, 'continuity');
    assert.deepEqual(logs.map(l => l.url.slice(endpoint.length)), ['models', 'messages', 'models', 'messages']);
    const [before, after] = [logs[1], logs[3]].map(l => JSON.parse(l.opts.body));
    assert.deepEqual(after, { ...before, model: id + '-1214' });
    const current = profiles.current();
    assert.equal((primary === 'http' ? current.alternatives.find(a => a.provider === 'magpie') : current).model, after.model);
  }
});

test('a consented context check cannot retry against a replacement default model', async t => {
  const { profiles, service, logs, plan } = await setup(t);
  await profiles.refresh();
  service.models = [{ id: id + '-1214' }];
  service.check = () => new Response('', { status: 404 });
  const result = await plan({ replyContext: { provider: 'magpie', model: id } });
  assert.equal(result.mode, 'manual');
  assert.deepEqual(logs.map(l => l.url.slice(endpoint.length)), ['models', 'messages']);
});

test('404 cannot silently change a pinned model, repeat the old request or loop', async t => {
  const { profiles, service, logs, plan } = await setup(t, { SUPERA_ROUTE_ALTERNATES: 'magpie' });
  const dated = { id: id + '-1214' };
  service.models = [dated];
  await profiles.refresh();
  service.check = () => new Response('', { status: 404 });
  const pinned = await plan({ provider: 'magpie:' + dated.id });
  assert.equal(pinned.mode, 'manual');
  assert.match(pinned.reason, /Magpie/);
  assert.equal(logs.length, 2);
  assert.equal((await plan()).mode, 'manual');
  assert.equal(logs.length, 4);
  service.models = [{ id: id + '-1215' }];
  assert.equal((await plan()).mode, 'manual');
  assert.equal(logs.length, 7);
  await assert.rejects(plan({ provider: 'magpie:' + dated.id }), { status: 400 });
});
