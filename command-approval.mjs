import { createHmac, randomBytes } from 'node:crypto';
import { openCodex } from './codex-rpc.mjs';
import { identifyThread } from './chat.mjs';

const secret = randomBytes(32);
const sending = new Set();
const choices = ['accept', 'decline', 'cancel'];
const plain = value => typeof value === 'string' && value.trim().length && value.length <= 16384 &&
  !/[\x00-\x08\x0b-\x1f\x7f-\x9f\p{Bidi_Control}\u200b\ufeff]/u.test(value);

function reject(message, status = 409) {
  throw Object.assign(new Error(message), { status });
}

// No terminal parsing, arbitrary JSON-RPC response or persistent grant. Require
// a fresh replay of the exact same local prompt on the answering connection.
function card(socket, revision, id, params) {
  const p = params;
  if ((!Number.isSafeInteger(id) && !plain(id)) || p.kind !== 'command' ||
      !plain(p.turnId) || !plain(p.itemId) || !Number.isSafeInteger(p.startedAtMs) ||
      p.environmentId !== 'local' || p.additionalPermissions || p.networkApprovalContext ||
      p.proposedNetworkPolicyAmendments?.length || !plain(p.command) || !plain(p.cwd) ||
      (p.reason && !plain(p.reason)) || !Array.isArray(p.availableDecisions)) return;
  const decisions = choices.filter(choice => p.availableDecisions.includes(choice));
  if (!decisions.includes('accept') || decisions.length < 2) return;
  const token = createHmac('sha256', secret).update(JSON.stringify([
    socket, revision, id, p.threadId, p.turnId, p.itemId, p.approvalId, p.startedAtMs,
    p.command, p.cwd, p.reason, decisions,
  ])).digest('hex');
  return { token, command: p.command, cwd: p.cwd, reason: p.reason || '', decisions };
}

export async function commandApproval(socket, body, { signal, verify, open = openCodex }) {
  const { action, token, decision, revision } = body;
  const submit = action === 'decide';
  if (!socket || (!submit && action !== 'inspect') || (submit &&
      (!choices.includes(decision) || typeof token !== 'string' || !/^[a-f0-9]{64}$/.test(token)))) {
    reject('无效的确认选项。', 400);
  }
  if (submit && sending.has(token)) reject('正在提交该选择。');
  if (submit) sending.add(token);
  const timeout = AbortSignal.any([signal, AbortSignal.timeout(4000)]);
  const waiting = Promise.withResolvers();
  const resolved = Promise.withResolvers();
  let threadId, pending, rpc, timer, closed = false;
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
      onRequest(method, p, id) {
        if (!threadId || p?.threadId !== threadId || method !== 'item/commandExecution/requestApproval') return;
        const info = card(socket, revision, id, p);
        if (info && !pending && (!submit || token === info.token)) {
          pending = { id, info };
          waiting.resolve();
        }
      },
      onNotification(method, p) {
        if (pending && method === 'serverRequest/resolved' && p?.threadId === threadId && p.requestId === pending.id) {
          resolved.resolve(true);
          pending = null;
        }
      },
    });
    timeout.throwIfAborted();
    const { thread } = await identifyThread(rpc);
    if (thread?.status?.activeFlags?.includes('waitingOnApproval')) {
      threadId = thread.id;
      const resumed = await rpc.request('thread/resume', { threadId, excludeTurns: true });
      if (resumed.thread?.id !== threadId) reject('会话已变化。');
      if (!pending) {
        timer = setTimeout(waiting.resolve, 650);
        await waiting.promise;
      }
    }
    if (!submit) return { approval: closed ? null : pending?.info || null };
    const expected = pending;
    if (!expected || !expected.info.decisions.includes(decision) || !await verify() ||
        pending !== expected || closed || timeout.aborted) reject('这次请求已变化或已处理，请查看终端。');
    rpc.respond(pending.id, { decision });
    if (!await resolved.promise) reject('未能确认结果，请查看终端。不会自动重试。');
    return { resolved: true };
  } finally {
    clearTimeout(timer);
    timeout.removeEventListener('abort', close);
    close();
    if (submit) sending.delete(token);
  }
}
