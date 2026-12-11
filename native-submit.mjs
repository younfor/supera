const CLAUDE_EXECUTABLES = new Set(['claude', 'claude.exe']);
const CLAUDE_FOOTER = /^(?:⏵⏵? (?:bypass permissions on|accept edits on|plan mode on|auto mode on) \(shift\+tab to cycle\)|\? for shortcuts)(?: {2,}Image in clipboard · ctrl\+v to paste)?$/u;
const TERMINAL_CONTROLS_OR_LINE_BREAKS = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/u;

export function canSubmitClaude(terminal, text) {
  if (terminal?.state !== 'live' || terminal.labels?.['supera.harness'] !== 'claude' ||
      terminal.status?.app !== 'claude-code' || terminal.status.state !== 'idle' ||
      !CLAUDE_EXECUTABLES.has(terminal.foreground?.name)) return false;
  if (typeof text !== 'string' || TERMINAL_CONTROLS_OR_LINE_BREAKS.test(text)) return false;
  const input = text.trimStart();
  return input !== '' && !input.startsWith('/') && !input.startsWith('!');
}

export function hasEmptyClaudePrompt(terminal, screen) {
  if (screen?.complete !== true || screen.how !== 'screen' || typeof screen.text !== 'string') return false;
  // Match consecutive physical rows so a multiline draft cannot look like an empty prompt.
  const [top, prompt, bottom, footer] = screen.text.trimEnd().split('\n').slice(-4);
  if (!footer) return false;
  const rule = top.trimEnd();
  return rule.length === terminal?.cols && /^─+$/.test(rule) && bottom.trimEnd() === rule &&
    prompt.trim() === '❯' && CLAUDE_FOOTER.test(footer.trim());
}
