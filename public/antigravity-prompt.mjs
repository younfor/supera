// Both the terminal renderer and the server inspect the current screen.
// A model footer can already be present before the user trusts a workspace.
export function agyTrustChoice(screen) {
  if (screen?.how !== 'screen' || screen.complete !== true || typeof screen.text !== 'string') return null;
  const rows = screen.text.trimEnd().split('\n').slice(-18).map(line => line.trim()).filter(Boolean);
  const end = rows.lastIndexOf('↑/↓ Navigate · enter Confirm');
  if (end < 3 || end < rows.length - 2 ||
      !rows.slice(0, end - 2).includes('Do you trust the contents of this project?')) return null;
  const yes = rows[end - 2], no = rows[end - 1];
  if (yes === '> Yes, I trust this folder' && no === 'No, exit') return 'yes';
  if (no === '> No, exit' && yes === 'Yes, I trust this folder') return 'no';
  return null;
}

const modelFooterWithEffort = /^(?:\? for shortcuts +| {2,})(auto · )?([\p{L}\p{N}][\p{L}\p{N} _.,()·/+:&-]{0,95}?) · (none|low|medium|high|xhigh|max)$/iu;
const modelFooterPlain = /^(?:\? for shortcuts +| {2,})(auto · )?([\p{L}\p{N}][\p{L}\p{N} _.,()·/+:&-]{1,95})$/iu;

function matchModelFooter(footer) {
  const withEffort = modelFooterWithEffort.exec(footer);
  if (withEffort) return withEffort;
  const plain = modelFooterPlain.exec(footer);
  if (!plain) return null;
  const model = plain[2].trim();
  if (/ · (?:none|low|medium|high|xhigh|max)\s+\S/i.test(model)) return null;
  const paren = /^(.+?)\s+\((none|low|medium|high|xhigh|max)\)$/i.exec(model);
  if (paren) return [plain[0], plain[1], paren[1], paren[2]];
  const colon = /^(.+?):(none|low|medium|high|xhigh|max)$/i.exec(model);
  if (colon) return [plain[0], plain[1], model, colon[2]];
  const dashEffort = /^([a-z0-9][a-z0-9_.:/+-]*)-(none|low|medium|high|xhigh|max)$/i.exec(model);
  if (dashEffort && /[\d-]/.test(dashEffort[1])) return [plain[0], plain[1], model, dashEffort[2]];
  const hasModelShape = model.includes(' · ') || model.includes('/') ||
    /^[a-z0-9]+(?:[._-][a-z0-9]+){2,}$/i.test(model) ||
    (Boolean(plain[1]) && /[\d\s/·:-]/.test(model));
  return hasModelShape ? [plain[0], plain[1], model, undefined] : null;
}

// The shortcut hint disappears while composing. During generation the
// full-width editor can also outlive the cancel hint while tools are busy.
export function agyFooter(screen, allowTrust = false, composing = false, working = false) {
  if (screen?.how !== 'screen' || screen.complete !== true || typeof screen.text !== 'string') return null;
  const rows = screen.text.trimEnd().split('\n');
  let footer = rows.at(-1);
  if (working) {
    // Only the live, bordered editor may receive input during generation.
    // Like the shortcuts hint, the cancel hint can vanish during a paste.
    if (footer.startsWith('esc to cancel  ')) footer = footer.slice('esc to cancel'.length);
    else if (!composing || !footer.startsWith('  ')) return null;
    // While composing, the native queue hint can precede the model footer.
    // Remove only that exact hint before validating the remaining footer.
    footer = footer.replace(/^ {2}Press (?:↑|up|Up) to edit queued messages(?= {2,})/, '  ');
  }
  const trust = allowTrust && rows.at(-2)?.trim() === '↑/↓ Navigate · enter Confirm' &&
    rows.some(line => line.trim() === 'Do you trust the contents of this project?');
  if (!working && !trust && !composing && !footer.startsWith('? for shortcuts ')) return null;
  return matchModelFooter(footer);
}

