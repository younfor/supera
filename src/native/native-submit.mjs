const CLAUDE_EXECUTABLES = new Set(['claude', 'claude.exe']);
// Long sessions can replace the effort hint with a /clear suggestion
// or a context warning. Match the entire right-hand column.
const CLAUDE_DETAIL_HINT = String.raw`(?:[◐◑◒◓●○◔◕] [\w-]+ · /effort|new task\? /clear to save \d+(?:\.\d+)?[kM]? tokens|(?:100|[1-9]?\d)% until auto-compact)`;
const CLAUDE_IDLE_HINT = new RegExp(String.raw`^(?: · ← for agents)?(?: {2,}${CLAUDE_DETAIL_HINT})?$`, 'u');
const CLAUDE_AGENT_COUNT = String.raw` · ← (?:1 agent|(?:[2-9]|[1-9]\d+) agents)`;
// With background shells Claude can replace the mode shortcut with
// shell and agent counts. Only a working turn may show the interrupt key.
const CLAUDE_SHELL_FOOTER = new RegExp(
  String.raw`^⏵⏵ bypass permissions on( · (?:1 shell|(?:[2-9]|[1-9]\d+) shells)` +
  String.raw`( · esc to interrupt)?${CLAUDE_AGENT_COUNT} · ↓ to manage)(?: {2,}${CLAUDE_DETAIL_HINT})?$`, 'u');
const CLAUDE_PANEL_AGENT_HINT = new RegExp(`^${CLAUDE_AGENT_COUNT} · ↓ to manage$`, 'u');
const CLAUDE_COUNTED_HINT = new RegExp(String.raw`^${CLAUDE_AGENT_COUNT}( {2,}\S.*)?$`, 'u');
const CLAUDE_CLIPBOARD_HINT = /^(?: {2,}Image in clipboard · ctrl\+v to paste)?$/u;
// An agent count alone can also occur when idle. Require an interrupt
// hint and an actual queue marker to recognise the queue placeholder.
const CLAUDE_QUEUE_PLACEHOLDER = /^❯[ \u00a0]Press up to edit queued messages$/u;
const CLAUDE_QUEUE_MARKER = /^(?:⎿\s+)?Queued · ctrl\+enter to send now$/iu;
const CLAUDE_WORKING_HINT = new RegExp(
  String.raw`^(?: · /tasks to see subagents)?(?: · esc to interrupt(?:${CLAUDE_AGENT_COUNT}| · ← for agents)?)?` +
  String.raw`(?: · ↓ to manage)?(?: {2,}(?:Image in clipboard · ctrl\+v to paste|${CLAUDE_DETAIL_HINT}|Advisor Tool \(experimental\) is on and may use more tokens · /advisor))?$`, 'u');
