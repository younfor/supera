// A producer may install a compact, pre-sanitized snapshot in the workspace's
// private state directory. There is no filesystem path in the request.
import { open } from 'node:fs/promises';
import { constants } from 'node:fs';
import { join } from 'node:path';

const limit = 4 * 1024 * 1024;

function check(condition) {
  if (!condition) throw new Error('Invalid personal model summary');
}
function list(value, max, map) {
  if (value === undefined) return [];
  check(Array.isArray(value) && value.length <= max);
  return value.map(map);
}
function label(value, max = 120) {
  check(typeof value === 'string' && value.trim() && value.length <= max && !/[\u0000-\u001f\u007f]/.test(value));
  return value.trim();
}
function count(value) {
  check(Number.isSafeInteger(value) && value >= 0 && value <= 1e9);
  return value;
}
function unique(items, key) {
  check(new Set(items.map(x => x[key])).size === items.length);
  return items;
}
function daily(row) {
  const date = label(row.date, 10);
  check(/^\d{4}-\d\d-\d\d$/.test(date) && new Date(date).toISOString().startsWith(date));
  const sources = unique(list(row.sources, 128, item => ({
    name: label(item.name), count: count(item.count),
  })), 'name');
  const names = new Set(sources.map(s => s.name));
  const operations = list(row.operations, 5000, item => {
    check(names.has(item.source));
    return {
      source: item.source, name: label(item.name), count: count(item.count),
      fields: list(item.fields, 64, value => label(value, 64)),
    };
  });
  const samples = list(row.samples, 256, item => ({
    ...(item.synthetic === true ? { synthetic: true } : {}),
    operation: label(item.operation), input: label(item.input, 1600), output: label(item.output, 1600),
    fields: list(item.fields, 64, value => label(value, 64)),
  }));
  return { date, sources, operations, samples };
}

function option(value, allowed) {
  check(allowed.includes(value));
  return value;
}

function summaryArm(row, total) {
  const correct = count(row.correct);
  const misreads = count(row.misreads);
  const proposals = count(row.proposals);
  check(Math.max(correct, misreads, proposals) <= total);
  const remote = count(row.remote), input = count(row.input), cached = count(row.cached);
  check(cached <= input && input <= remote);
  const meanMs = count(row.meanMs), p50Ms = count(row.p50Ms), p95Ms = count(row.p95Ms);
  check(p50Ms <= p95Ms);
  return { correct, misreads, proposals, remote, input, cached, local: count(row.local), meanMs, p50Ms, p95Ms };
}

function handoff(study) {
  const categories = unique(list(study.categories, 64, group => {
    const total = count(group.total);
    const local = count(group.local), direct = count(group.direct), fallback = count(group.fallback);
    check(total > 0 && local + direct + fallback === total);
    return {
      name: label(group.name), total, local, direct, fallback,
      baseline: summaryArm(group.baseline, total), candidate: summaryArm(group.candidate, total),
    };
  }), 'name');
  check(categories.length > 0);
  return {
    name: label(study.name), baseline: label(study.baseline), candidate: label(study.candidate),
    scope: option(study.scope, ['simulation', 'replay', 'live']),
    timing: option(study.timing, ['model', 'endToEnd']),
    note: label(study.note, 400), categories,
    steps: list(study.steps, 32, step => ({
      name: label(step.name), owner: label(step.owner), detail: label(step.detail, 300),
    })),
  };
}

function skillEntry(row) {
  return {
    name: label(row.name), agent: label(row.agent),
    installed: option(row.installed ?? null, [null, true, false]),
    loaded: option(row.loaded ?? null, [null, true, false]),
    calls: row.calls == null ? null : count(row.calls),
  };
}

export function normalizeSummary(data) {
  check(data?.version === 1 && Array.isArray(data.days));
  const days = unique(list(data.days, 366, daily), 'date').sort((a,b) => a.date.localeCompare(b.date));
  const results = list(data.results, 1024, row => {
    const correct = count(row.correct), total = count(row.total);
    check(total > 0 && correct <= total);
    return { model: label(row.model), suite: label(row.suite), category: label(row.category), correct, total };
  });
  const keys = results.map(r => JSON.stringify([r.suite, r.model, r.category]));
  check(new Set(keys).size === keys.length);
  const handoffs = unique(list(data.handoffs, 32, handoff), 'name');
  const skills = list(data.skills, 128, skillEntry);
  return { version: 1, days, results, handoffs, skills, ...(data.updated ? { updated: label(data.updated, 48) } : {}) };
}

export function readPersonalModel(home) {
  return readPrivateJSON(join(home, 'personal-model.json'), normalizeSummary);
}

export async function readPrivateJSON(path, normalize) {
  let file;
  try {
    file = await open(path,
      constants.O_RDONLY | (constants.O_NOFOLLOW || 0) | (constants.O_NONBLOCK || 0));
    const info = await file.stat();
    check(info.isFile() && info.size <= limit && info.nlink === 1);
    if (process.getuid) check(info.uid === process.getuid() && !(info.mode & 0o077));
    const bytes = Buffer.alloc(info.size + 1);
    let used = 0;
    while (used < bytes.length) {
      const { bytesRead } = await file.read(bytes, used, bytes.length - used, used);
      if (!bytesRead) break;
      used += bytesRead;
    }
    check(used === info.size);
    return normalize(JSON.parse(bytes.toString('utf8', 0, used)));
  } catch (error) {
    if (error.code === 'ENOENT' && !file) return null;
    throw error;
  } finally {
    await file?.close();
  }
}
