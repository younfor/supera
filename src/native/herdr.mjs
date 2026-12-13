import { spawn } from 'node:child_process';

const HEADER_BYTES = 9;
const MAX_FRAME_BYTES = 16 * 1024 * 1024;
const MAX_HELLO_BYTES = 64 * 1024;
const MAX_QUEUED_BYTES = 2 * MAX_FRAME_BYTES;
const TIMEOUT_MS = 20_000;

const DATA = 0;
const CREDIT = 1;
const CLOSE = 2;
const RESIZE = 3;
const FOCUS = 4;

export function rpcError(method, error) {
  const kind = error?.data?.kind;
  const safeKind = typeof kind === 'string' && /^[a-z_]{1,40}$/.test(kind) ? kind : 'rpc_error';
  const failure = Object.assign(new Error(`herdr-core ${method} failed (${safeKind})`), { kind: safeKind });
  // The native helper includes machine and login identifiers in the message.
  // Retain only a precise indication that this run was rejected before spawn.
  if (method === 'terminal.run' && safeKind === 'unavailable' && typeof error.message === 'string') {
    const builds = /^no holder: holder build (\d+(?::\d+){3}) \/ login [^\n]+? is not current for core build (\d+(?::\d+){3}) \/ login [^\n]+ \(draining=false\)$/.exec(error.message);
    if (builds && builds[1] !== builds[2]) failure.staleCore = true;
  }
  return failure;
}

function checkSize(cols, rows) {
  for (const size of [cols, rows]) {
    if (!Number.isInteger(size) || size < 1 || size > 0xffff) {
      throw new RangeError('Invalid herdr-core terminal dimensions');
    }
  }
}

export class HerdrClient {
  #options;
  #child;
  #connection;
  #hello;
  #coreId;
  #closed = false;
  #ready = false;
  #nextId = 2;
  #pending = new Map();
  #streams = new Map();
  #header = Buffer.alloc(HEADER_BYTES);
  #headerOffset = 0;
  #frame;

  constructor({ executable = 'hc', env = process.env, cwd } = {}) {
    this.#options = { executable, env, cwd };
  }

