import { createServer, createConnection } from 'node:net';
import { randomBytes } from 'node:crypto';
import { chmod, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { clampText, buildSimpleDiff, countDiffStats } from './rich-thread.mjs';

const BRIDGE_FILENAME = 'ca.sock';
const HOOK_WAIT_MS = 120_000;

export function approvalBridgeSocket(runtimeDir) {
  return runtimeDir ? join(runtimeDir, BRIDGE_FILENAME) : null;
}

function normalizeClaudeRequest(payload) {
  const toolName = typeof payload.tool_name === 'string' ? payload.tool_name : 'Tool';
  const input = payload.tool_input && typeof payload.tool_input === 'object' ? payload.tool_input : {};
  const cwd = typeof payload.cwd === 'string' ? payload.cwd : '';
  const sessionId = typeof payload.session_id === 'string' ? payload.session_id : '';
  const token = randomBytes(32).toString('hex');

  if (toolName === 'Bash') {
    return {
      kind: 'command',
      harness: 'claude',
      sessionId,
      token,
      command: clampText(typeof input.command === 'string' ? input.command : '', 8192).text,
      cwd,
      reason: typeof input.description === 'string' ? clampText(input.description, 1000).text : '',
      decisions: ['accept', 'decline'],
    };
  }
  if (['Edit', 'Write', 'MultiEdit'].includes(toolName)) {
    const filePath = typeof input.file_path === 'string' ? input.file_path : '';
    const diff = toolName === 'Write'
      ? buildSimpleDiff(filePath, '', input.content || '', 'add')
      : buildSimpleDiff(filePath, input.old_string || '', input.new_string || '', 'update');
    const stats = countDiffStats(diff);
    return {
      kind: 'fileChange',
      harness: 'claude',
      sessionId,
      token,
      reason: `Claude 请求修改 ${filePath || '文件'}`,
      changes: filePath ? [{ path: filePath, kind: toolName === 'Write' ? 'add' : 'update', added: stats.added, removed: stats.removed, diff: clampText(diff, 32_768).text }] : [],
      decisions: ['accept', 'decline'],
    };
  }
  return {
    kind: 'permissions',
    harness: 'claude',
    sessionId,
    token,
    reason: `Claude 请求调用工具 ${toolName}`,
    permissions: { tool: toolName, input: clampText(JSON.stringify(input, null, 2), 4096).text },
    decisions: ['accept', 'decline'],
  };
}

export function createClaudeApprovalBridge(runtimeDir) {
  const socketPath = approvalBridgeSocket(runtimeDir);
  const pendingBySession = new Map(); // sessionId -> { card, resolve }
  const pendingByToken = new Map();
  let server = null;

  function drop(entry) {
    if (!entry) return;
    if (pendingBySession.get(entry.card.sessionId) === entry) {
      pendingBySession.delete(entry.card.sessionId);
    }
    pendingByToken.delete(entry.card.token);
  }

  async function start() {
    if (!socketPath || server) return;
    await rm(socketPath, { force: true }).catch(() => {});
    server = createServer(conn => {
      let buffer = '';
      let activeEntry = null;
      const timer = setTimeout(() => {
        if (activeEntry) {
          drop(activeEntry);
          try { conn.end(JSON.stringify({ fallback: true }) + '\n'); } catch {}
        }
      }, HOOK_WAIT_MS);

      conn.setEncoding('utf8');
      conn.on('data', chunk => {
        if (activeEntry) return;
        buffer += chunk;
        if (buffer.length > 512 * 1024) {
          clearTimeout(timer);
          conn.destroy();
          return;
        }
        const nl = buffer.indexOf('\n');
        if (nl < 0) return;
        let payload;
        try { payload = JSON.parse(buffer.slice(0, nl)); } catch {
          clearTimeout(timer);
          conn.end(JSON.stringify({ fallback: true }) + '\n');
          return;
        }
        if (!payload || typeof payload.session_id !== 'string' || !payload.session_id) {
          clearTimeout(timer);
          conn.end(JSON.stringify({ fallback: true }) + '\n');
          return;
        }
        const card = normalizeClaudeRequest(payload);
        const prev = pendingBySession.get(card.sessionId);
        if (prev) prev.resolve({ fallback: true });

        activeEntry = {
          card,
          resolve(result) {
            clearTimeout(timer);
            drop(activeEntry);
            activeEntry = null;
            if (!conn.destroyed) {
              try { conn.end(JSON.stringify(result) + '\n'); } catch {}
            }
          },
        };
        pendingBySession.set(card.sessionId, activeEntry);
        pendingByToken.set(card.token, activeEntry);
      });

      const cleanup = () => {
        clearTimeout(timer);
        if (activeEntry) {
          drop(activeEntry);
          activeEntry = null;
        }
      };
      conn.on('close', cleanup);
      conn.on('error', cleanup);
    });

    await new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(socketPath, resolve);
    });
    await chmod(socketPath, 0o600).catch(() => {});
  }

  function inspect(sessionId) {
    if (!sessionId) return null;
    return pendingBySession.get(sessionId)?.card || null;
  }

  function decide(sessionId, token, decision) {
    const entry = pendingByToken.get(token);
    if (!entry || entry.card.sessionId !== sessionId) return false;
    if (decision === 'fallback') {
      entry.resolve({ fallback: true });
      return true;
    }
    if (decision === 'accept' || decision === 'acceptForSession') {
      entry.resolve({ decision: 'allow' });
      return true;
    }
    if (decision === 'decline' || decision === 'cancel') {
      entry.resolve({ decision: 'deny', message: '用户在 SuperA 中拒绝了此次操作。' });
      return true;
    }
    return false;
  }

  async function close() {
    for (const entry of [...pendingByToken.values()]) entry.resolve({ fallback: true });
    pendingBySession.clear();
    pendingByToken.clear();
    if (!server) return;
    const s = server;
    server = null;
    await new Promise(resolve => s.close(() => resolve()));
    if (socketPath) await rm(socketPath, { force: true }).catch(() => {});
  }

  return { start, inspect, decide, close, socketPath };
}

