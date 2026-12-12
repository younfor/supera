import { ui } from '../i18n.mjs';
function control(label, hint) {
  const button = document.createElement('button');
  button.type = 'button';
  ui(button, label);
  ui(button, hint, 'title');
  ui(button, hint, 'aria-label');
  return button;
}

function decorate(body) {
  if (body.classList.contains('hub-stream')) return;
  for (const pre of body.querySelectorAll('pre.chat-code')) {
    if (pre.parentElement.classList.contains('code-block')) continue;
    const code = pre.querySelector('code');
    if (!code) continue;
    const block = document.createElement('div');
    block.className = 'code-block';
    const tools = document.createElement('div');
    tools.className = 'code-tools';
    const lines = code.textContent.split('\n').length;
    const language = pre.dataset.language || '代码';
    const name = document.createElement('span');
    ui(name, language);
    if (lines >= 12) {
      const fold = control(language + ' · ' + lines + ' 行', '折叠或展开代码');
      fold.className = 'code-fold';
      fold.setAttribute('aria-expanded', 'true');
      fold.addEventListener('click', () => {
        pre.hidden = !pre.hidden;
        fold.setAttribute('aria-expanded', String(!pre.hidden));
        wrap.hidden = pre.hidden;
      });
      tools.append(fold);
    } else tools.append(name);
    const wrap = control('换行', '自动换行');
    wrap.setAttribute('aria-pressed', 'false');
    wrap.addEventListener('click', () => {
      wrap.setAttribute('aria-pressed', String(pre.classList.toggle('wrap-code')));
    });
    const copy = control('复制', '复制代码');
    copy.setAttribute('aria-live', 'polite');
    let timeout;
    copy.addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(code.textContent);
        ui(copy, '已复制');
      } catch { ui(copy, '请手动复制'); }
      clearTimeout(timeout);
      timeout = setTimeout(() => { ui(copy, '复制'); }, 1600);
    });
    tools.append(wrap, copy);
    pre.replaceWith(block);
    block.append(tools, pre);
  }
}

export function activate({ onMarkdown, signal }) {
  signal.addEventListener('abort', () => {
    for (const block of document.querySelectorAll('.code-block')) {
      const pre = block.querySelector('pre');
      pre.hidden = false;
      pre.classList.remove('wrap-code');
      block.replaceWith(pre);
    }
  }, { once: true });
  onMarkdown(decorate, signal);
}
