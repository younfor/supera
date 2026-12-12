// Only served inside a paired LAN or SSH page. Keep unsent text in memory during
// a network drop. A reconnect checks the existing grant and never sends text.
const sshAlias = document.querySelector('script[src="/_phone.mjs"]')?.dataset.superaSsh;
const engine = sshAlias && document.querySelector('.rail-footer .engine');
const device = engine?.nextElementSibling;
if (device?.matches('span:not([id])')) {
  device.textContent = 'SSH · ' + sshAlias;
  device.classList.add('ssh-device');
}
const curtain = document.createElement('dialog');
curtain.setAttribute('aria-labelledby', 'phone-title');
curtain.id = 'phone-curtain';
curtain.innerHTML = `
  <style>
    .rail-footer .ssh-device { white-space: nowrap; text-overflow: ellipsis; overflow: hidden; min-width: 0; }
    #phone-curtain { background: var(--shell); color: var(--ink); text-align: center;
      padding: 24px 14px; margin: auto; width: min(320px, 90vw); box-shadow: none; border: none; }
    #phone-curtain::backdrop { background: var(--shell); }
    #phone-curtain p { color: var(--muted); font-size: 14px; line-height: 1.65; margin: 10px 0 20px; }
    #phone-curtain button { appearance: none; border: 0; height: 44px; min-width: 120px; border-radius: 13px;
      background: var(--accent); color: var(--accent-fg); font-weight: 500; }
  </style>
  <strong id="phone-title"></strong>
  <p></p>
  <button type="button"></button>`;
curtain.addEventListener('cancel', event => event.preventDefault());
document.body.append(curtain);
const retry = curtain.querySelector('button');
let connection;
// This safety overlay must work independently of the upstream app bundle.
function updateLanguage() {
  const english = document.documentElement.lang === 'en';
  if (sshAlias) {
    const description = (english ? 'Remote terminal on ' : '远端终端 · ') + sshAlias;
    if (engine) engine.title = description;
    if (device?.classList.contains('ssh-device')) device.title = description;
    curtain.querySelector('strong').textContent = english ? 'Disconnected from ' + sshAlias : '与 ' + sshAlias + ' 的连接已断开';
    curtain.querySelector('p').textContent = english
      ? 'Check that SuperA is running there and retry. If SSH closed, run supera ssh connect ' + sshAlias + ' and open the new link.'
      : '请检查远端 SuperA 是否在运行，再试一次。若 SSH 已断开，运行 supera ssh connect ' + sshAlias + ' 并打开新链接。';
  } else {
    curtain.querySelector('strong').textContent = english ? 'Disconnected from your computer' : '与电脑的连接已断开';
    curtain.querySelector('p').textContent = english
      ? 'Check Wi-Fi. If sharing ended, create a new pairing code on your computer.'
      : '请检查 Wi-Fi。如果共享已结束，请在电脑上重新生成配对码。';
  }
  retry.textContent = retry.disabled ? (english ? 'Connecting…' : '连接中…') : (english ? 'Reconnect' : '重新连接');
}
new MutationObserver(updateLanguage).observe(document.documentElement, { attributeFilter: ['lang'] });
function cover() {
  connection?.close();
  connection = null;
  retry.disabled = false;
  updateLanguage();
  if (!curtain.open) curtain.showModal();
}
function connect() {
  if (connection) return;
  retry.disabled = true;
  updateLanguage();
  const stream = connection = new EventSource('/_connection');
  stream.onmessage = event => {
    if (stream !== connection) return;
    if (event.data !== 'paired') return cover();
    if (curtain.open) curtain.close();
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
