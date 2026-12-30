import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { chmod, mkdir, mkdtemp, open, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { agyAdapter, describeRoute, gatewayRejected, launchArgs, needsGateway, pickerRoute, quotaNotice, resumeModel, routeKey } from '../src/native/agy-routing.mjs';
import { agyCatalog, parseAgyModels } from '../src/native/antigravity.mjs';
import { coreEnvironment, createSuperA } from '../server.mjs';
import { HerdrClient } from '../src/native/herdr.mjs';
import { interrupted, projectResumes } from '../src/sessions/resume.mjs';
import { modelSource } from '../public/controls.mjs';

const fast = { id: 'remote/test-fast', label: 'Neon Fast', gateway: 'Example Gateway' };
const native = { id: 'neon-high', label: 'Gemini Neon (High)' };
const frame = (model, prompt = '>', prefix = '') => ({
  how: 'screen', complete: true,
  text: [prefix, '─'.repeat(120), prompt, '─'.repeat(120), '? for shortcuts     ' + model].join('\n'),
});

test('user adapter requires an executable owned file and respects explicit selection', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'agy-adapter-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  await mkdir(join(dir, '.local/bin'), { recursive: true });
  const path = join(dir, '.local/bin/supera-agy');
  assert.equal(await agyAdapter(dir), 'agy');
  await symlink('/bin/sh', path);
  assert.equal(await agyAdapter(dir), 'agy');
  await rm(path);
  await writeFile(path, '', { mode: 0o700 });
  assert.equal(await agyAdapter(dir, 'override'), 'override');
  if (process.platform !== 'win32') assert.equal(await agyAdapter(dir), path);
  await chmod(path, 0o722);
  assert.equal(await agyAdapter(dir), 'agy');
});

test('gateway launch uses a stable ID and the picker shows its channel', () => {
  assert.deepEqual(launchArgs(fast), ['--model', fast.id]);
  assert.deepEqual(launchArgs(native), ['--model', native.label]);
  assert.deepEqual(describeRoute({ model: fast.id }, [fast]), { id: fast.id, label: fast.label, channel: fast.gateway });
  assert.equal(describeRoute({ model: native.id }, [native]), undefined);
  assert.equal(modelSource({ harness: 'antigravity' }, fast).gateway, fast.gateway);
  assert.equal(needsGateway({ labels: {}, foreground: { argv: ['agy', '--settings', 'config'] } }, fast), true);
  assert.equal(needsGateway({ labels: {}, foreground: { argv: ['agy'] } }, fast), true);
  assert.equal(needsGateway({ labels: {}, foreground: { argv: ['agy', '--model', fast.id] } }, fast, [fast]), false);
  assert.equal(needsGateway({ labels: { 'supera.agyGateway': 'Other' } }, fast, [fast]), true);
  assert.equal(needsGateway({ labels: {} }, native), false);
  assert.equal(resumeModel({ labels: { 'supera.harness': 'claude', [routeKey]: fast.id } }), undefined);
});

test('only a validated adapter field identifies a gateway and survives the private preview', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'agy-models-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const cacheFile = join(dir, 'models.json');
  const stdout = [fast.id + '\t' + fast.label + '\tgateway=' + fast.gateway,
    'native/slash\tA native name', 'a\tName\tgarbage', 'b\tName\tgateway=bad/label',
    'c\tName\tgateway=good\tbad', 'd\tName\tgateway='].join('\n');
  const models = [fast, { id: 'native/slash', label: 'A native name' }];
  assert.deepEqual(parseAgyModels(stdout), models);
  assert.equal(describeRoute({ model: 'native/slash' }, models), undefined);
  const load = agyCatalog('adapter', dir, { cacheFile, run: async (_, args, { env }) => {
    assert.equal(env.SUPERA_AGY_CATALOG_VERSION, '2');
    return { stdout };
  } });
  assert.deepEqual(await load(), { models });
  const offline = agyCatalog('adapter', dir, { cacheFile, run: async () => { throw Error(); } });
  assert.deepEqual(await offline({ cachedOnly: true }), { models });
  assert.deepEqual(await offline(), { models: [], issue: 'unavailable' });
});

test('quota detection only recognizes terminal diagnostics and suppresses resolved history', () => {
  const msg = '⚠ Individual quota reached. Please upgrade. Resets in 1h20m17s.\nError ID: test';
  assert.deepEqual(quotaNotice(frame(fast.id, '>', msg)), { reset: '1h20m17s' });
  assert.equal(quotaNotice(frame(fast.id, '>', msg + '\n> again\nDone')), undefined);
  assert.equal(quotaNotice(frame(fast.id, '> Individual quota reached.')), undefined);
  assert.equal(quotaNotice({ ...frame(fast.id, '>', msg), complete: false }), undefined);
  assert.deepEqual(quotaNotice({ how: 'screen', complete: true, text: msg + '\n───\nSwitch Model\nSearch: remote' }),
    { reset: '1h20m17s' });
});

test('a gateway authentication failure is distinct from a subscription quota warning', () => {
  const msg = 'Error: the API key sent is not an enabled Example gateway key: disabled, removed or\n' +
    'mistyped, Status: , Details: []\nError ID: fixture-1';
  assert.ok(gatewayRejected(frame(fast.id, '>', msg)));
  assert.equal(quotaNotice(frame(fast.id, '>', msg)), undefined);
  assert.equal(gatewayRejected(frame(fast.id, '>', msg + '\n> retry\nDone')), false);
});

