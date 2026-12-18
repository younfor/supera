import { createHash } from 'node:crypto';
import { safeReferenceText } from '../../public/extensions/context-excerpt.mjs';
import { replyTime } from '../../public/chat-usage.mjs';
import { selectedCategoryModel } from './category-review.mjs';

const lifetime = 30 * 60_000;
const maxEntries = 32;

function excerpt(text, max) {
  if (typeof text !== 'string') return '';
  const clean = text.slice(0, 16000)
    .replace(/(?:^|\n)[ \t]*(\x60{3,}|~{3,})[\s\S]*?(?:\n[ \t]*\1|$)/g, '\n')
    .replace(/!\[[^\]\n]*\]\([^)\n]*\)|\[(?:图片|Image)\s*[×#]?\d+\]/gi, '')
    .replace(/\[([^\]\n]+)\]\([^)\n]*\)/g, '$1')
    .replace(/https?:\/\/[^\s，。！？]+/gi, '')
    .replace(/\*\*|__|\x60/g, '')
    .split('\n').filter(line => !/^\s*(?:\||\$ )/.test(line) && safeReferenceText(line))
    .join(' ').trim().replace(/\s+/g, ' ');
  const chars = Array.from(clean);
  return chars.length <= max ? clean : chars.slice(0, max - 1).join('') + '…';
}

// Keep the task's origin as well as recent follow-ups. Only the compact
// question and reply go to the model. Source IDs stay on this machine.
function exchanges(messages) {
  const turns = [];
  let turn;
  for (const message of messages) {
    if (message.role === 'user') {
      turn = { id: message.id, question: excerpt(message.text, 240), reply: '' };
      turns.push(turn);
    } else if (turn && message.role === 'assistant') {
      const text = excerpt(message.text, 400);
      if (text) turn.reply = text;
    }
  }
  const visible = turns.filter(t => t.question || t.reply);
  return visible.length <= 24 ? visible : [...visible.slice(0, 4), ...visible.slice(-20)];
}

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
    const source = exchanges(messages);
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
