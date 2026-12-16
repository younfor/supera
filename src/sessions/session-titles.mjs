import { createHash } from 'node:crypto';
import { basename } from 'node:path';

const AGENT_HARNESSES = new Map([['claude', 'Claude Code'], ['codex', 'Codex'], ['pi', 'Pi'], ['trae', 'TRAE CLI'], ['gemini', 'Gemini CLI'], ['antigravity', 'Antigravity CLI']]);
const TITLE_LEASE = 'supera-title-worker';
const LEASE_MS = 20_000;
const PROBE_INTERVAL_MS = 20_000;
const MODEL_RETRY_MS = 180_000;
const TITLE_RECHECK_MS = 30 * 60_000;
const TITLE_CHECKED_AT = 'supera.titleCheckedAt';
// Keep manual titles separate so an in-flight automatic write cannot overwrite them.
export const MANUAL_TITLE = 'supera.manualTitle';
export const MANUAL_CATEGORY = 'supera.manualCategory';
const CATEGORY_EVIDENCE = 'supera.categoryEvidence';
const PROJECT_EVIDENCE_PREFIX = 'project:';
const MAX_PROBES_PER_OBSERVATION = 8;
const MAX_CONTEXT = 360;
const MAX_REASONING = 160;
const RECAP_MARKER = /^\s*※\s+recap:\s*/i;
const RECAP_TRAILER = /\(\s*turn off recaps\b/i;
const ACKNOWLEDGEMENT = /^(?:好(?:的|吧)?|可以|嗯+|行|继续|收到|ok|yes|thanks|thank you|continue)[\s。！!？?.]*$/iu;

function compactHint(value, maxLength = MAX_CONTEXT) {
  if (typeof value !== 'string') return '';
  const text = value.replace(/[\u0000-\u001f\u007f-\u009f]/g, ' ').replace(/\s+/g, ' ').trim();
  return Array.from(text).slice(0, maxLength).join('');
}

// Only saved titles and bounded excerpts may be used by explicit suggestions.
// Never include terminal output, native reasoning, paths or project metadata.
export function titleHint(terminal, defaultTitle, titleOnly = false) {
  const labels = terminal.labels;
  if (!AGENT_HARNESSES.has(labels?.['supera.harness'])) return '';
  const title = compactHint(labels[MANUAL_TITLE] || labels['supera.title'], 80);
  const hasTitle = title && (labels[MANUAL_TITLE] || (title !== defaultTitle(terminal) && labels['supera.titleSource'] !== 'default'));
  if (titleOnly) return hasTitle ? title : '';
  const task = compactHint(labels['supera.lastDelivered'], 220).split(' · ')
    .filter(part => !ACKNOWLEDGEMENT.test(part)).join(' · ');
  return [hasTitle ? title : '', task].filter(Boolean).join('\n');
}

export function categoryHint(terminal, defaultTitle) {
  return terminal.labels?.[MANUAL_CATEGORY] ? '' : titleHint(terminal, defaultTitle);
}

export function claudeRecap(screen) {
  if (!screen?.complete || screen.how !== 'screen' || typeof screen.text !== 'string') return '';
  const lines = screen.text.slice(-16_384).split('\n').slice(-32);
  for (let index = lines.length - 1; index >= 0; index--) {
    const start = lines[index];
    if (!RECAP_MARKER.test(start)) continue;
    const block = [start.replace(RECAP_MARKER, '')];
    for (const next of lines.slice(index + 1, index + 4)) {
      if (!next.trim() || /^\s*(?:❯|─{3,}|※)/.test(next)) break;
      block.push(next.trim());
    }
    const recap = block.join(' ');
    const end = recap.search(RECAP_TRAILER);
    return end < 0 ? '' : compactHint(recap.slice(0, end));
  }
  return '';
}

function sessionContext(terminal, fallback) {
  const harness = AGENT_HARNESSES.get(terminal.labels['supera.harness']);
  const workspace = basename(terminal.cwd || '');
  const generic = new Set([fallback, workspace, harness, 'Claude', 'claude-code', 'π']
    .filter(Boolean).map(value => value.toLowerCase()));
  if (workspace) {
    generic.add('π - ' + workspace.toLowerCase());
    generic.add(harness.toLowerCase() + ' - ' + workspace.toLowerCase());
  }
  // Routed acknowledgements are appended to the preceding task summary.
  const delivered = compactHint(terminal.labels['supera.lastDelivered']).split(' · ')
    .filter(part => !ACKNOWLEDGEMENT.test(part)).join(' · ');
  for (const value of [terminal.status?.title, terminal.title, delivered]) {
    let hint = compactHint(value);
    if (workspace && hint.endsWith(' | ' + workspace)) hint = hint.slice(0, -workspace.length - 3).trimEnd();
    if (!hint || generic.has(hint.toLowerCase()) || ACKNOWLEDGEMENT.test(hint)) continue;
    return hint;
  }
  return '';
}

function canReadRecap(terminal) {
  return terminal.labels['supera.harness'] === 'claude' &&
    terminal.status?.app === 'claude-code' &&
    (terminal.status.state === 'done' || (terminal.status.state === 'idle' && terminal.turn > 0));
}

function evidenceKey(terminal) {
  return JSON.stringify([terminal.created_ms, terminal.turn, terminal.status_ms, terminal.status?.title, terminal.title,
    terminal.labels['supera.lastDelivered']]);
}

function digest(context) {
  return createHash('sha256').update(context).digest('hex');
}

export function createSessionTitles({ router, query, defaultTitle, owned, readTitleClues, listTerminals, readProject, now = Date.now }) {
  const tried = new Map();
  const categoryRetries = new Map();
  let pending;
  let stopped = false;

  function eligible(terminal) {
    if (!owned(terminal) || terminal.state !== 'live' || !AGENT_HARNESSES.has(terminal.labels?.['supera.harness'])) return false;
    const labels = terminal.labels;
    if (labels[MANUAL_TITLE]) return false;
    return labels['supera.titleSource'] === 'default' || labels['supera.titleSource'] === 'generated' ||
      (labels['supera.titleSource'] === undefined && labels['supera.title'] === defaultTitle(terminal));
  }

  function coolingDown(terminal) {
    const labels = terminal.labels;
    if (labels['supera.titleSource'] !== 'generated') return false;
    const value = labels[TITLE_CHECKED_AT];
    const timestamp = typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : NaN;
    const checkedAt = Number.isSafeInteger(timestamp) ? timestamp : terminal.created_ms;
    return Number.isFinite(checkedAt) && now() - checkedAt < TITLE_RECHECK_MS;
  }

  async function readUnchanged(terminal, key, signal, lease) {
    const current = await query('terminal.get', { terminal: terminal.address }, 2000);
    const labels = terminal.labels;
    const unchanged = eligible(current) && !signal.aborted && now() < lease.until &&
      current.labels['supera.title'] === labels['supera.title'] &&
      current.labels['supera.titleSource'] === labels['supera.titleSource'] &&
      current.labels['supera.titleEvidence'] === labels['supera.titleEvidence'] &&
      current.labels[TITLE_CHECKED_AT] === labels[TITLE_CHECKED_AT] && evidenceKey(current) === key;
    return unchanged ? current : null;
  }

  async function titleContext(terminal, signal) {
    const recap = canReadRecap(terminal)
      ? claudeRecap(await query('terminal.read', { terminal: terminal.address, lines: 0 }, 2000).catch(() => null))
      : '';
    let clues;
    if (readTitleClues && !signal.aborted) {
      try {
        clues = await readTitleClues(terminal, { signal });
      } catch {
        // The native interface may be unavailable, so use terminal metadata.
      }
    }
    const task = compactHint(clues?.task, 160);
    const previousTask = compactHint(clues?.previousTask, 100);
    const userContext = task && !ACKNOWLEDGEMENT.test(task)
      ? (previousTask ? `最近请求：${task}\n上一条请求：${previousTask}` : task)
      : '';
    const primary = recap || userContext || sessionContext(terminal, defaultTitle(terminal));
    const reasoning = compactHint(clues?.reasoning, MAX_REASONING);
    if (!reasoning) return primary;
    if (!primary) return reasoning;
    const separator = '\n思考摘要：';
    const available = MAX_CONTEXT - Array.from(separator + reasoning).length;
    return compactHint(primary, available) + separator + reasoning;
  }

  async function claim() {
    const doc = await query('doc.get', { name: TITLE_LEASE }, 2000);
    const claimedAt = now();
    if (doc.value?.until > claimedAt) return null;
    const until = claimedAt + LEASE_MS;
    try {
      const updated = await query('doc.set', { name: TITLE_LEASE, value: { until }, version: doc.version }, 2000);
      return { until, version: updated.version };
    } catch (error) {
      if (error.kind === 'conflict') return null;
      throw error;
    }
  }

  async function release(lease) {
    if (now() < lease.until) {
      await query('doc.set', { name: TITLE_LEASE, value: null, version: lease.version }, 2000).catch(() => {});
    }
  }

  async function generate(terminal, context, fingerprint, probe, signal) {
    const lease = await claim();
    if (!lease) return;
    try {
      const id = terminal.address;
      let expected = await readUnchanged(terminal, probe.key, signal, lease);
      if (!expected || coolingDown(expected)) return;
      const labels = expected.labels;
      const generated = labels['supera.titleSource'] === 'generated';
      if (generated) {
        const checkedAt = { [TITLE_CHECKED_AT]: String(now()) };
        await query('terminal.label', { terminal: id, labels: checkedAt }, 2000);
        expected = { ...expected, labels: { ...labels, ...checkedAt } };
      }
      if (signal.aborted || now() >= lease.until) return;
      const currentTitle = generated ? labels['supera.title'] : undefined;
      const title = await router.generateTitle(context, { currentTitle, signal });
      if (signal.aborted || now() >= lease.until) return;
      if (title !== null && (typeof title !== 'string' || !title)) {
        probe.failedEvidence = fingerprint;
        probe.retryAfter = now() + MODEL_RETRY_MS;
        return;
      }
      // Recaps and summaries can finish after the harness reports its turn
      // complete. Recheck the content as well as the terminal snapshot.
      if (digest(await titleContext(terminal, signal)) !== fingerprint) {
        probe.until = 0;
        return;
      }
      if (!await readUnchanged(expected, probe.key, signal, lease)) return;
      delete probe.failedEvidence;
      delete probe.retryAfter;
      const changes = { 'supera.titleEvidence': fingerprint };
      if (title && title !== labels['supera.title']) {
        changes['supera.title'] = title;
        changes['supera.titleSource'] = 'generated';
        if (!generated) changes[TITLE_CHECKED_AT] = String(now());
      }
      await query('terminal.label', { terminal: id, labels: changes }, 2000);
    } finally {
      await release(lease);
    }
  }

  async function scan(candidates, signal) {
    let attempts = 0;
    for (const terminal of candidates) {
      if (signal.aborted || attempts >= MAX_PROBES_PER_OBSERVATION) return;
      if (coolingDown(terminal)) continue;
      const id = terminal.address;
      const key = evidenceKey(terminal);
      const last = tried.get(id);
      if (last?.key === key && last.until > now()) continue;
      attempts++;
      const probe = { ...last, key, until: now() + PROBE_INTERVAL_MS };
      tried.set(id, probe);
      const context = await titleContext(terminal, signal);
      if (!context || signal.aborted) continue;
      const fingerprint = digest(context);
      if (terminal.labels['supera.titleEvidence'] === fingerprint ||
          (probe.failedEvidence === fingerprint && probe.retryAfter > now())) continue;
      await generate(terminal, context, fingerprint, probe, signal);
      return true;
    }
  }

  function categoryContext(terminal) {
    if (!owned(terminal)) return '';
    const labels = terminal.labels;
    if (!labels || labels['supera.categorySource'] === 'selected') return '';
    const evidence = labels[CATEGORY_EVIDENCE];
    const canRefine = readProject && evidence && !evidence.startsWith(PROJECT_EVIDENCE_PREFIX);
    if (labels['supera.category'] && !canRefine) return '';
    return categoryHint(terminal, defaultTitle);
  }

  async function classify(terminal, context, fingerprint, project, signal) {
    const lease = await claim();
    if (!lease) return;
    try {
      const id = terminal.address;
      const latest = await listTerminals();
      const current = latest.find(item => item.address === id);
      if (signal.aborted || now() >= lease.until || !current || current.created_ms !== terminal.created_ms || current.cwd !== terminal.cwd ||
          current.labels['supera.category'] !== terminal.labels['supera.category'] || categoryContext(current) !== context ||
          current.labels[CATEGORY_EVIDENCE] === fingerprint) return;
      const categories = [...new Set(latest.map(item => item.labels?.[MANUAL_CATEGORY] || item.labels?.['supera.category']).filter(Boolean))];
      const category = await router.generateCategory(context, {
        categories, project, currentCategory: current.labels['supera.category'], signal,
      });
      if (signal.aborted || now() >= lease.until) return;
      if (category !== null && (typeof category !== 'string' || !category)) {
        categoryRetries.set(id, now() + MODEL_RETRY_MS);
        return;
      }
      const updated = await query('terminal.get', { terminal: id }, 2000);
      if (signal.aborted || now() >= lease.until || !updated || updated.created_ms !== current.created_ms ||
          updated.cwd !== current.cwd || categoryContext(updated) !== context ||
          updated.labels['supera.category'] !== current.labels['supera.category'] ||
          updated.labels[CATEGORY_EVIDENCE] !== current.labels[CATEGORY_EVIDENCE]) return;
      categoryRetries.delete(id);
      const labels = { [CATEGORY_EVIDENCE]: fingerprint };
      if (category) labels['supera.category'] = category;
      await query('terminal.label', { terminal: id, labels }, 2000);
    } finally {
      await release(lease);
    }
  }

  async function scanFolders(folders, signal) {
    for (const { terminal, context, fingerprint } of folders) {
      if (signal.aborted) return;
      const project = await readProject?.(terminal.cwd);
      if (terminal.labels['supera.category'] && !project) continue;
      const evidence = project ? PROJECT_EVIDENCE_PREFIX + fingerprint : fingerprint;
      if (terminal.labels[CATEGORY_EVIDENCE] === evidence) continue;
      await classify(terminal, context, evidence, project, signal);
      return;
    }
  }

  return {
    observe(terminals, preferredId) {
      if (stopped || pending || !router.canGenerateTitle) return;
      const eligibleTerminals = terminals.filter(eligible);
      const ids = new Set(eligibleTerminals.map(terminal => terminal.address));
      for (const id of tried.keys()) {
        if (!ids.has(id)) tried.delete(id);
      }
      for (const [id, retryAfter] of categoryRetries) {
        if (retryAfter <= now()) categoryRetries.delete(id);
      }
      const preferred = eligibleTerminals.find(terminal => terminal.address === preferredId);
      const candidates = preferred
        ? [preferred, ...eligibleTerminals.filter(terminal => terminal !== preferred)]
        : eligibleTerminals;
      const folders = listTerminals && router.generateCategory ? terminals.flatMap(terminal => {
        const id = terminal.address;
        if (categoryRetries.has(id)) return [];
        const context = categoryContext(terminal);
        if (!context) return [];
        const fingerprint = digest(context);
        const evidence = terminal.labels[CATEGORY_EVIDENCE];
        if (evidence === PROJECT_EVIDENCE_PREFIX + fingerprint || (!readProject && evidence === fingerprint)) return [];
        return [{ terminal, context, fingerprint }];
      }) : [];
      if (!candidates.length && !folders.length) return;
      pending = new AbortController();
      const { signal } = pending;
      setImmediate(() => {
        void (async () => {
          if (await scan(candidates, signal) || signal.aborted || !folders.length) return;
          await scanFolders(folders, signal);
        })().catch(() => {}).finally(() => { pending = undefined; });
      });
    },
    close() {
      stopped = true;
      pending?.abort();
    },
  };
}
