import { setTimeout as delay } from 'node:timers/promises';
import { basename } from 'node:path';
import { agyForeground, agyIdleDraft, agyPasteToken, agyQueueHint, agyQueueReceipt, agyRedrawing, agyTrustChoice, agyTrustDraft, matchesAgyPrompt } from './antigravity.mjs';
import { readPiModel } from './native-model.mjs';
import { claudeQueueReceipt } from './claude-hook.mjs';
import { claudeEditor, claudeRedrawing, isClaudeProcess, hasClaudeImageFooter } from './native-submit.mjs';

const changed = '目标终端状态已变化。原文已保留。';
const review = '未确认终端中的图片或文字，请先核对，避免重复发送。';
const reviewAgy = '未能核对输入框内容，SuperA 未按回车。请打开终端检查，避免重复粘贴。';
const setupPrompt = /Do you trust the (?:contents|files)|Trust folder|Not logged in|Please run \/login|Sign in to use|Hooks need review|Use Enter to select|Proceed with selected/i;
const waitForPrompt = '请先在终端完成登录或确认，清空输入框后再发送。';
const unconfirmedClaude = '未确认 Claude 输入框为空。原文已保留。';
const draft = (message, fillUnknown = false) => ({ delivery: 'draft', message, ...(fillUnknown && { fillUnknown }) });

// TRAE rotates examples in the empty editor. Its shortcuts hint also has
// to be visible, since a user could type exactly the same text.
const traeEmptyRows = new Set([
  '❯', '❯ Explain this codebase', '❯ Summarize recent commits', '❯ Implement {feature}',
  '❯ Find and fix a bug in @filename', '❯ Write tests for @filename',
  '❯ Improve documentation in @filename', '❯ Run /review on my current changes',
  '❯ Use /skills to list available skills', '❯ Check recently modified functions for compatibility',
  '❯ How many files have been modified?', '❯ Will this algorithm scale well?',
]);

// Only a single ordinary line may be submitted automatically. Never place
// terminal controls, slash commands or shell escapes into a paste.
export function imageCaptionAllowed(text) {
  return typeof text === 'string' && !/[\u0000-\u001f\u007f-\u009f\u2028\u2029]|^\s*[!/]/u.test(text);
}

// Paths are private files produced by stageImages. Neither terminal bytes
// nor the model-facing text come from the browser's recovery controls.
export function imagePlan(harness, paths, text) {
  const caption = text.trim() ? text : '';
  const count = paths.length;
  const raw = paths.join(' ');
  const combine = refs => [caption, ...refs].filter(Boolean).join(' ');
  if (harness === 'antigravity') {
    const steps = [{ paste: raw, count, echo: '' }];
    if (caption) steps.push({ paste: caption, count, echo: caption });
    return { nativeInput: raw, steps };
  }
  if (harness === 'trae') {
    // TRAE only recognizes one path per paste and numbers images itself.
    const chips = [];
    const steps = paths.map((paste, index) => {
      chips.push('[Image #' + (index + 1) + ']');
      return { paste, echo: chips.join(' ') };
    });
    if (caption) steps.push({ paste: caption, echo: chips.join(' ') + ' ' + caption });
    return { nativeInput: paths.join('\n'), steps };
  }
  if (harness !== 'pi' && harness !== 'claude') return null;
  // Pi inserts absolute paths. End Claude's @file token with a space so
  // Enter submits the message instead of selecting a file suggestion.
  const nativeInput = combine(harness === 'pi' ? paths : paths.map(p => '@' + p));
  const paste = harness === 'pi' ? nativeInput : nativeInput + ' ';
  return { nativeInput, steps: [{ paste, echo: nativeInput }] };
}

function foreground(t, harness) {
  const fg = t?.foreground;
  if (t?.state !== 'live' || t.labels?.['supera.harness'] !== harness || !Number.isSafeInteger(t.pid) ||
      t.pid <= 0 || fg?.pid !== t.pid) return false;
  if (harness === 'antigravity') return agyForeground(t);
  if (harness === 'claude') return isClaudeProcess(t) && t.status?.app === 'claude-code';
  // Core identifies TRAE as "traecli" once onboarding finishes. Its
  // foreground executable is usually "traex", and SuperA labels it "trae".
  if (t.status?.app && t.status.app !== harness && !(harness === 'trae' && t.status.app === 'traecli')) return false;
  const name = fg.name?.replace(/\.exe$/i, '');
  if (harness === 'trae') return ['traecli', 'traex'].includes(name);
  if (harness !== 'pi') return false;
  if (name === harness) return true;
  // Pi can appear as node. Do not write to an arbitrary node REPL.
  return name === 'node' && Array.isArray(fg.argv) && fg.argv.slice(0, 2).some(arg =>
    typeof arg === 'string' && basename(arg).replace(/\.js$/, '') === harness);
}

