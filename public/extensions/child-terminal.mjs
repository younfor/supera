import { codexWheel } from '../controls.mjs';

// Child and parent can be visible concurrently. They share appearance and
// stream framing, but never share keystrokes, routing or composer state.
export function mountChildTerminal(container, host, owner, task, snapshot, disconnected) {
  const { terminal, fit } = host.makeTerminal();
  const surface = document.createElement('div');
  surface.className = 'terminal-surface';
  container.replaceChildren(surface);
  terminal.open(surface);
  if (task.tool === 'codex') codexWheel(terminal);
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
    terminal.dispose();
    surface.remove();
  }
  if (task.finished) {
    terminal.options.convertEol = true;
    terminal.options.cursorBlink = false;
    terminal.write('\x1b[?25l' + snapshot.replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/g, ''));
    return dispose;
  }

  const url = new URL('/child-terminal', location.href);
  url.protocol = location.protocol === 'https:' ? 'wss:' : 'ws:';
  url.search = new URLSearchParams({ sessionId: owner.id, revision: owner.revision || '',
    child: task.id, created: task.created, cols: terminal.cols, rows: terminal.rows });
  socket = new WebSocket(url);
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
    }
  };
  socket.onclose = () => {
    if (stopped) return;
    terminal.options.disableStdin = true;
    ready = false;
    disconnected();
  };
  return dispose;
}
