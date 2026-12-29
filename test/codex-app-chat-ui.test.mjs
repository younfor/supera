import { applyCodexEvent, codexRows } from '../public/codex-flow.mjs';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

import {
  aggregateTurnDiff,
  antigravityRichTurns,
  buildSimpleDiff,
  codexRichTurns,
  countDiffStats,
  structuredPatchToDiff,
} from '../src/native/rich-thread.mjs';
import { claudeRichTurns } from '../src/native/claude-hook.mjs';
import { createChatImages } from '../src/native/chat-images.mjs';
import { buildRequestCard, codexInteractiveRequest } from '../src/native/codex-requests.mjs';
import { createClaudeApprovalBridge, forwardClaudePermissionRequest } from '../src/native/claude-approval-bridge.mjs';
import { parseMultiFileDiff, parseUnifiedDiff } from '../public/codex-diff.mjs';
import {
  formatAntigravityGroupSummary,
  formatClaudeGroupSummary,
  formatElapsed,
  formatElapsedZh,
  formatExploreSummary,
  formatRelativeAge,
  groupAntigravityBlocks,
  groupClaudeBlocks,
  groupTimelineItems,
  normalizePendingPromptText,
  reconcilePendingPrompts,
  resolveTurnReplyTime,
} from '../public/codex-thread.mjs';
import { appearanceTheme } from '../public/workspace.mjs';

test('Codex follows raw positions for repeated prompts, images, tools and earlier unphased replies', () => {
  const ask = id => ({ type: 'userMessage', id, content: [{ type: 'text', text: '继续' }] });
  const [turn] = codexRichTurns([{ id: 't', items: [
    ask('u1'), { type: 'agentMessage', id: 'a1', text: '开始' },
    { type: 'commandExecution', id: 'c', command: 'pwd' },
    ask('u2'), { type: 'userMessage', id: 'img', content: [{ type: 'image' }] },
    { type: 'agentMessage', id: 'a2', phase: 'commentary', text: '收到' },
    ask('u3'), { type: 'agentMessage', id: 'a3', text: '完成' },
  ] }]);
  assert.deepEqual(codexRows(turn).map(row => row.id), ['u1', 'a1', 'c', 'u2', 'img', 'a2', 'u3', 'a3']);
  assert.equal(turn.finalMessage.id, 'a3');
  assert.equal(turn.userMessages[2].text, '[图片 ×1]');
  assert.deepEqual(codexRows({ userMessages: [{ id: 'legacy' }], items: turn.items }).map(row => row.id),
    ['legacy', 'a1', 'c', 'a2']);
});

test('Codex reconciles interleaved live events with lagging history without moving or replaying text', () => {
  const live = {};
  const add = event => applyCodexEvent(live, { turnId: 't', ...event });
  add({ id: 'a', delta: '先', commentary: true });
  add({ kind: 'itemStarted', items: [{ type: 'tool', id: 'cmd', status: 'inProgress' }] });
  add({ id: 'a', text: '先查', commentary: true });
  add({ kind: 'refresh', itemId: 'follow' });
  add({ id: 'b', delta: '再', commentary: true });
  add({ id: 'b', delta: '试', commentary: true });
  add({ kind: 'itemCompleted', items: [{ type: 'tool', id: 'cmd', status: 'completed' }] });
  add({ id: 'final', delta: '答' });
  const turn = { id: 't', userMessages: [{ id: 'u', itemIndex: 0 }, { id: 'follow', itemIndex: 1 }],
    items: [{ type: 'commentary', id: 'a', text: '先' }] };
  // The optimistic bubble is still below the turn until its native echo.
  const waiting = { ...turn, userMessages: turn.userMessages.slice(0, 1) };
  assert.deepEqual(codexRows(waiting, live, true).map(row => row.id), ['u', 'a', 'cmd']);
  const rows = codexRows(turn, live, true);
  assert.deepEqual(rows.map(row => row.id), ['u', 'a', 'cmd', 'follow', 'b', 'final']);
  assert.equal(rows[1].text, '先查');
  assert.equal(rows[2].items[0].status, 'completed');
  assert.equal(rows[4].text, '再试');
  assert.equal(turn.items[0].text, '先');
  turn.finalMessage = { id: 'final', text: '答案' };
  assert.equal(codexRows(turn, live).at(-1).text, '答案');
  assert.deepEqual(codexRows({ id: 'new' }, live), []);
  add({ turnId: 'new', id: 'a', delta: '新' });
  assert.deepEqual(codexRows({ id: 'new' }, live).map(row => row.text), ['新']);
});

test('codexRichTurns preserves reasoning, explore, full command output, file diffs, plan, subagent and final answer', () => {
  const diff = '--- a/src/a.mjs\n+++ b/src/a.mjs\n@@ -1,2 +1,3 @@\n const x = 1;\n-const y = 2;\n+const y = 3;\n+const z = 4;';
  const turns = codexRichTurns([
    {
      id: 'turn-1',
      status: 'completed',
      startedAt: 1700000000,
      durationMs: 12400,
      items: [
        { id: 'u1', type: 'userMessage', content: [{ type: 'text', text: '修复计算逻辑' }] },
        { id: 'r1', type: 'reasoning', summary: ['先查看 src/a.mjs 再修改 y 的默认值'] },
        {
          id: 'c1',
          type: 'commandExecution',
          command: 'cat src/a.mjs',
          exitCode: 0,
          status: 'completed',
          commandActions: [{ type: 'read', path: '/repo/src/a.mjs' }],
        },
        { id: 'm1', type: 'agentMessage', phase: 'commentary', text: '找到问题了，准备修改并跑测试。' },
        {
          id: 'f1',
          type: 'fileChange',
          status: 'completed',
          changes: [{ path: '/repo/src/a.mjs', kind: { type: 'update' }, diff }],
        },
        {
          id: 'c2',
          type: 'commandExecution',
          command: 'npm test',
          cwd: '/repo',
          aggregatedOutput: 'ok 1 - calc\n1 passing\n',
          exitCode: 0,
          durationMs: 1800,
          status: 'completed',
        },
        {
          id: 'p1',
          type: 'plan',
          text: '- [x] 读取代码\n- [ ] 提交代码',
        },
        {
          id: 'sa1',
          type: 'collabAgentToolCall',
          tool: 'research',
          model: 'gpt-5',
          prompt: '核对边界条件',
          status: 'completed',
        },
        { id: 'cmp1', type: 'contextCompaction' },
        { id: 'a1', type: 'agentMessage', text: '已修复 `src/a.mjs` 并通过测试。' },
      ],
    },
  ], { cwd: '/repo' });

  assert.equal(turns.length, 1);
  const t = turns[0];
  assert.equal(t.id, 'turn-1');
  assert.equal(t.durationMs, 12400);
  assert.equal(t.userMessages[0].text, '修复计算逻辑');
  assert.equal(t.finalMessage.text, '已修复 `src/a.mjs` 并通过测试。');

  const types = t.items.map(i => i.type);
  assert.deepEqual(types, ['reasoning', 'explore', 'commentary', 'fileChange', 'command', 'plan', 'subAgent', 'divider']);

  assert.equal(t.items[1].action, 'read');
  assert.equal(t.items[1].target, 'src/a.mjs');
  assert.equal(t.items[3].changes[0].added, 2);
  assert.equal(t.items[3].changes[0].removed, 1);
  assert.equal(t.items[4].command, 'npm test');
  assert.equal(t.items[4].output, 'ok 1 - calc\n1 passing\n');
  assert.equal(t.items[5].steps.length, 2);
  assert.equal(t.items[5].steps[0].status, 'completed');
  assert.equal(t.items[5].steps[1].status, 'pending');
  assert.equal(t.diffSummary.files.length, 1);
  assert.equal(t.diffSummary.totalAdded, 2);
  assert.equal(t.diffSummary.totalRemoved, 1);
});

