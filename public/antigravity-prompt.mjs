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

// The shortcut hint disappears while composing. Only relax that check
// when matching a known caption and its attachment row, or the trust UI.
export function agyFooter(screen, allowTrust = false, composing = false, working = false) {
  if (screen?.how !== 'screen' || screen.complete !== true || typeof screen.text !== 'string') return null;
  const rows = screen.text.trimEnd().split('\n');
  let footer = rows.at(-1);
  if (working) {
    // Only the live, bordered editor may receive input during generation.
    // Like the shortcuts hint, the cancel hint can vanish during a paste.
    if (footer.startsWith('esc to cancel  ')) footer = footer.slice('esc to cancel'.length);
    else if (!composing || !footer.startsWith('  ')) return null;
  }
  const trust = allowTrust && rows.at(-2)?.trim() === '↑/↓ Navigate · enter Confirm' &&
    rows.some(line => line.trim() === 'Do you trust the contents of this project?');
  if (!working && !trust && !composing && !footer.startsWith('? for shortcuts  ')) return null;
  return /^(?:\? for shortcuts)? {2,}(auto · )?((?:Gemini|Claude|GPT)[\w .+()-]{1,64}?) · (none|low|medium|high|xhigh|max)$/i.exec(footer);
}

// Only a bracketed paste may carry newlines. Reject control sequences
// and native commands even if they start on a continuation line.
export function agyMessage(text) {
  return typeof text === 'string' && /\S/u.test(text) &&
    !/[\u0000-\u0009\u000b-\u001f\u007f-\u009f\u2028\u2029]/u.test(text) &&
    !/(?:^|\n)[^\S\n]*[!/]/u.test(text);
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

// The media row is outside the prompt border. An empty text field alone
// must never authorize sending an attachment the user already staged.
export function matchesAgyPrompt(terminal, screen, count = 0, text = '') {
  const working = terminal.status?.state === 'working';
  const footer = agyFooter(screen, false, Boolean(text), working);
  if (!footer || !Number.isSafeInteger(terminal.cols) || terminal.cols < 20) return false;
  const rows = screen.text.trimEnd().split('\n');
  if (rows.length < 4) return false;
  const rule = rows.at(-2).trimEnd();
  if (rule.length !== terminal.cols || !/^─+$/.test(rule)) return false;
  const top = rows.findLastIndex((row, i) => i < rows.length - 2 && row.trimEnd() === rule);
  if (top < 0 || ((!text || count) && top !== rows.length - 4)) return false;
  const media = rows[top - 1]?.trim() || '';
  if (count) {
    const match = /^▸ 📎 (\d+) media attached(?: \(file, [^()]+, image\/(?:png|jpeg|webp)\))? +\(ctrl\+o to expand\)$/.exec(media);
    if (Number(match?.[1]) !== count) return false;
  } else {
    // A past answer can mention attachments. Check the row directly
    // above the frame and also account for an expanded media list.
    if (/📎|media attached|ctrl\+o to (?:expand|collapse)/i.test(media) ||
        rows.some(row => /^\s*▾\s*📎/.test(row))) return false;
  }
  if (text && !count) return matchesPastedText(rows.slice(top + 1, -2), text);
  const prompt = rows[top + 1].trimEnd();
  if (text) return prompt === '> ' + text.trimEnd();
  if (working) return prompt === '>';
  return prompt === '>' || Boolean(footer[1] &&
    prompt === '> Auto mode: edits & safe commands auto-approved (shift+tab to cycle)');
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
