import { codexWheel } from '../controls.mjs';
import { attachTerminalLinks } from '../terminal-links.mjs';
import { attachTerminalIme } from '../terminal-ime.mjs';

// Child and parent can be visible concurrently. They share appearance and
// stream framing, but never share keystrokes, routing or composer state.
export function mountChildTerminal(container, host, owner, task, snapshot, disconnected) {
  return mount(container, host, owner, task, snapshot, disconnected);
}

export function mountSessionTerminal(container, host, session, disconnected) {
  return mount(container, host, session, null, null, disconnected);
}

// A local selection is valid only on its original WebSocket. Never put the
// one-time ticket in a URL or send it through a normal session connection.
export function mountAvailableTerminal(container, host, socket, row, connected) {
  const owner = { harness: row.tool === 'Codex' ? 'codex' : '' };
  return mount(container, host, owner, null, null, socket.onclose, { socket, ticket: row.ticket, connected });
}

function mount(container, host, owner, task, snapshot, disconnected, local) {
  const { terminal, fit } = host.makeTerminal();
  const surface = document.createElement('div');
  surface.className = 'terminal-surface';
  container.replaceChildren(surface);
  terminal.open(surface);
  const detachLinks = attachTerminalLinks(terminal);
  const detachIme = attachTerminalIme(terminal);
  if ((task ? task.tool : owner.harness) === 'codex') codexWheel(terminal);
  host.fitGrid(terminal, fit);
  let socket, ready = false, frame, stopped = false;
  function send(message) {
    if (socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify(message));
  }
  const resize = new ResizeObserver(() => {
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(() => {
      if (stopped || !surface.clientWidth || !surface.clientHeight) return;
      host.fitGrid(terminal, fit);
    });
  });
  resize.observe(surface);
  const theme = new MutationObserver(() => { terminal.options.theme = host.terminalTheme(); });
  theme.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
  function dispose() {
    stopped = true;
    cancelAnimationFrame(frame);
    resize.disconnect();
    theme.disconnect();
    socket?.close();
    detachLinks();
    detachIme();
    terminal.dispose();
    surface.remove();
  }
  if (task?.finished) {
    terminal.options.convertEol = true;
    terminal.options.cursorBlink = false;
    terminal.write('\x1b[?25l' + snapshot.replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/g, ''));
    return dispose;
  }

  if (local) socket = local.socket;
  else {
    const url = new URL(task ? '/child-terminal' : '/terminal', location.href);
    url.protocol = location.protocol === 'https:' ? 'wss:' : 'ws:';
    const target = task ? { child: task.id, created: task.created } : { createdAt: owner.createdAt };
    url.search = new URLSearchParams({ sessionId: owner.id, revision: owner.revision || '',
      ...target, cols: terminal.cols, rows: terminal.rows });
    socket = new WebSocket(url);
  }
  socket.binaryType = 'arraybuffer';
  function input(bytes) {
    if (!ready || socket.readyState !== WebSocket.OPEN) return;
    for (let i = 0; i < bytes.length; i += 16384) socket.send(bytes.subarray(i, i + 16384));
  }
  const encoder = new TextEncoder();
  terminal.onData(text => input(encoder.encode(text)));
  terminal.onBinary(text => input(Uint8Array.from(text, c => c.charCodeAt(0))));
  terminal.onResize(({ cols, rows }) => send({ type: 'resize', cols, rows }));
  terminal.textarea?.addEventListener('focus', () => send({ type: 'focus' }));
  socket.onmessage = event => {
    if (stopped) return;
    if (event.data instanceof ArrayBuffer) {
      const data = new Uint8Array(event.data);
      terminal.write(data, () => send({ type: 'credit', bytes: data.length }));
    } else if (JSON.parse(event.data).status === 'attached') {
      terminal.options.disableStdin = false;
      ready = true;
      send({ type: 'resize', cols: terminal.cols, rows: terminal.rows });
      if (local) {
        local.connected();
        terminal.focus();
      }
    }
  };
  socket.onclose = event => {
    if (stopped) return;
    terminal.options.disableStdin = true;
    ready = false;
    disconnected(event);
  };
  if (local) send({ type: 'attach', ticket: local.ticket, cols: terminal.cols, rows: terminal.rows });
  return dispose;
}
