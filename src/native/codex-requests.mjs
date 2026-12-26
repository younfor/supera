import { createHmac, randomBytes } from 'node:crypto';
import { openCodex } from './codex-rpc.mjs';
import { identifyThread } from './chat.mjs';
import { clampText, cleanPath, countDiffStats, MAX_DIFF_CHARS } from './rich-thread.mjs';

const secret = randomBytes(32);
const sending = new Set();
const COMMAND_CHOICES = ['accept', 'acceptForSession', 'decline', 'cancel'];
const FILE_CHOICES = ['accept', 'acceptForSession', 'decline', 'cancel'];
const PERM_CHOICES = ['accept', 'acceptForSession', 'decline', 'cancel'];

const SUPPORTED_METHODS = new Set([
  'item/commandExecution/requestApproval',
  'item/fileChange/requestApproval',
  'item/permissions/requestApproval',
  'item/tool/requestUserInput',
]);

const plain = value => typeof value === 'string' && value.trim().length && value.length <= 16_384 &&
  !/[\x00-\x08\x0b-\x1f\x7f-\x9f\p{Bidi_Control}\u200b\ufeff]/u.test(value);

function reject(message, status = 409) {
  throw Object.assign(new Error(message), { status });
}

function makeToken(parts) {
  return createHmac('sha256', secret).update(JSON.stringify(parts)).digest('hex');
}

function formatChanges(rawChanges, cwd) {
  if (!Array.isArray(rawChanges)) return [];
  const list = [];
  for (const change of rawChanges.slice(0, 40)) {
    const path = cleanPath(change?.kind?.move_path || change?.path || '', cwd);
    if (!path) continue;
    const rawDiff = typeof change?.diff === 'string' ? change.diff
      : (typeof change?.patch === 'string' ? change.patch : '');
    const stats = countDiffStats(rawDiff);
    const clamped = clampText(rawDiff, MAX_DIFF_CHARS);
    list.push({
      path,
      kind: change?.kind?.type || 'update',
      added: stats.added,
      removed: stats.removed,
      diff: clamped.text,
      ...(clamped.truncated && { truncated: true }),
    });
  }
  return list;
}

function normalizeDecisions(raw, allowed) {
  if (!Array.isArray(raw) || !raw.length) return ['accept', 'decline'];
  const result = [];
  for (const item of raw) {
    if (typeof item === 'string' && allowed.includes(item) && !result.includes(item)) {
      result.push(item);
    }
  }
  return result.length ? result : ['accept', 'decline'];
}

export function buildRequestCard(socket, revision, method, id, params, cwd = '') {
  if (!SUPPORTED_METHODS.has(method) || !params || typeof params !== 'object') return null;
  if (!Number.isSafeInteger(id) && !plain(id)) return null;

  if (method === 'item/commandExecution/requestApproval') {
    const command = typeof params.command === 'string' ? params.command : '';
    if (!command.trim()) return null;
    const decisions = normalizeDecisions(params.availableDecisions, COMMAND_CHOICES);
    const token = makeToken([socket, revision, method, id, params.threadId, params.turnId, params.itemId, command, params.cwd]);
    return {
      kind: 'command',
      method,
      token,
      command: clampText(command, 8192).text,
      cwd: typeof params.cwd === 'string' ? params.cwd : cwd,
      reason: typeof params.reason === 'string' ? clampText(params.reason, 2000).text : '',
      decisions,
    };
  }

  if (method === 'item/fileChange/requestApproval') {
    const changes = formatChanges(params.changes || params.files, cwd);
    const decisions = normalizeDecisions(params.availableDecisions, FILE_CHOICES);
    const token = makeToken([socket, revision, method, id, params.threadId, params.turnId, params.itemId, params.grantRoot || '', changes.length]);
    return {
      kind: 'fileChange',
      method,
      token,
      reason: typeof params.reason === 'string' ? clampText(params.reason, 2000).text : '',
      grantRoot: typeof params.grantRoot === 'string' ? params.grantRoot : '',
      changes,
      decisions,
    };
  }

  if (method === 'item/permissions/requestApproval') {
    const permissions = params.permissions && typeof params.permissions === 'object' ? params.permissions : {};
    const decisions = normalizeDecisions(params.availableDecisions, PERM_CHOICES);
    const token = makeToken([socket, revision, method, id, params.threadId, params.turnId, params.itemId, permissions]);
    return {
      kind: 'permissions',
      method,
      token,
      reason: typeof params.reason === 'string' ? clampText(params.reason, 2000).text : '',
      permissions,
      decisions,
    };
  }

  if (method === 'item/tool/requestUserInput') {
    const rawQuestions = Array.isArray(params.questions) ? params.questions : [];
    const questions = rawQuestions.slice(0, 12).map(q => ({
      id: typeof q?.id === 'string' ? q.id : '',
      header: typeof q?.header === 'string' ? q.header.slice(0, 120) : '',
      question: typeof q?.question === 'string' ? q.question.slice(0, 1000) : '',
      isOther: q?.isOther !== false,
      isSecret: Boolean(q?.isSecret),
      options: Array.isArray(q?.options) ? q.options.slice(0, 12).map(o => ({
        label: typeof o?.label === 'string' ? o.label.slice(0, 200) : '',
        description: typeof o?.description === 'string' ? o.description.slice(0, 400) : '',
      })).filter(o => o.label) : [],
    })).filter(q => q.id && q.question);
    if (!questions.length) return null;
    const token = makeToken([socket, revision, method, id, params.threadId, params.turnId, params.itemId, questions.map(q => q.id)]);
    return {
      kind: 'userInput',
      method,
      token,
      questions,
    };
  }

  return null;
}