test('claudeRichTurns extracts thinking, explore, bash stdout/stderr, Edit structuredPatch diff, TodoWrite plan and Agent', () => {
  const sid = '12345678-abcd-1234-abcd-123456781234';
  const entries = [
    {
      type: 'user',
      uuid: 'u-1',
      sessionId: sid,
      timestamp: '2026-12-26T03:00:00.000Z',
      message: { role: 'user', content: '帮我修改 app.js 并跑单测' },
    },
    {
      type: 'assistant',
      uuid: 'a-1',
      sessionId: sid,
      timestamp: '2026-12-26T03:00:02.000Z',
      message: {
        role: 'assistant',
        content: [
          { type: 'thinking', thinking: '先读 app.js 检查出口函数' },
          { type: 'text', text: '我先查看一下 app.js。' },
          { type: 'tool_use', id: 'tu-read', name: 'Read', input: { file_path: '/repo/app.js' } },
          { type: 'tool_use', id: 'tu-grep', name: 'Grep', input: { pattern: 'export', path: '/repo/src' } },
        ],
      },
    },
    {
      type: 'user',
      uuid: 'u-tr1',
      sessionId: sid,
      timestamp: '2026-12-26T03:00:03.000Z',
      message: {
        role: 'user',
        content: [
          { type: 'tool_result', tool_use_id: 'tu-read', content: 'const a = 1;', is_error: false },
          { type: 'tool_result', tool_use_id: 'tu-grep', content: 'src/x.js:1', is_error: false },
        ],
      },
    },
    {
      type: 'assistant',
      uuid: 'a-2',
      sessionId: sid,
      timestamp: '2026-12-26T03:00:05.000Z',
      message: {
        role: 'assistant',
        content: [
          { type: 'tool_use', id: 'tu-edit', name: 'Edit', input: { file_path: '/repo/app.js', old_string: 'a = 1', new_string: 'a = 2' } },
          { type: 'tool_use', id: 'tu-bash', name: 'Bash', input: { command: 'node --test', description: 'Run unit tests' } },
          { type: 'tool_use', id: 'tu-todo', name: 'TodoWrite', input: { todos: [{ content: '改代码', status: 'completed' }, { content: '跑测试', status: 'in_progress' }] } },
          { type: 'tool_use', id: 'tu-agent', name: 'Agent', input: { subagent_type: 'Explore', description: '检查调用方', prompt: '找所有引用' } },
        ],
      },
    },
    {
      type: 'user',
      uuid: 'u-tr2',
      sessionId: sid,
      timestamp: '2026-12-26T03:00:07.000Z',
      toolUseResult: {
        filePath: '/repo/app.js',
        type: 'update',
        structuredPatch: [
          { oldStart: 1, oldLines: 1, newStart: 1, newLines: 1, lines: ['-const a = 1;', '+const a = 2;'] },
        ],
      },
      message: {
        role: 'user',
        content: [{ type: 'tool_result', tool_use_id: 'tu-edit', content: 'ok', is_error: false }],
      },
    },
    {
      type: 'user',
      uuid: 'u-tr3',
      sessionId: sid,
      timestamp: '2026-12-26T03:00:09.000Z',
      toolUseResult: { stdout: 'PASS 12/12\n', stderr: '' },
      message: {
        role: 'user',
        content: [{ type: 'tool_result', tool_use_id: 'tu-bash', content: '', is_error: false }],
      },
    },
    {
      type: 'assistant',
      uuid: 'a-3',
      sessionId: sid,
      timestamp: '2026-12-26T03:00:11.000Z',
      message: { role: 'assistant', content: [{ type: 'text', text: '全部改完，12 个单测已通过。' }] },
    },
    {
      type: 'system',
      subtype: 'turn_duration',
      sessionId: sid,
      timestamp: '2026-12-26T03:00:11.000Z',
      durationMs: 11000,
    },
  ];

  const turns = claudeRichTurns(entries, { cwd: '/repo' });
  assert.equal(turns.length, 1);
  const t = turns[0];
  assert.equal(t.durationMs, 11000);
  assert.equal(t.userMessages[0].text, '帮我修改 app.js 并跑单测');
  assert.equal(t.finalMessage.text, '全部改完，12 个单测已通过。');

  const reasoning = t.items.find(i => i.type === 'reasoning');
  assert.equal(reasoning.summary, '先读 app.js 检查出口函数');
  const commentary = t.items.find(i => i.type === 'commentary');
  assert.equal(commentary.text, '我先查看一下 app.js。');
  const explores = t.items.filter(i => i.type === 'explore');
  assert.equal(explores.length, 2);
  const cmd = t.items.find(i => i.type === 'command');
  assert.equal(cmd.command, 'node --test');
  assert.equal(cmd.output, 'PASS 12/12\n');
  assert.equal(cmd.exitCode, 0);
  const fc = t.items.find(i => i.type === 'fileChange');
  assert.equal(fc.changes[0].path, 'app.js');
  assert.equal(fc.changes[0].added, 1);
  assert.equal(fc.changes[0].removed, 1);
  assert.match(fc.changes[0].diff, /\+const a = 2;/);
  const plan = t.items.find(i => i.type === 'plan');
  assert.equal(plan.steps.length, 2);
  const sa = t.items.find(i => i.type === 'subAgent');
  assert.equal(sa.tool, 'Explore');
  assert.equal(t.diffSummary.totalAdded, 1);
  assert.equal(t.diffSummary.totalRemoved, 1);
});

