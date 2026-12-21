import { homedir } from 'node:os';
import { isAbsolute, join } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { hasNativeModelPrompt, readBounded } from './native-model.mjs';

const ID = /^[a-z0-9][a-z0-9._/:+-]{0,127}(?:\[1m\])?$/i;
const validId = value => typeof value === 'string' && ID.test(value) && !/(?:^|\/)sk-|:\/\//i.test(value);

export async function readClaudeSettings(dir = process.env.CLAUDE_CONFIG_DIR || join(homedir(), '.claude')) {
  if (!isAbsolute(dir)) return {};
  try {
    const raw = await readBounded(join(dir, 'settings.json'), 1024 * 1024);
    return JSON.parse(raw) ?? {};
  } catch {
    return {};
  }
}

export async function readClaudeChoices(dir) {
  return claudeChoices(await readClaudeSettings(dir));
}

export function claudeChoices(settings) {
  const options = settings.modelPicker?.options;
  if (!Array.isArray(options) || options.length > 500) return [];
  const models = [], seen = new Set(), ambiguous = new Set();
  for (const item of options) {
    const id = item?.model;
    if (!validId(id) || (item.label != null && typeof item.label !== 'string')) continue;
    const label = item.label?.trim() || id;
    if (label.length > 160 || /[\p{C}\p{Zl}\p{Zp}]|:\/\/|(?:^|\s)sk-/iu.test(label)) continue;
    // Search may return multiple prefix matches. Never guess from a duplicate display name.
    for (const key of ['id:' + id, 'label:' + label]) {
      if (seen.has(key)) ambiguous.add(key);
      seen.add(key);
    }
    // Keep the exact native label for verification. Only expose this
    // explicit attribution, never arbitrary descriptions or connection data.
    const magpie = typeof item.description === 'string' && /^via magpie$/i.test(item.description.trim());
    models.push({ id, label, ...(magpie && { magpie: true }) });
  }
  return models.filter(({ id, label }) => !ambiguous.has('id:' + id) && !ambiguous.has('label:' + label));
}

// The transcript may omit Claude's context-window suffix. Resolve only a
// display label here. A switch still needs the exact ID and catalog revision.
export function claudeModelDisplay(model, choices) {
  if (!validId(model)) return;
  const base = id => id.replace(/\[1m\]$/i, '');
  const matches = choices.filter(choice => base(choice.id) === base(model));
  const choice = matches.find(item => item.id === model) ?? (matches.length === 1 ? matches[0] : null);
  if (choice) return { id: choice.id, label: choice.label };
}

// Core retains the original launch argv even when Claude changes its process
// title. Only read SuperA's trailing model option on the same foreground process.
export function claudeLaunchModel({ argv, pid, foreground }) {
  if (!Number.isSafeInteger(pid) || pid <= 0 || foreground?.pid !== pid || !Array.isArray(argv)) return null;
  const index = argv.indexOf('--model');
  if (index < 1 || index !== argv.length - 2 || argv.includes('--')) return null;
  const id = argv[index + 1];
  return validId(id) && !/^(unknown|none|no-model|synthetic|null)$|\.\./i.test(id) ? id : null;
}

function picker(screen, cols) {
  if (screen?.complete !== true || screen.how !== 'screen' || typeof screen.text !== 'string') return null;
  const lines = screen.text.trimEnd().split(/\r?\n/).map(line => line.trim());
  const start = lines.lastIndexOf('Select model');
  if (start < 1 || lines[start - 1] !== '─'.repeat(cols)) return null;
  const panel = lines.slice(start + 1);
  const search = panel.find(line => line.startsWith('⌕ '));
  const rows = panel.filter(line => /^❯\s+\d+\.\s+/u.test(line));
  if (!search || rows.length !== 1) return null;
  return { query: search.slice(2), row: rows[0].replace(/^❯\s+\d+\.\s+/u, ''), footer: panel.at(-1) };
}

// Accept only the most recent native receipt directly above the framed input.
export function claudePickerReceipt(screen, cols) {
  if (!hasNativeModelPrompt('claude', cols, screen)) return null;
  const lines = screen.text.trimEnd().split(/\r?\n/).map(line => line.trim());
  const top = lines.lastIndexOf('─'.repeat(cols), lines.length - 4);
  const output = lines.slice(0, top).filter(line => line && !line.endsWith(' · /effort'));
  const id = /^∷ Model set to (\S+) for this session only$/u.exec(output.at(-1))?.[1];
  return validId(id) ? id : null;
}

// The caller checks the physical terminal identity before every write. Enter
// persists a default in Claude Code, so it must never be part of this sequence.
export async function chooseClaudeModel({ option, cols, read, keys, timeout = 1600 }) {
  const { id, label } = option;
  if (!validId(id) || !Number.isInteger(cols) || cols < 48 || cols > 4096) return false;
  async function until(test) {
    const deadline = Date.now() + timeout;
    do {
      if (test(await read())) return true;
      if (Date.now() >= deadline) return false;
      await wait(35);
    } while (true);
  }
  const selected = menu => menu?.query === id && (menu.row === label ||
    menu.row.startsWith(label + '  ') || menu.row.startsWith(label + ' ✔'));
  await keys(['alt+p']);
  if (!await until(screen => {
    const menu = picker(screen, cols);
    return menu?.query === 'Search models…' && menu.footer.endsWith('to navigate · enter to save · esc to cancel');
  })) return false;
  await keys([...id]);
  if (!await until(screen => {
    const menu = picker(screen, cols);
    return selected(menu) && menu.footer.endsWith('to navigate · esc to clear');
  })) return false;
  await keys(['down']);
  if (!await until(screen => {
    const menu = picker(screen, cols);
    return selected(menu) && menu.footer.endsWith('s to use this session only · / to search · enter to save · esc to cancel');
  })) return false;
  await keys(['s']);
  return until(screen => claudePickerReceipt(screen, cols) === id);
}
