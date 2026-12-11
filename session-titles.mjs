import { basename } from 'node:path';

const AGENT_HARNESSES = new Map([['claude', 'Claude Code'], ['codex', 'Codex'], ['pi', 'Pi']]);
const TITLE_LEASE = 'supera-title-worker';
const LEASE_MS = 20_000;
const PROBE_INTERVAL_MS = 20_000;
const MODEL_RETRY_MS = 180_000;
const MAX_PROBES_PER_OBSERVATION = 8;
const MAX_CONTEXT = 360;
const RECAP_MARKER = /^\s*※\s+recap:\s*/i;
const RECAP_TRAILER = /\(\s*turn off recaps\b/i;

function compactHint(value) {
  if (typeof value !== 'string') return '';
  const text = value.replace(/[\u0000-\u001f\u007f-\u009f]/g, ' ').replace(/\s+/g, ' ').trim();
  return Array.from(text).slice(0, MAX_CONTEXT).join('');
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
  const generic = new Set([fallback, terminal.labels['supera.title'], workspace, harness, 'Claude', 'claude-code', 'π']
    .filter(Boolean).map(value => value.toLowerCase()));
  if (workspace) {
    generic.add('π - ' + workspace.toLowerCase());
    generic.add(harness.toLowerCase() + ' - ' + workspace.toLowerCase());
  }
  for (const value of [terminal.status?.title, terminal.title, terminal.labels['supera.lastDelivered']]) {
    let hint = compactHint(value);
    if (workspace && hint.endsWith(' | ' + workspace)) hint = hint.slice(0, -workspace.length - 3).trimEnd();
    if (!hint || generic.has(hint.toLowerCase()) ||
        /^(?:好(?:的|吧)?|可以|嗯+|行|继续|收到|ok|yes|thanks|thank you|continue)[\s。！!？?.]*$/iu.test(hint)) continue;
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

export function createSessionTitles({ router, query, defaultTitle, owned }) {
  const tried = new Map();
  let pending;
  let stopped = false;

  function eligible(terminal) {
    if (!owned(terminal) || terminal.state !== 'live' || !AGENT_HARNESSES.has(terminal.labels?.['supera.harness'])) return false;
    const labels = terminal.labels;
    return labels['supera.titleSource'] === 'default' ||
      (labels['supera.titleSource'] === undefined && labels['supera.title'] === defaultTitle(terminal));
  }

  async function unchanged(terminal, key, signal, lease) {
    const current = await query('terminal.get', { terminal: terminal.address }, 2000);
    return eligible(current) && !signal.aborted && Date.now() < lease.until &&
      current.labels['supera.title'] === terminal.labels['supera.title'] && evidenceKey(current) === key;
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

  async function generate(terminal, context, key, signal) {
    const lease = await claim();
    if (!lease) return;
    try {
      const id = terminal.address;
      if (signal.aborted || !await unchanged(terminal, key, signal, lease)) return;
      tried.set(id, { key, until: Date.now() + MODEL_RETRY_MS });
      const title = await router.generateTitle(context, { signal });
      if (!title || title === terminal.labels['supera.title'] || signal.aborted || Date.now() >= lease.until ||
          !await unchanged(terminal, key, signal, lease)) return;
      await query('terminal.label', {
        terminal: id,
        labels: { 'supera.title': title, 'supera.titleSource': 'generated' },
      }, 2000);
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
      tried.set(id, { key, until: Date.now() + PROBE_INTERVAL_MS });
      const hint = sessionContext(terminal, defaultTitle(terminal));
      const recap = canReadRecap(terminal)
        ? claudeRecap(await query('terminal.read', { terminal: id, lines: 0 }, 2000).catch(() => null))
        : '';
      const context = recap || hint;
      if (context && !signal.aborted) {
        await generate(terminal, context, key, signal);
        return;
      }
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
