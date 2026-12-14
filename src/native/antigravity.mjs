import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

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

export function agyCatalog(executable, cwd) {
  let pending, cached, expires = 0;
  return async () => {
    if (!executable) return [];
    if (Date.now() < expires) return cached;
    if (!pending) {
      const env = { ...process.env, AGY_CLI_DISABLE_AUTO_UPDATE: 'true' };
      delete env.SUPERA_ROUTE_API_KEY;
      delete env.DEEPSEEK_API_KEY;
      pending = execute(executable, ['models'], { cwd, env, timeout: 8000, killSignal: 'SIGKILL',
        windowsHide: true, maxBuffer: 128 * 1024 }).then(({ stdout }) => parseAgyModels(stdout))
        .catch(() => []).then(models => {
          cached = models;
          expires = Date.now() + (models.length ? 60000 : 3000);
          return models;
        }).finally(() => { pending = null; });
    }
    return pending;
  };
}

export function agyForeground(terminal) {
  return terminal?.state === 'live' && terminal.labels?.['supera.harness'] === 'antigravity' &&
    terminal.status?.app === 'antigravity' && Number.isSafeInteger(terminal.pid) && terminal.pid > 0 &&
    terminal.foreground?.pid === terminal.pid && ['agy', 'agy.exe'].includes(terminal.foreground.name);
}

// Only the CLI footer has both the shortcut hint and the active model. A
// model name echoed by the conversation or in a menu is not a receipt.
function agyFooter(screen, allowTrust = false) {
  if (screen?.how !== 'screen' || screen.complete !== true || typeof screen.text !== 'string') return null;
  const rows = screen.text.trimEnd().split('\n');
  const footer = rows.at(-1);
  const trust = allowTrust && rows.at(-2)?.trim() === '↑/↓ Navigate · enter Confirm' &&
    rows.some(line => line.trim() === 'Do you trust the contents of this project?');
  if (!trust && !footer.startsWith('? for shortcuts  ')) return null;
  return /^(?:\? for shortcuts)? {2,}(auto · )?((?:Gemini|Claude|GPT)[\w .+()-]{1,64}?) · (none|low|medium|high|xhigh|max)$/i.exec(footer);
}

export function readAgyModel(screen) {
  const match = agyFooter(screen, true);
  return match ? { model: match[2].trim(), effort: match[3].toLowerCase() } : null;
}

export function agyMessage(text) {
  return typeof text === 'string' && !/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/u.test(text) &&
    /^[^/!\s]/u.test(text.trimStart());
}

export function canSubmitAgy(terminal, text) {
  return agyForeground(terminal) && terminal.status.state === 'idle' && agyMessage(text);
}

export function hasEmptyAgyPrompt(terminal, screen) {
  const footer = agyFooter(screen);
  if (!footer || !Number.isSafeInteger(terminal.cols) || terminal.cols < 20) return false;
  const [top, input, bottom] = screen.text.trimEnd().split('\n').slice(-4);
  const rule = top.trimEnd();
  if (rule.length !== terminal.cols || !/^─+$/.test(rule) || bottom?.trimEnd() !== rule) return false;
  const prompt = input.trimEnd();
  return prompt === '>' || Boolean(footer[1] &&
    prompt === '> Auto mode: edits & safe commands auto-approved (shift+tab to cycle)');
}
