// Multiplex only terminal.list. Attach, writes and multi-request operations
// retain their own clients. Never share a result between callers.
export function terminalListReader(newClient, idleMs = 30_000) {
  let active;
  let closed = false;

  function release(slot) {
    if (!slot || active !== slot) return;
    active = undefined;
    clearTimeout(slot.timer);
    slot.client.close();
  }

  async function use(read, params, timeoutMs, retry = true) {
    if (closed) throw new Error('Terminal list reader is closed');
    if (active && !active.pending && !active.client.connected) release(active);
    const slot = active ??= { client: newClient(), pending: 0 };
    const reused = slot.client.connected;
    clearTimeout(slot.timer);
    slot.pending++;
    try {
      await (slot.ready ??= slot.client.connect());
      if (read) return await slot.client.request('terminal.list', params, timeoutMs);
    } catch (error) {
      if (!slot.client.connected) {
        release(slot);
        // A previously healthy connection may disappear during a poll.
        // Reconnect once, without doubling the deadline on a timed-out RPC.
        if (retry && reused && !closed && !error.kind && !/^Timed out/.test(error.message)) {
          return use(read, params, timeoutMs, false);
        }
      }
      throw error;
    } finally {
      if (--slot.pending === 0 && slot === active) {
        slot.timer = setTimeout(() => release(slot), idleMs);
        slot.timer.unref();
      }
    }
  }

  return {
    list: (params, timeoutMs) => use(true, params, timeoutMs),
    warmup: () => use(false).catch(() => {}),
    close() {
      closed = true;
      release(active);
    },
  };
}
