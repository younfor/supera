import { spawn } from 'node:child_process';
import { openCodex } from './codex-rpc.mjs';

const UUID = /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i;
const MAX_QUOTE_CHARS = 4000;
const MAX_QUESTION_CHARS = 8000;
const MAX_HISTORY_ITEMS = 12;
const MAX_HISTORY_ITEM_CHARS = 4000;
const MAX_OUTPUT_BYTES = 2 * 1024 * 1024;

function clamp(text, limit) {
  const value = typeof text === 'string' ? text.trim() : '';
  return value.length > limit ? value.slice(0, limit) : value;
}

export function sanitizeSideHistory(history) {
  if (!Array.isArray(history)) return [];
  const items = [];
  for (const entry of history.slice(-MAX_HISTORY_ITEMS)) {
    const role = entry?.role === 'assistant' ? 'assistant' : entry?.role === 'user' ? 'user' : null;
    const text = clamp(entry?.text, MAX_HISTORY_ITEM_CHARS);
    if (role && text) items.push({ role, text });
  }
  return items;
}

export function buildSideAskPrompt({ quote = '', question = '', history = [], includeHistory = false } = {}) {
  const cleanQuestion = clamp(question, MAX_QUESTION_CHARS);
  if (!cleanQuestion) throw Object.assign(new Error('请输入旁问内容。'), { status: 400 });
  const cleanQuote = clamp(quote, MAX_QUOTE_CHARS);
  const cleanHistory = includeHistory ? sanitizeSideHistory(history) : [];
  const sections = [
    '[Side Ask / 旁问] 请仅基于当前会话上下文简明回答，不要修改文件、不要执行命令、不要调用工具。',
  ];
  if (cleanQuote) {
    sections.push('引用片段：\n' + cleanQuote.split(/\r?\n/).map(line => '> ' + line).join('\n'));
  }
  if (cleanHistory.length) {
    sections.push('此前旁问记录：\n' + cleanHistory.map(item =>
      (item.role === 'user' ? '用户：' : '助手：') + item.text).join('\n\n'));
  }
  sections.push('问题：\n' + cleanQuestion);
  return sections.join('\n\n');
}

export function parseClaudeStreamLine(line) {
  const trimmed = typeof line === 'string' ? line.trim() : '';
  if (!trimmed || trimmed[0] !== '{') return null;
  let payload;
  try { payload = JSON.parse(trimmed); } catch { return null; }
  if (!payload || typeof payload !== 'object') return null;
  if (payload.type === 'stream_event') {
    if (payload.event?.type !== 'content_block_delta') return null;
    const delta = payload.event.delta;
    if (delta?.type === 'text_delta' && typeof delta.text === 'string' && delta.text) {
      return { kind: 'delta', text: delta.text };
    }
    if (delta?.type === 'thinking_delta' && typeof delta.thinking === 'string' && delta.thinking) {
      return { kind: 'thinking', text: delta.thinking };
    }
    return null;
  }
  if (payload.type === 'assistant' && Array.isArray(payload.message?.content)) {
    const parts = payload.message.content;
    const text = parts
      .filter(part => part?.type === 'text' && typeof part.text === 'string')
      .map(part => part.text)
      .join('');
    const thinking = parts
      .filter(part => part?.type === 'thinking' && typeof part.thinking === 'string')
      .map(part => part.thinking)
      .join('');
    if (thinking) return { kind: 'assistantThinking', text: thinking, ...(text && { text }) };
    if (text) return { kind: 'assistant', text };
    return null;
  }
  if (payload.type === 'result') {
    const text = typeof payload.result === 'string' ? payload.result : '';
    const isError = Boolean(payload.is_error || payload.subtype === 'error_during_execution');
    return {
      kind: 'result',
      text,
      isError,
      error: isError ? (text || payload.error || 'Claude 旁问调用失败。') : null,
    };
  }
  return null;
}

