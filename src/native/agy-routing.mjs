import { lstat } from 'node:fs/promises';
import { join } from 'node:path';

// Optional per-user catalog/launcher. An explicit SUPERA_AGY always wins.
// Never look up an adapter relative to the project being opened.
export async function agyAdapter(home, override) {
  if (override || process.platform === 'win32') return override || 'agy';
  if (!home?.startsWith('/')) return 'agy';
  const file = join(home, '.local/bin/supera-agy');
  const info = await lstat(file).catch(() => null);
  return info?.isFile() && info.uid === process.getuid() && (info.mode & 0o100) && !(info.mode & 0o022)
    ? file : 'agy';
}

export const routeKey = 'supera.agyModel';
export const gatewayKey = 'supera.agyGateway';

export function launchArgs(option) {
  // The per-user launcher owns provider selection and process isolation.
  // Unadapted native agy accepts the interactive label, not always its ID.
  return ['--model', option.gateway ? option.id : option.label];
}

export function resumeModel(source) {
  if (source.labels['supera.harness'] !== 'antigravity') return;
  // Always revalidate this ID against the live catalog before launch.
  return source.labels[routeKey] || undefined;
}

// A native picker has no footer. Only accept its explicit current marker,
// never the highlighted search result or an earlier /model command.
export function pickerRoute(screen) {
  if (screen?.how !== 'screen' || !screen.complete || typeof screen.text !== 'string') return;
  const lines = screen.text.trimEnd().split('\n');
  const index = lines.findLastIndex(line => line.trim() === 'Switch Model');
  if (index < 0 || !lines.slice(index + 1, index + 5).some(line => line.trim().startsWith('Search:'))) return;
  const hits = lines.slice(index + 1).flatMap(line => {
    const hit = /^\s*(?:[>❯] )?([a-z0-9][a-z0-9_.:/+-]{0,119})\s+\(current(?: · [^)]{1,20})?\)/i.exec(line);
    return hit ? [hit[1]] : [];
  });
  if (hits.length === 1) return { model: hits[0], picker: true };
}

// Match the gateway's own diagnostic at the end of the last failed turn.
// No request body, credential or raw server error is sent to the UI.
export function gatewayRejected(screen) {
  if (screen?.how !== 'screen' || !screen.complete || typeof screen.text !== 'string') return false;
  const lines = screen.text.trimEnd().split('\n');
  if (!lines.at(-1)?.startsWith('? for shortcuts ') || !lines.at(-2)?.startsWith('──')) return false;
  const tail = lines.slice(-12, -4).join(' ').replace(/\s+/g, ' ').trim();
  return /the API key sent is not an enabled (?:[\w.-]+ )?gateway key\b[^>]{0,300}Error ID: [\w-]+$/i.test(tail);
}

// Inspect the last diagnostic block, not older errors in the restored transcript.
// A quota error is a symptom. The selected model alone is no billing receipt.
export function quotaNotice(screen) {
  if (screen?.how !== 'screen' || !screen.complete || typeof screen.text !== 'string') return;
  const lines = screen.text.trimEnd().split('\n');
  if (lines.at(-1)?.startsWith('? for shortcuts ') && lines.at(-2)?.startsWith('──')) lines.splice(-4);
  else if (lines.some(line => line.trim() === 'Switch Model') && lines.some(line => line.trim().startsWith('Search:'))) {
    lines.splice(lines.findLastIndex(line => line.trim() === 'Switch Model'));
  } else if (lines.some(line => line.trim() === 'Switch model' || line.trim() === '> Switch model') &&
      lines.some(line => line.includes('Upgrade to AI Ultra'))) {
    lines.splice(lines.findLastIndex(line => line.includes('Upgrade to AI Ultra') && !line.endsWith(':')));
  } else return;
  const tail = lines.slice(-14).map(line => line.trim()).filter(Boolean);
  for (let i = tail.length - 1; i >= 0; i--) {
    const line = tail[i].replace(/^[⚠△!\uFE0F\s]+/u, '');
    if (/^(?:Individual quota reached\.|You've reached your Google AI Pro quota limit\.)/i.test(line)) {
      return { reset: /\bResets(?: in)? (\d{1,2}(?:h\d{1,2}m\d{1,2}s|m\d{1,2}s|s|:\d\d [AP]M))\b/i.exec(line)?.[1] || null };
    }
    if (/^(?:>|─{3}|Error ID:|You can upgrade |Upgrade to AI |https:\/\/antigravity\.google\/)/.test(line)) {
      if (line.startsWith('> ')) return;
      continue;
    }
    return;
  }
}

export function describeRoute(current, models) {
  const option = models.find(m => m.id === current.model);
  if (!option?.gateway) return;
  return { id: option.id, label: option.label, channel: option.gateway };
}

// Labels from a previous SuperA build can be missing. In that case accept
// only the active process's exact --model argument from this same catalog.
export function needsGateway(terminal, option, models = []) {
  if (!option?.gateway) return false;
  const active = terminal.labels[gatewayKey];
  if (active) return active !== option.gateway;
  const args = terminal.foreground?.argv ?? [];
  const index = args.indexOf('--model');
  return index < 0 || !models.some(m => m.gateway === option.gateway && m.id === args[index + 1]);
}
