import { ui } from '../i18n.mjs';
import { icon } from '../controls.mjs';
import { safeReferenceText } from './context-excerpt.mjs';

export const apiVersion = 1;

// These are plain instructions. The native templates.list API only exposes
// launch metadata, so never call it or execute a template to obtain its text.
const presets = [
  ['审阅改动', 'Review', '请审阅{{范围}}，按影响列出问题、依据和复现步骤。先不要改动文件。',
    'Review {{Scope}}. List issues by impact with evidence and steps to reproduce. Leave files unchanged.'],
  ['排查问题', 'Debug', '遇到的问题是{{现象}}，预期结果是{{预期}}。请先核实原因，再给出最小修复方案。',
    'Investigate {{Symptom}}. Expected behavior is {{Expected result}}. Verify the cause and suggest a minimal fix.'],
  ['了解项目', 'Explore', '请梳理{{模块}}的入口和数据流，标出关键文件。',
    'Trace the entry points and data flow of {{Module}}. Identify the key files.'],
];
const slot = /\{\{[ \t]*([\p{L}\p{N}_][\p{L}\p{N}_ -]{0,31})[ \t]*\}\}/gu;
const hidden = /[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2066-\u2069\ud800-\udfff\ufeff\ufffd]/u;

// No YAML, shell or expression evaluation. Discard the entire metadata
// block (including command and model). A plain role still needs a task.
export function parseTemplate(text, english = false) {
  if (typeof text !== 'string' || text.length > 8000 || new TextEncoder().encode(text).length > 8000) return;
  let body = text.replace(/\r\n?/g, '\n').trim();
  if (/^---[ \t]*\n/u.test(body)) {
    const end = /\n---[ \t]*(?:\n|$)/u.exec(body);
    if (!end) return;
    body = body.slice(end.index + end[0].length).trim();
  }
  if (!safeReferenceText(body) || hidden.test(body.replace(/[\n\t]/g, '')) ||
      /^[ \t]*(?:---|#!|[$❯%]\s|(?:command|model|script)\s*:|(?:sudo|bash|zsh|sh|powershell|curl|wget|ssh)\s)/imu.test(body) ||
      /\$\{|\$\(|\x60/u.test(body) || /[{}]/u.test(body.replace(slot, ''))) return;
  const fields = [...new Set([...body.matchAll(slot)].map(match => match[1].trim()))];
  if (fields.length > 8) return;
  if (!fields.length) {
    fields.push(english ? 'Task' : '任务');
    body += '\n\n{{' + fields[0] + '}}';
  }
  return { body, fields };
}

// Substitute once via a callback. A parameter is never another template.
export function fillTemplate({ body }, values) {
  let complete = true;
  const text = body.replace(slot, (token, name) => {
    const value = values.get(name.trim())?.trim();
    if (value && value.length <= 500 && !hidden.test(value)) return value;
    complete = false;
    return token;
  });
  return { text, complete };
}

export async function readTemplateFile(file, english) {
  if (!/\.md$/iu.test(file?.name)) return;
  const { readTextFile } = await import('./text-import.mjs');
  return parseTemplate(await readTextFile(file), english);
}

function node(tag, cls, zh, en) {
  const el = document.createElement(tag);
  el.className = cls;
  if (tag === 'button') el.type = 'button';
  return zh ? ui(el, zh, '', en) : el;
}

function createDialog(input, editor) {
  const english = document.documentElement.lang === 'en';
  const draft = input.value;
  const target = editor();
  const dialog = node('dialog', 'session-dialog template-dialog');
  const title = node('h2', '', '任务模板', 'Task templates');
  title.id = 'template-title';
  dialog.setAttribute('aria-labelledby', title.id);
  const options = node('div', 'template-options');
  const fields = node('div', 'template-fields');
  const label = node('span', 'template-caption', '预览', 'Preview');
  const preview = node('pre', 'template-body');
  const help = node('p', 'archive-description');
  help.role = 'status';
  const actions = node('div', 'dialog-actions');
  const cancel = node('button', 'button subtle', '取消', 'Cancel');
  const insert = node('button', 'button', '插入草稿', 'Insert into draft');
  actions.append(cancel, insert);
  dialog.append(title, options, fields, label, preview, help, actions);
  cancel.onclick = () => dialog.close();
  dialog.onclose = () => dialog.remove();

  const file = node('input', '');
  file.type = 'file';
  file.hidden = true;
  file.accept = '.md';
  const pick = node('button', '', '导入 .md', 'Import .md');
  ui(pick, '仅导入正文，使用 {{参数}} 标记要填写的位置。', 'title',
    'Import the body only. Use {{field}} to mark values to fill in.');
  let active, revision = 0, reading = false;
  const values = new Map();
  function update() {
    const { text, complete } = fillTemplate(active, values);
    preview.textContent = text;
    const enough = draft.length + (draft ? 2 : 0) + text.length <= input.maxLength;
    insert.disabled = reading || !complete || !enough;
    if (!enough) ui(help, '超出输入框长度，请缩短内容。', '', 'Too long for this draft. Shorten the text.');
    else ui(help, '仅追加到草稿，不会自动发送。', '', 'Appends to your draft without sending.');
  }
  function select(button, template) {
    revision++;
    reading = false;
    for (const option of options.querySelectorAll('button')) option.setAttribute('aria-pressed', String(option === button));
    active = template;
    fields.replaceChildren();
    values.clear();
    if (!active) {
      label.hidden = preview.hidden = insert.disabled = true;
      preview.textContent = '';
      ui(help, '请选择不超过 8 KB 的纯文本 Markdown 模板，支持 {{参数}}。', '',
        'Choose a plain Markdown template up to 8 KB. Use {{field}} for parameters.');
      return;
    }
    label.hidden = preview.hidden = false;
    for (const name of active.fields) {
      const field = node('label', '');
      const caption = node('span', '');
      caption.textContent = name;
      const value = node('input', '');
      value.type = 'text';
      value.maxLength = 500;
      value.autocomplete = 'off';
      value.oninput = () => { values.set(name, value.value); update(); };
      field.append(caption, value);
      fields.append(field);
    }
    update();
  }
  for (const [zh, en, prompt, translated] of presets) {
    const button = node('button', '', zh, en);
    button.onclick = () => select(button, parseTemplate(english ? translated : prompt, english));
    options.append(button);
  }
  options.append(pick, file);
  pick.onclick = () => file.click();
  file.onchange = async () => {
    const current = ++revision;
    const selected = file.files[0];
    file.value = '';
    if (!selected) return;
    reading = insert.disabled = true;
    const next = await readTemplateFile(selected, english).catch(() => undefined);
    if (dialog.open && current === revision) select(pick, next);
  };
  insert.onclick = event => {
    if (!active || insert.disabled || !dialog.open) return;
    const { text, complete } = fillTemplate(active, values);
    const addition = (draft ? '\n\n' : '') + text;
    if (!complete || preview.textContent !== text || input.value !== draft ||
        addition.length + draft.length > input.maxLength || target !== editor()) {
      insert.disabled = true;
      ui(help, '会话或草稿已变化，请重新打开模板。', '', 'Session or draft changed. Reopen the template.');
      return;
    }
    input.setRangeText(addition, draft.length, draft.length, 'end');
    input.dispatchEvent(new Event('input', { bubbles: true }));
    dialog.close();
    // A held Enter on a button must never reach the composer.
    if (event.detail && matchMedia('(pointer: fine)').matches) input.focus({ preventScroll: true });
  };
  if (target) options.firstElementChild.click();
  else {
    options.hidden = label.hidden = preview.hidden = insert.hidden = true;
    ui(help, '请先回到可编辑的对话草稿。', '', 'Return to an editable chat draft first.');
  }
  document.body.append(dialog);
  dialog.showModal();
  return dialog;
}

export function activate({ signal, editor }) {
  const css = node('link', '');
  css.rel = 'stylesheet';
  css.href = '/extensions/native-templates.css';
  document.head.append(css);
  const input = document.getElementById('route-draft');
  const button = node('button', 'button subtle icon-button');
  button.id = 'task-templates';
  button.setAttribute('aria-haspopup', 'dialog');
  ui(button, '任务模板', 'title', 'Task templates');
  ui(button, '任务模板', 'aria-label', 'Task templates');
  button.append(icon('file'));
  document.getElementById('route-image-pick').after(button);
  let dialog;
  const current = () => !signal.aborted && !input.readOnly && !input.disabled && input.getClientRects().length &&
    !document.querySelector('#route-form .reference-chip:not([hidden])') ? editor() : null;
  button.onclick = () => {
    if (!signal.aborted && !document.querySelector('dialog[open]')) dialog = createDialog(input, current);
  };
  signal.addEventListener('abort', () => {
    dialog?.close();
    button.remove();
    css.remove();
  }, { once: true });
}
