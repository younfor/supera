import { execFile } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';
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

// The shortcut hint disappears while composing. Only relax that check
// when matching a known caption and its attachment row, or the trust UI.
function agyFooter(screen, allowTrust = false, composing = false) {
  if (screen?.how !== 'screen' || screen.complete !== true || typeof screen.text !== 'string') return null;
  const rows = screen.text.trimEnd().split('\n');
  const footer = rows.at(-1);
  const trust = allowTrust && rows.at(-2)?.trim() === '↑/↓ Navigate · enter Confirm' &&
    rows.some(line => line.trim() === 'Do you trust the contents of this project?');
  if (!trust && !composing && !footer.startsWith('? for shortcuts  ')) return null;
  return /^(?:\? for shortcuts)? {2,}(auto · )?((?:Gemini|Claude|GPT)[\w .+()-]{1,64}?) · (none|low|medium|high|xhigh|max)$/i.exec(footer);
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

export function canSubmitAgy(terminal, text, withImages = false) {
  return agyForeground(terminal) && terminal.status.state === 'idle' && (agyMessage(text) || (withImages && text === ''));
}

// The media row is outside the prompt border. An empty text field alone
// must never authorize sending an attachment the user already staged.
export function matchesAgyPrompt(terminal, screen, count = 0, text = '') {
  const footer = agyFooter(screen, false, Boolean(text));
  if (!footer || !Number.isSafeInteger(terminal.cols) || terminal.cols < 20) return false;
  const rows = screen.text.trimEnd().split('\n');
  const [top, input, bottom] = rows.slice(-4);
  if (rows.length < 4) return false;
  const rule = top.trimEnd();
  if (rule.length !== terminal.cols || !/^─+$/.test(rule) || bottom?.trimEnd() !== rule) return false;
  const media = rows.at(-5)?.trim() || '';
  if (count) {
    const match = /^▸ 📎 (\d+) media attached(?: \(file, [^()]+, image\/(?:png|jpeg|webp)\))? +\(ctrl\+o to expand\)$/.exec(media);
    if (Number(match?.[1]) !== count) return false;
  } else {
    // A past answer can mention attachments. Check the row directly
    // above the frame and also account for an expanded media list.
    if (/📎|media attached|ctrl\+o to (?:expand|collapse)/i.test(media) ||
        rows.some(row => /^\s*▾\s*📎/.test(row))) return false;
  }
  const prompt = input.trimEnd();
  if (text) return prompt === '> ' + text.trimEnd();
  return prompt === '>' || Boolean(footer[1] &&
    prompt === '> Auto mode: edits & safe commands auto-approved (shift+tab to cycle)');
}

// agy treats a paste containing both a caption and file paths as plain
// text. Use one path-only paste, wait for native attachment recognition,
// then verify the complete draft immediately before the single Enter.
export async function submitAgyImages(terminal, text, { newClient, paths, count }, verify) {
  const client = newClient();
  const target = { terminal: terminal.address };
  const current = () => client.request('terminal.get', target, 1000);
  const check = async (expected, caption, waitMs) => {
    const deadline = Date.now() + waitMs;
    do {
      const screen = await client.request('terminal.read', { ...target, lines: 0 }, 1000);
      if (!verify(await current())) return false;
      if (matchesAgyPrompt(terminal, screen, expected, caption)) return true;
      if (!expected && !agyRedrawing(screen)) return false;
      await delay(60);
    } while (Date.now() < deadline);
    return false;
  };
  let writing = false, submitted = false;
  const partial = { delivery: 'draft', fillUnknown: true, message: '未确认终端中的图片或文字，请先核对，避免重复发送。' };
  const changed = { delivery: 'draft', message: '目标终端状态已变化。原文已保留。' };
  try {
    await client.connect();
    const stream = await client.attach(terminal.address, {
      cols: terminal.cols, rows: terminal.rows, verify, onData() {}, onClose() {},
    });
    const paste = value => stream.send(Buffer.from('\x1b[200~' + value + '\x1b[201~'));
    if (!await check(0, '', 750)) return changed;
    writing = true;
    paste(paths);
    if (!await check(count, '', 2000)) return partial;
    if (text) {
      paste(text);
      if (!await check(count, text, 2000)) return partial;
    }
    submitted = true;
    stream.send(Buffer.from('\r'));
    const deadline = Date.now() + 4000;
    do {
      await delay(100);
      const now = await current();
      if (!agyForeground(now) || now.pid !== terminal.pid || now.created_ms !== terminal.created_ms ||
          now.address !== terminal.address || now.cwd !== terminal.cwd) break;
      if (now.status.state === 'working' || now.turn > terminal.turn) return { delivery: 'sent' };
    } while (Date.now() < deadline);
  } catch {
    if (!submitted) return writing ? partial : changed;
  } finally {
    client.close();
  }
  // An Enter without an observed turn is ambiguous. Never replay it.
  return { delivery: 'draft', fillUnknown: true, message: 'Antigravity 未确认投递结果。请先查看目标终端，原文已保留。' };
}
