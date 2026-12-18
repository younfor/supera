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
const gapLimit=5;
function fixedChecks(x) {
  return {
    gapLimit,
    gapExceeded:(x.reference-x.correct)*100 > gapLimit*x.total,
    extraWrong:x.wrong>x.referenceWrong,
    fixedDecline:x.regressions>0 || x.correct<x.parent,
  };
}
export function passesGate(x) {
  if (!x || !Number.isSafeInteger(x.total) || x.total<=0 ||
      ![x.reference,x.correct,x.parent,x.wrong,x.referenceWrong,x.regressions]
        .every(n=>Number.isSafeInteger(n) && n>=0 && n<=x.total)) return false;
  const flags=fixedChecks(x);
  return !flags.gapExceeded && !flags.extraWrong && !flags.fixedDecline;
}

// Show exactly the checks used to decide if this run can be adopted. A gain
// on another case must never hide a correct-to-incorrect transition.
function review(row,spec) {
  if (row.kind!=='train' || row.phase!=='completed' || row.trigger==='history') return null;
  const x=row.evaluation,y=row.dailyScore;
  const complete=row.total>0 && row.total===row.completed && row.checkpoint===row.base+row.total &&
    x?.total===spec.examSize && (!row.cycle || (y?.total>0 && y.total===row.data?.samples));
  const probeDecline=Boolean(row.cycle && y && (y.regressions>0 || y.after<y.before ||
    y.groups.some(g=>g.after<g.before)));
  return {
    complete:Boolean(complete), stale:row.base!==spec.base, probeDecline,
    ...(x?fixedChecks(x):{}),
  };
}
function regressionGroups(groups,evaluation) {
  if (!evaluation?.regressions || !groups) return [];
  const result=array(groups,g=>({name:label(g.name,64),count:integer(g.count,evaluation.regressions)}));
  check(result.every(g=>g.count>0) && result.reduce((sum,g)=>sum+g.count,0)<=evaluation.regressions);
  return result;
}
function assistant(value) {
  const harness=choice(value?.harness ?? 'none',['none','codex','claude']);
  const model=value?.model ?? '';
  check(typeof model==='string' && (!model || (harness!=='none' && /^[a-zA-Z0-9][a-zA-Z0-9._:/@+-]{0,159}$/.test(model))));
  return {harness,model};
}
function batch(x) {
  if (!x) return null;
  const groups=array(x.groups,g=>({name:label(g.name),items:array(g.items,i=>({name:label(i.name),count:integer(i.count)}),256)}));
  const samples=integer(x.samples);
  check(groups.flatMap(g=>g.items).reduce((n,i)=>n+i.count,0)===samples);
  return { samples,groups,start:samples?label(x.start,10):'',end:samples?label(x.end,10):'',days:integer(x.days),
    remaining:integer(x.remaining), calls:integer(x.calls),skipped:integer(x.skipped),hash:identifier(x.hash).slice(0,12) };
}
function matched(x) {
  const total=integer(x.total);
  check(total>0);
  return {total,before:integer(x.before,total),after:integer(x.after,total)};
}
function shadowReport(x, archived) {
  const total=integer(x.total);
  check(total>0 && x.arms.length===3);
  const arms=array(x.arms,(a,i)=>({
    label:label(a.label), correct:integer(a.correct,total), wrong:integer(a.wrong,total),
    local:integer(a.local), remote:integer(a.remote), medianMs:integer(a.medianMs),
    history:choice(a.history,[archived || i===2]),
  }));
  const gained=integer(x.gained,total-arms[0].correct);
  const lost=integer(x.lost,arms[0].correct);
  check(arms[0].correct+gained-lost===arms[1].correct);
  check(archived || arms.slice(0,2).every(a=>!a.remote));
  return {total,arms,gained,lost};
}
function shadowPolicy(p) {
  return { enabled:choice(p.enabled,[true,false]), left:identifier(p.left),
    right:identifier(p.right), reference:identifier(p.reference) };
}
function integrations(x) {
  if (!x) return null;
  const agents=array(x.agents,a=>({agent:label(a.agent,64),
    enabled:choice(a.enabled,[true,false]),editable:choice(a.editable,[true,false])}));
  const models=array(x.models,m=>({id:identifier(m.id),alias:identifier(m.actual??m.id),
    step:integer(m.step),label:label(m.label)}));
  const references=array(x.references,m=>({id:identifier(m.id),label:label(m.label)}));
  distinct(agents.map(a=>a.agent));
  if (models.length) distinct(models.map(m=>m.id));
  distinct(references.map(m=>m.id));
  return {name:identifier(x.name),agents,models,references,policy:shadowPolicy(x.policy),
    archive:x.archive?shadowReport(x.archive,true):null};
}
function validatePair(p,s) {
  const left=s.models.find(m=>m.id===p.left);
  const right=s.models.find(m=>m.id===p.right);
  check(left && right && left.alias!==right.alias && s.references.some(m=>m.id===p.reference));
}
function run(x) {
  const shadow=x.kind==='shadow';
  if (shadow) {
    check(!x.cycle && x.decision==='none' && !x.evaluation && (x.phase==='completed')===Boolean(x.report));
    check(!x.report || (x.report.total*2===x.total && x.completed===x.total));
  }
  const evaluation = assessment(x.evaluation);
  const d=x.dailyScore, h=x.historical;
  return {
    regressionGroups:regressionGroups(x.regressionGroups,evaluation),
    cycle:x.cycle===true,assistant:assistant(x.assistant),data:batch(x.data),replay:integer(x.replay??0),
    retry:x.retry?identifier(x.retry):null, strategy:x.cycle?identifier(x.policy.strategy):null,
    historical:h?{total:integer(h.total),correct:integer(h.correct,h.total),reference:integer(h.reference,h.total)}:null,
    dailyScore:d?{...matched(d),regressions:integer(d.regressions,d.total),
      groups:array(d.groups,g=>({name:label(g.name),...matched(g)}))}:null,
    id: identifier(x.id), kind: choice(x.kind, ['train','collect','shadow']),
    report:shadow && x.report ? shadowReport(x.report,false) : null,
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
    rsi:s.rsi===true,integrations:integrations(s.integrations),assistant:assistant(s.assistant),pendingData:batch(s.pendingData),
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
    row.chatTitle = row.cycle ? 'RSI · #' + row.base + ' · ' + row.id.slice(0,12) : '训练 · ' + row.base + ' → ' + (row.base + row.total) + ' · ' + row.id.slice(0,12);
    row.review=review(row,spec);
    row.eligible=Boolean(row.decision==='pending' && row.review?.complete && !row.review.stale &&
      passesGate(row.evaluation) && !row.review.probeDecline);
  }
  return { ...spec, policy: settings(s.policy,spec) };
}

