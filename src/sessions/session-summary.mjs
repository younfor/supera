import { createHash } from 'node:crypto';
import { exchanges, excerpt } from './conversation-excerpts.mjs';
import { replyTime } from '../../public/chat-usage.mjs';
import { selectedCategoryModel } from './category-review.mjs';

const lifetime = 30 * 60_000;
const maxEntries = 32;

function valid(result, count) {
  return result && Number.isInteger(result.source) && result.source >= 1 && result.source <= count &&
    Object.keys(result).every(key => ['goal', 'progress', 'pending', 'source'].includes(key)) &&
    ['goal', 'progress', 'pending'].every(key => typeof result[key] === 'string' &&
      result[key].length <= (key === 'goal' ? 220 : 400) && !/[\x00-\x1f<>]/.test(result[key])) &&
    result.goal.trim();
}

function fail(status, message) {
  throw Object.assign(new Error(message), { status });
}

export function createSessionSummaries({ routes, lookup, read, now = Date.now }) {
  // Cache only the digest and the result. Trace updates (timers, token
  // counts, tool steps) do not change the key or spend another completion.
  const cache = new Map();
  return async function summarize(id, body, signal) {
    async function current() {
      signal.throwIfAborted();
      const session = await lookup(id);
      signal.throwIfAborted();
      if (!session?.chat || session.archived || session.temporary || !Number.isSafeInteger(body.createdAt) ||
          session.createdAt !== body.createdAt || session.revision !== body.revision ||
          session.harness !== body.harness || session.cwd !== body.cwd) fail(409, '会话已变化，请重新查看。');
      return session;
    }

    const session = await current();
    selectedCategoryModel(routes, body);
    const snapshot = await read(session);
    await current();
    if (!snapshot?.threadId || snapshot.status === 'unavailable') return { status: 'unavailable' };
    const messages = snapshot.messages || [];
    // Keep the task's origin as well as recent follow-ups.
    const turns = exchanges(messages);
    const source = turns.length <= 24 ? turns : [...turns.slice(0, 4), ...turns.slice(-20)];
    if (!source.length) return { status: 'empty' };
    const last = snapshot.trace?.at(-1);
    const status = ['failed', 'interrupted'].includes(last?.status) ? last.status : snapshot.status;
    const context = {
      title: excerpt(session.title, 80), status,
      turns: source.map(({ question, reply }, i) => ({ n: i + 1, question, reply })),
    };
    const router = selectedCategoryModel(routes, body);
    const digest = createHash('sha256').update(JSON.stringify([
      id, session.createdAt, session.revision, session.harness, session.cwd, snapshot.threadId,
      body.provider, body.model, context,
    ])).digest('hex');
    for (const [key, item] of cache) if (item.expires <= now()) cache.delete(key);
    let result = cache.get(digest)?.result;
    if (!result) {
      try {
        result = await router.summarizeSession(context, signal);
      } catch {
        // Keep upstream errors and model output out of client-facing errors.
      }
      signal.throwIfAborted();
      if (!valid(result, source.length)) fail(502, '未能生成会话摘要。');
      await current();
      selectedCategoryModel(routes, body);
      if (cache.size >= maxEntries) cache.delete(cache.keys().next().value);
      cache.set(digest, { result, expires: now() + lifetime });
    }
    return {
      goal: result.goal.trim(), progress: result.progress.trim(), pending: result.pending.trim(),
      status, threadId: snapshot.threadId, requestId: source[result.source - 1].id,
      answerId: messages.findLast(m => m.role === 'assistant')?.id,
      updatedAt: replyTime(last) || last?.startedAt || session.updatedAt,
    };
  };
}