function cleanClaudeEnv(baseEnv = process.env) {
  const env = { ...baseEnv };
  for (const key of Object.keys(env)) {
    if (key.startsWith('SUPERA_') || key === 'CLAUDECODE' || key === 'CLAUDE_CODE_ENTRYPOINT') delete env[key];
  }
  return env;
}

export async function runClaudeSideAsk({
  executable,
  sessionId,
  cwd,
  quote = '',
  question = '',
  history = [],
  signal,
  onEvent = () => {},
  spawnFn = spawn,
  baseEnv = process.env,
}) {
  if (!executable) throw Object.assign(new Error('未找到可用的 Claude CLI，无法发起旁问。'), { status: 409 });
  if (typeof sessionId !== 'string' || !UUID.test(sessionId)) {
    throw Object.assign(new Error('当前 Claude 会话尚未就绪，请先发送一条消息后再试旁问。'), { status: 409 });
  }
  signal?.throwIfAborted();
  const prompt = buildSideAskPrompt({ quote, question, history, includeHistory: true });
  onEvent({ type: 'meta', harness: 'claude' });

  const args = [
    '-p',
    '--resume', sessionId,
    '--fork-session',
    '--no-session-persistence',
    '--tools', '',
    '--output-format', 'stream-json',
    '--include-partial-messages',
    '--verbose',
  ];

  const group = process.platform !== 'win32';
  const child = spawnFn(executable, args, {
    cwd: cwd || process.cwd(),
    env: cleanClaudeEnv(baseEnv),
    detached: group,
    stdio: ['pipe', 'pipe', 'pipe'],
  });

  const killChild = () => {
    try {
      if (group && child.pid) process.kill(-child.pid, 'SIGTERM');
      else child.kill('SIGTERM');
    } catch {}
    const timer = setTimeout(() => {
      try {
        if (group && child.pid) process.kill(-child.pid, 'SIGKILL');
        else child.kill('SIGKILL');
      } catch {}
    }, 1500);
    timer.unref?.();
  };

  let streamed = '';
  let streamedThinking = '';
  let thinkingEmitted = false;
  let assistantText = '';
  let resultText = '';
  let resultError = null;
  let stderr = '';
  let stdoutBytes = 0;
  let buffer = '';

  const handleLine = line => {
    const parsed = parseClaudeStreamLine(line);
    if (!parsed) return;
    if (parsed.kind === 'delta') {
      streamed += parsed.text;
      onEvent({ type: 'delta', text: parsed.text });
    } else if (parsed.kind === 'thinking') {
      streamedThinking += parsed.text;
      thinkingEmitted = true;
      onEvent({ type: 'thinking', text: parsed.text });
    } else if (parsed.kind === 'assistantThinking') {
      // Without partial events the finished thinking block arrives whole, once per message.
      if (!thinkingEmitted) {
        thinkingEmitted = true;
        streamedThinking = parsed.text;
        onEvent({ type: 'thinking', text: parsed.text });
      }
      if (parsed.text) assistantText = parsed.text;
    } else if (parsed.kind === 'assistant') {
      assistantText = parsed.text;
    } else if (parsed.kind === 'result') {
      if (parsed.isError) resultError = parsed.error;
      else if (parsed.text) resultText = parsed.text;
    }
  };

  return await new Promise((resolve, reject) => {
    let settled = false;
    const finish = (error, value) => {
      if (settled) return;
      settled = true;
      signal?.removeEventListener('abort', onAbort);
      if (error) reject(error);
      else resolve(value);
    };
    const onAbort = () => {
      killChild();
      finish(signal.reason || Object.assign(new Error('已停止旁问。'), { name: 'AbortError' }));
    };
    if (signal) {
      if (signal.aborted) return onAbort();
      signal.addEventListener('abort', onAbort, { once: true });
    }
    child.on('error', error => finish(Object.assign(new Error('无法启动 Claude 旁问：' + error.message), { status: 502 })));
    child.stdout?.setEncoding('utf8');
    child.stdout?.on('data', chunk => {
      stdoutBytes += chunk.length;
      if (stdoutBytes > MAX_OUTPUT_BYTES) {
        killChild();
        return finish(Object.assign(new Error('Claude 旁问响应超出长度限制。'), { status: 502 }));
      }
      buffer += chunk;
      let index;
      while ((index = buffer.indexOf('\n')) >= 0) {
        const line = buffer.slice(0, index);
        buffer = buffer.slice(index + 1);
        handleLine(line);
      }
    });
    child.stderr?.setEncoding('utf8');
    child.stderr?.on('data', chunk => {
      if (stderr.length < 4000) stderr += chunk.slice(0, 4000 - stderr.length);
    });
    child.on('close', code => {
      if (buffer) handleLine(buffer);
      if (signal?.aborted) return;
      if (resultError) return finish(Object.assign(new Error(resultError), { status: 502 }));
      const finalText = streamed || assistantText || resultText;
      if (!finalText && code !== 0) {
        const detail = stderr.trim().split('\n').at(-1);
        return finish(Object.assign(new Error(detail ? 'Claude 旁问失败：' + detail : 'Claude 旁问失败。'), { status: 502 }));
      }
      if (!streamed && finalText) onEvent({ type: 'delta', text: finalText });
      onEvent({ type: 'done', text: finalText, ...(streamedThinking && { thinking: streamedThinking }) });
      finish(null, { text: finalText, ...(streamedThinking && { thinking: streamedThinking }) });
    });
    child.stdin?.on('error', () => {});
    child.stdin?.end(prompt);
  });
}