export function controlAction(body, state) {
  const action = choice(body.action, ['save','train','collect','stop','adopt','reject','rollback','cycle','retry','schedule','skill','shadow-settings','shadow']);
  check(body.revision === state.revision);
  const request = { action, revision: state.revision };
  const job = state.runs.find(r => active.includes(r.phase));
  if (action === 'stop') {
    check(job && job.id === body.id);
    request.id = job.id;
  } else {
    check(!job);
    if (['skill','shadow-settings','shadow'].includes(action)) {
      const data=state.integrations;
      check(state.rsi && data);
      if (action==='skill') {
        const entry=data.agents.find(a=>a.agent===body.agent);
        check(entry?.editable && entry.enabled!==body.enabled);
        request.agent=entry.agent;
        request.enabled=choice(body.enabled,[true,false]);
      } else if (action==='shadow-settings') {
        request.settings=shadowPolicy(body.settings);
        validatePair(request.settings,data);
      } else validatePair(data.policy,data);
    }
    if (['cycle','retry','schedule'].includes(action)) {
      check(state.rsi);
      Object.assign(request,assistant(body));
      if (action==='schedule') request.enabled=choice(body.enabled,[true,false]);
      else {
        request.strategy=choice(body.strategy,state.strategies.filter(m=>m.enabled).map(m=>m.id));
        if (action==='retry') {
          const source=state.runs.find(r=>r.id===body.id);
          check(source?.cycle && source.data?.samples);
          request.id=source.id;
        }
      }
    }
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
      const model=row.assistant.harness===s.policy.scheduledChat && row.assistant.model;
      await onScheduled?.({ harness: s.policy.scheduledChat, title: row.chatTitle, category: '训练',
        ...(model ? {initialModel:model} : {}) });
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
