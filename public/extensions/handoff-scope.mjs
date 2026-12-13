import { ui } from '../i18n.mjs';

function render({ info, details, open, choose }) {
  const panel = document.createElement('div');
  panel.className = 'handoff-scope';
  const head = document.createElement('div');
  head.className = 'handoff-scope-head';
  const action = document.createElement('span');
  if (info.resume) ui(action, '回到原终端', '', 'Return to original terminal');
  else if (info.prepared) ui(action, '使用已准备的终端', '', 'Use prepared terminal');
  else ui(action, '发送时新开终端', '', 'New terminal on send');
  const path = document.createElement('bdi');
  path.textContent = info.cwd;
  path.title = info.cwd;
  path.dir = 'ltr';
  const controls = document.createElement('div');
  controls.className = 'handoff-scope-options';
  controls.setAttribute('role', 'group');
  ui(controls, '接续范围', 'aria-label', 'Handoff scope');
  for (const [key, zh, en] of [['recent', '近期对话', 'Recent turns'], ['last', '最近一轮', 'Last turn']]) {
    const button = document.createElement('button');
    button.type = 'button';
    button.dataset.scope = key;
    ui(button, zh, '', en);
    button.setAttribute('aria-pressed', String(info.scope === key));
    button.addEventListener('click', () => choose(key));
    controls.append(button);
  }
  head.append(action, path, controls);
  details.open = open;
  const excerpt = details.querySelector('pre');
  excerpt.tabIndex = 0;
  ui(excerpt, '将带入的内容', 'aria-label', 'Context to include');
  panel.append(head, details);
  return panel;
}

export function activate({ register, signal }) {
  const css = document.createElement('link');
  css.rel = 'stylesheet';
  css.href = new URL('./handoff-scope.css', import.meta.url);
  document.head.append(css);
  signal.addEventListener('abort', () => css.remove(), { once: true });
  register(render);
}