const TERMINAL_CONTROLS_OR_LINE_BREAKS = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/u;
const CLAUDE_FOOTER = /^(?:(?:(?:⏵⏵?|⏸) (?:bypass permissions on|accept edits on|plan mode on|auto mode on) \(shift\+tab to cycle\)|⏸ manual mode on)(?: · \? for shortcuts)?|\? for shortcuts)(.*)$/u;
const CLAUDE_PREFILL_HINT = /^(?: · ← for agents)?(?: {2,}\S.*)?$/u;
const CLAUDE_DRAFT_PLACEHOLDER = /^(?:\[(?:Pasted text|Image) #\d+\b|Press up to edit queued messages$|[•●*]+$)/iu;
const UNRELIABLE_DRAFT_CHARACTERS = /[\p{Cf}\p{Cs}\ufffc\ufffd]/u;

export function isClaudeProcess(terminal) {
  const fg = terminal?.foreground;
  if (CLAUDE_EXECUTABLES.has(fg?.name)) return true;
  // Some native builds set the process title to the version number.
  return /^\d+\.\d+\.\d+$/.test(fg?.name) && terminal.status?.app === 'claude-code' &&
    Number.isSafeInteger(terminal.pid) && terminal.pid > 0 && fg.pid === terminal.pid &&
    Array.isArray(fg.argv) && /^\/.*\/claude$/.test(fg.argv[0]);
}

export function claudeMessage(text) {
  if (typeof text !== 'string' || TERMINAL_CONTROLS_OR_LINE_BREAKS.test(text)) return false;
  const input = text.trimStart();
  return input !== '' && !input.startsWith('/') && !input.startsWith('!') && !CLAUDE_DRAFT_PLACEHOLDER.test(input.trimEnd());
}

export function canSubmitClaude(terminal, text) {
  if (terminal?.state !== 'live' || terminal.labels?.['supera.harness'] !== 'claude' ||
      terminal.status?.app !== 'claude-code' || !['idle', 'working'].includes(terminal.status.state) ||
      !isClaudeProcess(terminal)) return false;
  return claudeMessage(text);
}

// Counted footers allow only known right-hand hints, even during prefill.
function hasCountedAgentHint(suffix, prefill = false) {
  const match = CLAUDE_COUNTED_HINT.exec(suffix);
  if (!match) return false;
  const right = match[1];
  return !right || CLAUDE_IDLE_HINT.test(right) || (prefill && CLAUDE_CLIPBOARD_HINT.test(right));
}

function shellHint(footer, state) {
  const [, hint, interrupt] = CLAUDE_SHELL_FOOTER.exec(footer) || [];
  if (state === 'working' || (!interrupt && (state === 'idle' || state === 'done'))) return hint;
}

// The advisor and clipboard hints can disappear as soon as a file is pasted.
// Only ignore these exact hints while matching the image composer's echo.
export function hasClaudeImageFooter(footer) {
  if (shellHint(footer.trim(), 'idle')) return true;
  const hint = footer.trim().replace(/ +(?:Advisor Tool \(experimental\) is on and may use more tokens · \/advisor|Image in clipboard · ctrl\+v to paste)$/u, '');
  const suffix = CLAUDE_FOOTER.exec(hint)?.[1];
  return suffix !== undefined && (CLAUDE_IDLE_HINT.test(suffix) || hasCountedAgentHint(suffix));
}

export function claudeEditor(terminal, screen) {
  if (screen?.complete !== true || screen.how !== 'screen' || typeof screen.text !== 'string') return null;
  const working = terminal?.status?.state === 'working';
  const lines = screen.text.trimEnd().split('\n');
  let end = lines.length;
  let taskPanel = false;
  if (working) {
    // A collapsed task list ends in "↓ N more". Never skip a loose count,
    // an unrecognised row or a panel belonging to a different agent.
    const tasksEnd = /^ {2}↓ [1-9]\d* more$/u.test(lines[end - 1]) ? end - 1 : end;
    const limit = Math.max(0, tasksEnd - 12);
    end = tasksEnd;
    while (end > limit && /^ {2}◯ \S/u.test(lines[end - 1])) end--;
    if (end !== lines.length) {
      if (end === tasksEnd || end < 6 || lines[end - 1].trimEnd() !== '  ⏺ main' || lines[end - 2].trim() !== '') return null;
      taskPanel = true;
      end -= 2;
    }
  }
  // Retain physical rows so we can verify a paste across line wraps. Only
  // an editor containing a single empty row can accept a new submission.
  if (end < 4) return null;
  const rule = lines[end - 2].trimEnd();
  if (rule.length !== terminal?.cols || !/^─+$/.test(rule)) return null;
  const top = lines.findLastIndex((line, index) => index <= end - 4 && line.trimEnd() === rule);
  const footer = lines[end - 1].trim();
  const shell = shellHint(footer, terminal.status?.state);
  const suffix = shell ?? CLAUDE_FOOTER.exec(footer)?.[1];
  if (top < 0 || suffix === undefined || !(shell || CLAUDE_CLIPBOARD_HINT.test(suffix) ||
      (terminal.status?.state === 'idle' && hasCountedAgentHint(suffix)) ||
      (!working && CLAUDE_IDLE_HINT.test(suffix)) || (working && CLAUDE_WORKING_HINT.test(suffix)) ||
      (taskPanel && CLAUDE_PANEL_AGENT_HINT.test(suffix)))) return null;
  const body = lines.slice(top + 1, end - 2);
  // Typing hides the manage shortcut. Only use that frame to match the
  // exact paste echo, never to establish an empty editor or queue receipt.
  if (taskPanel && !suffix.endsWith(' · ↓ to manage')) {
    return suffix === '' ? { body, empty: false } : null;
  }
  const empty = body.length === 1 && body[0].trim() === '❯';
  if (!working || body.length !== 1 || !CLAUDE_QUEUE_PLACEHOLDER.test(body[0].trim()) ||
      !suffix.includes(' · esc to interrupt')) return { body, empty };
  // Claude can anchor the composer at the bottom, leaving many blank rows
  // between the queue and the spinner. Only scan the current screen section.
  const above = lines.slice(0, top).map(row => row.trim()).filter(Boolean);
  const marker = above.findLastIndex(line => CLAUDE_QUEUE_MARKER.test(line));
  if (marker < 0 || above.length - marker > 8 || above.slice(marker + 1).includes(rule)) return { body, empty };
  const queue = above.slice(0, marker);
  return { body, empty: true, queue };
}

// Detaching a PTY can restore a wider grid before Claude redraws. A complete
// frame at the old width is a reason to re-read, never permission to type.
export function claudeRedrawing(terminal, screen) {
  if (screen?.how !== 'screen') return false;
  if (screen.complete === false) return true;
  if (typeof screen.text !== 'string') return false;
  const cols = screen.text.split('\n').findLast(line => /^─{20,1000} *$/.test(line))?.trimEnd().length;
  return Boolean(cols && cols !== terminal.cols && claudeEditor({ ...terminal, cols }, screen)?.empty);
}

export function hasEmptyClaudePrompt(terminal, screen) {
  return claudeEditor(terminal, screen)?.empty === true;
}

function hasClaudePrefillTerminal(terminal) {
  return terminal?.state === 'live' && terminal.labels?.['supera.harness'] === 'claude' &&
    terminal.status?.app === 'claude-code' && terminal.status.state === 'done' &&
    Number.isSafeInteger(terminal.pid) && terminal.pid > 0 && terminal.foreground?.pid === terminal.pid &&
    isClaudeProcess(terminal) && Number.isSafeInteger(terminal.cols) && terminal.cols > 4;
}

export function canPrefillClaude(terminal, text) {
  if (!hasClaudePrefillTerminal(terminal) || !claudeMessage(text) || text !== text.trimEnd() ||
      UNRELIABLE_DRAFT_CHARACTERS.test(text)) return false;
  // herdr only exposes physical rows, so allow text whose literal echo fits one
  // line. Count non-ASCII characters conservatively and leave room for the cursor.
  let width = 0;
  for (const character of text) {
    width += character <= '\x7f' ? 1 : 2;
    if (width > terminal.cols - 4) return false;
  }
  return true;
}

export function readClaudePrefillPrompt(terminal, snapshot) {
  if (!hasClaudePrefillTerminal(terminal) || snapshot?.complete !== true || snapshot.how !== 'screen' ||
      typeof snapshot.text !== 'string') return null;
  const [top, prompt, bottom, footer] = snapshot.text.trimEnd().split('\n').slice(-4);
  if (!footer || TERMINAL_CONTROLS_OR_LINE_BREAKS.test(footer) || !top || !prompt || !bottom) return null;
  const suffix = CLAUDE_FOOTER.exec(footer.trim())?.[1];
  if (!shellHint(footer.trim(), 'done') &&
      (suffix === undefined || !(CLAUDE_PREFILL_HINT.test(suffix) || hasCountedAgentHint(suffix, true)))) return null;
  const rule = top.trimEnd();
  if (rule.length !== terminal.cols || !/^─+$/u.test(rule) || bottom.trimEnd() !== rule) return null;
  const line = prompt.trimEnd();
  if (/^ {0,2}❯$/u.test(line)) return '';
  const input = /^ {0,2}❯[ \u00a0](.+)$/u.exec(line)?.[1];
  return input && canPrefillClaude(terminal, input) ? input : null;
}