// Only a bracketed paste may carry newlines. Reject control sequences
// and native commands even if they start on a continuation line.
export function agyMessage(text) {
  return typeof text === 'string' && /\S/u.test(text) &&
    !/[\u0000-\u0009\u000b-\u001f\u007f-\u009f\u2028\u2029]/u.test(text) &&
    !/(?:^|\n)[^\S\n]*[!/]/u.test(text);
}

// Image attachments may be sent alone or with a multiline caption.
export function agyImageCaptionAllowed(text) {
  return typeof text === 'string' && (!text.trim() || agyMessage(text));
}

// `/model <id>` is a documented agy command. Only a catalog ID may follow it,
// so a pasted command can never carry a prompt or a second argument.
export function agyModelCommand(id) {
  return typeof id === 'string' && /^[a-z0-9][a-z0-9_.:/+-]{0,119}$/i.test(id) ? '/model ' + id : null;
}

const modelEfforts = new Set(['none', 'low', 'medium', 'high', 'xhigh', 'max']);

// The footer prints the model name without the catalog's effort suffix, while
// a confirmed switch reports the catalog ID. Accept either spelling.
export function agyModelMatches(option, current) {
  if (!option?.label || !current?.model) return false;
  const shown = current.model.trim().toLowerCase();
  if (option.id && shown === option.id.toLowerCase()) return true;
  const label = option.label.trim().toLowerCase();
  if (shown === label) return true;
  const strip = value => value.replace(/\s*\([^()]*\)\s*$/, '').replace(/:(?:none|low|medium|high|xhigh|max)$/i, '').trim().toLowerCase();
  if (strip(shown) !== strip(label)) return false;
  const extract = value => /\(([^()]*)\)\s*$/.exec(value)?.[1] || /:([a-z]+)$/i.exec(value)?.[1];
  const effort = extract(label);
  const shownEffort = extract(shown);
  if (modelEfforts.has(shownEffort) && shownEffort !== effort) return false;
  return !modelEfforts.has(effort) || current.effort === effort;
}

export function agyReadyState(state) {
  return state === 'idle' || state === 'done';
}

// agy indents continuation rows by two cells. A soft wrap may consume
// a space, but each explicit newline must start a new physical row.
function matchesPastedText(rows, text) {
  let index = 0;
  for (const line of text.split('\n')) {
    let rest = line.trimEnd();
    do {
      const row = rows[index]?.trimEnd();
      const prefix = index++ ? '  ' : '> ';
      if (!rest) {
        if (row !== prefix.trimEnd()) return false;
        break;
      }
      if (!row?.startsWith(prefix)) return false;
      const part = row.slice(prefix.length);
      if (!part || !rest.startsWith(part)) return false;
      rest = rest.slice(part.length);
      if (rest.startsWith(' ') && !rows[index]?.startsWith('   ')) rest = rest.slice(1);
    } while (rest);
  }
  return index === rows.length;
}

function editorFrame(terminal, screen) {
  if (screen?.how !== 'screen' || screen.complete !== true || typeof screen.text !== 'string' ||
      !Number.isSafeInteger(terminal.cols) || terminal.cols < 20) return;
  const rows = screen.text.trimEnd().split('\n');
  if (rows.length < 4) return;
  const rule = rows.at(-2).trimEnd();
  if (rule.length !== terminal.cols || !/^─+$/.test(rule)) return;
  const top = rows.findLastIndex((row, i) => i < rows.length - 2 && row.trimEnd() === rule);
  if (top < 0) return;
  const media = rows[top - 1]?.trim() || '';
  // Ignore mentions in past answers and collapsed tool rows ("● Ran ... (ctrl+o to expand)"),
  // but never an unexpanded or expanded attachment list.
  const attached = /📎|media attached/i.test(media) ||
    rows.some(row => /^\s*▾\s*📎/.test(row));
  return { rows, top, media, attached };
}

const autoPrompt = '> Auto mode: edits & safe commands auto-approved (shift+tab to cycle)';

