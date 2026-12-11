const CLAUDE_EXECUTABLES = new Set(['claude', 'claude.exe']);
const CLAUDE_FOOTER_PREFIX = /^(?:⏵⏵? (?:bypass permissions on|accept edits on|plan mode on|auto mode on) \(shift\+tab to cycle\)|\? for shortcuts)/u;
const CLAUDE_CLIPBOARD_HINT = /^(?: {2,}Image in clipboard · ctrl\+v to paste)?$/u;
const CLAUDE_WORKING_HINT = /^(?: · \/tasks to see subagents)?(?: · esc to interrupt)?(?: · ↓ to manage)?(?: {2,}Image in clipboard · ctrl\+v to paste)?$/u;
const TERMINAL_CONTROLS_OR_LINE_BREAKS = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/u;

export function canSubmitClaude(terminal, text) {
  if (terminal?.state !== 'live' || terminal.labels?.['supera.harness'] !== 'claude' ||
      terminal.status?.app !== 'claude-code' || !['idle', 'working'].includes(terminal.status.state) ||
      !CLAUDE_EXECUTABLES.has(terminal.foreground?.name)) return false;
  if (typeof text !== 'string' || TERMINAL_CONTROLS_OR_LINE_BREAKS.test(text)) return false;
  const input = text.trimStart();
  return input !== '' && !input.startsWith('/') && !input.startsWith('!');
}

export function hasEmptyClaudePrompt(terminal, screen) {
  if (screen?.complete !== true || screen.how !== 'screen' || typeof screen.text !== 'string') return false;
  const working = terminal?.status?.state === 'working';
  const lines = screen.text.trimEnd().split('\n');
  let end = lines.length;
  if (working) {
    // Claude can draw a task panel below its composer. Only strip a complete, known panel at the bottom.
    const limit = Math.max(0, end - 12);
    while (end > limit && /^ {2}◯ \S/u.test(lines[end - 1])) end--;
    if (end !== lines.length) {
      if (end < 6 || lines[end - 1].trimEnd() !== '  ⏺ main' || lines[end - 2].trim() !== '' ||
          !lines[end - 3].trimEnd().endsWith(' · ↓ to manage')) return false;
      end -= 2;
    }
  }
  // Match consecutive physical rows so a multiline draft cannot look like an empty prompt.
  const [top, prompt, bottom, footer] = lines.slice(Math.max(0, end - 4), end);
  if (!footer) return false;
  const rule = top.trimEnd();
  const hint = footer.trim();
  const prefix = CLAUDE_FOOTER_PREFIX.exec(hint);
  const suffix = prefix && hint.slice(prefix[0].length);
  return rule.length === terminal?.cols && /^─+$/.test(rule) && bottom.trimEnd() === rule &&
    prompt.trim() === '❯' && suffix !== null && (CLAUDE_CLIPBOARD_HINT.test(suffix) ||
      (working && CLAUDE_WORKING_HINT.test(suffix)));
}