export function isPiProcess(t) {
  return foreground(t, 'pi');
}

// A word can move to the next physical row with or without its separating
// space. Compare every character, allowing only that line-wrap difference.
function exactEcho(rows, expected, indent = '') {
  let rest = expected.trimEnd();
  for (const [i, line] of rows.entries()) {
    if (i && !line.startsWith(indent)) return false;
    const part = line.slice(i ? indent.length : 0).trimEnd();
    if (!part && (expected || rows.length > 1)) return false;
    if (i && rest.startsWith(' ') && !part.startsWith(' ')) rest = rest.slice(1);
    if (!rest.startsWith(part)) return false;
    rest = rest.slice(part.length);
  }
  return rest === '';
}

// Pi's editorPaddingX setting (0–3 columns) indents every editor row, wrapped
// ones included, and the first row shows no blank to measure it against.
// Ignore leading blanks on the first row and take the indentation of the
// others. Pi trims a message on submit, so leading blanks never change what
// a matching draft sends.
function piEcho(body, echo) {
  const wrapped = body.slice(1).filter(row => row.trim());
  const indent = ' '.repeat(wrapped.length ?
    Math.min(3, ...wrapped.map(row => row.length - row.trimStart().length)) : 0);
  return exactEcho([body[0]?.trimStart() ?? '', ...body.slice(1)], echo.trim(), indent);
}

export function matchesImagePrompt(t, screen, step) {
  const harness = t.labels['supera.harness'];
  const cols = t.cols;
  if (!Number.isInteger(cols) || cols < 20 || cols > 1000 || screen?.how !== 'screen' ||
      screen.complete !== true || typeof screen.text !== 'string') return false;
  if (harness === 'antigravity') return matchesAgyPrompt(t, screen, step?.count, step?.echo);
  const rows = screen.text.trimEnd().split('\n').map(row => row.trimEnd());
  const rule = '─'.repeat(cols);
  const footer = rows.at(-1);
  if (harness === 'pi') {
    if (!readPiModel(screen) || !/^(?:~|\/|[A-Za-z]:\\)/.test(rows.at(-2) || '') || rows.at(-3) !== rule) return false;
    const top = rows.lastIndexOf(rule, rows.length - 5);
    if (top < 0 || rows.length < 5 || rows.slice(Math.max(0, top - 3), top).some(row => /esc to (?:interrupt|cancel)/i.test(row))) return false;
    return piEcho(rows.slice(top + 1, -3), step?.echo ?? '');
  }
  if (harness === 'claude') {
    let body;
    if (t.status?.state === 'working') {
      const editor = claudeEditor(t, screen);
      if (!editor || !step) return editor?.empty === true;
      body = editor.body;
    } else {
      if (!['idle', 'done'].includes(t.status?.state) || rows.length < 4 ||
          rows.at(-2) !== rule || !hasClaudeImageFooter(footer)) return false;
      if (!step) return rows.at(-4) === rule && /^ {0,2}❯$/u.test(rows.at(-3));
      const top = rows.lastIndexOf(rule, rows.length - 4);
      if (top < 0) return false;
      body = rows.slice(top + 1, -2);
    }
    if (!/^ {0,2}❯[ \u00a0]/u.test(body[0])) return false;
    body[0] = body[0].replace(/^ {0,2}❯[ \u00a0]/u, '');
    return exactEcho(body, step.echo, '  ');
  }
  if (harness !== 'trae' || rows.length < 5 || rows.at(-3) !== '▀'.repeat(cols)) return false;
  // TRAE can pin the previous question inside the upper border. It is
  // outside the editor. Keep checking every row below it, including wraps.
  const border = '▄'.repeat(cols);
  const top = rows.slice(0, -4).findLastIndex(row => row === border ||
    (row.length >= cols / 2 && /^▄{3,} [^▀\p{Cc}]+ ▄$/u.test(row)));
  if (top < 0) return false;
  const body = rows.slice(top + 1, -3);
  if (!/ · Context \d+% (?:left|unused)$/.test(rows.at(-2)) || !footer.includes('(shift+tab to cycle)')) return false;
  if (!step) return footer.includes('? for shortcuts') && body.length === 1 && traeEmptyRows.has(body[0]);
  while (body[0] === '') body.shift();
  if (!/^❯ /u.test(body[0] || '') || footer.includes('? for shortcuts')) return false;
  if (!step.textOnly && !body[0].startsWith('❯ [Image #1]')) return false;
  body[0] = body[0].slice(2);
  return exactEcho(body, step.echo, '  ');
}