// Client side invoked inside claude-hook.mjs on PermissionRequest.
// Never blocks if SuperA server is unavailable: falls back immediately to Claude TUI.
export async function forwardClaudePermissionRequest(runtimeDir, payload) {
  const socketPath = approvalBridgeSocket(runtimeDir);
  if (!socketPath) return null;
  return new Promise(resolve => {
    let settled = false;
    const done = value => {
      if (settled) return;
      settled = true;
      clearTimeout(connectTimer);
      clearTimeout(waitTimer);
      try { conn.destroy(); } catch {}
      resolve(value);
    };
    const conn = createConnection({ path: socketPath });
    const connectTimer = setTimeout(() => done(null), 1500);
    const waitTimer = setTimeout(() => done(null), HOOK_WAIT_MS + 2000);
    let buffer = '';

    conn.once('connect', () => {
      clearTimeout(connectTimer);
      conn.write(JSON.stringify(payload) + '\n');
    });
    conn.setEncoding('utf8');
    conn.on('data', chunk => {
      buffer += chunk;
      const nl = buffer.indexOf('\n');
      if (nl < 0) return;
      try {
        const res = JSON.parse(buffer.slice(0, nl));
        if (res?.decision === 'allow' || res?.decision === 'deny') {
          done({
            hookSpecificOutput: {
              hookEventName: 'PermissionRequest',
              decision: {
                behavior: res.decision,
                ...(res.message && { message: res.message }),
              },
            },
          });
        } else {
          done(null);
        }
      } catch {
        done(null);
      }
    });
    conn.on('error', () => done(null));
    conn.on('close', () => done(null));
  });
}
