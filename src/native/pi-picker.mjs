import { homedir } from 'node:os';
import { isAbsolute, join } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { readBounded } from './native-model.mjs';

const providerKey = /^[a-z0-9][\w.-]{0,47}$/i;
const modelKey = /^[a-z0-9][\w.:/+-]{0,127}(?:\[1m\])?$/i;

// Only read the optional local model definitions. Pi's native selector
// remains authoritative for logged-in built-ins and actual availability.
export async function readPiChoices(dir = process.env.PI_CODING_AGENT_DIR || join(homedir(), '.pi', 'agent')) {
  if (!isAbsolute(dir)) return [];
  try {
    const { providers } = JSON.parse(await readBounded(join(dir, 'models.json'), 1024 * 1024));
    const options = new Map();
    for (const [provider, config] of Object.entries(providers)) {
      if (!providerKey.test(provider) || /^sk-/i.test(provider) || !Array.isArray(config?.models)) continue;
      for (const model of config.models) {
        const key = model?.id;
        if (typeof key !== 'string' || !modelKey.test(key) || /(?:^|\/)sk-|:\/\//i.test(key)) continue;
        const id = provider + '/' + key;
        const label = typeof model.name === 'string' && model.name.trim() ? model.name.trim() : key;
        if (label.length > 160 || /[\p{Cc}\p{Zl}\p{Zp}]/u.test(label)) continue;
        options.set(id, options.has(id) ? null : { id, label, provider, magpie: /^magpie$/i.test(provider) });
        if (options.size > 500) return [];
      }
    }
    return [...options.values()].filter(Boolean);
  } catch {
    return [];
  }
}

// Pi's Enter persists the default. Only narrow the native list after the
// selector has actually opened. Leave that final decision to the user.
function piPanel(screen) {
  if (screen?.complete !== true || screen.how !== 'screen' || typeof screen.text !== 'string') return null;
  const rows = screen.text.trimEnd().split('\n').slice(-26).map(line => line.trim());
  // Pi keeps its working directory and usage footer below the selector.
  const border = rows.at(-3);
  if (!/^─{40,}$/u.test(border)) return null;
  const start = rows.lastIndexOf(border, rows.length - 4);
  if (start < 0) return null;
  const panel = rows.slice(start + 1, -3).filter(Boolean);
  if (panel[0] === 'Scope: all | scoped' && panel[1]?.endsWith('scope (all/scoped)')) panel.splice(0, 2);
  else if (panel.shift() !== 'Only showing models from configured providers. Use /login to add providers.') return null;
  const selected = panel.filter(line => /^→ \S+ \[[\w.-]+\]( ✓)?$/u.test(line));
  return selected.length === 1 ? { input: panel[0], row: selected[0].replace(/ ✓$/u, '') } : null;
}

export async function filterPiPicker({ read, keys, option, timeout = 1200 }) {
  const deadline = Date.now() + timeout;
  let typed = false;
  do {
    const panel = piPanel(await read());
    if (!typed && panel?.input === '>') {
      await keys([...option.id]);
      typed = true;
    } else if (typed && panel?.input === '> ' + option.id) {
      return panel.row === '→ ' + option.id.slice(option.provider.length + 1) + ' [' + option.provider + ']';
    }
    if (Date.now() >= deadline) return false;
    await wait(40);
  } while (true);
}
