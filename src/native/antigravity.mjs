import { execFile } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { rename, rm, writeFile } from 'node:fs/promises';
import { promisify } from 'node:util';
import { readBounded } from './native-model.mjs';
import { agyFooter, agyMessage } from '../../public/antigravity-prompt.mjs';
export { matchesAgyPrompt, agyTrustChoice, agyMessage, agyReadyState } from '../../public/antigravity-prompt.mjs';

const execute = promisify(execFile);
const modelId = /^[a-z0-9][a-z0-9_.:/+-]{0,119}$/i;

// agy models prints a tab-separated ID and display name. Ignore diagnostics
// and keep arbitrary command output out of the browser.
export function parseAgyModels(output) {
  const models = new Map();
  for (const line of output.split(/\r?\n/)) {
    const [id, label, extra] = line.split('\t');
    if (extra !== undefined || !modelId.test(id) || !label || label.length > 96 ||
        !/^[\p{L}\p{N}][\p{L}\p{N} _.,()·/+:-]*$/u.test(label) || models.has(id)) continue;
    models.set(id, { id, label });
    if (models.size === 128) break;
  }
  return [...models.values()];
}

const previewLifetime = 7 * 24 * 60 * 60 * 1000;

function catalogRows(models) {
  return models.map(({ id, label }) => id + '\t' + label).join('\n');
}

// Persist only accepted rows in the private SuperA state directory. Parse
// them again on read, even when written by a previous version of SuperA.
async function readPreview(file, cli) {
  const snapshot = JSON.parse(await readBounded(file, 128 * 1024));
  if (snapshot?.version !== 1 || snapshot.cli !== cli || !Number.isSafeInteger(snapshot.at) ||
      typeof snapshot.rows !== 'string') return;
  const models = parseAgyModels(snapshot.rows);
  if (models.length && catalogRows(models) === snapshot.rows) {
    return { models, at: snapshot.at, restored: true };
  }
}

async function savePreview(file, cli, { models, at }) {
  const temp = file + '.' + randomUUID();
  try {
    await writeFile(temp, JSON.stringify({ version: 1, cli, at, rows: catalogRows(models) }),
      { flag: 'wx', mode: 0o600 });
    await rename(temp, file);
  } catch (error) {
    // Storage failures must not turn a successful CLI lookup into a failure.
    if (error.code !== 'EEXIST') await rm(temp, { force: true }).catch(() => {});
  }
}

// A cold agy models can take longer than ten seconds. Keep a single
// process in flight even if the user leaves and returns to the picker.
export function agyCatalog(executable, cwd, { run = execute, now = Date.now, cacheFile } = {}) {
  let pending, cached;
  const cli = executable && cacheFile && createHash('sha256').update(executable).digest('hex');
  const restore = cli && readPreview(cacheFile, cli).then(preview => { cached = preview; }).catch(() => {});
  async function refresh() {
    const env = { ...process.env, AGY_CLI_DISABLE_AUTO_UPDATE: 'true' };
    delete env.SUPERA_ROUTE_API_KEY;
    delete env.DEEPSEEK_API_KEY;
    try {
      const { stdout } = await run(executable, ['models'], { cwd, env, timeout: 30000,
        killSignal: 'SIGKILL', windowsHide: true, maxBuffer: 128 * 1024 });
      const models = parseAgyModels(stdout);
      if (!models.length) return { models: [], issue: 'empty' };
      cached = { models, at: now() };
      if (cli) await savePreview(cacheFile, cli, cached);
      return { models };
    } catch (error) {
      // Never send stderr, paths or account diagnostics to the picker.
      return { models: [], issue: error.killed && error.signal === 'SIGKILL' ? 'timeout' : 'unavailable' };
    }
  }

  return async ({ browse = false } = {}) => {
    if (!executable) return { models: [], issue: 'unavailable' };
    if (restore) await restore;
    const age = cached ? now() - cached.at : Infinity;
    if (age >= 0 && age < 60000 && !cached.restored) return { models: cached.models };
    pending ??= refresh().finally(() => { pending = null; });
    // Only browsing may show an older snapshot while refreshing. A new
    // terminal must still validate its model against the fresh CLI list.
    if (browse && age >= 0 && age < previewLifetime) return { models: cached.models, cached: true };
    return pending;
  };
}

export function agyForeground(terminal) {
  return terminal?.state === 'live' && terminal.labels?.['supera.harness'] === 'antigravity' &&
    terminal.status?.app === 'antigravity' && Number.isSafeInteger(terminal.pid) && terminal.pid > 0 &&
    terminal.foreground?.pid === terminal.pid && ['agy', 'agy.exe'].includes(terminal.foreground.name);
}

export function agyTrustDraft() {
  return { delivery: 'draft', waitingFor: 'workspace-trust', message: '请在 Antigravity 终端确认是否信任工作目录。' };
}

export function agyIdleDraft() {
  return { delivery: 'draft', waitingFor: 'antigravity-idle', message: '请检查终端输入框，再重试。' };
}

// The previous turn is already working. Look for a new explicit user
// message in this exact native thread, never the last text in the workspace.
export async function agyQueueReceipt(terminal, history, current, text) {
  if (!history) return;
  const before = await history(terminal, current);
  const last = before?.messages?.findLast(m => m.role === 'user');
  if (!before?.threadId || !last || !Number.isSafeInteger(Number(last.id))) return;
  return async t => {
    const after = await history(t, current);
    return after?.threadId === before.threadId && after.messages.some(m =>
      m.role === 'user' && Number(m.id) > Number(last.id) && m.text === text.trim());
  };
}

// A queued message may not yet be in the transcript. This hint must replace
// the exact echoed text inside the editor, never appear in a past reply.
export function agyQueueHint(terminal, screen) {
  if (!agyFooter(screen, false, false, true)) return false;
  const rows = screen.text.trimEnd().split('\n');
  const rule = '─'.repeat(terminal.cols);
  return rows.at(-4)?.trimEnd() === rule && rows.at(-2)?.trimEnd() === rule &&
    /^> Press (?:↑|up|Up) to edit queued messages$/.test(rows.at(-3)?.trimEnd());
}

export function readAgyModel(screen) {
  const match = agyFooter(screen, true);
  return match ? { model: match[2].trim(), effort: match[3].toLowerCase() } : null;
}

// On a height change agy briefly paints just the footer. herdr can mark
// that one-line frame complete. Never wait out an actual draft or dialog.
export function agyRedrawing(screen) {
  return Boolean(agyFooter(screen)) && !screen.text.trimEnd().includes('\n');
}

// Core’s status-guarded send is reserved for single-line idle turns.
export function canSubmitAgy(terminal, text) {
  return agyForeground(terminal) && terminal.status.state === 'idle' && agyMessage(text) && !text.includes('\n');
}