async function identifyPrimaryCodexThread(rpc) {
  const { data: ids } = await rpc.request('thread/loaded/list', { limit: 16 });
  const loaded = Array.isArray(ids) ? ids : [];
  const candidates = [];
  for (const threadId of loaded) {
    if (!UUID.test(threadId)) continue;
    const response = await rpc.request('thread/read', { threadId }).catch(() => null);
    const thread = response?.thread;
    if (!thread || thread.ephemeral || thread.source?.subAgent) continue;
    candidates.push(thread);
  }
  if (!candidates.length) return null;
  candidates.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
  return candidates[0];
}

export async function runCodexSideAsk({
  socket,
  quote = '',
  question = '',
  sideThreadId = null,
  history = [],
  signal,
  onEvent = () => {},
  openRpc = openCodex,
}) {
  if (!socket) throw Object.assign(new Error('当前 Codex 会话未连接到聊天通道，无法发起旁问。'), { status: 409 });
  signal?.throwIfAborted();
  const cleanQuestion = clamp(question, MAX_QUESTION_CHARS);
  if (!cleanQuestion) throw Object.assign(new Error('请输入旁问内容。'), { status: 400 });

  let rpc;
  let activeThreadId = null;
  let activeTurnId = null;
  let streamed = '';
  let streamedThinking = '';
  let completedText = '';
  let starting = true;
  // A server may announce the new turn before answering turn/start. Hold those
  // events until the turn id is known so stale turns on the shared thread are dropped.
  const early = [];
  let resolveTurn;
  let rejectTurn;
  let settled = false;

  const done = new Promise((resolve, reject) => {
    resolveTurn = value => { if (!settled) { settled = true; resolve(value); } };
    rejectTurn = error => { if (!settled) { settled = true; reject(error); } };
  });

  function onNotification(method, params = {}) {
    if (!activeThreadId || params.threadId !== activeThreadId) return;
    if (starting) {
      if (early.length < 2000) early.push([method, params]);
      return;
    }
    if (activeTurnId && params.turnId && params.turnId !== activeTurnId) return;
    if (method === 'item/agentMessage/delta' && typeof params.delta === 'string' && params.delta) {
      streamed += params.delta;
      onEvent({ type: 'delta', text: params.delta });
    } else if (method === 'item/reasoning/summaryTextDelta' && typeof params.delta === 'string' && params.delta) {
      streamedThinking += params.delta;
      onEvent({ type: 'thinking', text: params.delta });
    } else if (method === 'item/completed' && params.item?.type === 'agentMessage' && typeof params.item.text === 'string') {
      completedText = params.item.text;
    } else if (method === 'turn/completed') {
      const status = params.turn?.status;
      if (status === 'failed') {
        const message = params.turn?.error?.message || 'Codex 旁问执行失败。';
        return rejectTurn(Object.assign(new Error(message), { status: 502 }));
      }
      resolveTurn();
    } else if (method === 'thread/status/changed') {
      const type = params.status?.type;
      if (type === 'systemError') {
        return rejectTurn(Object.assign(new Error('Codex 旁问遇到内部错误。'), { status: 502 }));
      }
      if (type === 'idle' && (streamed || completedText)) resolveTurn();
    }
  }

  const onAbort = () => {
    if (rpc && activeThreadId) {
      void rpc.request('turn/interrupt', {
        threadId: activeThreadId,
        ...(activeTurnId && { turnId: activeTurnId }),
      }).catch(() => {});
    }
    rejectTurn(signal.reason || Object.assign(new Error('已停止旁问。'), { name: 'AbortError' }));
  };

  if (signal) {
    if (signal.aborted) throw signal.reason || Object.assign(new Error('已停止旁问。'), { name: 'AbortError' });
    signal.addEventListener('abort', onAbort, { once: true });
  }

  try {
    rpc = await openRpc(socket, {
      onNotification,
      onDisconnect: () => {
        if (streamed || completedText) resolveTurn();
        else rejectTurn(Object.assign(new Error('Codex 旁问连接已断开。'), { status: 502 }));
      },
    });
    signal?.throwIfAborted();

    let reused = false;
    if (typeof sideThreadId === 'string' && UUID.test(sideThreadId)) {
      const existing = await rpc.request('thread/read', { threadId: sideThreadId }).catch(() => null);
      if (existing?.thread?.id === sideThreadId && existing.thread.ephemeral) {
        activeThreadId = sideThreadId;
        reused = true;
      }
    }

    if (!activeThreadId) {
      const primary = await identifyPrimaryCodexThread(rpc);
      if (!primary) {
        throw Object.assign(new Error('当前 Codex 会话尚未建立对话线程，请先发送一条消息后再试旁问。'), { status: 409 });
      }
      const forked = await rpc.request('thread/fork', {
        threadId: primary.id,
        ephemeral: true,
        sandbox: 'read-only',
        approvalPolicy: 'never',
        excludeTurns: true,
      });
      activeThreadId = forked?.thread?.id;
      if (!activeThreadId) {
        throw Object.assign(new Error('无法创建 Codex 临时旁问分支。'), { status: 502 });
      }
    }

    onEvent({ type: 'meta', harness: 'codex', sideThreadId: activeThreadId });
    const prompt = reused
      ? cleanQuestion
      : buildSideAskPrompt({ quote, question: cleanQuestion, history, includeHistory: history.length > 0 });
    const started = await rpc.request('turn/start', {
      threadId: activeThreadId,
      input: [{ type: 'text', text: prompt }],
    });
    if (started?.turn?.id) activeTurnId = started.turn.id;
    starting = false;
    for (const [method, params] of early.splice(0)) onNotification(method, params);

    await done;
    const finalText = streamed || completedText;
    if (!streamed && finalText) onEvent({ type: 'delta', text: finalText });
    const thinking = streamedThinking ? { thinking: streamedThinking } : {};
    onEvent({ type: 'done', text: finalText, sideThreadId: activeThreadId, ...thinking });
    return { text: finalText, sideThreadId: activeThreadId, ...thinking };
  } finally {
    signal?.removeEventListener('abort', onAbort);
    rpc?.close();
  }
}
