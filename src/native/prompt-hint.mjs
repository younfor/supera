import { agyFooter, agyTrustChoice } from '../../public/antigravity-prompt.mjs';
import { claudeEditor } from './native-submit.mjs';

const CONTROL_CHARS = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/u;
const MAX_HINT_CHARS = 240;

const STATIC_PLACEHOLDERS = [
  /^Auto mode: edits & safe commands auto-approved \(shift\+tab to cycle\)$/i,
  /^Plan mode: research & plan only \(shift\+tab to cycle\)$/i,
  /^Press (?:↑|up) to edit queued messages$/i,
  /^Ask Codex to do anything$/i,
  /^Ask a follow-up question$/i,
  /^Try ["“]?(?:fix typecheck errors|write a test for|How does this work\?|refactor )?.*["”]?$/i,
  /^Explain this codebase$/i,
  /^Summarize recent commits$/i,
  /^Implement \{feature\}$/i,
  /^Find and fix a bug in @filename$/i,
  /^Write tests for @filename$/i,
  /^Improve documentation in @filename$/i,
  /^Run \/review on my current changes$/i,
  /^Use \/skills to list available skills$/i,
  /^Check recently modified functions for compatibility$/i,
  /^How many files have been modified\?$/i,
  /^Will this algorithm scale well\?$/i,
  /^\[(?:Pasted text|Image) #\d+\b/i,
  /^[•●*]+$/,
];

const CODEX_FOOTER_RE = /(?:% context left|\? for shortcuts|esc to interrupt|tab to queue|ctrl\+t|for agents)/i;

function cleanHint(raw) {
  if (typeof raw !== 'string') return '';
  let text = raw.replace(/\u00a0/g, ' ').replace(/\s+/g, ' ').trim();
  // Strip trailing inline affordances shown inside some TUI ghost prompts (e.g. "↵ send", "Tab").
  text = text.replace(/\s+(?:↵\s*send|tab\s+to\s+(?:accept|complete|edit)|press\s+tab)$/i, '').trim();
  if (!text || text.length > MAX_HINT_CHARS || CONTROL_CHARS.test(text)) return '';
  if (STATIC_PLACEHOLDERS.some(re => re.test(text))) return '';
  return text;
}

function readClaudeHint(terminal, screen) {
  const editor = claudeEditor(terminal, screen);
  if (!editor || editor.empty || !Array.isArray(editor.body) || editor.body.length !== 1) return '';
  const line = editor.body[0].trimEnd();
  const match = /^ {0,2}❯[ \u00a0](.+)$/u.exec(line);
  if (!match) return '';
  return cleanHint(match[1]);
}

function readCodexHint(terminal, screen) {
  const lines = screen.text.trimEnd().split('\n').map(row => row.trimEnd());
  const tail = lines.slice(-10);
  // Codex TUI draws a prompt row starting with `› ` right above a short footer
  // (`? for shortcuts` / `xx% context left`).
  for (let i = tail.length - 1; i >= 0; i--) {
    const line = tail[i];
    const match = /^ {0,2}›[ \u00a0](.+)$/u.exec(line);
    if (!match) continue;
    const below = tail.slice(i + 1).map(row => row.trim()).filter(Boolean);
    if (!below.length || !below.some(row => CODEX_FOOTER_RE.test(row))) continue;
    // If there's a continuation line immediately below before the footer, treat it as multi-line draft or hint.
    const hint = cleanHint(match[1]);
    if (hint) return hint;
    return '';
  }
  return '';
}

function readAntigravityHint(terminal, screen) {
  if (agyTrustChoice(screen)) return '';
  if (!agyFooter(screen, false, false, false)) return '';
  const cols = terminal?.cols;
  if (!Number.isSafeInteger(cols) || cols < 20) return '';
  const rows = screen.text.trimEnd().split('\n');
  if (rows.length < 4) return '';
  const rule = rows.at(-2).trimEnd();
  if (rule.length !== cols || !/^─+$/.test(rule)) return '';
  const top = rows.findLastIndex((row, i) => i < rows.length - 2 && row.trimEnd() === rule);
  if (top < 0 || top !== rows.length - 4) return '';
  const prompt = rows[top + 1].trimEnd();
  const match = /^>[ \u00a0](.+)$/u.exec(prompt);
  if (!match) return '';
  return cleanHint(match[1]);
}

function readTraeHint(terminal, screen) {
  const cols = terminal?.cols;
  if (!Number.isSafeInteger(cols) || cols < 20) return '';
  const rows = screen.text.trimEnd().split('\n').map(row => row.trimEnd());
  if (rows.length < 5 || rows.at(-3) !== '▀'.repeat(cols)) return '';
  const footer = rows.at(-1) || '';
  if (!footer.includes('? for shortcuts')) return '';
  const border = '▄'.repeat(cols);
  const top = rows.slice(0, -4).findLastIndex(row => row === border ||
    (row.length >= cols / 2 && /^▄{3,} [^▀\p{Cc}]+ ▄$/u.test(row)));
  if (top < 0) return '';
  const body = rows.slice(top + 1, -3);
  if (body.length !== 1) return '';
  const match = /^❯[ \u00a0](.+)$/u.exec(body[0]);
  if (!match) return '';
  return cleanHint(match[1]);
}

// Extract an actionable prompt hint (Tab-to-accept suggestion) currently shown
// inside a native harness TUI when the session is idle/ready.
export function extractPromptHint(terminal, screen) {
  if (!terminal || terminal.state !== 'live' || screen?.complete !== true || screen.how !== 'screen' ||
      typeof screen.text !== 'string') return '';
  const state = terminal.status?.state;
  if (state && !['idle', 'done'].includes(state)) return '';
  const harness = terminal.labels?.['supera.harness'];
  if (harness === 'claude') return readClaudeHint(terminal, screen);
  if (harness === 'codex') return readCodexHint(terminal, screen);
  if (harness === 'antigravity') return readAntigravityHint(terminal, screen);
  if (harness === 'trae') return readTraeHint(terminal, screen);
  return '';
}
