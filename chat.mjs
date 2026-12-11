import { join } from 'node:path';
import { openCodex } from './codex-rpc.mjs';

const uuid = /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i;
const TITLE_TURN_LIMIT = 3;
const TITLE_ITEM_LIMIT = 24;
const TITLE_HINT_LIMIT = 160;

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
  return { thread, view: { status: 'ready', messages: [] } };
}

function displayMessages(turns) {
  return turns.flatMap(turn => (turn.items || []).flatMap(item => {
    if (!item.id) return [];
    if (item.type === 'agentMessage' && typeof item.text === 'string' && item.text) {
      return [{ id: item.id, role: 'assistant', text: item.text }];
    }
    if (item.type === 'userMessage' && Array.isArray(item.content)) {
      const text = item.content.filter(part => part.type === 'text' && typeof part.text === 'string').map(part => part.text).join('\n');
      return text ? [{ id: item.id, role: 'user', text }] : [];
    }
    return [];
  }));
}

async function history(rpc, thread) {
  try {
    const result = await rpc.request('thread/turns/list', {
      threadId: thread.id, limit: 24, itemsView: 'full', sortDirection: 'desc',
    });
    return displayMessages((result.data || []).slice().reverse());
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

function titleHint(entries, turnId) {
  if (!Array.isArray(entries)) return '';
  for (const entry of entries.slice(0, TITLE_ITEM_LIMIT)) {
    const item = entry?.item;
    if (entry?.turnId !== turnId || item?.type !== 'reasoning' || !Array.isArray(item.summary)) continue;
    const text = item.summary.slice(0, 4).filter(part => typeof part === 'string')
      .map(part => part.slice(0, TITLE_HINT_LIMIT * 2)).join(' ')
      .replace(/[\u0000-\u001f\u007f-\u009f]/g, ' ').replace(/\s+/g, ' ').trim();
    if (text) return Array.from(text).slice(0, TITLE_HINT_LIMIT).join('');
  }
  return '';
}

export function createChat({ open = openCodex } = {}) {
  const sending = new Set();
  async function submit(socket, threadId, text) {
    if ((threadId !== null && !uuid.test(threadId || '')) || typeof text !== 'string' || !text.trim() || text.length > 60_000) {
      throw Object.assign(new Error('聊天内容或会话标识无效。'), { status: 400 });
    }
    if (!socket || sending.has(socket)) {
      throw Object.assign(new Error('当前会话无法发送，请保留草稿并刷新会话状态。'), { status: 409 });
    }
    sending.add(socket);
    let rpc;
    try {
      rpc = await open(socket);
      const { thread, view } = await identifyThread(rpc);
      if (!thread || (threadId !== null && thread.id !== threadId) || view.status !== 'ready') {
        throw Object.assign(new Error(view.message || 'Codex 已切换会话，请检查当前会话再发送。'), { status: 409 });
      }
      await rpc.request('turn/start', { threadId: thread.id, input: [{ type: 'text', text }] });
      return { accepted: true };
    } finally {
      try { rpc?.close(); } finally { sending.delete(socket); }
    }
  }
  return {
    async readTitleHint(socket, { signal } = {}) {
      if (!socket || signal?.aborted) return '';
      let rpc;
      const close = () => {
        rpc?.close();
        rpc = undefined;
      };
      try {
        rpc = await open(socket);
        if (signal?.aborted) return '';
        signal?.addEventListener('abort', close, { once: true });
        const { thread, view } = await identifyThread(rpc);
        if (view.status !== 'ready' || signal?.aborted) return '';
        const turns = await rpc.request('thread/turns/list', {
          threadId: thread.id, limit: TITLE_TURN_LIMIT, itemsView: 'notLoaded', sortDirection: 'desc',
        });
        if (!Array.isArray(turns?.data) || signal?.aborted) return '';
        const turn = turns.data.slice(0, TITLE_TURN_LIMIT).find(item => item?.status === 'completed' &&
          typeof item.id === 'string' && item.id);
        if (!turn) return '';
        const page = await rpc.request('thread/items/list', {
          threadId: thread.id, turnId: turn.id, limit: TITLE_ITEM_LIMIT, sortDirection: 'desc',
          deferOutput: { commandExecution: true, mcpToolCall: true },
        });
        return signal?.aborted ? '' : titleHint(page?.data, turn.id);
      } catch {
        return '';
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
        return { ...view, threadId: thread.id, messages: await history(rpc, thread) };
      } finally {
        rpc.close();
      }
    },
    send: (socket, threadId, text) => submit(socket, threadId ?? '', text),
    sendCurrent: (socket, text) => submit(socket, null, text),
  };
}
