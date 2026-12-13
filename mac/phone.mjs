// Only served inside a paired LAN or SSH page. Keep unsent text in memory during
// a network drop. A reconnect checks the existing grant and never sends text.
const sshAlias = document.querySelector('script[src="/_phone.mjs"]')?.dataset.superaSsh;
const engine = sshAlias && document.querySelector('.rail-footer .engine');
const device = engine?.nextElementSibling;
if (device?.matches('span:not([id])')) {
  device.textContent = 'SSH · ' + sshAlias;
  device.classList.add('ssh-device');
}
const appleMobile = /iPhone|iPad|iPod/.test(navigator.userAgent) ||
  (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const homeScreen = !sshAlias && (navigator.standalone || matchMedia('(display-mode: standalone)').matches);
const footer = document.querySelector('#session-rail .rail-footer');
const showInstall = !sshAlias && !homeScreen && appleMobile && footer && /Safari/.test(navigator.userAgent);
const install = document.createElement('button');
const instructions = document.createElement('dialog');
if (showInstall) {
  install.id = 'phone-install';
  install.type = 'button';
  install.setAttribute('aria-haspopup', 'dialog');
  install.innerHTML = `<svg width="19" height="19" viewBox="0 0 24 24" stroke="currentColor" fill="none" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 15V2m-5 5 5-5 5 5M6 10H4v11h16V10h-2"/></svg><span></span>`;
  footer.before(install);
  instructions.id = 'phone-install-guide';
  instructions.setAttribute('aria-labelledby', 'phone-install-title');
  instructions.innerHTML = `
    <img width="60" height="60" alt="" src="/icon-180.png?v=route">
    <strong id="phone-install-title"></strong><ol><li></li><li></li><li></li></ol>
    <p></p><button type="button"></button>`;
  document.body.append(instructions);
  install.onclick = () => instructions.showModal();
  instructions.querySelector('button').onclick = () => instructions.close();
}
const curtain = document.createElement('dialog');
curtain.setAttribute('aria-labelledby', 'phone-title');
curtain.id = 'phone-curtain';
curtain.innerHTML = `
  <style>
    .rail-footer .ssh-device { white-space: nowrap; text-overflow: ellipsis; overflow: hidden; min-width: 0; }
    #phone-install { margin: 4px 3px; min-height: 44px; display: flex; align-items: center; justify-content: center;
      gap: 8px; font-size: 14px; color: var(--ink); background: var(--shell); border: 1px solid var(--line); border-radius: 13px; }
    #phone-install-guide { margin: auto; width: min(360px,92vw); padding: 24px; border: 1px solid var(--line);
      border-radius: 24px; text-align:center; color:var(--ink); background: var(--shell); max-height: 90dvh; overflow:auto; }
    #phone-install-guide::backdrop { background: #0009; }
    #phone-install-guide img { display: block; border-radius: 14px; margin: 0 auto 14px; }
    #phone-install-title { font-size: 19px; }
    #phone-install-guide ol { text-align:start; padding-left: 22px; font-size: 15px; line-height: 1.55; }
    #phone-install-guide li { margin: 8px 0; }
    #phone-install-guide p { color:var(--muted); font-size: 13px; line-height:1.55; margin:16px 0; }
    #phone-install-guide button { border:none; border-radius:14px; background:#ffd065; color:#271901; min-height:46px; width:100%; font-weight:600; }
    #phone-curtain { background: var(--shell); color: var(--ink); text-align: center;
      padding: 24px 14px; margin: auto; width: min(320px, 90vw); box-shadow: none; border: none; }
    #phone-curtain #phone-pair-again { margin: 8px 0 0; color: var(--ink); background: transparent; }
    #phone-curtain button[hidden] { display: none; }
    #phone-curtain::backdrop { background: var(--shell); }
    #phone-curtain p { color: var(--muted); font-size: 14px; line-height: 1.65; margin: 10px 0 20px; }
    #phone-curtain button { appearance: none; border: 0; height: 44px; min-width: 120px; border-radius: 13px;
      background: var(--accent); color: var(--accent-fg); font-weight: 500; }
  </style>
  <strong id="phone-title"></strong>
  <p></p>
  <button type="button"></button>
  <button type="button" id="phone-pair-again" hidden></button>`;
curtain.addEventListener('cancel', event => event.preventDefault());
document.body.append(curtain);
const retry = curtain.querySelector('button');
const renew = curtain.querySelector('#phone-pair-again');
renew.hidden = Boolean(sshAlias);
renew.onclick = () => {
  const english = document.documentElement.lang === 'en';
  const prompt = english
    ? 'Start pairing on your computer first. Reloading may discard unsent text. Continue?'
    : '请先在电脑上重新开启扫码。刷新页面可能丢失未发送的文字，继续吗？';
  if (window.confirm(prompt)) location.replace('/');
};
let connection, timeout;
// This safety overlay must work independently of the upstream app bundle.
function updateLanguage() {
  const english = document.documentElement.lang === 'en';
  if (showInstall) {
    const title = english ? 'Add to Home Screen' : '添加到主屏幕';
    install.querySelector('span').textContent = title;
    instructions.querySelector('strong').textContent = title;
    const steps = english ? [
      'In Safari, open the menu and tap Share.',
      'Select Add to Home Screen. Scroll down if needed.',
      'Enable Open as Web App if shown, then tap Add.',
    ] : [
      '打开 Safari 菜单，轻点「分享」。',
      '向下滚动，选择「添加到主屏幕」。',
      '如有「作为网页 App 打开」，请开启，再点「添加」。',
    ];
    instructions.querySelectorAll('li').forEach((item, i) => { item.textContent = steps[i]; });
    instructions.querySelector('p').textContent = english
      ? 'Keep sharing on. To pair again, show a fresh code on your computer and photograph it inside SuperA.'
      : '使用时请保持电脑开启共享。如需重新配对，在电脑上生成新码，打开桌面上的 SuperA 拍码即可。';
    instructions.querySelector('button').textContent = english ? 'Done' : '知道了';
  }
  renew.textContent = english ? 'Pair again' : '重新配对';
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
  clearTimeout(timeout);
  if (instructions.open) instructions.close();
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
  timeout = setTimeout(() => { if (stream === connection) cover(); }, 12000);
  stream.onmessage = event => {
    if (stream !== connection) return;
    clearTimeout(timeout);
    if (event.data !== 'paired') return cover();
    if (curtain.open) curtain.close();
  };
  stream.onerror = () => {
    if (stream === connection) cover();
  };
}
if (homeScreen) {
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) cover();
    else connect();
  });
  window.addEventListener('online', () => { if (!document.hidden) connect(); });
}
retry.addEventListener('click', connect);
window.addEventListener('offline', cover);
window.addEventListener('pagehide', cover);
window.addEventListener('pageshow', e => { if (e.persisted) connect(); });
if (homeScreen) cover();
if (!homeScreen || !document.hidden) connect();
