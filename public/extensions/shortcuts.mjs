import { conversation } from '../extensions.mjs';
import { ui } from '../i18n.mjs';

export const apiVersion = 1;

function node(tag, zh, en) {
  const el = document.createElement(tag);
  return zh ? ui(el, zh, '', en) : el;
}

function group(zh, en, ...commands) {
  const section = node('section');
  const list = node('dl');
  section.append(node('h3', zh, en), list);
  for (const [keys, label, description] of commands.filter(Boolean)) {
    const row = node('div');
    const chord = node('dd');
    for (const key of keys.split(' ')) {
      if (key === '/' && keys.length > 1) chord.append(' / ');
      else chord.append(key === 'Space' ? node('kbd', '空格', 'Space') : node('kbd', key));
    }
    row.append(node('dt', label, description), chord);
    list.append(row);
  }
  return section;
}

// Check the actual host and mounted tools on each opening. A Mac browser
// has no access to the app's menu shortcuts, even on the same computer.
function sections() {
  const mac = document.documentElement.dataset.superaMac === 'true';
  return [
    group('主输入框', 'Main composer',
      ['Enter', '发送消息', 'Send message'],
      ['Shift Enter', '换行', 'New line'],
      ['↑', '光标在开头时回看历史', 'Previous input at start of draft'],
      ['↓', '下一条历史或当前草稿', 'Next input or current draft']),
    mac && group('Mac 客户端', 'Mac app',
      ['⌘ N', '新建会话', 'New session'],
      ['⌘ ,', '打开设置', 'Open settings'],
      ['⌘ 1', '切到对话', 'Show chat'],
      ['⌘ 2', '切到终端', 'Show terminal']),
    group('终端查找框', 'Terminal search',
      mac && ['⌘ F', '在终端中查找', 'Find in terminal'],
      ['Enter', '下一处', 'Next match'],
      ['Shift Enter', '上一处', 'Previous match'],
      ['Esc', '关闭查找', 'Close search']),
    group('选择工作目录', 'Folder picker',
      conversation.folders && ['Tab', '补全输入的路径', 'Complete a partial path'],
      ['Enter', '打开输入的路径', 'Open the typed path'],
      ['↑ / ↓', '在列表中选择', 'Navigate the list'],
      ['← / →', '返回上级或进入文件夹', 'Go up or enter a folder']),
    group('快速搜索模型', 'Quick model search',
      ['↑ / ↓', '切换候选模型', 'Browse results'],
      ['Enter', '选中高亮模型', 'Choose highlighted model'],
      ['Esc', '清空搜索词', 'Clear search text']),
    group('面板分隔线', 'Pane divider',
      ['← / →', '调整左右宽度', 'Adjust pane width'],
      ['↑ / ↓', '上下布局时调整高度', 'Adjust stacked pane height'],
      ['Home / End', '最小或最大尺寸', 'Minimum or maximum size'],
      ['Enter', '恢复默认尺寸', 'Reset size']),
    document.querySelector('.workspace-changes') && group('工作区改动', 'Workspace changes',
      ['/', '筛选文件', 'Filter files'],
      ['[ / ]', '上一个或下一个文件', 'Previous or next file'],
      [', / .', '上一个或下一个改动块', 'Previous or next change']),
    document.querySelector('.project-shortcut') && group('项目文件', 'Project files',
      ['/', '筛选当前目录', 'Filter this folder'],
      ['Backspace', '返回上级目录', 'Go up a folder'],
      ['Enter', '打开首个筛选结果', 'Open the first filter match']),
    mac && window.superaInsertQuickDraft && group('Mac 快速草稿', 'Mac Quick Draft',
      ['⌥ ⇧ Space', '打开快速草稿', 'Open Quick Draft'],
      ['⌘ Enter', '带回主输入框', 'Transfer to composer'],
      ['⌘ W', '隐藏快速草稿', 'Hide Quick Draft']),
  ].filter(Boolean);
}

export function activate({ signal }) {
  const closeSettings = document.getElementById('settings-close');
  const settings = closeSettings?.closest('dialog');
  if (!settings || signal.aborted) return;
  const style = node('link');
  style.rel = 'stylesheet';
  style.href = '/extensions/shortcuts.css';
  const open = node('button', '快捷键', 'Shortcuts');
  open.id = 'shortcuts-open';
  open.className = 'button subtle';
  open.type = 'button';
  open.setAttribute('aria-haspopup', 'dialog');
  ui(open, '快捷键一览', 'aria-label', 'Keyboard shortcuts');
  open.hidden = true;
  style.onload = () => { open.hidden = false; };
  document.head.append(style);
  closeSettings.before(open);

  let dialog;
  function dismiss() {
    if (!dialog) return;
    dialog.close();
    dialog.remove();
    dialog = null;
    if (settings.open) (signal.aborted ? closeSettings : open).focus({ preventScroll: true });
  }

  open.onclick = () => {
    if (dialog || signal.aborted || !settings.open) return;
    dialog = node('dialog');
    dialog.id = 'shortcuts-dialog';
    dialog.className = 'session-dialog';
    const title = node('h2', '快捷键一览', 'Keyboard shortcuts');
    title.id = 'shortcuts-heading';
    dialog.setAttribute('aria-labelledby', title.id);
    const close = closeSettings.cloneNode(true);
    close.removeAttribute('id');
    close.type = 'button';
    ui(close, '关闭快捷键一览', 'aria-label', 'Close keyboard shortcuts');
    ui(close, '关闭（Esc）', 'title', 'Close (Esc)');
    close.onclick = dismiss;
    const header = node('header');
    header.append(title, close);
    const content = node('div');
    content.tabIndex = 0;
    content.append(...sections());
    dialog.append(header, node('p', '先聚焦对应区域。终端内的按键由当前工具处理。',
      'Focus the relevant control first. The terminal passes keys to the active tool.'), content);
    // Scope Escape to this modal. Keep the settings tab and any filter intact.
    dialog.onkeydown = event => {
      if (event.key !== 'Escape' || event.isComposing || event.keyCode === 229) return;
      event.preventDefault();
      event.stopPropagation();
      dismiss();
    };
    dialog.oncancel = event => { event.preventDefault(); dismiss(); };
    document.body.append(dialog);
    dialog.showModal();
  };
  settings.addEventListener('close', dismiss, { signal });
  signal.addEventListener('abort', () => {
    dismiss();
    open.remove();
    style.remove();
  }, { once: true });
}
