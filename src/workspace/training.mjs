import { execFile } from 'node:child_process';
import { lstat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { readPrivateJSON } from './personal-model.mjs';

// Installing an executable controller requires a separate, private directory.
// Snapshot content alone can never supply an executable, path, arguments or URL.
const active = ['queued', 'preparing', 'collecting', 'training', 'validating', 'evaluating', 'stopping'];
function check(ok) {
  if (!ok) throw new Error('Invalid local training state');
}
function label(value, max = 120) {
  check(typeof value === 'string' && value.trim() && value.length <= max && !/[\x00-\x1f\x7f]/.test(value));
  return value;
}
function identifier(value) {
  check(/^[a-zA-Z0-9_-]{1,64}$/.test(label(value)));
  return value;
}
function integer(n, max = 1e9) {
  check(Number.isSafeInteger(n) && n >= 0 && n <= max);
  return n;
}
function choice(v, values) {
  check(values.includes(v));
  return v;
}
function array(values, map, max = 64) {
  check(Array.isArray(values) && values.length <= max);
  return values.map(map);
}
function distinct(rows) {
  check(rows.length && new Set(rows).size === rows.length);
  return rows;
}
function settings(p, spec) {
  const sources = distinct(array(p.sources, name => choice(name, spec.sources)));
  check(/^([01]\d|2[0-3]):[0-5]\d$/.test(label(p.at)));
  const steps = choice(p.steps, spec.steps);
  const interval = choice(p.interval, spec.intervals);
  check(interval <= steps);
  return {
    strategy: choice(p.strategy, spec.strategies.filter(s => s.enabled).map(s => s.id)),
    dataset: choice(p.dataset, spec.datasets.map(s => s.id)), steps, interval,
    scheduledChat: choice(p.scheduledChat ?? 'none', ['none','codex','claude']),
    timing: choice(p.timing, ['manual', 'daily', 'weekly']), at: p.at, weekday: integer(p.weekday,6),
    autoCollect: choice(p.autoCollect,[true,false]), days: choice(p.days,[1,2,7]), sources,
  };
}
function loss(x) {
  if (x == null) return null;
  check(Number.isFinite(x) && x >= 0);
  return x;
}
function assessment(x) {
  if (!x) return null;
  const n = integer(x.total);
  check(n > 0);
  return { total: n, correct: integer(x.correct,n), reference: integer(x.reference,n),
    parent: integer(x.parent,n), regressions: integer(x.regressions,n),
    wrong: integer(x.wrong,n), referenceWrong: integer(x.referenceWrong,n),
    blocked: integer(x.blocked,n), improved: integer(x.improved,n) };
}
export function passesGate(x) {
  return Boolean(x && x.total > 0 && (x.reference - x.correct) * 100 <= 5 * x.total &&
    x.wrong <= x.referenceWrong && x.regressions === 0 && x.correct >= x.parent);
}
function run(x) {
  const evaluation = assessment(x.evaluation);
  return {
    id: identifier(x.id), kind: choice(x.kind, ['train','collect']),
    phase: choice(x.phase, [...active,'completed','failed','stopped','blocked']),
    decision: choice(x.decision, ['pending','adopted','rejected','superseded','reverted','none']),
    trigger: choice(x.trigger, ['manual','scheduled','history']),
    label: label(x.label), started: label(x.started,48), updated: label(x.updated,48),
    detail: x.detail ? label(x.detail,300) : '',
    base: integer(x.base), completed: integer(x.completed), total: integer(x.total),
    checkpoint: integer(x.checkpoint), peakMiB: integer(x.peakMiB), count: integer(x.count),
    loss: loss(x.loss), validLoss: loss(x.validLoss), evaluation,
  };
}
export function normalizeControl(s) {
  check(s.version === 1);
  const positive = v => { check(integer(v) > 0); return v; };
  const spec = {
    examSize: positive(s.examSize), reference: label(s.reference),
    model: label(s.model), base: integer(s.base), batch: positive(s.batch), revision: identifier(s.revision),
    steps: distinct(array(s.steps, positive)), intervals: distinct(array(s.intervals, positive)),
    sources: distinct(array(s.sources, value => label(value,64))),
    datasets: array(s.datasets, d => ({ id: identifier(d.id), name: label(d.name), train: positive(d.train),
      valid: positive(d.valid), replay: integer(d.replay,d.train) })),
    strategies: array(s.strategies, m => ({ id: identifier(m.id), name: label(m.name),
      enabled: choice(m.enabled,[true,false]), detail: label(m.detail,240) })),
    runs: array(s.runs,run,32),
    previous: s.previous == null ? null : integer(s.previous),
    storageMiB: integer(s.storageMiB), checkpoints: integer(s.checkpoints),
    collection: { updated: label(s.collection.updated,48), schedule: label(s.collection.schedule),
      skipped: integer(s.collection.skipped), retained: integer(s.collection.retained),
      available: array(s.collection.available, value => label(value,64)) },
  };
  for (const options of [spec.strategies, spec.datasets]) distinct(options.map(o => o.id));
  check(new Set(spec.runs.map(r => r.id)).size === spec.runs.length);
  for (const row of spec.runs) {
    row.chatTitle = '训练 · ' + row.base + ' → ' + (row.base + row.total) + ' · ' + row.id.slice(0,12);
    row.eligible = row.phase === 'completed' && row.kind === 'train' && row.decision === 'pending' &&
      row.base === spec.base && row.total > 0 && row.total === row.completed && row.checkpoint === row.base + row.total &&
      row.evaluation?.total === spec.examSize && passesGate(row.evaluation);
  }
  return { ...spec, policy: settings(s.policy,spec) };
}

export function controlAction(body, state) {
  const action = choice(body.action, ['save','train','collect','stop','adopt','reject','rollback']);
  check(body.revision === state.revision);
  const request = { action, revision: state.revision };
  const job = state.runs.find(r => active.includes(r.phase));
  if (action === 'stop') {
    check(job && job.id === body.id);
    request.id = job.id;
  } else {
    check(!job);
    if (action === 'save') request.policy = settings(body.policy,state);
    if (action === 'rollback') check(state.previous != null);
    if (action === 'adopt' || action === 'reject') {
      const row = state.runs.find(r => r.id === body.id);
      check(row && row.phase === 'completed' && row.kind === 'train' && row.decision === 'pending');
      if (action === 'adopt') check(row.eligible);
      request.id = row.id;
    }
  }
  return request;
}

export function due(policy, now) {
  if (policy.timing === 'manual') return false;
  const time = [now.getHours(), now.getMinutes()].map(n => String(n).padStart(2,'0')).join(':');
  return time === policy.at && (policy.timing === 'daily' || policy.weekday === now.getDay());
}

export function trainingControl(home, onScheduled) {
  const folder = resolve(home, 'personal-model-control');
  const binary = join(folder, 'control');
  async function privateEntry(path, directory) {
    const meta = await lstat(path);
    check((directory ? meta.isDirectory() : meta.isFile() && meta.nlink === 1) &&
      meta.uid === process.getuid() && (meta.mode & 0o077) === 0 && (meta.mode & 0o100));
  }
  async function read() {
    if (!process.getuid) return null;
    try { await privateEntry(folder,true); }
    catch (err) { if (err.code === 'ENOENT') return null; throw err; }
    await privateEntry(binary,false);
    return readPrivateJSON(join(folder,'status.json'),normalizeControl);
  }
  async function invoke(payload) {
    await privateEntry(folder,true);
    await privateEntry(binary,false);
    await new Promise((accept, reject) => {
      const child = execFile(binary, [], {
        cwd: folder, timeout: 12000, maxBuffer: 1024,
        env: { HOME: homedir(), PATH: '/usr/bin:/bin:/usr/sbin:/sbin', LANG: 'en_US.UTF-8' },
      }, (error, result) => error || result.trim() !== 'ok' ? reject(new Error('Controller refused')) : accept());
      child.stdin.on('error',reject);
      child.stdin.end(JSON.stringify(payload));
    });
    return read();
  }
  let lastSlot = '';
  async function tick(now = new Date()) {
    const s = await read();
    if (!s || !due(s.policy, now)) return;
    const slot = now.toDateString() + s.policy.at;
    if (slot === lastSlot) return;
    lastSlot = slot;
    const next = await invoke({ action: 'tick', revision: s.revision });
    const row = next?.runs[0];
    if (s.policy.scheduledChat !== 'none' && row?.kind === 'train' && row.trigger === 'scheduled' &&
        !s.runs.some(r => r.id === row.id)) {
      await onScheduled?.({ harness: s.policy.scheduledChat, title: row.chatTitle, category: '训练' });
    }
  }
  return {
    read, tick,
    async apply(body) {
      const state = await read();
      check(state);
      return invoke(controlAction(body,state));
    },
    watch() {
      const timer = setInterval(() => tick().catch(() => {}), 30000);
      timer.unref();
      return () => clearInterval(timer);
    },
  };
}