  get coreId() { return this.#coreId; }

  get connected() {
    return this.#ready && !this.#closed;
  }

  connect() {
    if (this.#closed) return Promise.reject(new Error('herdr-core connection is closed'));
    if (this.#connection) return this.#connection;

    this.#connection = new Promise((resolve, reject) => {
      const timer = setTimeout(() => this.#shutdown(new Error('Timed out connecting to herdr-core')), TIMEOUT_MS);
      this.#hello = { resolve, reject, timer, line: Buffer.alloc(0) };
      const { executable, cwd, env } = this.#options;
      try {
        this.#child = spawn(executable, ['connect'], { cwd, env, shell: false, stdio: ['pipe', 'pipe', 'ignore'] });
        this.#child.on('error', error => {
          const message = error.code === 'ENOENT' ? 'herdr-core executable was not found' : 'Could not start herdr-core connection';
          this.#shutdown(new Error(message));
        });
        this.#child.on('close', () => this.#shutdown(new Error('herdr-core connection closed')));
        this.#child.stdin.on('error', () => this.#shutdown(new Error('herdr-core input stream closed')));
        this.#child.stdout.on('error', () => this.#shutdown(new Error('herdr-core output stream closed')));
        this.#child.stdout.on('data', chunk => {
          if (this.#closed) return;
          try {
            this.#receive(chunk);
          } catch {
            this.#shutdown(new Error('Invalid herdr-core stream data'));
          }
        });
        this.#child.stdin.write(`${JSON.stringify({
          jsonrpc: '2.0', id: 1, method: 'hello', params: { generation: 1, framed: true },
        })}\n`);
      } catch {
        this.#shutdown(new Error('Could not start herdr-core connection'));
      }
    });
    return this.#connection;
  }

  request(method, params = {}, timeoutMs = TIMEOUT_MS) {
    return this.#request(method, params, result => result, timeoutMs);
  }

  attach(terminal, { cols, rows, onData, onClose, verify }) {
    checkSize(cols, rows);
    return this.#request('terminal.attach', { terminal, cols, rows, history: 500, observe: false }, result => {
      // Verify before stream registration: the first paint can share this very frame buffer.
      if (verify && verify(result?.terminal) !== true) throw new Error('终端状态已变化。');
      const channel = result?.channel;
      if (!Number.isInteger(channel) || channel < 1 || channel > 0xffffffff || this.#streams.has(channel)) {
        throw new Error('Invalid herdr-core attach channel');
      }

      // Register before processing the next frame, which may already contain the first paint.
      const stream = { onData, onClose, uncredited: 0 };
      this.#streams.set(channel, stream);
      const attached = () => this.#streams.get(channel) === stream;
      const send = (kind, payload) => {
        if (!attached()) throw new Error('herdr-core terminal is detached');
        this.#writeFrame(channel, kind, payload);
      };
      return {
        send: bytes => send(DATA, bytes),
        resize: (width, height) => {
          checkSize(width, height);
          const payload = Buffer.alloc(4);
          payload.writeUInt16LE(width, 0);
          payload.writeUInt16LE(height, 2);
          send(RESIZE, payload);
        },
        credit: bytes => {
          if (!attached()) return;
          if (!Number.isInteger(bytes) || bytes < 1 || bytes > stream.uncredited || bytes > 0xffffffff) {
            throw new RangeError('Invalid herdr-core stream credit');
          }
          const payload = Buffer.alloc(4);
          payload.writeUInt32LE(bytes);
          send(CREDIT, payload);
          stream.uncredited -= bytes;
        },
        focus: () => send(FOCUS, Buffer.of(1)),
        close: () => {
          if (!attached()) return;
          this.#streams.delete(channel);
          this.#writeFrame(channel, CLOSE, Buffer.alloc(0));
        },
      };
    });
  }

  close() {
    this.#shutdown(new Error('herdr-core connection closed'));
  }

  #request(method, params, accept, timeoutMs = TIMEOUT_MS) {
    if (!this.connected) return Promise.reject(new Error('herdr-core connection is unavailable'));
    const id = this.#nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        // A late attach response can leave an unexpected stream. Close this connection without replaying requests.
        this.#shutdown(new Error(`Timed out waiting for herdr-core ${method}`));
      }, timeoutMs);
      this.#pending.set(id, { method, resolve, reject, accept, timer });
      try {
        const payload = Buffer.from(JSON.stringify({ jsonrpc: '2.0', id, method, params }));
        this.#writeFrame(0, DATA, payload);
      } catch (error) {
        clearTimeout(timer);
        this.#pending.delete(id);
        reject(error);
      }
    });
  }

  #writeFrame(channel, kind, payload) {
    if (!this.connected || !this.#child.stdin.writable) throw new Error('herdr-core connection is unavailable');
    if (!(payload instanceof Uint8Array) || payload.byteLength > MAX_FRAME_BYTES) {
      throw new RangeError('Invalid herdr-core frame payload');
    }
    const size = HEADER_BYTES + payload.byteLength;
    if (this.#child.stdin.writableLength + size > MAX_QUEUED_BYTES) {
      throw new Error('herdr-core input stream is congested');
    }
    const frame = Buffer.allocUnsafe(size);
    frame.writeUInt32LE(channel, 0);
    frame.writeUInt8(kind, 4);
    frame.writeUInt32LE(payload.byteLength, 5);
    frame.set(payload, HEADER_BYTES);
    this.#child.stdin.write(frame);
  }

  #receive(chunk) {
    if (!this.#ready) {
      const newline = chunk.indexOf(10);
      const plain = newline === -1 ? chunk : chunk.subarray(0, newline);
      if (this.#hello.line.length + plain.length > MAX_HELLO_BYTES) throw new Error('Oversized hello');
      this.#hello.line = Buffer.concat([this.#hello.line, plain]);
      if (newline === -1) return;
      const message = JSON.parse(this.#hello.line.toString('utf8'));
      if (message.error) {
        this.#shutdown(rpcError('hello', message.error));
        return;
      }
      if (message.jsonrpc !== '2.0' || message.id !== 1 || message.result?.generation !== 1 || message.result?.framed !== true) {
        throw new Error('Unsupported handshake');
      }
      const { resolve, timer } = this.#hello;
      this.#hello = undefined;
      this.#coreId = message.result.core?.id;
      this.#ready = true;
      clearTimeout(timer);
      resolve(this);
      chunk = chunk.subarray(newline + 1);
    }

    let offset = 0;
    while (offset < chunk.length && !this.#closed) {
      if (!this.#frame) {
        const bytes = chunk.copy(this.#header, this.#headerOffset, offset);
        this.#headerOffset += bytes;
        offset += bytes;
        if (this.#headerOffset < HEADER_BYTES) return;

        const size = this.#header.readUInt32LE(5);
        if (size > MAX_FRAME_BYTES) throw new Error('Oversized frame');
        this.#frame = {
          channel: this.#header.readUInt32LE(0), kind: this.#header.readUInt8(4), payload: Buffer.allocUnsafe(size), offset: 0,
        };
        this.#headerOffset = 0;
      }

      const frame = this.#frame;
      const bytes = chunk.copy(frame.payload, frame.offset, offset);
      frame.offset += bytes;
      offset += bytes;
      if (frame.offset === frame.payload.length) {
        this.#frame = undefined;
        this.#handleFrame(frame.channel, frame.kind, frame.payload);
      }
    }
  }

  #handleFrame(channel, kind, payload) {
    if (channel === 0 && kind === DATA) {
      const message = JSON.parse(payload.toString('utf8'));
      const pending = this.#pending.get(message.id);
      if (!pending) return;
      this.#pending.delete(message.id);
      clearTimeout(pending.timer);
      try {
        if (message.error) throw rpcError(pending.method, message.error);
        if (message.jsonrpc !== '2.0' || !Object.hasOwn(message, 'result')) throw new Error('Invalid herdr-core response');
        pending.resolve(pending.accept(message.result));
      } catch (error) {
        pending.reject(error);
      }
      return;
    }

    const stream = this.#streams.get(channel);
    if (!stream) return;
    if (kind === DATA && payload.length) {
      stream.uncredited += payload.length;
      stream.onData?.(payload);
    } else if (kind === CLOSE) {
      const reason = payload.length ? JSON.parse(payload.toString('utf8')) : { reason: 'detached' };
      this.#streams.delete(channel);
      stream.onClose?.(reason);
    }
  }

  #shutdown(error) {
    if (this.#closed) return;
    this.#closed = true;
    this.#ready = false;
    if (this.#hello) {
      clearTimeout(this.#hello.timer);
      this.#hello.reject(error);
      this.#hello = undefined;
    }
    for (const pending of this.#pending.values()) {
      clearTimeout(pending.timer);
      pending.reject(error);
    }
    this.#pending.clear();
    const streams = [...this.#streams.values()];
    this.#streams.clear();
    this.#frame = undefined;
    const child = this.#child;
    this.#child = undefined;
    if (child) {
      child.stdin.destroy();
      child.stdout.destroy();
      child.kill();
    }
    for (const stream of streams) {
      try {
        stream.onClose?.({ reason: 'disconnected' });
      } catch {
        // A consumer callback must not prevent notification of the remaining streams.
      }
    }
  }
}
