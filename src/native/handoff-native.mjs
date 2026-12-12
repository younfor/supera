// Adapters for explicit handoffs. No process or subscription while idle.
import { setTimeout as delay } from 'node:timers/promises';
import { chatSocket } from './chat.mjs';
import { hookFile, claudeMarker, readClaudeChat } from './claude-hook.mjs';
import { hasEmptyClaudePrompt, isClaudeProcess, readClaudePrefillPrompt } from './native-submit.mjs';

function changed(message = '目标工具已有新内容，请先检查原生会话。') {
  throw Object.assign(new Error(message), { status: 409 });
}

export function nativeHandoff({ runtime, chat, get, query, submitting }) {
  async function read(terminal, switching = false) {
    const file = hookFile(runtime, terminal.labels);
    const options = { inbox: true, detail: true, switching };
    return file ? readClaudeChat(terminal, file, options) : chat.read(chatSocket(runtime, terminal.labels), options);
  }

  async function ready(t, cursor) {
    const file = hookFile(runtime, t.labels);
    if (file) {
      if (!isClaudeProcess(t) || t.foreground.pid !== t.pid || t.status?.app !== 'claude-code' ||
          !['idle', 'done'].includes(t.status.state)) return;
      const screen = await query('terminal.read', { terminal: t.address, lines: 0 }, 2000);
      const empty = t.status.state === 'idle' ? hasEmptyClaudePrompt(t, screen) : readClaudePrefillPrompt(t, screen) === '';
      if (!empty || /Not logged in|Please run \/login/i.test(screen.text)) return;
      if (!cursor) {
        const marker = await claudeMarker(file);
        if (t.turn === 0 && marker?.event === 'SessionStart') return marker.id;
        return;
      }
    }
    const view = await read(t, true);
    if (view.status !== 'ready' || !view.threadId) return;
    if (cursor ? view.threadId !== cursor.thread || view.timeline?.at(-1)?.id !== cursor.last
      : view.timeline?.length || view.message) changed();
    return view.threadId;
  }

  async function send(target, text, cursor, check) {
    const id = target.address;
    const file = hookFile(runtime, target.labels);
    const key = file ? 'supera.claude' : 'supera.chat';
    async function current() {
      const t = await get(id);
      if (t.state !== 'live' || t.cwd !== target.cwd || t.labels[key] !== target.labels[key] || t.labels['supera.archive']) changed();
      return t;
    }
    if (submitting.has(id)) changed('目标工具正在提交消息。');
    submitting.add(id);
    try {
      const until = Date.now() + (cursor ? 500 : 7000);
      do {
        const t = await current();
        const thread = await ready(t, cursor);
        if (thread) {
          await check(thread);
          const now = await current();
          if (t.pid !== now.pid || now.turn !== t.turn || await ready(now, cursor) !== thread) changed();
          if (!file) {
            const result = await chat.sendHandoff(chatSocket(runtime, t.labels), thread, text);
            return { sent: true, turnId: result.turnId };
          }
          // No forced input. Core accepts an explicit guard for idle only.
          const receipt = await query('terminal.send', { terminal: id, text, force: false, wait: false,
            ...(now.status.state === 'idle' && { if: 'idle' }) }, 9000).catch(() => null);
          if (receipt?.started !== true) changed('无法确认是否已送达，请先检查目标终端，避免重复发送。');
          return { sent: true };
        }
        if (t.status?.state === 'blocked') break;
        await delay(250);
      } while (Date.now() < until);
      return { sent: false, message: '请在目标终端检查登录、确认提示或草稿，准备好后再发送。' };
    } finally {
      submitting.delete(id);
    }
  }
  return { read, send };
}
