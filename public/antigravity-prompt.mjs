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
export function agyFooter(screen, allowTrust = false, composing = false) {
  if (screen?.how !== 'screen' || screen.complete !== true || typeof screen.text !== 'string') return null;
  const rows = screen.text.trimEnd().split('\n');
  const footer = rows.at(-1);
  const trust = allowTrust && rows.at(-2)?.trim() === '↑/↓ Navigate · enter Confirm' &&
    rows.some(line => line.trim() === 'Do you trust the contents of this project?');
  if (!trust && !composing && !footer.startsWith('? for shortcuts  ')) return null;
  return /^(?:\? for shortcuts)? {2,}(auto · )?((?:Gemini|Claude|GPT)[\w .+()-]{1,64}?) · (none|low|medium|high|xhigh|max)$/i.exec(footer);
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
