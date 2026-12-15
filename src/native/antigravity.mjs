import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { agyFooter } from '../../public/antigravity-prompt.mjs';
export { matchesAgyPrompt, agyTrustChoice } from '../../public/antigravity-prompt.mjs';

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

// A cold agy models can take longer than ten seconds. Keep a single
// process in flight even if the user leaves and returns to the picker.
export function agyCatalog(executable, cwd, { run = execute, now = Date.now } = {}) {
  let pending, cached;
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
      return { models };
    } catch (error) {
      // Never send stderr, paths or account diagnostics to the picker.
      return { models: [], issue: error.killed && error.signal === 'SIGKILL' ? 'timeout' : 'unavailable' };
    }
  }

  return async ({ browse = false } = {}) => {
    if (!executable) return { models: [], issue: 'unavailable' };
    const age = cached ? now() - cached.at : Infinity;
    if (age >= 0 && age < 60000) return { models: cached.models };
    pending ??= refresh().finally(() => { pending = null; });
    // Only browsing may show an older snapshot while refreshing. A new
    // terminal must still validate its model against the fresh CLI list.
    if (browse && age >= 0 && age < 600000) return { models: cached.models, cached: true };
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

export function readAgyModel(screen) {
  const match = agyFooter(screen, true);
  return match ? { model: match[2].trim(), effort: match[3].toLowerCase() } : null;
}

// On a height change agy briefly paints just the footer. herdr can mark
// that one-line frame complete. Never wait out an actual draft or dialog.
export function agyRedrawing(screen) {
  return Boolean(agyFooter(screen)) && !screen.text.trimEnd().includes('\n');
}

export function agyMessage(text) {
  return typeof text === 'string' && !/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/u.test(text) &&
    /^[^/!\s]/u.test(text.trimStart());
}

export function canSubmitAgy(terminal, text) {
  return agyForeground(terminal) && terminal.status.state === 'idle' && agyMessage(text);
}
