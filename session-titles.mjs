import { createHash } from 'node:crypto';
import { basename } from 'node:path';

const AGENT_HARNESSES = new Map([['claude', 'Claude Code'], ['codex', 'Codex'], ['pi', 'Pi']]);
const TITLE_LEASE = 'supera-title-worker';
const LEASE_MS = 20_000;
const PROBE_INTERVAL_MS = 20_000;
const MODEL_RETRY_MS = 180_000;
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

export function createSessionTitles({ router, query, defaultTitle, owned, readTitleClues }) {
  const tried = new Map();
  let pending;
  let stopped = false;

  function eligible(terminal) {
    if (!owned(terminal) || terminal.state !== 'live' || !AGENT_HARNESSES.has(terminal.labels?.['supera.harness'])) return false;
    const labels = terminal.labels;
    return labels['supera.titleSource'] === 'default' || labels['supera.titleSource'] === 'generated' ||
      (labels['supera.titleSource'] === undefined && labels['supera.title'] === defaultTitle(terminal));
  }

  async function unchanged(terminal, key, signal, lease) {
    const current = await query('terminal.get', { terminal: terminal.address }, 2000);
    const labels = terminal.labels;
    return eligible(current) && !signal.aborted && Date.now() < lease.until &&
      current.labels['supera.title'] === labels['supera.title'] &&
      current.labels['supera.titleSource'] === labels['supera.titleSource'] &&
      current.labels['supera.titleEvidence'] === labels['supera.titleEvidence'] && evidenceKey(current) === key;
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
    const now = Date.now();
    if (doc.value?.until > now) return null;
    const until = now + LEASE_MS;
    try {
      const updated = await query('doc.set', { name: TITLE_LEASE, value: { until }, version: doc.version }, 2000);
      return { until, version: updated.version };
    } catch (error) {
      if (error.kind === 'conflict') return null;
      throw error;
    }
  }

  async function generate(terminal, context, fingerprint, probe, signal) {
    const lease = await claim();
    if (!lease) return;
    try {
      const id = terminal.address;
      if (signal.aborted || !await unchanged(terminal, probe.key, signal, lease)) return;
      const labels = terminal.labels;
      const currentTitle = labels['supera.titleSource'] === 'generated' ? labels['supera.title'] : undefined;
      const title = await router.generateTitle(context, { currentTitle, signal });
      if (signal.aborted || Date.now() >= lease.until) return;
      if (title !== null && (typeof title !== 'string' || !title)) {
        probe.failedEvidence = fingerprint;
        probe.retryAfter = Date.now() + MODEL_RETRY_MS;
        return;
      }
      // Recaps and summaries can finish after the harness reports its turn
      // complete. Recheck the content as well as the terminal snapshot.
      if (digest(await titleContext(terminal, signal)) !== fingerprint) {
        probe.until = 0;
        return;
      }
      if (!await unchanged(terminal, probe.key, signal, lease)) return;
      delete probe.failedEvidence;
      delete probe.retryAfter;
      const changes = { 'supera.titleEvidence': fingerprint };
      if (title && title !== labels['supera.title']) {
        changes['supera.title'] = title;
        changes['supera.titleSource'] = 'generated';
      }
      await query('terminal.label', { terminal: id, labels: changes }, 2000);
    } finally {
      if (Date.now() < lease.until) {
        await query('doc.set', { name: TITLE_LEASE, value: null, version: lease.version }, 2000).catch(() => {});
      }
    }
  }

  async function scan(candidates, signal) {
    let attempts = 0;
    for (const terminal of candidates) {
      if (signal.aborted || attempts >= MAX_PROBES_PER_OBSERVATION) return;
      const id = terminal.address;
      const key = evidenceKey(terminal);
      const last = tried.get(id);
      if (last?.key === key && last.until > Date.now()) continue;
      attempts++;
      const probe = { ...last, key, until: Date.now() + PROBE_INTERVAL_MS };
      tried.set(id, probe);
      const context = await titleContext(terminal, signal);
      if (!context || signal.aborted) continue;
      const fingerprint = digest(context);
      if (terminal.labels['supera.titleEvidence'] === fingerprint ||
          (probe.failedEvidence === fingerprint && probe.retryAfter > Date.now())) continue;
      await generate(terminal, context, fingerprint, probe, signal);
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
      const preferred = eligibleTerminals.find(terminal => terminal.address === preferredId);
      const candidates = preferred
        ? [preferred, ...eligibleTerminals.filter(terminal => terminal !== preferred)]
        : eligibleTerminals;
      if (!candidates.length) return;
      pending = new AbortController();
      const { signal } = pending;
      setImmediate(() => {
        void scan(candidates, signal).catch(() => {}).finally(() => { pending = undefined; });
      });
    },
    close() {
      stopped = true;
      pending?.abort();
    },
  };
}
