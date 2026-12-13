import { ui, original } from '../i18n.mjs';
// Rank only the choices a human will see. No score ever triggers a send.
function terms(text) {
  const matches = text.normalize('NFKC').toLowerCase().match(/[\p{Script=Han}]{2,}|[a-z0-9][a-z0-9._-]+/gu) || [];
  const keys = new Set();
  for (const part of matches) {
    if (/^[a-z0-9]/.test(part)) keys.add(part.replace(/[._-]+$/, ''));
    else for (let i = 1; i < part.length; i++) keys.add(part.slice(i - 1, i + 1));
  }
  return keys;
}

export function rankChoices(targets, text) {
  const input = terms(text.slice(0, 800));
  const overlap = value => {
    let count = 0;
    for (const key of terms(value || '')) if (input.has(key)) count++;
    return count;
  };
  return targets.map(session => ({ session, weight: overlap(session.title) * 3 + overlap(session.category) }))
    .sort((a, b) => b.weight - a.weight).map(item => item.session);
}

function render({ targets, folders, text, choose, create, container, title, categoryColor, toolLabel, reason, markPrevious }) {
  const previousChildren = [...container.childNodes];
  const oldTitle = original(title);
  const picker = document.createElement('div');
  picker.className = 'suggested-targets';
  picker.setAttribute('role', 'group');
  ui(picker, '直接发送到已有会话', 'aria-label');
  for (const session of rankChoices(targets, text)) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'suggested-task';
    const meta = document.createElement('span');
    const context = folders?.get(session.id) || session.category;
    meta.textContent = (context ? context + ' · ' : '') + toolLabel(session.harness);
    const name = document.createElement('span');
    name.textContent = session.title;
    ui(button, '发送到「' + session.title + '」 · ' + (session.cwd || meta.textContent), 'title');
    ui(button, '发送到「' + session.title + '」 · ' + meta.textContent, 'aria-label');
    button.style.setProperty('--task-hue', categoryColor(session.category));
    button.append(name);
    markPrevious?.(button, session);
    button.append(meta);
    button.addEventListener('click', () => {
      if (picker.parentNode === container) choose(session);
    });
    picker.append(button);
  }
  const newButton = document.createElement('button');
  newButton.type = 'button';
  newButton.className = 'suggestion-new';
  ui(newButton, '另开会话');
  ui(newButton, '保留草稿，在新会话中编辑', 'title');
  newButton.addEventListener('click', create);
  ui(title, reason || (targets.length ? '还没发送，选择要继续的会话' : '还没发送，可以另开会话'));
  title.after(newButton);
  container.replaceChildren(picker);
  return () => {
    newButton.remove();
    ui(title, oldTitle);
    container.replaceChildren(...previousChildren);
  };
}

export function activate({ onSuggestions, signal }) {
  onSuggestions(render, signal);
}
