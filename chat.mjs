import { isAbsolute, join } from 'node:path';
import { openCodex } from './codex-rpc.mjs';

const uuid = /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i;
const TITLE_TURN_LIMIT = 3;
const TITLE_ITEM_LIMIT = 24;
const TITLE_CLUE_LIMIT = 160;
const MAX_LIMITED_CHAT_HISTORIES = 128;
const MODEL_ID = /^[\p{L}\p{N}][\p{L}\p{N}._/:@+-]{0,119}$/u;
const TITLE_SMALL_TALK = /^(?:好(?:的|吧|啊)?|可以|嗯+|行|继续|收到|谢谢|你好(?:呀|啊)?|您好|嗨|在吗|打个招呼|ok(?:ay)?|yes|thanks|thank you|continue|hi|hello)[\s。！!？?.,，~～]*$/iu;

export function chatSocket(runtime, labels) {
  const token = labels?.['supera.chat'];
  return /^[\da-f]{20}$/.test(token || '') ? join(runtime, 'codex-' + token + '.sock') : null;
}

function blocked(status, message) {
  return { status, message, messages: [] };
}

async function identifyThread(rpc) {
  const { data: ids, nextCursor } = await rpc.request('thread/loaded/list', { limit: 16 });
  if (!Array.isArray(ids) || nextCursor) return { view: blocked('unavailable', '当前终端的 Codex 会话不唯一，请在终端模式继续。') };
  if (ids.length === 0) return { view: blocked('starting', 'Codex 正在启动。如果终端有启动确认，请先在那里处理。') };
  const threads = await Promise.all(ids.filter(id => uuid.test(id)).map(async threadId => {
    const { thread } = await rpc.request('thread/read', { threadId });
    return thread;
  }));
  // A dedicated App Server can load Codex's internal title thread as well as
  // its TUI thread. Never use a background thread or guess between user threads.
  const primary = threads.filter(thread => thread && uuid.test(thread.id) && !thread.ephemeral && !thread.source?.subAgent &&
    (thread.threadSource == null || thread.threadSource === 'user'));
  if (primary.length !== 1) return { view: blocked('unavailable', '当前终端的 Codex 会话不唯一，请在终端模式继续。') };
  const thread = primary[0];
  const flags = thread.status?.activeFlags || [];
  if (flags.includes('waitingOnApproval') || flags.includes('waitingOnUserInput')) {
    return { thread, view: blocked('approval', 'Codex 正在等待确认或输入，请在终端中处理。') };
  }
  if (thread.status?.type === 'active') return { thread, view: blocked('busy', 'Codex 正在处理当前消息。') };
  if (thread.status?.type !== 'idle') return { thread, view: blocked('unavailable', '当前 Codex 会话还不能接收聊天消息。') };
  const hasActiveSubagent = threads.some(item => item?.source?.subAgent && !item.ephemeral && item.status?.type === 'active');
  return { thread, hasActiveSubagent, view: { status: 'ready', messages: [] } };
}

function displayMessages(turns) {
  return turns.flatMap(turn => (turn.items || []).flatMap(item => {
    if (!item.id) return [];
    if (item.type === 'agentMessage' && typeof item.text === 'string' && item.text) {
      return [{ id: item.id, role: 'assistant', text: item.text }];
    }
    if (item.type === 'userMessage' && Array.isArray(item.content)) {
      const text = item.content.filter(part => part.type === 'text' && typeof part.text === 'string').map(part => part.text).join('\n');
      if (text) return [{ id: item.id, role: 'user', text }];
      const imageCount = item.content.filter(part => part.type === 'image' || part.type === 'localImage').length;
      return imageCount ? [{ id: item.id, role: 'user', text: `[图片 ×${imageCount}]` }] : [];
    }
    return [];
  }));
}

async function recentHistory(rpc, threadId, limit) {
  const result = await rpc.request('thread/turns/list', { threadId, limit, itemsView: 'full', sortDirection: 'desc' });
  return displayMessages((result.data || []).slice().reverse());
}