test('buildRequestCard and codexInteractiveRequest support command, fileChange, permissions and userInput', async () => {
  const threadId = '12345678-abcd-1234-abcd-123456781234';
  const uiCard = buildRequestCard('/tmp/s.sock', 'rev1', 'item/tool/requestUserInput', 7, {
    threadId,
    turnId: 't1',
    itemId: 'i1',
    questions: [{ id: 'q1', header: 'Theme', question: '选哪个主题？', options: [{ label: 'Codex Dark', description: '深色' }] }],
  });
  assert.equal(uiCard.kind, 'userInput');
  assert.equal(uiCard.questions[0].options[0].label, 'Codex Dark');

  const fcCard = buildRequestCard('/tmp/s.sock', 'rev1', 'item/fileChange/requestApproval', 8, {
    threadId,
    turnId: 't1',
    itemId: 'i2',
    reason: '需要写入配置',
    changes: [{ path: '/repo/a.txt', kind: { type: 'add' }, diff: '+hello\n' }],
  }, '/repo');
  assert.equal(fcCard.kind, 'fileChange');
  assert.equal(fcCard.changes[0].path, 'a.txt');
  assert.equal(fcCard.changes[0].added, 1);

  let respondedPayload = null;
  const mockOpen = async (_socket, { onRequest, onNotification }) => ({
    async request(method) {
      if (method === 'thread/loaded/list') return { data: [threadId] };
      if (method === 'thread/read') return { thread: { id: threadId, cwd: '/repo', status: { type: 'active', activeFlags: ['waitingOnUserInput'] } } };
      if (method === 'thread/resume') {
        queueMicrotask(() => onRequest('item/tool/requestUserInput', {
          threadId,
          turnId: 't1',
          itemId: 'i1',
          questions: [{ id: 'q1', header: 'Scope', question: '是否继续？', options: [{ label: '继续', description: '' }] }],
        }, 42));
        return { thread: { id: threadId } };
      }
      return {};
    },
    respond(id, result) {
      respondedPayload = { id, result };
      queueMicrotask(() => onNotification('serverRequest/resolved', { threadId, requestId: id }));
    },
    close() {},
  });

  const inspected = await codexInteractiveRequest('/tmp/s.sock', { action: 'inspect', revision: 'rev1' }, {
    signal: AbortSignal.timeout(2000),
    verify: async () => true,
    open: mockOpen,
  });
  assert.equal(inspected.request.kind, 'userInput');

  const decided = await codexInteractiveRequest('/tmp/s.sock', {
    action: 'decide',
    revision: 'rev1',
    token: inspected.request.token,
    answers: { q1: '继续' },
  }, {
    signal: AbortSignal.timeout(2000),
    verify: async () => true,
    open: mockOpen,
  });
  assert.equal(decided.resolved, true);
  assert.deepEqual(respondedPayload, { id: 42, result: { answers: { q1: { answers: ['继续'] } } } });
});

test('Claude approval bridge forwards PermissionRequest over Unix socket and falls back safely when closed', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'supera-claude-bridge-'));
  t.after(() => rm(dir, { recursive: true, force: true }));

  // When server bridge is not started, hook client returns null immediately (falls back to Claude TUI).
  const offline = await forwardClaudePermissionRequest(dir, { session_id: 's1', tool_name: 'Bash', tool_input: { command: 'ls' } });
  assert.equal(offline, null);

  const bridge = createClaudeApprovalBridge(dir);
  await bridge.start();
  t.after(() => bridge.close());

  const pendingPromise = forwardClaudePermissionRequest(dir, {
    session_id: 's1',
    tool_name: 'Bash',
    tool_input: { command: 'rm -rf tmp', description: 'clean temp' },
    cwd: '/repo',
  });

  // Poll briefly for server to register the socket payload
  let card = null;
  for (let i = 0; i < 30 && !card; i++) {
    card = bridge.inspect('s1');
    if (!card) await new Promise(r => setTimeout(r, 20));
  }
  assert.ok(card);
  assert.equal(card.kind, 'command');
  assert.equal(card.command, 'rm -rf tmp');

  assert.equal(bridge.decide('s1', card.token, 'accept'), true);
  const hookOut = await pendingPromise;
  assert.deepEqual(hookOut, {
    hookSpecificOutput: {
      hookEventName: 'PermissionRequest',
      decision: { behavior: 'allow' },
    },
  });
});

