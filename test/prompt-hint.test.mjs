import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { extractPromptHint } from '../src/native/prompt-hint.mjs';

const screen = lines => ({ how: 'screen', complete: true, text: lines.join('\n') });

test('extractPromptHint reads actionable prompt hints across Claude, Codex, Antigravity and TRAE', () => {
  const cols = 80;
  const rule = '─'.repeat(cols);

  const claude = {
    state: 'live',
    cols,
    status: { state: 'done', app: 'claude-code' },
    labels: { 'supera.harness': 'claude' },
  };
  const claudeFooter = '⏵⏵ bypass permissions on (shift+tab to cycle)';
  assert.equal(
    extractPromptHint(claude, screen([rule, '❯ run npm test and fix failures ↵ send', rule, claudeFooter])),
    'run npm test and fix failures',
  );
  // Empty prompt or static placeholder yields empty string.
  assert.equal(extractPromptHint(claude, screen([rule, '❯\u00a0', rule, claudeFooter])), '');
  assert.equal(extractPromptHint(claude, screen([rule, '❯ Try "fix typecheck errors"', rule, claudeFooter])), '');
  // Working terminal never exposes stale hints.
  assert.equal(
    extractPromptHint({ ...claude, status: { state: 'working', app: 'claude-code' } },
      screen([rule, '❯ run npm test', rule, claudeFooter + ' · esc to interrupt'])),
    '',
  );

  const codex = {
    state: 'live',
    cols,
    status: { state: 'idle', app: 'codex' },
    labels: { 'supera.harness': 'codex' },
  };
  assert.equal(
    extractPromptHint(codex, screen([
      'Done updating the module.',
      '',
      '› Run the full test suite and commit the fix',
      '  ? for shortcuts                                          82% context left',
    ])),
    'Run the full test suite and commit the fix',
  );
  assert.equal(
    extractPromptHint(codex, screen([
      '› Ask Codex to do anything',
      '  ? for shortcuts                                          100% context left',
    ])),
    '',
  );
  assert.equal(
    extractPromptHint(codex, screen([
      '› Ask a follow-up question',
      '  ? for shortcuts                                          95% context left',
    ])),
    '',
  );

  const agy = {
    state: 'live',
    cols,
    status: { state: 'done', app: 'antigravity' },
    labels: { 'supera.harness': 'antigravity' },
  };
  const agyFooterLine = '? for shortcuts     auto · Gemini 4 Neon · high';
  assert.equal(
    extractPromptHint(agy, screen([rule, '> Add unit tests for the new parser', rule, agyFooterLine])),
    'Add unit tests for the new parser',
  );
  assert.equal(
    extractPromptHint(agy, screen([rule, '> Auto mode: edits & safe commands auto-approved (shift+tab to cycle)', rule, agyFooterLine])),
    '',
  );
  assert.equal(
    extractPromptHint(agy, screen([rule, '>', rule, agyFooterLine])),
    '',
  );

  const trae = {
    state: 'live',
    cols,
    status: { state: 'idle', app: 'traecli' },
    labels: { 'supera.harness': 'trae' },
  };
  const topBorder = '▄'.repeat(cols);
  const botBorder = '▀'.repeat(cols);
  assert.equal(
    extractPromptHint(trae, screen([
      topBorder,
      '❯ Run unit tests for parser',
      botBorder,
      'Model · Context 92% left',
      'mode (shift+tab to cycle) · ? for shortcuts',
    ])),
    'Run unit tests for parser',
  );
  assert.equal(
    extractPromptHint(trae, screen([
      topBorder,
      '❯ Explain this codebase',
      botBorder,
      'Model · Context 92% left',
      'mode (shift+tab to cycle) · ? for shortcuts',
    ])),
    '',
  );
});

test('chat composer wires Tab acceptance and prompt hint pill cleanly', async () => {
  const [app, html, css] = await Promise.all([
    readFile(new URL('../public/app.mjs', import.meta.url), 'utf8'),
    readFile(new URL('../public/index.html', import.meta.url), 'utf8'),
    readFile(new URL('../public/styles.css', import.meta.url), 'utf8'),
  ]);
  assert.match(html, /id="route-prompt-hint"/);
  assert.match(css, /\.route-prompt-hint\s*\{/);
  assert.match(app, /event\.key === 'Tab' && !event\.shiftKey && acceptPromptHint\(\)/);
  assert.match(app, /routePromptHint\?\.addEventListener\('click'/);
});
