import { setTimeout as delay } from 'node:timers/promises';
import { findResumeId, sessionId } from '../native/resume-history.mjs';
import { isTemporary } from './temporary.mjs';

const RESUMABLE_HARNESSES = ['claude', 'codex', 'pi', 'antigravity'];

function standalone(t) {
  return t?.labels?.['supera.owner'] === 'native' && !t.labels['supera.parent'] &&
    !t.labels['supera.archive'] && !isTemporary(t) && !t.link && !t.parent &&
    RESUMABLE_HARNESSES.includes(t.labels['supera.harness']);
}

export function interrupted(t) {
  return standalone(t) && t.state === 'finished' && (t.reason === 'stopped_by_restart' ||
    (t.labels['supera.harness'] === 'antigravity' && t.labels['supera.agyReload'] === String(t.created_ms) &&
      Boolean(t.labels['supera.agyModel']) && sessionId.test(t.labels['supera.nativeId'])));
}

const key = t => t.address + '/' + t.created_ms;

// Only a verified replacement supersedes the old terminal. Keep the original
// across failed launches, lost HTTP responses and subsequent machine restarts.
export function projectResumes(list) {
  const hidden = new Set();
  for (const t of list) {
    const previous = t.labels?.['supera.resumeOf'];
    if (!previous) continue;
    if (t.labels['supera.resumeVerified'] === '1') hidden.add(previous);
    else hidden.add(key(t));
  }
  return list.filter(t => !hidden.has(key(t)));
}

export function resumeLabels(t, nativeId) {
  const labels = { 'supera.resumeOf': key(t), 'supera.nativeId': nativeId };
  for (const name of ['title', 'manualTitle', 'titleSource', 'titleEvidence', 'category',
    'manualCategory', 'categorySource', 'categoryEvidence', 'lastDelivered']) {
    const value = t.labels['supera.' + name];
    if (value) labels['supera.' + name] = value;
  }
  return labels;
}

function reject(message = '会话已变化，请重新查看。') {
  throw Object.assign(new Error(message), { status: 409 });
}

// A locked Codex TUI can show old messages without loading a writable
// thread. Only use its current footer to explain a failure, never as an ID.
function codexLocked(screen) {
  if (screen?.how !== 'screen' || !screen.complete || typeof screen.text !== 'string') return false;
  const lines = screen.text.trimEnd().split('\n').slice(-4).map(line => line.trim()).filter(Boolean);
  if (/^r retry +f fork +.*\bexit\b/.test(lines.at(-1))) lines.pop();
  return /^🔒\uFE0F? +This conversation is open in another app +r to retry$/u.test(lines.at(-2)) &&
    lines.at(-1) === 'Close it there and press R to continue here.';
}