test('frontend diff, timeline grouping and Codex themes work cleanly', () => {
  const diff = structuredPatchToDiff('foo.mjs', [
    { oldStart: 10, oldLines: 2, newStart: 10, newLines: 3, lines: [' const a = 1;', '-const b = 2;', '+const b = 3;', '+const c = 4;'] },
  ]);
  const stats = countDiffStats(diff);
  assert.deepEqual(stats, { added: 2, removed: 1 });
  const rows = parseUnifiedDiff(diff);
  assert.equal(rows[0].kind, 'hunk');
  assert.equal(rows[1].oldNum, 10);
  assert.equal(rows[2].kind, 'del');
  assert.equal(rows[3].kind, 'add');

  const simple = buildSimpleDiff('bar.txt', 'a\nb\nc', 'a\nx\nc', 'update');
  assert.match(simple, /-b\n\+x/);

  const multi = parseMultiFileDiff('diff --git a/x.js b/x.js\n--- a/x.js\n+++ b/x.js\n@@ -1 +1 @@\n-old\n+new\n');
  assert.equal(multi.length, 1);
  assert.equal(multi[0].path, 'x.js');
  assert.equal(multi[0].added, 1);
  assert.equal(multi[0].removed, 1);

  const grouped = groupTimelineItems([
    { id: '1', type: 'explore', action: 'read', target: 'a.js' },
    { id: '2', type: 'explore', action: 'grep', target: 'foo' },
    { id: '3', type: 'command', command: 'ls' },
  ]);
  assert.equal(grouped.length, 2);
  assert.equal(grouped[0].type, 'exploreGroup');
  assert.equal(formatExploreSummary(grouped[0].entries), '已探索 1 个文件、1 次检索');
  assert.equal(formatElapsed(65000), '1m 5s');
  assert.equal(formatElapsedZh(61000), '1分钟 1秒');
  assert.equal(formatElapsedZh(42000), '42秒');
  const now = 1_770_000_000_000;
  assert.equal(formatRelativeAge(now - 25_000, now), 'just now');
  assert.equal(formatRelativeAge(now - 22 * 60_000, now), '22m ago');
  assert.equal(formatRelativeAge(now - 3 * 3_600_000, now), '3h ago');
  assert.equal(formatRelativeAge(now - 2 * 86_400_000, now), '2d ago');
  assert.equal(resolveTurnReplyTime({ startedAt: 1000, completedAt: 5500, durationMs: 4500 }), 5500);
  assert.equal(resolveTurnReplyTime({ startedAt: 1000, durationMs: 4500 }), 5500);
  assert.equal(appearanceTheme('codex-warm'), 'codex-warm');
  assert.equal(appearanceTheme('codex-dark'), 'codex-dark');
  assert.equal(appearanceTheme('codex-light'), 'codex-light');
  assert.equal(appearanceTheme('claude-dark'), 'claude-dark');
  assert.equal(appearanceTheme('claude-light'), 'claude-light');
  assert.equal(appearanceTheme('antigravity-dark'), 'antigravity-dark');
  assert.equal(appearanceTheme('antigravity-light'), 'antigravity-light');

  const claudeGrouped = groupClaudeBlocks([
    { id: 'r0', type: 'reasoning', summary: 'Planning first command', status: 'completed' },
    { id: 'c1', type: 'command', label: 'Checked status', status: 'completed', exitCode: 0 },
    { id: 'r1', type: 'reasoning', summary: 'Checking activity next', status: 'completed' },
    { id: 'c2', type: 'command', label: 'Check activity', status: 'failed', exitCode: 1 },
    { id: 'r2', type: 'reasoning', summary: 'Reading file', status: 'completed' },
    { id: 'e1', type: 'explore', action: 'read', target: 'a.mjs', status: 'completed' },
  ]);
  assert.equal(claudeGrouped.length, 1);
  assert.equal(claudeGrouped[0].type, 'claudeGroup');
  assert.equal(claudeGrouped[0].entries.length, 3);
  assert.equal(formatClaudeGroupSummary(claudeGrouped[0].entries), 'Ran 2 commands, read 1 file, 1 failed');

  // Pure-thinking segment with no tool calls still preserves reasoning disclosure
  const pureThinking = groupClaudeBlocks([
    { id: 'r-only', type: 'reasoning', summary: 'Thinking through answer', status: 'completed' },
  ]);
  assert.equal(pureThinking.length, 1);
  assert.equal(pureThinking[0].type, 'reasoning');

  const agg = aggregateTurnDiff([
    { type: 'fileChange', changes: [{ path: 'a.js', kind: 'update', added: 2, removed: 1, diff: '+a\n+b\n-c' }] },
    { type: 'fileChange', changes: [{ path: 'a.js', kind: 'update', added: 1, removed: 0, diff: '+d' }] },
  ]);
  assert.equal(agg.files.length, 1);
  assert.equal(agg.totalAdded, 3);
  assert.equal(agg.totalRemoved, 1);

  const agyTurns = antigravityRichTurns([
    { step_index: 1, type: 'USER_INPUT', source: 'USER_EXPLICIT', created_at: '2026-12-26T15:00:00Z', content: '<USER_REQUEST>\n检查一下状态\n</USER_REQUEST>' },
    {
      step_index: 2,
      type: 'PLANNER_RESPONSE',
      source: 'MODEL',
      created_at: '2026-12-26T15:00:02Z',
      thinking: '先看 git status 并读 app.mjs',
      tool_calls: [
        { name: 'run_command', args: { CommandLine: '"git status"', toolSummary: '"Check git status"' } },
        { name: 'read_file', args: { Path: '"/repo/public/app.mjs"' } },
      ],
    },
    { step_index: 3, type: 'GENERIC', source: 'MODEL', exit_code: 0, content: 'On branch main' },
    { step_index: 4, type: 'GENERIC', source: 'MODEL', content: 'file content' },
    { step_index: 5, type: 'PLANNER_RESPONSE', source: 'MODEL', created_at: '2026-12-26T15:00:05Z', content: '工作区干净。' },
  ], { cwd: '/repo', isBusy: false });
  assert.equal(agyTurns.length, 1);
  assert.equal(agyTurns[0].userMessages[0].text, '检查一下状态');
  assert.equal(agyTurns[0].items.some(i => i.type === 'reasoning'), true);
  assert.equal(agyTurns[0].items.find(i => i.type === 'command')?.label, 'Check git status');
  assert.equal(agyTurns[0].items.find(i => i.type === 'explore')?.target, 'public/app.mjs');
  assert.equal(agyTurns[0].finalMessage?.text, '工作区干净。');
  assert.equal(agyTurns[0].durationMs, 5000);

  // Repeated `update_steps` calls in the same Antigravity turn update the single plan slot in place.
  const agyPlanTurns = antigravityRichTurns([
    { step_index: 1, type: 'USER_INPUT', source: 'USER_EXPLICIT', created_at: '2026-12-28T01:00:00Z', content: '<USER_REQUEST>\n实现功能\n</USER_REQUEST>' },
    {
      step_index: 2,
      type: 'PLANNER_RESPONSE',
      source: 'MODEL',
      created_at: '2026-12-28T01:00:02Z',
      tool_calls: [
        {
          name: 'update_steps',
          args: {
            steps: JSON.stringify([
              { title: 'Edit DesktopPanel.swift', status: 'in_progress' },
              { title: 'Update tests', status: 'pending' },
            ]),
          },
        },
        { name: 'read_file', args: { Path: '"/repo/DesktopPanel.swift"' } },
      ],
    },
    { step_index: 3, type: 'GENERIC', source: 'MODEL', content: 'ok' },
    { step_index: 4, type: 'GENERIC', source: 'MODEL', content: 'file body' },
    {
      step_index: 5,
      type: 'PLANNER_RESPONSE',
      source: 'MODEL',
      created_at: '2026-12-28T01:00:05Z',
      tool_calls: [
        {
          name: 'update_steps',
          args: {
            steps: JSON.stringify([
              { title: 'Edit DesktopPanel.swift', status: 'done' },
              { title: 'Update tests', status: 'in_progress' },
            ]),
          },
        },
        { name: 'read_file', args: { Path: '"/repo/DesktopPanelTests.swift"' } },
      ],
    },
    { step_index: 6, type: 'GENERIC', source: 'MODEL', content: 'ok' },
    { step_index: 7, type: 'GENERIC', source: 'MODEL', content: 'test body' },
  ], { cwd: '/repo', isBusy: true });
  const planItems = agyPlanTurns[0].items.filter(i => i.type === 'plan');
  assert.equal(planItems.length, 1);
  assert.equal(planItems[0].id, '2:tc0');
  assert.deepEqual(planItems[0].steps, [
    { label: 'Edit DesktopPanel.swift', status: 'completed' },
    { label: 'Update tests', status: 'in_progress' },
  ]);
  // Consecutive tool items around the second `update_steps` stay contiguous instead of splitting.
  const agPlanBlocks = groupAntigravityBlocks(agyPlanTurns[0].items);
  assert.equal(agPlanBlocks.length, 2);
  assert.equal(agPlanBlocks[0].type, 'plan');
  assert.equal(agPlanBlocks[1].type, 'agGroup');

  // Defense in depth: groupAntigravityBlocks also coalesces multiple plan items in place
  // (e.g. snapshot plan + live-plan) without splitting adjacent execution groups.
  const coalescedBlocks = groupAntigravityBlocks([
    { id: 'p1', type: 'plan', steps: [{ label: 'Step 1', status: 'inProgress' }] },
    { id: 'e1', type: 'explore', action: 'read', target: 'a.swift', status: 'completed' },
    { id: 'live-plan', type: 'plan', steps: [{ label: 'Step 1', status: 'completed' }, { label: 'Step 2', status: 'inProgress' }] },
    { id: 'e2', type: 'explore', action: 'read', target: 'b.swift', status: 'completed' },
  ]);
  assert.equal(coalescedBlocks.length, 2);
  assert.equal(coalescedBlocks[0].type, 'plan');
  assert.equal(coalescedBlocks[0].id, 'p1');
  assert.equal(coalescedBlocks[0].steps.length, 2);
  assert.equal(coalescedBlocks[0].steps[0].status, 'completed');
  assert.equal(coalescedBlocks[1].type, 'agGroup');

  // Rapid multi-send queue reconciliation: sending "你好" 3 times rapidly while transcript only has 1
  const q = [
    { text: '你好', baselineCount: 1, echoed: false },
    { text: '你好', baselineCount: 2, echoed: false },
    { text: '再看看', baselineCount: 0, echoed: false },
  ];
  const r1 = reconcilePendingPrompts([{ userMessages: [{ text: '你好' }] }], q);
  assert.equal(r1.echoed.length, 0);
  assert.equal(r1.pending.length, 3);
  const r2 = reconcilePendingPrompts([
    { userMessages: [{ text: '你好' }] },
    { userMessages: [{ text: '你好' }] },
  ], q);
  assert.deepEqual(r2.echoed.map(x => x.baselineCount), [1]);
  assert.deepEqual(r2.pending.map(x => x.text), ['你好', '再看看']);
  const r3 = reconcilePendingPrompts([
    { userMessages: [{ text: '你好' }] },
    { userMessages: [{ text: '你好' }] },
    { userMessages: [{ text: '你好' }] },
    { userMessages: [{ text: '再看看' }] },
  ], q);
  assert.equal(r3.echoed.length, 3);
  assert.equal(r3.pending.length, 0);

  // Image + text reconciliation: Antigravity transcript prepends `[图片 ×1] ［图片 1］`
  // while the optimistic pending prompt stores the raw text without the transcript prefix.
  assert.equal(
    normalizePendingPromptText('[图片 ×1] ［图片 1］这个闪来闪去的看不清楚'),
    '这个闪来闪去的看不清楚',
  );
  const imgQueue = [
    { text: '［图片 1］这个闪来闪去的看不清楚', imageCount: 1, baselineCount: 0, baselineImageCount: 0, echoed: false },
    { text: '', imageCount: 2, baselineCount: 0, baselineImageCount: 0, echoed: false },
  ];
  const rImg = reconcilePendingPrompts([
    { userMessages: [{ text: '[图片 ×1] ［图片 1］这个闪来闪去的看不清楚', images: ['tok1'] }] },
    { userMessages: [{ text: '[图片 ×2]', images: ['tok2', 'tok3'] }] },
  ], imgQueue);
  assert.equal(rImg.echoed.length, 2);
  assert.equal(rImg.pending.length, 0);

  // Antigravity folds a turn's steps, and the reasoning between them, into one compact progress block
  const agBlocks = groupAntigravityBlocks([
    { id: 'r1', type: 'reasoning', summary: 'Checking panel', status: 'completed' },
    { id: 'c1', type: 'command', label: 'Inspect screenshot', status: 'completed', exitCode: 0 },
    { id: 'r2', type: 'reasoning', summary: 'Read the two files', status: 'completed' },
    { id: 'e1', type: 'explore', action: 'read', target: 'a.swift', status: 'completed' },
    { id: 'e2', type: 'explore', action: 'read', target: 'b.swift', status: 'completed' },
    { id: 'c2', type: 'command', label: 'Run tests', status: 'failed', exitCode: 1 },
    { id: 'r3', type: 'reasoning', summary: 'Tests failed', status: 'completed' },
    { id: 'm1', type: 'commentary', text: 'Found the root cause.' },
    { id: 'r4', type: 'reasoning', summary: 'Only thinking after the reply', status: 'completed' },
  ]);
  assert.deepEqual(agBlocks.map(block => block.type), ['agGroup', 'commentary', 'reasoning']);
  assert.deepEqual(agBlocks[0].entries.map(entry => entry.type === 'exploreGroup' ? 'files' : entry.id),
    ['r1', 'c1', 'r2', 'files', 'c2', 'r3']);
  assert.equal(agBlocks[2].id, 'r4', 'reasoning with no step beside it stays a Thought row');
  assert.equal(formatAntigravityGroupSummary(agBlocks[0].entries), 'Explored files, ran commands');
  assert.equal(formatAntigravityGroupSummary(agBlocks[0].entries, { workedMs: 74000 }), 'Worked for 1m 14s');
  // A running group keeps its live label; the duration only applies once the turn is over.
  assert.equal(formatAntigravityGroupSummary(agBlocks[0].entries, { workedMs: 74000, running: true }), 'Running commands');

  // Antigravity rich turns preserve uploaded media via chat-images projection
  const threadId = 'bc827c8f-0b84-452d-9031-10c17ec0c5a9';
  const imgTurns = antigravityRichTurns([
    {
      step_index: 9,
      type: 'USER_INPUT',
      source: 'USER_EXPLICIT',
      created_at: '2026-12-27T02:51:00Z',
      content: '<USER_REQUEST>\n［图片 1］看下这个\n</USER_REQUEST>',
      media: [{
        mime_type: 'image/png',
        uri: `/tmp/aghome/.gemini/antigravity-cli/brain/${threadId}/.user_uploaded/uploaded_media_1798339882000.png`,
      }],
    },
  ], { cwd: '/repo', isBusy: false });
  const chatImages = createChatImages({ HOME: '/tmp/aghome' });
  const projected = chatImages.history(
    { address: 'a', created_ms: 1, pid: 1, labels: { 'supera.harness': 'antigravity' } },
    { threadId, richTurns: imgTurns },
  );
  assert.equal(projected.richTurns[0].userMessages[0].images?.length, 1);
});

