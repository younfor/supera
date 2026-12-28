import { relative, isAbsolute } from 'node:path';
import { uploadedImages } from './chat-images.mjs';

export const MAX_OUTPUT_CHARS = 65_536;
export const MAX_DIFF_CHARS = 65_536;
export const MAX_REASONING_CHARS = 32_768;
export const MAX_COMMAND_CHARS = 4_096;
export const MAX_ARGS_CHARS = 8_192;
export const MAX_ITEMS_PER_TURN = 200;
export const MAX_CHANGES_PER_ITEM = 60;

const PUBLIC_STATES = new Set(['completed', 'inProgress', 'failed', 'interrupted', 'declined']);

export function clampText(value, limit) {
  if (typeof value !== 'string' || !value) return { text: '', truncated: false };
  const clean = value.toWellFormed();
  if (clean.length <= limit) return { text: clean, truncated: false };
  return { text: clean.slice(0, limit), truncated: true };
}

export function humanizeCommand(command, description = '') {
  if (typeof description === 'string' && description.trim()) {
    return description.trim().replace(/\s+/g, ' ').slice(0, 180);
  }
  if (typeof command !== 'string' || !command.trim()) return 'shell';
  let text = command.trim();
  const shellWrap = /^(?:\/[\w./-]+\/)?(?:ba|z|da)?sh\s+-[a-z]*c\s+(['"])([\s\S]+)\1$/i.exec(text);
  if (shellWrap) text = shellWrap[2].trim();
  const firstLine = text.split('\n')[0].trim();
  return firstLine.replace(/\s+/g, ' ').slice(0, 180) || 'shell';
}

export function cleanPath(filePath, cwd) {
  if (typeof filePath !== 'string' || !filePath.trim()) return '';
  const trimmed = filePath.trim();
  if (cwd && isAbsolute(trimmed) && isAbsolute(cwd)) {
    const rel = relative(cwd, trimmed);
    if (rel && !rel.startsWith('..') && !isAbsolute(rel)) return rel;
  }
  return trimmed;
}

export function countDiffStats(diffText) {
  if (typeof diffText !== 'string' || !diffText) return { added: 0, removed: 0 };
  let added = 0;
  let removed = 0;
  for (const line of diffText.split('\n')) {
    if (line.startsWith('+++') || line.startsWith('---') || line.startsWith('@@')) continue;
    if (line.startsWith('+')) added++;
    else if (line.startsWith('-')) removed++;
  }
  return { added, removed };
}

export function structuredPatchToDiff(filePath, patch) {
  if (!Array.isArray(patch) || !patch.length) return '';
  const lines = [`--- a/${filePath}`, `+++ b/${filePath}`];
  for (const hunk of patch) {
    if (!hunk || !Array.isArray(hunk.lines)) continue;
    const oldStart = Number.isInteger(hunk.oldStart) ? hunk.oldStart : 1;
    const oldLines = Number.isInteger(hunk.oldLines) ? hunk.oldLines : 0;
    const newStart = Number.isInteger(hunk.newStart) ? hunk.newStart : 1;
    const newLines = Number.isInteger(hunk.newLines) ? hunk.newLines : 0;
    lines.push(`@@ -${oldStart},${oldLines} +${newStart},${newLines} @@`);
    for (const line of hunk.lines) {
      if (typeof line === 'string') lines.push(line);
    }
  }
  return lines.join('\n');
}

export function buildSimpleDiff(filePath, oldText, newText, kind = 'update') {
  const path = filePath || 'file';
  if (kind === 'add') {
    const addedLines = typeof newText === 'string' && newText.length ? newText.split('\n') : [];
    const header = [`--- /dev/null`, `+++ b/${path}`, `@@ -0,0 +1,${addedLines.length} @@`];
    return [...header, ...addedLines.map(line => '+' + line)].join('\n');
  }
  if (kind === 'delete') {
    const removedLines = typeof oldText === 'string' && oldText.length ? oldText.split('\n') : [];
    const header = [`--- a/${path}`, `+++ /dev/null`, `@@ -1,${removedLines.length} +0,0 @@`];
    return [...header, ...removedLines.map(line => '-' + line)].join('\n');
  }
  const before = typeof oldText === 'string' ? oldText.split('\n') : [];
  const after = typeof newText === 'string' ? newText.split('\n') : [];
  let start = 0;
  while (start < before.length && start < after.length && before[start] === after[start]) start++;
  let endBefore = before.length - 1;
  let endAfter = after.length - 1;
  while (endBefore >= start && endAfter >= start && before[endBefore] === after[endAfter]) {
    endBefore--;
    endAfter--;
  }
  const ctxStart = Math.max(0, start - 2);
  const ctxEndBefore = Math.min(before.length - 1, endBefore + 2);
  const ctxEndAfter = Math.min(after.length - 1, endAfter + 2);
  const oldCount = Math.max(0, ctxEndBefore - ctxStart + 1);
  const newCount = Math.max(0, ctxEndAfter - ctxStart + 1);
  const lines = [`--- a/${path}`, `+++ b/${path}`, `@@ -${ctxStart + 1},${oldCount} +${ctxStart + 1},${newCount} @@`];
  for (let i = ctxStart; i < start; i++) lines.push(' ' + before[i]);
  for (let i = start; i <= endBefore; i++) lines.push('-' + before[i]);
  for (let i = start; i <= endAfter; i++) lines.push('+' + after[i]);
  for (let i = endBefore + 1; i <= ctxEndBefore; i++) lines.push(' ' + before[i]);
  return lines.join('\n');
}

export function normalizeState(value) {
  if (PUBLIC_STATES.has(value)) return value;
  if (value === 'in_progress' || value === 'running') return 'inProgress';
  if (value === 'error') return 'failed';
  return null;
}

export function normalizePlanSteps(raw) {
  if (!Array.isArray(raw)) return [];
  const steps = [];
  for (const entry of raw.slice(0, 60)) {
    const label = typeof entry === 'string' ? entry : (entry?.step ?? entry?.content ?? entry?.title ?? entry?.label ?? entry?.text);
    if (typeof label !== 'string' || !label.trim()) continue;
    const rawStatus = typeof entry === 'object' ? (entry.status ?? (entry.completed ? 'completed' : 'pending')) : 'pending';
    const status = rawStatus === 'completed' || rawStatus === 'done' ? 'completed'
      : (rawStatus === 'in_progress' || rawStatus === 'inProgress' || rawStatus === 'running') ? 'in_progress'
      : rawStatus === 'skipped' ? 'skipped'
      : (rawStatus === 'failed' || rawStatus === 'error') ? 'failed'
      : 'pending';
    steps.push({ label: label.trim().slice(0, 300), status });
  }
  return steps;
}

export function parsePlanMarkdown(text) {
  if (typeof text !== 'string' || !text.trim()) return [];
  const steps = [];
  for (const line of text.split('\n')) {
    const match = /^\s*(?:[-*+]|\d+[.)])\s+\[([ xX~-])\]\s+(.+)$/.exec(line);
    if (!match) continue;
    const mark = match[1].toLowerCase();
    const status = mark === 'x' ? 'completed' : (mark === '~' || mark === '-') ? 'in_progress' : 'pending';
    steps.push({ label: match[2].trim().slice(0, 300), status });
  }
  return steps;
}

export function aggregateTurnDiff(items) {
  const byPath = new Map();
  for (const item of items) {
    if (item.type !== 'fileChange' || !Array.isArray(item.changes)) continue;
    for (const change of item.changes) {
      if (!change.path) continue;
      const existing = byPath.get(change.path);
      if (!existing) {
        byPath.set(change.path, { ...change });
      } else {
        existing.added += change.added;
        existing.removed += change.removed;
        if (change.kind === 'delete') existing.kind = 'delete';
        if (change.diff) {
          const combined = existing.diff ? existing.diff + '\n' + change.diff : change.diff;
          const clamped = clampText(combined, MAX_DIFF_CHARS);
          existing.diff = clamped.text;
          existing.truncated = Boolean(existing.truncated || change.truncated || clamped.truncated);
        }
      }
    }
  }
  if (!byPath.size) return null;
  const files = [...byPath.values()];
  return {
    files,
    totalAdded: files.reduce((sum, f) => sum + f.added, 0),
    totalRemoved: files.reduce((sum, f) => sum + f.removed, 0),
  };
}

function summarizeArgs(value) {
  if (value == null) return '';
  if (typeof value === 'string') return clampText(value, MAX_ARGS_CHARS).text;
  try {
    return clampText(JSON.stringify(value, null, 2), MAX_ARGS_CHARS).text;
  } catch {
    return '';
  }
}

function codexExploreActions(item, cwd) {
  const actions = Array.isArray(item.commandActions) ? item.commandActions : [];
  if (!actions.length) return null;
  const exploreTypes = new Set(['read', 'listFiles', 'search']);
  if (!actions.every(a => exploreTypes.has(a?.type))) return null;
  if (item.exitCode != null && item.exitCode !== 0) return null;
  if (item.status === 'failed' || item.status === 'declined') return null;
  return actions.map((action, index) => {
    const kind = action.type === 'read' ? 'read' : action.type === 'listFiles' ? 'list' : 'grep';
    const target = action.type === 'search'
      ? (action.query || cleanPath(action.path, cwd) || '')
      : cleanPath(action.path || action.name || '', cwd);
    const detail = action.type === 'search' && action.path ? cleanPath(action.path, cwd) : '';
    return {
      id: `${item.id}:${index}`,
      type: 'explore',
      action: kind,
      target: String(target).slice(0, 240),
      ...(detail && { detail: detail.slice(0, 240) }),
      status: normalizeState(item.status),
    };
  });
}

function codexWebExplore(item) {
  const action = item.action || {};
  const type = action.type === 'openPage' || action.type === 'open_page' ? 'open'
    : (action.type === 'findInPage' || action.type === 'find_in_page') ? 'find' : 'search';
  const queries = Array.isArray(action.queries) ? action.queries.filter(q => typeof q === 'string').join(' · ') : '';
  const target = type === 'open' ? (action.url || '')
    : type === 'find' ? [action.pattern, action.url].filter(Boolean).join(' · ')
    : (queries || action.query || item.query || '');
  return {
    id: item.id || 'web',
    type: 'explore',
    action: type,
    target: String(target).slice(0, 240),
    status: 'completed',
  };
}

export function codexRichItem(item, cwd) {
  if (!item || typeof item !== 'object') return [];
  const id = typeof item.id === 'string' && item.id ? item.id : null;
  const status = normalizeState(item.status);
  switch (item.type) {
    case 'reasoning': {
      const summary = Array.isArray(item.summary)
        ? item.summary.filter(p => typeof p === 'string').join('\n\n').trim() : '';
      const rawContent = Array.isArray(item.content)
        ? item.content.filter(p => typeof p === 'string').join('\n\n').trim() : '';
      const clamped = clampText(summary || rawContent, MAX_REASONING_CHARS);
      if (!clamped.text) return [];
      return [{ id: id || 'reasoning', type: 'reasoning', summary: clamped.text, status: status || 'completed' }];
    }
    case 'agentMessage': {
      if (typeof item.text !== 'string' || !item.text.trim()) return [];
      if (item.phase === 'commentary') {
        return [{ id: id || 'commentary', type: 'commentary', text: item.text }];
      }
      return [{ id: id || 'answer', type: 'agentMessage', text: item.text }];
    }
    case 'commandExecution': {
      const explored = codexExploreActions(item, cwd);
      if (explored) return explored;
      const cmd = clampText(item.command || '', MAX_COMMAND_CHARS);
      const out = clampText(item.aggregatedOutput || '', MAX_OUTPUT_CHARS);
      return [{
        id: id || 'cmd',
        type: 'command',
        command: cmd.text,
        label: humanizeCommand(cmd.text),
        cwd: cleanPath(item.cwd, cwd) || item.cwd || '',
        output: out.text,
        truncated: out.truncated,
        exitCode: Number.isInteger(item.exitCode) ? item.exitCode : null,
        durationMs: Number.isSafeInteger(item.durationMs) && item.durationMs >= 0 ? item.durationMs : null,
        status: status || 'completed',
      }];
    }
    case 'fileChange': {
      const rawChanges = Array.isArray(item.changes) ? item.changes.slice(0, MAX_CHANGES_PER_ITEM) : [];
      const changes = [];
      for (const change of rawChanges) {
        const path = cleanPath(change?.kind?.move_path || change?.path || '', cwd);
        if (!path) continue;
        const rawKind = change?.kind?.type || 'update';
        const kind = ['add', 'update', 'delete', 'move'].includes(rawKind) ? rawKind : 'update';
        const rawDiff = typeof change?.diff === 'string' ? change.diff
          : (typeof change?.patch === 'string' ? change.patch : '');
        const clamped = clampText(rawDiff, MAX_DIFF_CHARS);
        const stats = countDiffStats(rawDiff);
        changes.push({
          path, kind, added: stats.added, removed: stats.removed,
          diff: clamped.text, ...(clamped.truncated && { truncated: true }),
        });
      }
      if (!changes.length) return [];
      return [{ id: id || 'fileChange', type: 'fileChange', status: status || 'completed', changes }];
    }
    case 'plan': {
      const text = typeof item.text === 'string' ? clampText(item.text, MAX_REASONING_CHARS).text : '';
      const steps = parsePlanMarkdown(text);
      if (!text && !steps.length) return [];
      return [{ id: id || 'plan', type: 'plan', text, steps, status: status || 'completed' }];
    }
    case 'webSearch':
      return [codexWebExplore(item)];
    case 'collabAgentToolCall':
      return [{
        id: id || 'collab',
        type: 'subAgent',
        tool: item.tool || 'subagent',
        model: item.model || '',
        prompt: clampText(item.prompt || '', 1200).text,
        status: status || 'completed',
      }];
    case 'subAgentActivity':
      return [{
        id: id || 'subagent',
        type: 'subAgent',
        tool: item.kind || 'subagent',
        title: item.agentPath || '',
        model: item.model || '',
        status: 'completed',
      }];
    case 'mcpToolCall':
    case 'dynamicToolCall': {
      const output = summarizeArgs(item.result ?? item.contentItems);
      const error = typeof item.error === 'string' ? item.error : (item.error?.message || '');
      return [{
        id: id || 'tool',
        type: 'tool',
        server: item.server || item.namespace || '',
        tool: item.tool || 'tool',
        args: summarizeArgs(item.arguments),
        output: clampText(output, MAX_OUTPUT_CHARS).text,
        ...(error && { error: clampText(error, 2048).text }),
        durationMs: Number.isSafeInteger(item.durationMs) && item.durationMs >= 0 ? item.durationMs : null,
        status: status || 'completed',
      }];
    }
    case 'imageView':
      return [{ id: id || 'image', type: 'image', kind: 'view', path: cleanPath(item.path, cwd), status: 'completed' }];
    case 'imageGeneration':
      return [{ id: id || 'imggen', type: 'image', kind: 'generate', path: cleanPath(item.savedPath, cwd), prompt: clampText(item.revisedPrompt || '', 400).text, status: status || 'completed' }];
    case 'contextCompaction':
      return [{ id: id || 'compact', type: 'divider', kind: 'compaction', label: '上下文已压缩' }];
    case 'enteredReviewMode':
      return [{ id: id || 'review-in', type: 'divider', kind: 'reviewEntered', label: '进入代码评审模式' }];
    case 'exitedReviewMode':
      return [{ id: id || 'review-out', type: 'divider', kind: 'reviewExited', label: '退出代码评审模式' }];
    default:
      return [];
  }
}

export function codexRichTurns(turns, { cwd = '', originalPrompt = s => s, attachImages } = {}) {
  const result = [];
  for (const turn of turns || []) {
    if (!turn?.id) continue;
    const userMessages = [];
    const items = [];
    let finalMessage = null;
    // A later item makes the preceding answer an intermediate message. Commit it
    // at its original position, before any follow-up or tool output.
    function flushAnswer() {
      if (!finalMessage) return;
      items.push({ ...finalMessage, type: 'commentary' });
      finalMessage = null;
    }
    for (const raw of turn.items || []) {
      if (raw?.type === 'userMessage' && Array.isArray(raw.content)) {
        const text = raw.content.filter(p => p?.type === 'text' && typeof p.text === 'string').map(p => p.text).join('\n');
        const imageCount = raw.content.filter(p => p?.type === 'image' || p?.type === 'localImage').length;
        if (!text && !imageCount) continue;
        const original = text ? originalPrompt(text) : `[图片 ×${imageCount}]`;
        flushAnswer();
        const msg = {
          itemIndex: items.length,
          id: raw.id || `${turn.id}:u${userMessages.length}`,
          role: 'user',
          text: original,
          ...(text && original !== text && { referenced: true }),
        };
        if (attachImages) attachImages(msg, raw.content);
        userMessages.push(msg);
        continue;
      }
      const mapped = codexRichItem(raw, cwd);
      for (const entry of mapped) {
        flushAnswer();
        if (entry.type === 'agentMessage') {
          finalMessage = { id: entry.id, text: entry.text };
        } else if (items.length < MAX_ITEMS_PER_TURN) {
          items.push(entry);
        }
      }
    }
    const status = normalizeState(turn.status) || 'completed';
    const startedAt = Number.isFinite(turn.startedAt) && turn.startedAt > 0 && turn.startedAt < 1e11
      ? Math.floor(turn.startedAt * 1000) : null;
    const completedAt = Number.isFinite(turn.completedAt) && turn.completedAt > 0 && turn.completedAt < 1e11
      ? Math.floor(turn.completedAt * 1000) : null;
    const durationMs = Number.isSafeInteger(turn.durationMs) && turn.durationMs >= 0 ? turn.durationMs : null;
    if (!userMessages.length && !items.length && !finalMessage) continue;
    result.push({
      id: turn.id,
      status,
      startedAt,
      completedAt: status === 'inProgress' ? null : (completedAt ?? (startedAt && durationMs !== null ? startedAt + durationMs : null)),
      durationMs,
      userMessages,
      items,
      finalMessage,
      diffSummary: aggregateTurnDiff(items),
    });
  }
  return result;
}

function parseAgyArg(value) {
  if (typeof value !== 'string') return value;
  const trimmed = value.trim();
  if ((trimmed.startsWith('"') && trimmed.endsWith('"')) || (trimmed.startsWith('{') && trimmed.endsWith('}')) || (trimmed.startsWith('[') && trimmed.endsWith(']'))) {
    try { return JSON.parse(trimmed); } catch {}
  }
  return trimmed;
}

function agyToolItem(call, id, cwd, resultRow) {
  const name = String(call?.name || '').trim();
  const rawArgs = call?.args && typeof call.args === 'object' ? call.args : {};
  const arg = key => parseAgyArg(rawArgs[key]);
  const exitCode = Number.isInteger(resultRow?.exit_code) ? resultRow.exit_code : null;
  const failed = (Number.isInteger(exitCode) && exitCode !== 0) || resultRow?.status === 'ERROR' || resultRow?.status === 'FAILED';
  const status = failed ? 'failed' : (resultRow ? 'completed' : 'inProgress');
  const rawOut = typeof resultRow?.content === 'string' ? resultRow.content : '';
  const outClamped = clampText(rawOut, MAX_OUTPUT_CHARS);

  if (name === 'run_command') {
    const command = String(arg('CommandLine') || '');
    const summary = String(arg('toolSummary') || '');
    return {
      id,
      type: 'command',
      command: clampText(command, MAX_COMMAND_CHARS).text,
      description: summary,
      label: humanizeCommand(command, summary),
      cwd,
      output: outClamped.text,
      truncated: outClamped.truncated,
      exitCode,
      durationMs: null,
      status,
    };
  }
  if (name === 'read_file') {
    const target = cleanPath(String(arg('Path') || ''), cwd);
    return { id, type: 'explore', action: 'read', target, detail: '', status };
  }
  if (name === 'search_web') {
    return { id, type: 'explore', action: 'search', target: String(arg('query') || ''), detail: '', status };
  }
  if (name === 'edit_file' || name === 'write_file') {
    const filePath = cleanPath(String(arg('Path') || ''), cwd) || 'file';
    const edits = Array.isArray(arg('Edits')) ? arg('Edits') : null;
    let diff = '';
    if (name === 'write_file') {
      diff = buildSimpleDiff(filePath, '', String(arg('Content') || ''), 'add');
    } else if (edits?.length) {
      diff = edits.map(e => buildSimpleDiff(filePath, String(e?.Target || ''), String(e?.Replacement || ''), 'update')).join('\n');
    } else {
      diff = buildSimpleDiff(filePath, String(arg('Target') || ''), String(arg('Replacement') || ''), 'update');
    }
    const clampedDiff = clampText(diff, MAX_DIFF_CHARS);
    const stats = countDiffStats(clampedDiff.text);
    return {
      id,
      type: 'fileChange',
      status,
      changes: [{
        path: filePath,
        kind: name === 'write_file' ? 'add' : 'update',
        diff: clampedDiff.text,
        truncated: clampedDiff.truncated,
        added: stats.added,
        removed: stats.removed,
      }],
    };
  }
  if (name === 'update_steps') {
    const steps = normalizePlanSteps(arg('steps'));
    if (steps.length) return { id, type: 'plan', steps, status: 'completed' };
  }
  if (name === 'invoke_subagent') {
    return {
      id,
      type: 'subAgent',
      tool: String(arg('TypeName') || 'subagent'),
      title: String(arg('Role') || arg('TypeName') || '子任务'),
      model: String(arg('Model') || ''),
      prompt: clampText(String(arg('Prompt') || ''), 1200).text,
      output: outClamped.text,
      status,
    };
  }
  return {
    id,
    type: 'tool',
    server: '',
    tool: name || 'tool',
    args: summarizeArgs(rawArgs),
    output: outClamped.text,
    durationMs: null,
    status,
  };
}

export function antigravityRichTurns(rows, { cwd = '', isBusy = false } = {}) {
  const turns = [];
  let current = null;
  let pendingToolItems = [];

  for (const row of rows || []) {
    if (!row || !Number.isSafeInteger(row.step_index)) continue;
    const stepId = String(row.step_index);
    const ts = Date.parse(row.created_at) || null;

    if (row.type === 'USER_INPUT' && row.source === 'USER_EXPLICIT' && typeof row.content === 'string') {
      const match = /^\s*<USER_REQUEST>([\s\S]*?)<\/USER_REQUEST>/.exec(row.content);
      if (!match) continue;
      const count = Array.isArray(row.media) ? row.media.length : 0;
      const text = (count ? `[图片 ×${count}] ` : '') + match[1].trim();
      if (!text.trim()) continue;
      const userMsg = uploadedImages({ id: stepId, role: 'user', text, startedAt: ts }, row.media);
      current = {
        id: stepId,
        status: 'completed',
        startedAt: ts,
        completedAt: null,
        durationMs: null,
        userMessages: [userMsg],
        items: [],
        finalMessage: null,
      };
      pendingToolItems = [];
      turns.push(current);
      if (turns.length > 24) turns.shift();
      continue;
    }

    if (!current) continue;

    if (row.type === 'PLANNER_RESPONSE' && row.source === 'MODEL') {
      pendingToolItems = [];
      if (typeof row.thinking === 'string' && row.thinking.trim() && current.items.length < MAX_ITEMS_PER_TURN) {
        const clamped = clampText(row.thinking.trim(), MAX_REASONING_CHARS);
        current.items.push({ id: `${stepId}:think`, type: 'reasoning', summary: clamped.text, status: 'completed' });
      }
      const calls = Array.isArray(row.tool_calls) ? row.tool_calls : [];
      if (typeof row.content === 'string' && row.content.trim()) {
        if (calls.length > 0) {
          if (current.items.length < MAX_ITEMS_PER_TURN) {
            current.items.push({ id: `${stepId}:c`, type: 'commentary', text: row.content.trim() });
          }
        } else {
          if (current.finalMessage && current.items.length < MAX_ITEMS_PER_TURN) {
            current.items.push({ id: current.finalMessage.id, type: 'commentary', text: current.finalMessage.text });
          }
          current.finalMessage = { id: stepId, text: row.content.trim() };
          if (ts && current.startedAt && ts >= current.startedAt) {
            current.completedAt = ts;
            current.durationMs = ts - current.startedAt;
          }
        }
      }
      for (const [idx, call] of calls.entries()) {
        if (current.items.length >= MAX_ITEMS_PER_TURN) break;
        const item = agyToolItem(call, `${stepId}:tc${idx}`, cwd, null);
        item.status = 'completed';
        if (item.type === 'plan') {
          // Each `update_steps` call sends the full checklist replacing the previous snapshot.
          // Update the existing plan slot in place instead of stacking duplicate cards.
          const existingPlan = current.items.find(existing => existing.type === 'plan');
          if (existingPlan) {
            existingPlan.steps = item.steps;
            existingPlan.status = item.status;
            pendingToolItems.push({ item: existingPlan, call, preserveId: true });
            continue;
          }
        }
        current.items.push(item);
        pendingToolItems.push({ item, call });
      }
      continue;
    }

    if (row.type === 'GENERIC' && row.source === 'MODEL' && pendingToolItems.length > 0) {
      const next = pendingToolItems.shift();
      const updated = agyToolItem(next.call, next.item.id, cwd, row);
      if (next.preserveId) updated.id = next.item.id;
      Object.assign(next.item, updated);
    }
  }

  return turns.map((turn, idx) => {
    const isLast = idx === turns.length - 1;
    const status = isLast && isBusy ? 'inProgress' : 'completed';
    return {
      id: turn.id,
      status,
      startedAt: turn.startedAt,
      completedAt: status === 'inProgress' ? null : turn.completedAt,
      durationMs: status === 'inProgress' ? null : turn.durationMs,
      userMessages: turn.userMessages,
      items: turn.items,
      finalMessage: turn.finalMessage,
      diffSummary: aggregateTurnDiff(turn.items),
    };
  });
}
