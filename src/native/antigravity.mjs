import { execFile } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { rename, rm, writeFile } from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';
import { promisify } from 'node:util';
import { readBounded } from './native-model.mjs';
import { agyFooter, agyImageCaptionAllowed, agyMessage, agyModelCommand, agyModelMatches, matchesAgyPrompt } from '../../public/antigravity-prompt.mjs';
export { matchesAgyPrompt, agyQueueHint, agyTrustChoice, agyImageCaptionAllowed, agyMessage, agyModelCommand, agyModelMatches, agyReadyState } from '../../public/antigravity-prompt.mjs';

const execute = promisify(execFile);
const modelId = /^[a-z0-9][a-z0-9_.:/+-]{0,119}$/i;

// agy models prints a tab-separated ID and display name. Ignore diagnostics
// and keep arbitrary command output out of the browser.
export function parseAgyModels(output) {
  const models = new Map();
  for (const line of output.split(/\r?\n/)) {
    const [id, label, extra] = line.split('\t');
    if (extra !== undefined || !modelId.test(id) || !label || label.length > 96 ||
        !/^[\p{L}\p{N}][\p{L}\p{N} _.,()·/+:&-]*$/u.test(label) || models.has(id)) continue;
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

  return async ({ browse = false, cachedOnly = false } = {}) => {
    if (!executable) return { models: [], issue: 'unavailable' };
    if (restore) await restore;
    const age = cached ? now() - cached.at : Infinity;
    // Usage rendering must never spawn a CLI or wait for an active lookup.
    if (cachedOnly) return { models: age >= 0 && age < previewLifetime ? cached.models : [] };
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

// agy 1.6.4 stores a large bracketed paste as one native token. The
// count is a pre-submit check only. The caller still needs a fresh, exact
// HandleUserInput receipt. A scrolling editor ("↑ N more lines") isn't a token.
export function agyPasteToken(terminal, screen, count, text) {
  if (!text || typeof screen?.text !== 'string') return;
  const row = screen.text.trimEnd().split('\n').at(-3)?.trimEnd();
  const token = /^> (\[Pasted text #[1-9]\d* (\+[1-9]\d* lines|[1-9]\d* chars)\])$/.exec(row);
  if (!token || !matchesAgyPrompt(terminal, screen, count, token[1])) return;
  const pasted = text.replace(/\n+$/, '');
  const lines = pasted.split('\n').length;
  const chars = Array.from(pasted).length;
  const size = lines > 15 ? '+' + lines + ' lines' : chars > 1000 ? chars + ' chars' : null;
  if (token[2] === size) return token[1];
}

export function agyTrustDraft() {
  return { delivery: 'draft', waitingFor: 'workspace-trust', message: '请在 Antigravity 终端确认是否信任工作目录。' };
}

export function agyIdleDraft() {
  return { delivery: 'draft', waitingFor: 'antigravity-idle', message: '请检查终端输入框，再重试。' };
}

// The previous turn is already working. Look for a new explicit user
// message in this exact native thread, never the last text in the workspace.
export async function agyQueueReceipt(terminal, history, current, text, count = 0, matchUploads) {
  if (!history) return;
  const before = await history(terminal, current);
  const last = before?.messages?.findLast(m => m.role === 'user');
  if (!before?.threadId || !last || !Number.isSafeInteger(Number(last.id))) return;
  const expected = ((count ? '[图片 ×' + count + '] ' : '') + text.trim()).trimEnd();
  return async (t, queueHint = false) => {
    const after = await history(t, current);
    if (after?.threadId !== before.threadId) return false;
    const fresh = after.messages.filter(m => m.role === 'user' && Number(m.id) > Number(last.id));
    // A new queue hint can precede the transcript. Once a new prompt is
    // recorded, don't let a generic hint mask a dropped or different image.
    if (!fresh.length) return queueHint;
    for (const m of fresh) {
      if (m.text.trimEnd() === expected && (!count || await matchUploads?.(after.threadId, m))) return true;
    }
    return false;
  };
}

// Background tasks add a footer suffix and a separate task strip. Normalize
// only for model controls. Message delivery keeps the original prompt checks.
function modelScreen(screen, cols) {
  if (!screen?.complete || screen.how !== 'screen' || typeof screen.text !== 'string') return screen;
  const rows = screen.text.trimEnd().split('\n');
  if (!/ · [1-9]\d* task\(s\) · \/tasks$/.test(rows.at(-1))) return screen;
  rows[rows.length - 1] = rows.at(-1).replace(/ · [1-9]\d* task\(s\) · \/tasks$/, '');
  const rule = Number.isSafeInteger(cols) && cols >= 20 && cols <= 4096 && '─'.repeat(cols);
  if (rule && rows.at(-2)?.trimEnd() === rule && rows.at(-4)?.trimEnd() === rule &&
      /^\s*[●•]\s+\[\d\d:\d\d:\d\d\] .+\s+running\s*$/.test(rows.at(-3))) {
    rows.splice(-3, 2);
  }
  return { ...screen, text: rows.join('\n') };
}

export function readAgyModel(screen) {
  const view = modelScreen(screen);
  const match = agyFooter(view, true) || agyFooter(view, false, true, true);
  if (!match) return null;
  const effort = match[3]?.toLowerCase() || null;
  return effort ? { model: match[2].trim(), effort } : { model: match[2].trim() };
}

// agy applies `/model <id>` in place, so the switch needs no new session and
// no interactive picker. Only an empty editor may receive the command, and an
// unconfirmed result is never retried.
export async function chooseAgyModel({ terminal, option, read, send, keys, timeout = 3500, interval = 120 }) {
  const screen = await read();
  const prompt = modelScreen(screen, terminal.cols);
  const background = terminal.status?.state === 'working';
  if (background && (prompt === screen || !agyFooter(prompt))) return { status: 'unavailable' };
  const editor = background ? { ...terminal, status: { ...terminal.status, state: 'idle' } } : terminal;
  if (!matchesAgyPrompt(editor, prompt)) return { status: 'unavailable' };
  const command = option ? agyModelCommand(option.id) : '/model';
  if (!command) return { status: 'invalid' };
  const state = terminal.status?.state;
  await send({ text: command, ...((state === 'idle' || background) ? { if: state } : {}), force: false, wait: false });
  if (!option) return { status: 'requested' };
  const deadline = Date.now() + timeout;
  let view;
  do {
    await delay(interval);
    view = await read().catch(() => null);
    if (agyModelMatches(option, readAgyModel(view))) return { status: 'switched', model: option.id };
  } while (Date.now() < deadline);
  // An unknown argument leaves agy's own picker open instead of a receipt.
  if (!background && view && !matchesAgyPrompt(terminal, view)) await keys(['esc']).catch(() => {});
  return { status: 'unconfirmed' };
}

// On a height or width change agy briefly paints an incomplete frame, a
// footer-only repaint, or an editor drawn for the previous column width.
// Never wait out an actual draft or dialog.
export function agyRedrawing(screen, terminal) {
  if (screen?.how !== 'screen') return false;
  if (screen.complete !== true) return true;
  if (typeof screen.text !== 'string') return false;
  const text = screen.text.trimEnd();
  if (!text) return true;
  if (!text.includes('\n')) {
    // A queue footer can arrive alone between two complete editor frames. It
    // is only a reason to keep reading, never evidence that the editor is empty.
    return /^ {2}Press (?:↑|up|Up) to edit queued messages/.test(text) ||
      Boolean(agyFooter(screen) || agyFooter(screen, false, true, true));
  }
  const cols = Number.isSafeInteger(terminal?.cols) ? terminal.cols : null;
  if (!cols) return false;
  const oldCols = text.split('\n').findLast(line => /^─{20,1000} *$/.test(line))?.trimEnd().length;
  return Boolean(oldCols && oldCols !== cols && matchesAgyPrompt({ ...terminal, cols: oldCols }, screen));
}

// Core’s status-guarded send is reserved for single-line idle turns.
export function canSubmitAgy(terminal, text) {
  return agyForeground(terminal) && terminal.status.state === 'idle' && agyMessage(text) && !text.includes('\n');
}
