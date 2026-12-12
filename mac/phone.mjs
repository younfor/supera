// Only served inside a paired mobile page. Keep unsent text in memory during
// a network drop. A reconnect checks the existing grant and never sends text.
const curtain = document.createElement('dialog');
curtain.setAttribute('aria-labelledby', 'phone-title');
curtain.id = 'phone-curtain';
curtain.innerHTML = `
  <style>
    #phone-curtain { background: var(--shell); color: var(--ink); text-align: center;
      padding: 24px 14px; margin: auto; width: min(320px, 90vw); box-shadow: none; border: none; }
    #phone-curtain::backdrop { background: var(--shell); }
    #phone-curtain p { color: var(--muted); font-size: 14px; line-height: 1.65; margin: 10px 0 20px; }
    #phone-curtain button { appearance: none; border: 0; height: 44px; min-width: 120px; border-radius: 13px;
      background: var(--accent); color: var(--accent-fg); font-weight: 500; }
  </style>
  <strong id="phone-title">与 Mac 的连接已断开</strong>
  <p>请检查 Wi-Fi。如果共享已结束，<br>在 Mac 上按 ⇧⌘M 重新扫码。</p>
  <button type="button">重新连接</button>`;
curtain.addEventListener('cancel', event => event.preventDefault());
document.body.append(curtain);
const retry = curtain.querySelector('button');
let connection;
function cover() {
  connection?.close();
  connection = null;
  retry.disabled = false;
  retry.textContent = '重新连接';
  if (!curtain.open) curtain.showModal();
}
function connect() {
  if (connection) return;
  retry.disabled = true;
  retry.textContent = '连接中…';
  const stream = connection = new EventSource('/_connection');
  stream.onmessage = () => {
    if (stream === connection && curtain.open) curtain.close();
  };
  stream.onerror = () => {
    if (stream === connection) cover();
  };
}
retry.addEventListener('click', connect);
window.addEventListener('offline', cover);
window.addEventListener('pagehide', cover);
window.addEventListener('pageshow', e => { if (e.persisted) connect(); });
connect();