// Check the process, current session generation and prompt again at every
// transition. A partial paste or unconfirmed Enter is never retried.
export async function submitNativeInput(terminal, plan, { newClient, available, created = false, claudeHook, agyHistory, agyInputReceipt, matchUploads }) {
  const harness = terminal.labels['supera.harness'];
  const target = { terminal: terminal.address };
  const client = newClient();
  const current = () => client.request('terminal.get', target, 1000);
  const read = () => client.request('terminal.read', { ...target, lines: 0 }, 1000);
  const same = t => t?.address === terminal.address && t.state === 'live' && t.pid === terminal.pid &&
    t.created_ms === terminal.created_ms && t.cwd === terminal.cwd && available(t);
  const queueing = !created && harness === 'claude' && terminal.status?.state === 'working';
  const agyBusy = !created && harness === 'antigravity' && terminal.status?.state === 'working';
  const canDefer = t => agyBusy && same(t) && agyForeground(t) && t.turn === terminal.turn &&
    ['idle', 'done', 'working'].includes(t.status.state);
  const writable = t => (queueing || agyBusy) ? t.status?.state === 'working' :
    !t.status?.state || ['idle', 'done'].includes(t.status.state);
  const unchanged = t => same(t) && t.turn === terminal.turn && foreground(t, harness) && writable(t);
  let writing = false, submitted = false, agyInput, readyScreen;
  try {
    await client.connect();
    // Core may report a running process well before its first input frame.
    const startup = Date.now() + (created ? 9000 : 800);
    let ready;
    for (;;) {
      const screen = await read();
      const t = await current();
      if (canDefer(t) && (t.status.state !== 'working' || t.status_ms !== terminal.status_ms)) return agyIdleDraft();
      if (!same(t) || t.turn !== terminal.turn ||
          (!created && (t.status_ms !== terminal.status_ms || t.status?.state !== terminal.status?.state))) return draft(changed);
      if (harness === 'antigravity' && agyForeground(t) && agyTrustChoice(screen)) return agyTrustDraft();
      if (t.status?.state === 'blocked') return draft('目标终端在等待确认。原文已保留。');
      if (!writable(t)) return draft(changed);
      const setup = setupPrompt.test(screen?.text || '');
      if (agyBusy && !agyForeground(t)) return draft(changed);
      if (created && harness === 'claude' && setup) return draft(waitForPrompt);
      if (unchanged(t) && matchesImagePrompt(t, screen)) {
        ready = t;
        readyScreen = screen;
        break;
      }
      if (agyBusy && agyRedrawing(screen, t) && Date.now() < startup) {
        await delay(100);
        continue;
      }
      if (agyBusy) return setup ? draft(waitForPrompt) : agyIdleDraft();
      if (queueing && (!claudeRedrawing(t, screen) || Date.now() >= startup)) {
        return draft(unconfirmedClaude);
      }
      if (Date.now() >= startup || (!created && !agyRedrawing(screen, t) && harness === 'antigravity') || setup) {
        return draft(harness === 'claude' && !setup ? unconfirmedClaude : waitForPrompt);
      }
      await delay(created ? 180 : 100);
    }
    // TRAE clears "done" as soon as the next edit appears. Only accept
    // that transition after our paste, still requiring an exact echo.
    const verify = (t, afterPaste = false) => unchanged(t) && t.rows === ready.rows && t.cols === ready.cols &&
      ((t.status_ms === ready.status_ms && t.status?.state === ready.status?.state) ||
       (afterPaste && harness === 'trae' && ready.status?.state === 'done' && t.status?.state === 'idle'));
    const stream = await client.attach(terminal.address, {
      cols: ready.cols, rows: ready.rows, verify, onData() {}, onClose() {},
    });
    let previousQueue, pasteToken;
    async function check(step) {
      const deadline = Date.now() + (step ? 2000 : 750);
      do {
        const screen = await read();
        if (!verify(await current(), Boolean(step))) return false;
        if (!step && created && harness === 'claude' && setupPrompt.test(screen?.text || '')) return false;
        if (matchesImagePrompt(ready, screen, step)) {
          if (queueing && !step) previousQueue = claudeEditor(ready, screen).queue;
          return true;
        }
        if (agyInput && step?.echo && step.paste === step.echo) {
          const token = agyPasteToken(ready, screen, step.count, step.echo);
          if (token) {
            // Require the same isolated token in two frames. Never press
            // Enter on a stale marker, a changed draft, or an extra attachment.
            await delay(60);
            const next = await read();
            if (!verify(await current(), true) || agyPasteToken(ready, next, step.count, step.echo) !== token) return false;
            pasteToken = token;
            return true;
          }
        }
        if (!step && !(queueing ? claudeRedrawing(ready, screen) : agyRedrawing(screen, ready))) return false;
        await delay(60);
      } while (Date.now() < deadline);
      return false;
    }
    const { echo: expected, count } = plan.steps.at(-1);
    const existingQueue = agyBusy && agyQueueHint(ready, readyScreen, true);
    const receipt = queueing && await claudeQueueReceipt(ready, claudeHook, expected);
    const agyReceipt = agyBusy && await agyQueueReceipt(ready, agyHistory, current, expected, count, matchUploads);
    // agy removes terminal newlines from a bracketed paste, including
    // native paste tokens. Keep all internal blank lines and indentation.
    agyInput = harness === 'antigravity' && agyInputReceipt
      ? await agyInputReceipt(ready, expected.replace(/\n+$/, '')).catch(() => null) : null;
    let nextHistoryRead = 0, checkedQueueHint = false;
    // The CLI can finish, resize or repaint while the stream is attaching.
    // Recheck the destination before deferring, and only before the first byte.
    if ((agyBusy && !agyReceipt && !agyInput) || !await check()) {
      if (agyBusy && canDefer(await current())) return agyIdleDraft();
      return draft(changed);
    }
    for (const step of plan.steps) {
      writing = true;
      stream.send(Buffer.from('\x1b[200~' + step.paste + '\x1b[201~'));
      if (!await check(step)) return draft(harness === 'antigravity' ? reviewAgy : review, true);
    }
    submitted = true;
    const submittedAt = Date.now();
    stream.send(Buffer.from('\r'));
    const deadline = Date.now() + (harness === 'antigravity' ? 6000 : 4000);
    do {
      await delay(100);
      const t = await current();
      if (!same(t) || !foreground(t, harness)) break;
      if (agyInput && await agyInput.check().catch(() => false)) return { delivery: 'sent', queued: true };
      // A turn change or queue hint cannot certify what the token expanded to.
      if (pasteToken) continue;
      if (agyBusy) {
        const hint = t.cols === ready.cols && t.rows === ready.rows && agyQueueHint(t, await read(), count > 0 && !expected);
        if (hint && !count && !existingQueue) return { delivery: 'sent', queued: true };
        // A short-lived queue hint may appear entirely between transcript
        // polls. Check it once immediately, still rejecting conflicting turns.
        if ((hint && !checkedQueueHint && !existingQueue) || Date.now() >= nextHistoryRead) {
          if (hint && !existingQueue) checkedQueueHint = true;
          if (await agyReceipt?.(t, hint && !existingQueue)) return { delivery: 'sent', queued: true };
          nextHistoryRead = Date.now() + 500;
        }
        continue;
      }
      if (queueing) {
        // 'working' alone describes the old turn. Claude can absorb a
        // follow-up before the transient queue is ever visible to us.
        const queued = { delivery: 'sent', queued: true, message: '等待 Claude 处理。' };
        if (receipt && await receipt(submittedAt)) return queued;
        if (t.status?.state !== 'working') break;
        const queue = claudeEditor(t, await read())?.queue;
        if (queue && queue.join('\n') !== previousQueue?.join('\n')) {
          const last = queue.findLastIndex(line => /^❯[ \u00a0]/u.test(line));
          if (last >= 0 && exactEcho([queue[last].slice(2), ...queue.slice(last + 1)], expected)) return queued;
        }
        continue;
      }
      if (t.status?.state === 'working' || t.turn > terminal.turn) return { delivery: 'sent' };
      // Pi and TRAE can lack core turn tracking. An exact, verified
      // draft followed by a restored empty prompt is a terminal receipt only.
      if (['pi', 'trae'].includes(harness) && (!t.status?.state || ['idle', 'done'].includes(t.status.state)) &&
          matchesImagePrompt(t, await read())) {
        return { delivery: 'sent', terminalSubmitted: true };
      }
    } while (Date.now() < deadline);
  } catch {
    if (!submitted) return writing ? draft(review, true) : draft(changed);
  } finally {
    if (agyInput) {
      try { await agyInput.close(); } catch {}
    }
    client.close();
  }
  if (harness === 'antigravity' && !plan.nativeInput) {
    return draft('Antigravity 未确认投递结果。请先查看目标终端，原文已保留。', true);
  }
  if (plan.steps[0]?.textOnly) return draft('未确认投递结果，请先查看终端，避免重复发送。', true);
  return draft(plan.nativeInput ? '终端未确认图片投递结果，请先查看目标终端，避免重复发送。'
    : 'Claude 未确认投递结果。请先查看目标终端，原文已保留。', true);
}
