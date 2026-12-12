function control(label, hint) {
  const button = document.createElement('button');
  button.type = 'button';
  button.textContent = label;
  button.title = hint;
  button.setAttribute('aria-label', hint);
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
    name.textContent = language;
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
        copy.textContent = '已复制';
      } catch { copy.textContent = '请手动复制'; }
      clearTimeout(timeout);
      timeout = setTimeout(() => { copy.textContent = '复制'; }, 1600);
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