test('native picker only exposes an unambiguous current route', () => {
  const picker = { how: 'screen', complete: true,
    text: 'Switch Model\nSearch: remote\n> remote/other\n  ' + fast.id + ' (current · 512K)' };
  assert.deepEqual(pickerRoute(picker), { model: fast.id, picker: true });
  assert.equal(pickerRoute({ ...picker, text: picker.text.replace('current', 'available') }), undefined);
  assert.equal(pickerRoute({ ...picker, text: picker.text + '\nelsewhere/duplicate (current)' }), undefined);
});

test('local gateway reload verifies a real fixture history, protects drafts and resumes exactly once',
  { skip: process.platform === 'win32' }, async t => {
    const home = await realpath(await mkdtemp(join(tmpdir(), 'agy-routing-')));
    const saved = process.env;
    const exe = join(home, 'agy');
    process.env = { HOME: home, PATH: home, SUPERA_AGY: exe, SUPERA_HC: process.execPath, XDG_CONFIG_HOME: home };
    const env = await coreEnvironment(home);
    const files = [];
    let app;
    t.after(async () => {
      process.env = saved;
      await app?.close();
      for (const file of files) await file.close();
      await rm(env.XDG_RUNTIME_DIR, { recursive: true, force: true });
      await rm(home, { recursive: true, force: true });
    });
    await writeFile(exe, '#!/bin/sh\nprintf "neon-high\\tGemini Neon (High)\\n' + fast.id + '\\t' + fast.label + '\\tgateway=' + fast.gateway + '\\n"\n', { mode: 0o700 });
    const root = join(home, '.gemini/antigravity-cli');
    const id = randomUUID();
    const logs = join(root, 'brain', id, '.system_generated/logs');
    for (const dir of [logs, join(root, 'presence'), join(root, 'conversations')]) await mkdir(dir, { recursive: true });
    for (const file of ['presence/' + id + '.lock', 'conversations/' + id + '.db']) {
      const fd = await open(join(root, file), 'w+');
      files.push(fd);
      await fd.writeFile('test');
    }
    await writeFile(join(logs, 'transcript.jsonl'), JSON.stringify({ step_index: 0, source: 'USER_EXPLICIT',
      type: 'USER_INPUT', created_at: new Date().toISOString(), content: '<USER_REQUEST>fixture</USER_REQUEST>' }) + '\n');
    const base = { state: 'live', pid: process.pid, cols: 120, rows: 30, turn: 0,
      foreground: { pid: process.pid, name: 'agy', argv: ['agy'], cwd: home },
      status: { app: 'antigravity', state: 'idle' } };
    const old = { ...base, cwd: join(home, 'previous'), address: 't1', created_ms: 1,
      labels: { 'supera.owner': 'native', 'supera.harness': 'antigravity', 'supera.nativeId': id, 'supera.manualTitle': 'fixture' } };
    const terminals = [old], commands = [], launches = [];
    let draft = true;
    t.mock.method(HerdrClient.prototype, 'connect', async () => {});
    t.mock.method(HerdrClient.prototype, 'request', async (method, params) => {
      const current = terminals.find(item => item.address === params.terminal);
      if (method === 'terminal.list') return { terminals };
      if (method === 'terminal.get') return current;
      if (method === 'terminal.label') {
        Object.assign(current.labels, params.labels);
        return current;
      }
      if (method === 'terminal.read') return frame(current === old ? 'Gemini Neon · high' : fast.id, draft ? '> unsent' : '>');
      if (method === 'terminal.send') {
        commands.push(params.text);
        assert.equal(params.force, false);
        old.state = 'finished';
        return { started: true };
      }
      if (method === 'terminal.run') {
        launches.push(params.argv);
        const next = { ...base, address: 't2', cwd: params.cwd, created_ms: 2, labels: params.labels };
        terminals.push(next);
        return next;
      }
      throw Error(method);
    });
    app = await createSuperA({ port: 0, home, defaultCwd: home });
    const url = app.url + '/api/sessions/t1/antigravity-models';
    const headers = { Origin: app.url, 'Content-Type': 'application/json', 'X-SuperA-Local': '1' };
    const { revision } = await (await fetch(url, { headers })).json();
    assert.ok(revision);
    const change = async (body, head = headers) => {
      const res = await fetch(url, { method: 'PATCH', headers: head, body: JSON.stringify({ revision, model: fast.id, ...body }) });
      return { status: res.status, ...await res.json() };
    };
    assert.deepEqual(await change({}), { status: 200, needsReload: true, cwd: home });
    assert.equal((await change({ reload: true, cwd: home }, { ...headers, 'X-SuperA-Local': '0' })).status, 409);
    assert.equal((await change({ reload: true, cwd: home, revision: 'stale' })).status, 409);
    assert.equal((await change({ reload: true, cwd: home })).status, 409);
    assert.deepEqual(commands, []);
    draft = false;
    old.status = { app: 'antigravity', state: 'error' };
    const result = await change({ reload: true, cwd: home });
    assert.equal(result.status, 200, JSON.stringify(result));
    assert.equal(result.confirmed, true);
    assert.equal(result.session.title, 'fixture');
    assert.equal(result.session.cwd, home);
    assert.deepEqual(commands, ['/exit']);
    assert.deepEqual(launches, [[exe, '--model', fast.id, '--conversation', id]]);
    assert.ok(interrupted(old));
    assert.equal(resumeModel(terminals[1]), fast.id);
    assert.deepEqual(projectResumes(terminals).map(t => t.address), ['t2']);
    assert.equal((await change({ reload: true, cwd: home })).status, 409);
    assert.equal(launches.length, 1);
  });