test('native harness palettes drive the sidebar rail and detail panel', async () => {
  const { readFile } = await import('node:fs/promises');
  const css = await readFile(new URL('../public/codex-thread.css', import.meta.url), 'utf8');
  const inbox = await readFile(new URL('../public/inbox.css', import.meta.url), 'utf8');
  for (const family of ['codex', 'claude', 'antigravity']) {
    for (const mode of ['dark', 'light']) {
      const theme = family + '-' + mode;
      const block = css.split('html[data-theme="' + theme + '"]')[1]?.split('}')[0] || '';
      for (const token of ['--rail:', '--accent-ink:', '--working:', '--shell:']) {
        assert.ok(block.includes(token), theme + ' missing ' + token);
      }
    }
  }
  assert.match(css, /\.workspace\[data-chat-style\] \.rail\s*\{\s*background:\s*var\(--rail\);/);
  assert.match(inbox, /#hub-side\s*\{[^}]*background:[^;]*var\(--rail\)[^;]*var\(--shell\)/);
  // Antigravity user message rows stay right-aligned (never overridden to flex-start)
  assert.doesNotMatch(css, /\.cx-turn\[data-style="antigravity"\]\s*\.cx-user-row\s*\{[^}]*align-items:\s*flex-start/);
});

test('createCodexThreadRenderer reuses completed turn DOM nodes and lazily builds closed disclosures', async () => {
  const { createCodexThreadRenderer } = await import('../public/codex-thread.mjs');
  const prevDoc = globalThis.document;
  function makeNode(tag) {
    const listeners = new Map();
    const node = {
      tagName: String(tag).toUpperCase(),
      className: '',
      dataset: {},
      children: [],
      childNodes: [],
      parentNode: null,
      open: false,
      _text: '',
      get firstChild() { return this.children[0] || null; },
      get nextSibling() {
        if (!this.parentNode) return null;
        const idx = this.parentNode.children.indexOf(this);
        return idx >= 0 ? this.parentNode.children[idx + 1] || null : null;
      },
      get textContent() { return this._text; },
      set textContent(v) { this._text = String(v ?? ''); },
      set innerHTML(v) { this._html = String(v ?? ''); },
      get innerHTML() { return this._html || ''; },
      setAttribute(k, v) { this[k] = String(v); },
      classList: { add() {}, remove() {}, toggle() {} },
      querySelectorAll() { return []; },
      addEventListener(ev, fn) {
        if (!listeners.has(ev)) listeners.set(ev, []);
        listeners.get(ev).push(fn);
      },
      dispatch(ev) { for (const fn of listeners.get(ev) || []) fn(); },
      append(...items) {
        for (const it of items) {
          if (!it) continue;
          if (it.tagName === '#FRAGMENT') {
            this.append(...it.children.slice());
            continue;
          }
          if (it.parentNode) it.remove();
          it.parentNode = this;
          this.children.push(it);
          this.childNodes.push(it);
        }
      },
      replaceChildren(...items) {
        for (const child of this.children.slice()) child.remove();
        this.append(...items);
      },
      replaceWith(other) {
        if (!this.parentNode) return;
        this.parentNode.insertBefore(other, this);
        this.remove();
      },
      insertBefore(target, ref) {
        if (target.parentNode) target.remove();
        target.parentNode = this;
        const idx = ref ? this.children.indexOf(ref) : -1;
        if (idx >= 0) {
          this.children.splice(idx, 0, target);
          this.childNodes.splice(idx, 0, target);
        } else {
          this.children.push(target);
          this.childNodes.push(target);
        }
      },
      remove() {
        if (!this.parentNode) return;
        const p = this.parentNode;
        const idx = p.children.indexOf(this);
        if (idx >= 0) {
          p.children.splice(idx, 1);
          p.childNodes.splice(idx, 1);
        }
        this.parentNode = null;
      },
    };
    return node;
  }
  globalThis.document = {
    createElement: tag => makeNode(tag),
    createElementNS: (_ns, tag) => makeNode(tag),
    createDocumentFragment: () => makeNode('#FRAGMENT'),
    createTextNode: text => { const n = makeNode('#TEXT'); n.textContent = text; return n; },
  };
  try {
    let mdCalls = 0;
    // The fake DOM does not aggregate text, so read the shimmer label node directly.
    const shimmerText = summary => summary.children.find(child => child._shimmerContent)?._shimmerContent.textContent;
    const renderer = createCodexThreadRenderer({
      markdown: (el, text) => { mdCalls++; el.textContent = text; },
      chatMessageBody: text => { const wrap = makeNode('div'); const p = makeNode('p'); p.textContent = text; wrap.append(p); return wrap; },
    });
    const container = makeNode('div');
    const session = { id: 's1', createdAt: 1, revision: '' };
    const turns = [
      {
        id: 't1',
        status: 'completed',
        userMessages: [{ id: 'u1', text: 'first' }],
        items: [{ id: 'r1', type: 'reasoning', summary: 'hidden thought', status: 'completed' }],
        finalMessage: { id: 'a1', text: 'answer one' },
      },
      {
        id: 't2',
        status: 'completed',
        userMessages: [{ id: 'u2', text: 'second' }],
        items: [{ id: 'c1', type: 'command', command: 'echo hi', output: 'hi', status: 'completed', exitCode: 0 }],
        finalMessage: { id: 'a2', text: 'answer two' },
      },
    ];
    renderer.render({ container, turns, session, live: null, pendingPrompts: [], style: 'antigravity' });
    const firstTurnNode = container.children[0];
    const secondTurnNode = container.children[1];
    // Collapsed reasoning/command bodies were NOT parsed on initial paint (only the 2 final messages).
    assert.equal(mdCalls, 2);

    // Adding a pending prompt reuses ALL completed turn DOM nodes without re-parsing any markdown!
    const pending = { text: 'third', startedAt: Date.now(), echoed: false };
    renderer.render({ container, turns, session, live: null, pendingPrompts: [pending], style: 'antigravity' });
    assert.equal(container.children[0], firstTurnNode);
    assert.equal(container.children[1], secondTurnNode);
    assert.equal(container.children.length, 3);
    assert.equal(mdCalls, 2); // zero markdown re-parses when appending a pending prompt!

    // Polling again with the same pending prompt reuses ALL 3 DOM nodes (still 0 extra markdown calls).
    renderer.render({ container, turns, session, live: null, pendingPrompts: [pending], style: 'antigravity' });
    assert.equal(container.children[0], firstTurnNode);
    assert.equal(container.children[1], secondTurnNode);
    assert.equal(container.children[2], pending._richNode);
    assert.equal(mdCalls, 2);

    // Running Antigravity turn patches CoT and live indicator in-place across polls (no DOM teardown / shimmer restart).
    const runningTurns = [
      ...turns,
      {
        id: 't3',
        status: 'inProgress',
        startedAt: Date.now() - 2000,
        userMessages: [{ id: 'u3', text: 'stream test' }],
        items: [{ id: 'r3', type: 'reasoning', summary: 'step 1 thinking', status: 'inProgress' }],
        finalMessage: null,
      },
    ];
    renderer.render({ container, turns: runningTurns, session, live: null, pendingPrompts: [], style: 'antigravity' });
    const runningTurnNode = container.children[2];
    const runningTimeline = runningTurnNode._agTimeline;
    const runningThought = runningTimeline.children[0];
    const runningLive = runningTurnNode._agLiveNode;
    assert.equal(runningThought.dataset.expanded, 'true');
    assert.equal(runningThought.dataset.active, 'true');

    // Poll #2 with updated thinking text: exact same section, thought, and live indicator DOM nodes are preserved!
    const runningTurnsPoll2 = [
      ...turns,
      {
        id: 't3',
        status: 'inProgress',
        startedAt: runningTurns[2].startedAt,
        userMessages: [{ id: 'u3', text: 'stream test' }],
        items: [{ id: 'r3', type: 'reasoning', summary: 'step 1 thinking\nstep 2 more', status: 'inProgress' }],
        finalMessage: null,
      },
    ];
    renderer.render({ container, turns: runningTurnsPoll2, session, live: null, pendingPrompts: [], style: 'antigravity' });
    assert.equal(container.children[2], runningTurnNode);
    assert.equal(container.children[2]._agTimeline.children[0], runningThought);
    assert.equal(container.children[2]._agLiveNode, runningLive);
    assert.equal(runningThought.dataset.expanded, 'true');

    // Poll #3 when thinking completes & final answer arrives: thought auto-collapses smoothly in-place!
    const completedTurns = [
      ...turns,
      {
        id: 't3',
        status: 'completed',
        startedAt: runningTurns[2].startedAt,
        userMessages: [{ id: 'u3', text: 'stream test' }],
        items: [{ id: 'r3', type: 'reasoning', summary: 'step 1 thinking\nstep 2 more', status: 'completed', durationMs: 3200 }],
        finalMessage: { id: 'a3', text: 'final response' },
      },
    ];
    renderer.render({ container, turns: completedTurns, session, live: null, pendingPrompts: [], style: 'antigravity' });
    assert.equal(container.children[2], runningTurnNode);
    assert.equal(container.children[2]._agTimeline.children[0], runningThought);
    assert.equal(runningThought.dataset.active, 'false');
    assert.equal(runningThought.dataset.expanded, 'false');
    assert.equal(container.children[2]._agLiveNode, null);
    // Completed Antigravity reply renders relative timestamp next to copy button.
    const agActions = container.children[2]._agAssistantRow.children[1];
    const agTime = agActions.children.find(n => n.className === 'cx-reply-time');
    assert.ok(agTime);
    assert.equal(agTime.dataset.relative, 'true');
    assert.equal(agTime.textContent, 'just now');

    // A finished turn that thought before each step shows one collapsed "Worked for" row,
    // not an alternating list; the thoughts are listed inside it and stay unparsed until opened.
    const workedTurns = [
      ...turns,
      {
        id: 't4',
        status: 'completed',
        durationMs: 83000,
        userMessages: [{ id: 'u4', text: 'mixed work' }],
        items: [
          { id: 'w1', type: 'reasoning', summary: 'plan first', status: 'completed', durationMs: 2100 },
          { id: 'wc1', type: 'command', command: 'ls', status: 'completed', exitCode: 0 },
          { id: 'w2', type: 'reasoning', summary: 'now read', status: 'completed' },
          { id: 'we1', type: 'explore', action: 'read', target: 'app.mjs', status: 'completed' },
          { id: 'w3', type: 'reasoning', summary: 'then run', status: 'completed' },
          { id: 'wc2', type: 'command', command: 'npm test', status: 'completed', exitCode: 0 },
        ],
        finalMessage: { id: 'a4', text: 'all good' },
      },
    ];
    const workedBox = makeNode('div');
    renderer.render({ container: workedBox, turns: [workedTurns.at(-1)], session, live: null, pendingPrompts: [], style: 'antigravity' });
    const workedTimeline = workedBox.firstChild._agTimeline;
    assert.equal(workedTimeline.children.length, 1, 'one row for the whole turn');
    const workedGroup = workedTimeline.children[0];
    assert.equal(workedGroup.className, 'ag-progress-group');
    assert.equal(workedGroup.open, false);
    assert.match(shimmerText(workedGroup.children[0]), /Worked for 1m 23s/);
    assert.doesNotMatch(workedGroup.textContent, /Thought|Ran/);
    workedGroup.open = true;
    workedGroup.dispatch('toggle');
    const workedRows = workedGroup.children[1].children;
    assert.deepEqual(workedRows.map(row => row.dataset.agStepKey), ['reasoning:w1', 'command:wc1', 'reasoning:w2', 'exp:we1', 'reasoning:w3', 'command:wc2']);
    assert.match(shimmerText(workedRows[0].children[0]), /Thought for 2s/);
    assert.match(shimmerText(workedRows[1].children[0]), /Ran ls/);
    const parsedBefore = mdCalls;
    workedRows[0].open = true;
    workedRows[0].dispatch('toggle');
    assert.equal(mdCalls, parsedBefore + 1, 'a thought is parsed only when its row is opened');
    assert.equal(workedRows[0].children[1].children[0].textContent, 'plan first');

    // While the same shape is still running it stays one live group, open, until the reply lands.
    const inFlight = [{
      id: 't5', status: 'inProgress', startedAt: Date.now() - 4000,
      userMessages: [{ id: 'u5', text: 'live mixed work' }],
      items: [
        { id: 'v1', type: 'reasoning', summary: 'planning', status: 'completed' },
        { id: 'vc1', type: 'command', command: 'ls', status: 'inProgress' },
      ],
      finalMessage: null,
    }];
    const liveBox = makeNode('div');
    renderer.render({ container: liveBox, turns: inFlight, session, live: null, pendingPrompts: [], style: 'antigravity' });
    const liveGroup = liveBox.firstChild._agTimeline.children[0];
    assert.equal(liveGroup.className, 'ag-progress-group');
    assert.equal(liveGroup.open, true);
    assert.match(shimmerText(liveGroup.children[0]), /Running ls/);

    // Pending prompt row renders matching .cx-msg-actions row so Working never shifts down on echo.
    const pendingUserRow = pending._richNode.children.find(n => n.className === 'cx-user-row');
    assert.ok(pendingUserRow.children.some(n => n.className.includes('cx-msg-actions')));

    // Codex live work stays compact even when a command has already produced output.
    const codex = makeNode('div');
    const active = {
      id: 'live-codex', status: 'inProgress',
      items: [
        { id: 'r', type: 'reasoning', summary: 'Inspect output', status: 'completed' },
        { id: 'c', type: 'command', command: 'echo hello', output: 'hello', status: 'inProgress' },
      ],
    };
    const paint = () => renderer.render({ container: codex, turns: [active], session, style: 'codex' });
    const expand = node => { node.open = true; node.dispatch('toggle'); };
    paint();
    const work = codex.firstChild.firstChild;
    assert.equal(work.className, 'cx-worked');
    assert.equal(work.open, false);
    assert.equal(work.children.length, 1);
    assert.equal(work.firstChild.firstChild.className, 'cx-live-indicator');
    assert.equal(codex.firstChild.children.length, 1);
    expand(work);
    const [thought, command] = work.children[1].children;
    assert.equal(thought.open, false);
    assert.equal(command.open, false);
    assert.equal(command.children.length, 1);
    expand(command);
    assert.equal(command.children[1].firstChild.children[2].textContent, 'hello');
    active.items[1].output = 'updated';
    paint();
    const refreshed = codex.firstChild.firstChild.children[1].children[1];
    assert.equal(refreshed.open, true);
    assert.equal(refreshed.children[1].firstChild.children[2].textContent, 'updated');
    active.status = 'failed';
    active.items[1].status = 'failed';
    active.id = 'failed-codex';
    paint();
    assert.equal(codex.firstChild.firstChild.open, false);
    assert.equal(codex.firstChild.firstChild.firstChild.children[1].textContent, '执行失败');

    // A steering message splits the work into two collapsed sections.
    const chat = makeNode('div');
    const turn = {
      id: 'steer', status: 'inProgress', startedAt: Date.now(),
      userMessages: [{ id: 'q1', itemIndex: 0, text: 'start' }, { id: 'q2', itemIndex: 2, text: 'also' }],
      items: [{ type: 'command', id: 'cmd', command: 'pwd' },
        { type: 'commentary', id: 'note', text: 'update' }, { type: 'tool', id: 'tool', tool: 'read' }],
    };
    const live = {};
    const delta = text => applyCodexEvent(live, { id: 'answer', turnId: turn.id, delta: text });
    const draw = () => renderer.render({ container: chat, turns: [turn], live, session, style: 'codex' });
    delta('abc');
    const nav = draw();
    const section = chat.firstChild;
    const [q1, work1, note, q2, work2, answer] = section.children;
    assert.equal(section.children.length, 6);
    assert.equal(nav.get('q1').node, q1);
    assert.equal(nav.get('q2').node, q2);
    assert.equal(note.textContent, 'update');
    assert.equal(work1.open, false);
    assert.equal(work2.open, false);
    expand(work1);
    const nested = work1.children[1].firstChild;
    const indicator = work2.firstChild.firstChild;
    const body = answer.firstChild;
    const before = mdCalls;
    delta('def');
    draw();
    draw();
    assert.equal(mdCalls, before + 1);
    assert.equal(chat.firstChild, section);
    for (const [i, n] of [q1, work1, note, q2, work2, answer].entries()) assert.equal(section.children[i], n);
    assert.equal(work1.children[1].firstChild, nested);
    assert.equal(work2.firstChild.firstChild, indicator);
    assert.equal(answer.firstChild, body);
    assert.equal(body.textContent, 'abcdef');
    turn.finalMessage = { id: 'answer', text: 'abcdef' };
    turn.status = 'completed';
    draw();
    assert.equal(chat.firstChild, section);
    assert.equal(section.children[5], answer);
    assert.equal(answer.firstChild, body);
    assert.equal(work1.open, true);
    assert.equal(indicator.parentNode, null);

    // Antigravity completed turn collapses step-plan behind the `sqd` chip (`1/2 steps · 1 skipped`),
    // expanding the exact `qqd` card on click; running turn renders the `qqd` card directly.
    const planContainer = makeNode('div');
    renderer.render({
      container: planContainer,
      turns: [{
        id: 'ag-plan-turn',
        status: 'completed',
        userMessages: [{ id: 'up1', text: 'plan please' }],
        items: [
          {
            id: 'p1',
            type: 'plan',
            steps: [
              { label: 'Inspect code', status: 'completed' },
              { label: 'Skipped step', status: 'skipped' },
              { label: 'Remaining step', status: 'pending' },
            ],
          },
          { id: 'c9', type: 'command', label: 'npm test', status: 'completed', exitCode: 0 },
        ],
        finalMessage: { id: 'ap1', text: 'all done' },
      }],
      session: { id: 's-ag-plan', createdAt: 1, revision: 1 },
      live: null,
      pendingPrompts: [],
      style: 'antigravity',
    });
    const planTimeline = planContainer.children[0]._agTimeline;
    const agPlanWrap = planTimeline.children.find(n => n.className === 'ag-plan-collapsible');
    assert.ok(agPlanWrap);
    const agPlanChip = agPlanWrap.children.find(n => n.className === 'ag-plan-chip');
    assert.ok(agPlanChip);
    assert.equal(agPlanChip.dataset.testid, 'step-plan-chip');
    assert.equal(agPlanChip['aria-expanded'], 'false');
    assert.equal(agPlanChip.children[1].textContent, '1/2 steps · 1 skipped');
    // Clicking the chip expands the clean `qqd` step-plan card with no `执行计划` header.
    agPlanChip.dispatch('click');
    assert.equal(agPlanChip['aria-expanded'], 'true');
    const agPlanNode = agPlanWrap.children.find(n => n.className === 'ag-plan-card');
    assert.ok(agPlanNode);
    assert.equal(agPlanNode.dataset.testid, 'step-plan');
    const agPlanList = agPlanNode.children.find(n => n.tagName === 'OL');
    assert.equal(agPlanList.children.length, 3);
    assert.equal(agPlanList.children[0].dataset.status, 'completed');
    assert.equal(agPlanList.children[1].dataset.status, 'skipped');
    // Antigravity tool group summary has NO .ag-step-dot colored circle.
    const agGroupNode = planTimeline.children.find(n => n.className === 'ag-progress-group');
    assert.ok(agGroupNode);
    const agGroupSummary = agGroupNode.children[0];
    assert.equal(agGroupSummary.children.some(n => n.className === 'ag-step-dot'), false);

    // Completed Codex / Claude turns render clock + duration next to copy button.
    const ccContainer = makeNode('div');
    renderer.render({
      container: ccContainer,
      turns: [{
        id: 'cc1',
        status: 'completed',
        startedAt: Date.now() - 125_000,
        completedAt: Date.now() - 60_000,
        durationMs: 65_000,
        userMessages: [{ id: 'u1', text: 'hi' }],
        items: [],
        finalMessage: { id: 'a1', text: 'done' },
      }],
      session: { id: 's-cc', createdAt: 1, revision: 1 },
      live: null,
      pendingPrompts: [],
      style: 'codex',
    });
    const ccAssistant = ccContainer.children[0].children.find(n => n.className === 'cx-assistant-row');
    const ccTime = ccAssistant.children[1].children.find(n => n.className === 'cx-reply-time');
    assert.ok(ccTime);
    assert.match(ccTime.textContent, /^\d{2}:\d{2} · 1分钟 5秒$/);
  } finally {
    globalThis.document = prevDoc;
  }
});

test('new session clears stale data-terminal attribute and sidebar rows stay tap-friendly', async () => {
  const [app, css, html] = await Promise.all([
    readFile(new URL('../public/app.mjs', import.meta.url), 'utf8'),
    readFile(new URL('../public/styles.css', import.meta.url), 'utf8'),
    readFile(new URL('../public/index.html', import.meta.url), 'utf8'),
  ]);

  // syncTerminalComposerState must control both data-terminal and data-terminal-mode
  // so opening New Session from Terminal mode does not leave #route-panel hidden.
  const syncBlock = app.match(/function syncTerminalComposerState\(\)\s*\{[\s\S]*?\n\}/)?.[0] || '';
  assert.match(syncBlock, /routePanel\.toggleAttribute\('data-terminal',\s*hideForTerminal\)/);
  assert.match(syncBlock, /routePanel\.toggleAttribute\('data-terminal-mode',\s*hideForTerminal\)/);
  const renderModeBlock = app.match(/function renderMode\(\)\s*\{[\s\S]*?\n\}/)?.[0] || '';
  assert.doesNotMatch(renderModeBlock, /routePanel\.toggleAttribute\('data-terminal',\s*mode === 'terminal'\)/);

  // Sidebar rail and rows disallow accidental text selection and active-scale hit drift.
  assert.match(css, /\.rail\s*\{[^}]*user-select:\s*none;/);
  assert.match(css, /\.folder-toggle,\s*\.session-row\s*\{[^}]*user-select:\s*none;[^}]*touch-action:\s*manipulation;/);
  assert.match(css, /button:not\(:disabled\):not\(\.session-row\):active\s*\{\s*transform:\s*scale\(\.96\);/);

  // Sidebar session rows show per-harness icon badge and pendingGrace keeps Working alive across echo.
  assert.match(app, /element\('span',\s*'row-harness'\)/);
  assert.match(app, /view\.pendingGrace/);
  assert.match(css, /\.row-harness\[data-tool="antigravity"\]/);

  // New-session launchPreview provides session.harness and renderChatStatus guards view.session?.harness;
  // switching sessions isolates composer drafts and routeFeedback per session.
  assert.match(app, /launchPreview = \{ readError: '', session: \{ harness: createHarness \} \};/);
  assert.match(app, /const harness = view\.session\?\.harness;/);
  assert.match(app, /function switchComposerDraft\(nextTarget, created = false\)/);

  // Inline sidebar brand bird matches the folded-wing Dock icon gradients.
  assert.match(html, /<symbol id="route-bird" viewBox="22 76 352 284"/);
  assert.match(html, /id="route-bird-wing"/);
  assert.match(html, /id="route-bird-fold"/);
});
