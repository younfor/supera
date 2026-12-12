export const apiVersion = 1;

export function activate({ signal }) {
  const welcome = document.getElementById('hub-welcome');
  const panel = document.createElement('div');
  panel.id = 'first-use';
  const heading = document.createElement('h2');
  heading.textContent = '从终端开始';
  const hint = document.createElement('p');
  hint.textContent = '这台电脑还没检测到编程助手。';
  const action = document.createElement('button');
  action.type = 'button';
  action.className = 'button';
  action.id = 'start-shell';
  action.textContent = '新建终端';
  action.addEventListener('click', () => document.getElementById('new-session').click(), { signal });
  const details = document.createElement('details');
  const label = document.createElement('summary');
  label.textContent = '如何使用智能对话？';
  const help = document.createElement('p');
  help.textContent = '在运行 SuperA 的电脑上安装 Codex 或 Claude Code 命令行工具，在终端中登录，然后重启 SuperA。';
  details.append(label, help);
  panel.append(heading, hint, action, details);
  welcome.append(panel);
  signal.addEventListener('abort', () => panel.remove(), { once: true });
}