export function createResume({ list, get, label, launch, probe, readScreen, discard, unavailable, find = findResumeId }) {
  const pending = new Map();
  const opening = new Set();
  const saving = new Set();

  // The id comes from the connected CLI, never a title or browser parameter.
  async function remember(t, id) {
    if (!standalone(t) || t.state !== 'live' || !sessionId.test(id) ||
        (t.labels['supera.resumeOf'] && !t.labels['supera.resumeVerified']) ||
        t.labels['supera.nativeId'] === id || saving.has(t.address)) return;
    saving.add(t.address);
    try {
      const now = await get(t.address);
      if (key(now) === key(t) && now.pid === t.pid && standalone(now) && now.state === 'live' &&
          now.labels['supera.nativeId'] === t.labels['supera.nativeId']) {
        await label(t.address, { 'supera.nativeId': id });
      }
    } finally { saving.delete(t.address); }
  }

  async function recover(id, createdAt) {
    const original = await get(id);
    const harness = original.labels['supera.harness'];
    function valid(t) {
      return !unavailable(id) && interrupted(t) && t.address === id && t.created_ms === createdAt &&
        t.cwd === original.cwd && t.labels['supera.harness'] === harness &&
        t.labels['supera.nativeId'] === original.labels['supera.nativeId'] &&
        t.labels['supera.agyModel'] === original.labels['supera.agyModel'] &&
        t.labels['supera.agyGateway'] === original.labels['supera.agyGateway'] &&
        t.labels['supera.agyCwd'] === original.labels['supera.agyCwd'] &&
        t.labels['supera.transcript'] === original.labels['supera.transcript'];
    }
    if (!valid(original)) reject();
    const nativeId = await find(original).catch(() => null);
    if (!nativeId) {
      if (original.turn === 0 && !original.labels['supera.lastDelivered'] && !original.labels['supera.nativeId']) {
        reject('这条会话没有可恢复的对话记录，原条目已保留。');
      }
      if (harness === 'codex') reject('未找到唯一匹配的 Codex 历史。请检查会话是否已归档，原条目已保留。');
      reject('未找到唯一匹配的原生历史，原会话已保留。');
    }
    if (opening.has(nativeId)) reject('会话正在恢复，请稍后重试。');
    opening.add(nativeId);
    try {
      return await open(original, nativeId, valid);
    } finally { opening.delete(nativeId); }
  }

  async function open(original, nativeId, valid) {
    const marker = key(original);
    const harness = original.labels['supera.harness'];
    const all = await list();
    const saved = all.find(t => key(t) === marker);
    if (!valid(saved)) reject();
    // An in-place shell recovery may have changed the foreground working
    // directory. Only use the directory confirmed for this exact reload.
    const source = harness === 'antigravity' && saved.labels['supera.agyReload'] === String(saved.created_ms)
      ? { ...saved, cwd: saved.labels['supera.agyCwd'] } : saved;
    if (!source.cwd) reject();
    const replacements = all.filter(t => t.labels['supera.resumeOf'] === marker);
    const candidate = replacements.find(t => t.labels['supera.resumeVerified'] === '1') ||
      replacements.find(t => t.state === 'live');
    if (candidate && (!standalone(candidate) || candidate.cwd !== source.cwd ||
        candidate.labels['supera.harness'] !== harness || candidate.labels['supera.nativeId'] !== nativeId ||
        (harness === 'pi' && candidate.labels['supera.transcript'] !== nativeId) ||
        candidate.state !== 'live')) reject();
    if (candidate?.labels['supera.resumeVerified'] === '1') return candidate;
    if (all.some(t => t !== candidate && t.state === 'live' &&
        (t.labels['supera.nativeId'] === nativeId || t.labels['supera.transcript'] === nativeId))) {
      reject('这条原生会话已在其他终端打开。');
    }

    const target = candidate || await launch(source, nativeId);
    const matches = t => key(t) === key(target) && t.state === 'live' && t.cwd === source.cwd &&
      standalone(t) && t.labels['supera.harness'] === harness && t.labels['supera.resumeOf'] === marker &&
      t.labels['supera.nativeId'] === nativeId &&
      (harness !== 'pi' || t.labels['supera.transcript'] === nativeId);
    // Only clean up our own unused provisional process. Never stop an adopted
    // terminal, an active turn or a launch whose verification receipt was lost.
    async function cancel(message) {
      if (!candidate && target.pid > 0) {
        const current = await get(target.address);
        if (matches(current) && current.pid === target.pid && current.turn === 0 &&
            !current.labels['supera.resumeVerified'] && current.status?.state !== 'working') {
          await discard(current.address).catch(() => {});
        }
      }
      reject(message);
    }
    const deadline = Date.now() + 16_000;
    let nextScreen = Date.now() + 1000;
    do {
      const now = await get(target.address);
      if (!matches(now)) reject('原生工具未能恢复，原会话已保留。');
      const active = await probe(now).catch(() => null);
      if (active) {
        if (active !== nativeId || !valid(await get(original.address))) return cancel();
        if (!matches(await get(target.address))) reject();
        return label(now.address, { 'supera.resumeVerified': '1' });
      }
      if (harness === 'codex' && Date.now() >= nextScreen) {
        nextScreen = Date.now() + 1000;
        if (codexLocked(await readScreen(now.address).catch(() => null))) {
          return cancel('其他应用正在使用这条 Codex 会话。请先在那里关闭该会话，再点恢复。');
        }
      }
      await delay(250);
    } while (Date.now() < deadline);
    return cancel('原生工具尚未就绪，请稍后再点一次。');
  }

  function resume(id, createdAt) {
    const current = pending.get(id);
    if (current) {
      if (current.createdAt !== createdAt) reject();
      return current.promise;
    }
    const promise = recover(id, createdAt).finally(() => pending.delete(id));
    pending.set(id, { createdAt, promise });
    return promise;
  }
  return { resume, remember, busy: id => pending.has(id) };
}