function buildRpcResponse(card, body) {
  if (card.kind === 'command' || card.kind === 'fileChange') {
    const decision = body.decision;
    if (typeof decision !== 'string' || !card.decisions.includes(decision)) {
      reject('无效的确认选项。', 400);
    }
    return { decision };
  }
  if (card.kind === 'permissions') {
    const decision = body.decision;
    if (decision === 'decline' || decision === 'cancel') {
      return { permissions: {}, scope: 'turn' };
    }
    if (decision === 'accept' || decision === 'acceptForSession') {
      return {
        permissions: card.permissions || {},
        scope: decision === 'acceptForSession' ? 'session' : 'turn',
      };
    }
    reject('无效的权限选择。', 400);
  }
  if (card.kind === 'userInput') {
    const raw = body.answers;
    if (!raw || typeof raw !== 'object') reject('请填写回答内容。', 400);
    const answers = {};
    for (const q of card.questions) {
      const val = raw[q.id];
      const list = Array.isArray(val)
        ? val.filter(v => typeof v === 'string' && v.trim()).map(v => v.trim().slice(0, 2000))
        : (typeof val === 'string' && val.trim() ? [val.trim().slice(0, 2000)] : []);
      answers[q.id] = { answers: list };
    }
    return { answers };
  }
  reject('不支持的确认类型。', 400);
}

export async function codexInteractiveRequest(socket, body, { signal, verify, open = openCodex } = {}) {
  const { action, token, revision } = body || {};
  const submit = action === 'decide';
  if (!socket || (!submit && action !== 'inspect') || (submit && (typeof token !== 'string' || !/^[a-f0-9]{64}$/.test(token)))) {
    reject('无效的确认参数。', 400);
  }
  if (submit && sending.has(token)) reject('正在提交该选择。');
  if (submit) sending.add(token);

  const timeout = AbortSignal.any([signal, AbortSignal.timeout(4500)]);
  const waiting = Promise.withResolvers();
  const resolved = Promise.withResolvers();
  let threadId;
  let threadCwd = '';
  let pending = null;
  let rpc;
  let timer;
  let closed = false;

  function finish() {
    closed = true;
    waiting.resolve();
    resolved.resolve(false);
  }
  const close = () => { finish(); rpc?.close(); };
  timeout.addEventListener('abort', close, { once: true });

  try {
    timeout.throwIfAborted();
    rpc = await open(socket, {
      onDisconnect: finish,
      onRequest(method, params, id) {
        if (!threadId || params?.threadId !== threadId || !SUPPORTED_METHODS.has(method)) return;
        const info = buildRequestCard(socket, revision || '', method, id, params, threadCwd);
        if (info && !pending && (!submit || token === info.token)) {
          pending = { id, info };
          waiting.resolve();
        }
      },
      onNotification(method, params) {
        if (pending && method === 'serverRequest/resolved' && params?.threadId === threadId && params.requestId === pending.id) {
          resolved.resolve(true);
          pending = null;
        }
      },
    });
    timeout.throwIfAborted();
    const { thread } = await identifyThread(rpc);
    const flags = thread?.status?.activeFlags || [];
    if (flags.includes('waitingOnApproval') || flags.includes('waitingOnUserInput')) {
      threadId = thread.id;
      threadCwd = thread.cwd || '';
      const resumed = await rpc.request('thread/resume', { threadId, excludeTurns: true });
      if (resumed.thread?.id !== threadId) reject('会话已变化。');
      if (!pending) {
        timer = setTimeout(waiting.resolve, 750);
        await waiting.promise;
      }
    }
    if (!submit) return { request: closed ? null : pending?.info || null };
    const expected = pending;
    if (!expected || !(await verify()) || pending !== expected || closed || timeout.aborted) {
      reject('这次请求已变化或已处理，请查看终端。');
    }
    const payload = buildRpcResponse(expected.info, body);
    rpc.respond(expected.id, payload);
    if (!await resolved.promise) reject('未能确认结果，请查看终端。不会自动重试。');
    return { resolved: true };
  } finally {
    clearTimeout(timer);
    timeout.removeEventListener('abort', close);
    close();
    if (submit) sending.delete(token);
  }
}