async function history(rpc, thread) {
  try {
    return await recentHistory(rpc, thread.id, 24);
  } catch (error) {
    if (error.reason === 'unmaterialized') return [];
    if (error.code !== -32601 && error.code !== -32602) throw error;
    try {
      const result = await rpc.request('thread/read', { threadId: thread.id, includeTurns: true });
      return displayMessages((result.thread.turns || []).slice(-24));
    } catch (legacyError) {
      // Codex may not have stored anything on a new thread until its first turn.
      if (legacyError.reason === 'unmaterialized') return [];
      throw legacyError;
    }
  }
}

function titleText(parts) {
  const text = parts.slice(0, 4).filter(part => typeof part === 'string')
    .map(part => part.slice(0, TITLE_CLUE_LIMIT * 2)).join(' ')
    .replace(/[\u0000-\u001f\u007f-\u009f]/g, ' ').replace(/\s+/g, ' ').trim().toWellFormed();
  return Array.from(text).slice(0, TITLE_CLUE_LIMIT).join('');
}

function titleClues(entries, turnId, limit = TITLE_ITEM_LIMIT) {
  let task = '';
  let reasoning = '';
  for (const entry of (Array.isArray(entries) ? entries.slice(0, limit) : [])) {
    const item = entry?.item;
    if (entry?.turnId !== turnId) continue;
    if (!task && item?.type === 'userMessage' && Array.isArray(item.content)) {
      const text = titleText(item.content.filter(part => part?.type === 'text').map(part => part.text));
      if (!TITLE_SMALL_TALK.test(text)) task = text;
    }
    if (!reasoning && item?.type === 'reasoning' && Array.isArray(item.summary)) {
      reasoning = titleText(item.summary);
    }
    if (task && reasoning) break;
  }
  return { task, reasoning };
}

