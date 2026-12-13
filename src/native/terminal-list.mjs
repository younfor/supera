// Reuse the connection, never a result. Attach, writes and multi-request
// operations retain their own clients.
export function terminalListReader(newClient, idleMs = 30_000) {
  let active;
  let closed = false;
  const borrowed = new Set();
  const waiting = new Set();

  // The inbox polls up to three sessions together. Give the other two
  // reads a chance to borrow the warm connection in turn. A stalled RPC
  // must not block them for its full timeout or share its transport.
  function waitForIdle() {
    return new Promise(resolve => {
      function resume() {
        clearTimeout(timer);
        waiting.delete(resume);
        resolve();
      }
      const timer = setTimeout(resume, 4);
      waiting.add(resume);
    });
  }

  function release(slot) {
    if (!slot) return;
    if (active === slot) active = undefined;
    else if (!borrowed.delete(slot)) return;
    clearTimeout(slot.timer);
    slot.client.close();
  }

  const fresh = () => ({ client: newClient(), pending: 0 });

  function acquire(method) {
    if (method !== 'terminal.get') return active ??= fresh();
    // A get can have a shorter deadline than a list. Since a timed-out RPC
    // closes its entire transport, lend only an idle connection exclusively.
    const slot = active && !active.pending ? active : fresh();
    if (active === slot) active = undefined;
    borrowed.add(slot);
    return slot;
  }

  async function use(method, params, timeoutMs, retry = true) {
    if (method === 'terminal.get' && !active && borrowed.size === 1 && waiting.size < 2) {
      const [busy] = borrowed;
      if (busy.client.connected) await waitForIdle();
    }
    if (closed) throw new Error('Terminal list reader is closed');
    if (active && !active.pending && !active.client.connected) release(active);
    const slot = acquire(method);
    const reused = slot.client.connected;
    clearTimeout(slot.timer);
    slot.pending++;
    try {
      await (slot.ready ??= slot.client.connect());
      if (closed) throw new Error('Terminal list reader is closed');
      if (method) return await slot.client.request(method, params, timeoutMs);
    } catch (error) {
      if (!slot.client.connected) {
        release(slot);
        // A previously healthy connection may disappear during a poll.
        // Reconnect once, without doubling the deadline on a timed-out RPC.
        if (retry && reused && !closed && !error.kind && !/^Timed out/.test(error.message)) {
          return use(method, params, timeoutMs, false);
        }
      }
      throw error;
    } finally {
      if (borrowed.has(slot)) {
        if (active || closed || !slot.client.connected) release(slot);
        else {
          borrowed.delete(slot);
          active = slot;
        }
      }
      if (--slot.pending === 0 && slot === active) {
        slot.timer = setTimeout(() => release(slot), idleMs);
        slot.timer.unref();
        if (waiting.size) {
          const [next] = waiting;
          next();
        }
      }
    }
  }

  return {
    list: (params, timeoutMs) => use('terminal.list', params, timeoutMs),
    get: (params, timeoutMs) => use('terminal.get', params, timeoutMs),
    warmup: () => use(null).catch(() => {}),
    close() {
      closed = true;
      for (const resume of waiting) resume();
      release(active);
      for (const slot of borrowed) release(slot);
    },
  };
}
