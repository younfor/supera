import { lstat, realpath } from 'node:fs/promises';
import { createConnection } from 'node:net';
import { dirname, isAbsolute } from 'node:path';
import WebSocket from 'ws';

const HANDSHAKE_TIMEOUT_MS = 5_000;
const REQUEST_TIMEOUT_MS = 10_000;
const MAX_RESPONSE_BYTES = 16 * 1024 * 1024;

function rpcError(code, message) {
  return Object.assign(new Error(message), { code });
}

export async function checkCodexSocketDirectory(socketPath) {
  if (typeof socketPath !== 'string' || !isAbsolute(socketPath) || socketPath.includes('\0')) {
    throw rpcError('CODEX_SOCKET_UNSAFE', 'Codex requires an absolute private socket path');
  }
  const directory = await lstat(dirname(socketPath)).catch(() => undefined);
  if (!directory?.isDirectory() || directory.uid !== process.getuid?.() || (directory.mode & 0o077) !== 0) {
    throw rpcError('CODEX_SOCKET_UNSAFE', 'Codex socket directory must be private to the current user');
  }
}

export async function readPrivateCodexSocket(socketPath) {
  const inspect = path => lstat(path).catch(error => {
    if (error.code === 'ENOENT') return undefined;
    throw rpcError('CODEX_SOCKET_UNAVAILABLE', 'Could not inspect Codex socket');
  });
  const entry = await inspect(socketPath);
  if (!entry) return undefined;
  const uid = process.getuid();
  if (entry.uid !== uid) {
    throw rpcError('CODEX_SOCKET_UNSAFE', 'Codex control endpoint is not a user-owned Unix socket');
  }
  if (entry.isSocket()) return socketPath;
  // Codex may publish the requested endpoint as an alias to a shorter path.
  if (entry.isSymbolicLink()) {
    const target = await realpath(socketPath).catch(error => {
      if (error.code === 'ENOENT') return undefined;
      throw error;
    });
    if (!target) return undefined;
    await checkCodexSocketDirectory(target);
    const socket = await inspect(target);
    if (socket?.isSocket() && socket.uid === uid) return target;
  }
  throw rpcError('CODEX_SOCKET_UNSAFE', 'Codex control endpoint is not a user-owned Unix socket');
}

function serverError(error) {
  const code = Number.isInteger(error?.code) ? error.code : 'CODEX_RPC_ERROR';
  const message = typeof error?.message === 'string' ? error.message : '';
  if (/before first user message|not (?:yet )?materialized|no rollout/i.test(message)) {
    return Object.assign(rpcError(code, 'Codex has not stored any turns yet'), { reason: 'unmaterialized' });
  }
  if (code === -32601) return rpcError(code, 'Codex method is unavailable');
  if (code === -32602) return rpcError(code, 'Codex rejected the request parameters');
  if (/experimental\s*api/i.test(message)) {
    return rpcError(code, 'Codex requires the experimental API capability for this request');
  }
  return rpcError(code, 'Codex app server rejected the request');
}

export async function openCodex(socketPath, { onNotification, onDisconnect, onRequest } = {}) {
  await checkCodexSocketDirectory(socketPath);
  const address = await readPrivateCodexSocket(socketPath);
  if (!address) {
    throw rpcError('CODEX_SOCKET_UNAVAILABLE', 'Codex control socket is unavailable');
  }

  // The URL supplies only the HTTP upgrade headers; the socket path supplies the entire connection.
  const socket = new WebSocket('ws://localhost/', {
    createConnection: () => createConnection({ path: address }),
    handshakeTimeout: HANDSHAKE_TIMEOUT_MS,
    maxPayload: MAX_RESPONSE_BYTES,
    perMessageDeflate: false,
  });
  const pending = new Map();
  let nextId = 1;
  let closed = false;
  let rejectOpening;
  const opening = new Promise((resolve, reject) => {
    rejectOpening = reject;
    socket.once('open', resolve);
  });

  function disconnect(error) {
    if (closed) return;
    closed = true;
    rejectOpening(error);
    for (const finish of pending.values()) finish(error);
    socket.terminate();
    onDisconnect?.();
  }

  socket.on('error', error => {
    if (error.code === 'WS_ERR_UNSUPPORTED_MESSAGE_LENGTH') {
      disconnect(rpcError('CODEX_RPC_OVERSIZE', 'Codex app server response exceeds the receive limit'));
    } else {
      disconnect(rpcError('CODEX_SOCKET_UNAVAILABLE', 'Codex control connection failed'));
    }
  });
  socket.on('close', () => disconnect(rpcError('CODEX_RPC_CLOSED', 'Codex control connection closed')));
  socket.on('message', (payload, binary) => {
    try {
      if (binary) throw new Error('Unexpected binary message');
      const message = JSON.parse(payload.toString('utf8'));
      // A server request can use the same numeric ID. Only responses without a method settle our requests.
      if (!message) return;
      if (Object.hasOwn(message, 'method')) {
        if (Object.hasOwn(message, 'id')) onRequest?.(message.method, message.params, message.id);
        else onNotification?.(message.method, message.params);
        return;
      }
      const finish = pending.get(message.id);
      if (!finish) return;
      if (message.error) finish(serverError(message.error));
      else if (Object.hasOwn(message, 'result')) finish(null, message.result);
      else throw new Error('Invalid response');
    } catch {
      disconnect(rpcError('CODEX_PROTOCOL_ERROR', 'Invalid response from Codex app server'));
    }
  });

  function request(method, params) {
    if (closed || socket.readyState !== WebSocket.OPEN) {
      return Promise.reject(rpcError('CODEX_RPC_CLOSED', 'Codex control connection is unavailable'));
    }
    const id = nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => finish(rpcError('CODEX_RPC_TIMEOUT', 'Codex app server did not respond in time')), REQUEST_TIMEOUT_MS);
      function finish(error, result) {
        if (!pending.delete(id)) return;
        clearTimeout(timer);
        if (error) reject(error);
        else resolve(result);
      }
      pending.set(id, finish);
      try {
        socket.send(JSON.stringify({ id, method, params }), error => {
          if (error) finish(rpcError('CODEX_RPC_CLOSED', 'Could not send Codex request'));
        });
      } catch {
        finish(rpcError('CODEX_PROTOCOL_ERROR', 'Could not serialize Codex request'));
      }
    });
  }

  try {
    await opening;
    await request('initialize', {
      clientInfo: { name: 'supera', title: 'SuperA', version: '0.1.0' },
      capabilities: { experimentalApi: true },
    });
    await new Promise((resolve, reject) => {
      if (closed || socket.readyState !== WebSocket.OPEN) {
        reject(rpcError('CODEX_RPC_CLOSED', 'Codex control connection closed during initialization'));
        return;
      }
      socket.send(JSON.stringify({ method: 'initialized' }), error => {
        if (error) reject(rpcError('CODEX_RPC_CLOSED', 'Could not finish Codex initialization'));
        else resolve();
      });
    });
  } catch (error) {
    disconnect(error);
    throw error;
  }

  return {
    request,
    respond(id, result) {
      if (!onRequest || closed || socket.readyState !== WebSocket.OPEN) throw rpcError('CODEX_RPC_CLOSED', 'No active request channel');
      socket.send(JSON.stringify({ id, result }), error => {
        if (error) disconnect(rpcError('CODEX_RPC_CLOSED', 'Could not send response'));
      });
    },
    close: () => disconnect(rpcError('CODEX_RPC_CLOSED', 'Codex control connection closed')),
  };
}