export function createChat({ open = openCodex } = {}) {
  const mutating = new Set();
  const limitedHistories = new Map();
  async function submit(socket, threadId, text, images = []) {
    if ((threadId !== null && !uuid.test(threadId || '')) || typeof text !== 'string' || text.length > 60_000 || (!text.trim() && images.length === 0)) {
      throw Object.assign(new Error('聊天内容或会话标识无效。'), { status: 400 });
    }
    if (!socket || mutating.has(socket)) {
      throw Object.assign(new Error('当前会话无法发送，请保留草稿并刷新会话状态。'), { status: 409 });
    }
    mutating.add(socket);
    let rpc;
    let turnRequestStarted = false;
    try {
      rpc = await open(socket);
      const { thread, view } = await identifyThread(rpc);
      if (!thread || (threadId !== null && thread.id !== threadId) || view.status !== 'ready') {
        const error = Object.assign(new Error(view.message || 'Codex 已切换会话，请检查当前会话再发送。'), { status: 409 });
        if (images.length && view.status === 'starting') error.starting = true;
        throw error;
      }
      const input = text.trim() ? [{ type: 'text', text }] : [];
      for (const { type, data } of images) input.push({ type: 'image', url: `data:${type};base64,${data}` });
      turnRequestStarted = true;
      await rpc.request('turn/start', { threadId: thread.id, input });
      return { accepted: true };
    } catch (error) {
      if (images.length) {
        if (turnRequestStarted) error.turnRequestStarted = true;
        else if (!rpc && error.code === 'CODEX_SOCKET_UNAVAILABLE') error.starting = true;
      }
      throw error;
    } finally {
      try { rpc?.close(); } finally { mutating.delete(socket); }
    }
  }
  async function archive(socket, beforeArchive) {
    if (!socket) return false;
    if (mutating.has(socket)) {
      throw Object.assign(new Error('Codex 正在提交消息，请稍后再归档。'), { status: 409 });
    }
    mutating.add(socket);
    let rpc;
    try {
      let identified;
      try {
        rpc = await open(socket);
        identified = await identifyThread(rpc);
      } catch (error) {
        if (error.code === 'CODEX_SOCKET_UNAVAILABLE' || error.code === -32601 || error.reason === 'unmaterialized') return false;
        throw error;
      }
      const { thread, hasActiveSubagent, view } = identified;
      if (!thread && view.status === 'starting') return false;
      if (view.status !== 'ready') {
        throw Object.assign(new Error(view.message || '当前 Codex 会话无法归档。'), { status: 409 });
      }
      if (hasActiveSubagent) {
        throw Object.assign(new Error('Codex 还有子任务在运行，请稍后再归档。'), { status: 409 });
      }
      if (typeof thread.path !== 'string' || !isAbsolute(thread.path)) return false;
      let queue;
      try {
        queue = await rpc.request('thread/queue/list', { threadId: thread.id, limit: 1 });
      } catch (error) {
        if (error.code === -32601) return false;
        throw error;
      }
      if (!Array.isArray(queue?.data) || queue.data.length || queue.nextCursor) {
        throw Object.assign(new Error('Codex 还有排队消息，或无法确认队列为空。请稍后再归档。'), { status: 409 });
      }
      const { thread: current } = await rpc.request('thread/read', { threadId: thread.id });
      if (current?.id !== thread.id || current.path !== thread.path || current.status?.type !== 'idle' || current.status.activeFlags?.length) {
        throw Object.assign(new Error('Codex 会话状态已变化。请稍后再归档。'), { status: 409 });
      }
      if (await beforeArchive(thread.id, thread.path) === false) return false;
      try {
        await rpc.request('thread/archive', { threadId: thread.id });
      } catch (error) {
        if (error.code === -32601 || error.reason === 'unmaterialized') return false;
        throw error;
      }
      return true;
    } finally {
      try { rpc?.close(); } finally { mutating.delete(socket); }
    }
  }
  async function unarchive(socket, threadId) {
    if (typeof threadId !== 'string' || !uuid.test(threadId)) {
      throw Object.assign(new Error('Codex 会话标识无效。'), { status: 400 });
    }
    if (!socket) {
      throw Object.assign(new Error('Codex 控制连接不可用。'), { code: 'CODEX_SOCKET_UNAVAILABLE' });
    }
    if (mutating.has(socket)) {
      throw Object.assign(new Error('Codex 会话操作正在进行，请稍后再恢复。'), { status: 409 });
    }
    mutating.add(socket);
    let rpc;
    try {
      rpc = await open(socket);
      try {
        const result = await rpc.request('thread/unarchive', { threadId });
        if (result?.thread?.id !== threadId) throw new Error('Codex 未确认恢复目标会话。');
        return;
      } catch (error) {
        // A previous restore can have succeeded before the caller received its response.
        const active = await rpc.request('thread/list', { archived: false, includedThreadIds: [threadId], limit: 1 }).catch(() => null);
        if (Array.isArray(active?.data) && active.data.some(thread => thread?.id === threadId)) return;
        throw error;
      }
    } finally {
      try { rpc?.close(); } finally { mutating.delete(socket); }
    }
  }
  return {
    archive,
    unarchive,
    async readModel(socket, { signal } = {}) {
      if (!socket || signal?.aborted) return null;
      let rpc;
      const close = () => {
        rpc?.close();
        rpc = undefined;
      };
      try {
        rpc = await open(socket);
        if (signal?.aborted) return null;
        signal?.addEventListener('abort', close, { once: true });
        const { thread } = await identifyThread(rpc);
        const model = thread?.model;
        return !signal?.aborted && typeof model === 'string' && MODEL_ID.test(model) ? model : null;
      } catch {
        return null;
      } finally {
        signal?.removeEventListener('abort', close);
        close();
      }
    },
    async readTitleClues(socket, { signal } = {}) {
      const empty = { task: '', reasoning: '' };
      if (!socket || signal?.aborted) return empty;
      let rpc;
      const close = () => {
        rpc?.close();
        rpc = undefined;
      };
      try {
        rpc = await open(socket);
        if (signal?.aborted) return empty;
        signal?.addEventListener('abort', close, { once: true });
        const { thread, view } = await identifyThread(rpc);
        if (view.status !== 'ready' || signal?.aborted) return empty;
        const turns = await rpc.request('thread/turns/list', {
          threadId: thread.id, limit: TITLE_TURN_LIMIT, itemsView: 'notLoaded', sortDirection: 'desc',
        });
        if (!Array.isArray(turns?.data) || signal?.aborted) return empty;
        let latestTask;
        let latestReasoning = '';
        for (const turn of turns.data.slice(0, TITLE_TURN_LIMIT)) {
          if (turn?.status !== 'completed' || typeof turn.id !== 'string' || !turn.id) continue;
          const params = {
            threadId: thread.id, turnId: turn.id, limit: TITLE_ITEM_LIMIT, sortDirection: 'desc',
            deferOutput: { commandExecution: true, mcpToolCall: true },
          };
          const page = await rpc.request('thread/items/list', params);
          if (signal?.aborted) return empty;
          const clues = titleClues(page?.data, turn.id);
          if (!clues.task && page?.nextCursor) {
            // Tool-heavy turns can push the request out of the latest-items page.
            const limit = 4;
            const start = await rpc.request('thread/items/list', { ...params, limit, sortDirection: 'asc' });
            if (signal?.aborted) return empty;
            const firstClues = titleClues(start?.data, turn.id, limit);
            clues.task = firstClues.task;
            clues.reasoning ||= firstClues.reasoning;
          }
          if (clues.task) {
            if (!latestTask) latestTask = clues;
            else if (latestTask.task !== clues.task) return { ...latestTask, previousTask: clues.task };
          }
          latestReasoning ||= clues.reasoning;
        }
        return latestTask || { task: '', reasoning: latestReasoning };
      } catch {
        return empty;
      } finally {
        signal?.removeEventListener('abort', close);
        close();
      }
    },
    async read(socket) {
      if (!socket) return blocked('unavailable', '此终端使用原生输入。新建支持聊天的 Codex 会话即可切换视图。');
      let rpc;
      try {
        rpc = await open(socket);
      } catch (error) {
        if (error.code === 'CODEX_SOCKET_UNAVAILABLE') return blocked('starting', '等待 Codex 连接，请在终端视图查看启动状态。');
        throw error;
      }
      try {
        const { thread, view } = await identifyThread(rpc);
        if (!thread) return view;
        const snapshot = { ...view, threadId: thread.id };
        if (limitedHistories.get(socket) !== thread.id) {
          limitedHistories.delete(socket);
          try {
            return { ...snapshot, messages: await history(rpc, thread) };
          } catch (error) {
            if (error.code !== 'CODEX_RPC_OVERSIZE') throw error;
          }
          if (limitedHistories.size >= MAX_LIMITED_CHAT_HISTORIES) {
            limitedHistories.delete(limitedHistories.keys().next().value);
          }
          limitedHistories.set(socket, thread.id);
          // The receive limit closes the old socket. Fetch only the latest turn on a new connection.
          rpc.close();
          rpc = undefined;
          rpc = await open(socket);
        }
        let messages = [];
        let hint = '聊天中仅显示最近一轮，可在终端查看完整记录。';
        try {
          messages = await recentHistory(rpc, thread.id, 1);
        } catch (error) {
          if (error.reason !== 'unmaterialized' && !['CODEX_RPC_OVERSIZE', -32601, -32602].includes(error.code)) throw error;
          hint = '请在终端查看聊天记录。';
        }
        return { ...snapshot, messages, message: [view.message, hint].filter(Boolean).join(' ') };
      } finally {
        rpc?.close();
      }
    },
    send: (socket, threadId, text) => submit(socket, threadId ?? '', text),
    sendCurrent: (socket, text, images = []) => submit(socket, null, text, images),
  };
}