// A queue hint replaces either the cancel hint below an empty editor or
// the prompt itself. It may authorize another paste, but an existing hint
// is not a receipt for the next message.
export function agyQueueHint(terminal, screen, imageOnly = false) {
  if (terminal.status?.state !== 'working') return false;
  const frame = editorFrame(terminal, screen);
  if (!frame || frame.attached || frame.top !== frame.rows.length - 4) return false;
  const prompt = frame.rows.at(-3).trimEnd();
  const footer = frame.rows.at(-1).trimStart();
  const hint = /^Press (?:↑|up|Up) to edit queued messages$/;
  // Pasting only a file never types into the text field, so the placeholder
  // can survive Enter. Require both the new queue footer and its auto badge.
  if (prompt === '>' || (imageOnly && prompt === autoPrompt)) {
    // The queue hint can replace the whole footer, including the model name.
    // An ordinary empty prompt needs no additional badge in that frame.
    if (prompt === '>' && hint.test(footer.trimEnd())) return true;
    const end = footer.indexOf('  ');
    if (end < 1 || !hint.test(footer.slice(0, end))) return false;
    const model = matchModelFooter(footer.slice(end));
    return Boolean(model && (prompt === '>' || model[1]));
  }
  return prompt.startsWith('> ') && hint.test(prompt.slice(2)) &&
    Boolean(agyFooter(screen, false, false, true));
}

// The media row is outside the prompt border. An empty text field alone
// must never authorize sending an attachment the user already staged.
export function matchesAgyPrompt(terminal, screen, count = 0, text = '') {
  const working = terminal.status?.state === 'working';
  const queued = working && agyQueueHint(terminal, screen, true);
  // Antigravity CLI 1.6+ can render an exact bare "? for shortcuts" footer on a
  // fresh idle session (e.g. before model metadata arrives or with certain --model flags).
  const bareShortcuts = !working && !text && screen?.how === 'screen' && screen.complete === true &&
    typeof screen.text === 'string' && screen.text.trimEnd().split('\n').at(-1)?.trimEnd() === '? for shortcuts';
  const footer = agyFooter(screen, false, Boolean(text || working), working) || ((queued || bareShortcuts) ? [] : null);
  const frame = footer && editorFrame(terminal, screen);
  if (!frame) return false;
  const { rows, top, media, attached } = frame;
  if (!text && top !== rows.length - 4) return false;
  if (count) {
    const match = /^▸ 📎 (\d+) media attached(?: \(file, [^()]+, image\/(?:png|jpeg|webp)\))? +\(ctrl\+o to expand\)$/.exec(media);
    if (Number(match?.[1]) !== count) return false;
  } else if (attached) return false;
  if (text) return matchesPastedText(rows.slice(top + 1, -2), text);
  const prompt = rows[top + 1].trimEnd();
  // The native editor accepts another message while earlier messages are
  // queued. Only its exact empty queue frame is writable; typed drafts,
  // attachments and dialogs still fail the checks above.
  if (queued) return true;
  // The auto-mode placeholder can remain visible during generation. Only
  // accept it with the corresponding shortcut/cancel hint, never typed text.
  return prompt === '>' || Boolean(footer[1] && (!working || rows.at(-1).startsWith('esc to cancel  ')) &&
    prompt === autoPrompt);
}

// Read the live buffer, never the user's scrollback. Only called for a
// pending Antigravity draft, never during ordinary terminal streaming.
export function agyVisiblePrompt(terminal) {
  const buffer = terminal?.buffer?.active;
  if (!buffer) return null;
  const rows = [];
  for (let i = buffer.baseY; i < buffer.baseY + terminal.rows; i++) {
    rows.push(buffer.getLine(i)?.translateToString(true) ?? '');
  }
  const screen = { how: 'screen', complete: true, text: rows.join('\n') };
  return agyTrustChoice(screen) || (matchesAgyPrompt(terminal, screen) ? 'ready' : null);
}
