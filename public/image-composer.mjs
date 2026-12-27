import { ui } from './i18n.mjs';
import { planImageInsert } from './workspace.mjs';

// Only the textarea's wire format contains markers. The editable view has
// ordinary text nodes and one indivisible, non-editable node per attachment.
export const imageMarker = /［图片 ([1-9]\d*)］/gu;
const label = index => '图片 ' + (index + 1);
const marker = index => '［' + label(index) + '］';

export function textWithoutImages(text, imageCount) {
  if (!imageCount) return text;
  return text.replace(imageMarker, (match, number) => Number(number) <= imageCount ? '' : match);
}

// Clean incidental newlines/tabs around attachment markers when the user puts
// a thumbnail on its own line (e.g. `［图片 1］\n文字` or `文字\n［图片 1］`),
// while keeping ordinary spaces, interior formatting, and literal markers intact.
export function normalizeImageMessageText(text, imageCount) {
  if (!imageCount) return text;
  const regularText = textWithoutImages(text, imageCount);
  if (!regularText.trim()) return '';
  let normalized = text.replace(/\r\n?/g, '\n');
  const lead = /^(?:[\t \n]*［图片 ([1-9]\d*)］)+[\t \n]+/u.exec(normalized);
  if (lead && /[\t\n]/.test(lead[0])) {
    const all = [...lead[0].matchAll(imageMarker)];
    const kept = all.filter(m => Number(m[1]) <= imageCount).map(m => m[0]);
    if (kept.length === all.length) {
      normalized = kept.join('') + normalized.slice(lead[0].length);
    }
  }
  const tail = /[\t \n]+(?:［图片 ([1-9]\d*)］[\t \n]*)+$/u.exec(normalized);
  if (tail && /[\t\n]/.test(tail[0])) {
    const all = [...tail[0].matchAll(imageMarker)];
    const kept = all.filter(m => Number(m[1]) <= imageCount).map(m => m[0]);
    if (kept.length === all.length) {
      normalized = normalized.slice(0, tail.index) + ' ' + kept.join('');
    }
  }
  return normalized.trim();
}

export function withoutImages(draft, removed) {
  const images = draft.images.filter(image => !removed.includes(image));
  let { start, end } = draft;
  const value = draft.value.replace(imageMarker, (match, number, offset) => {
    const image = draft.images[number - 1];
    if (!image || !removed.includes(image)) return image ? marker(images.indexOf(image)) : match;
    const shift = pos => Math.max(0, Math.min(pos - offset, match.length));
    start -= shift(draft.start);
    end -= shift(draft.end);
    return '';
  });
  return { value, start, end, images };
}

export function insertImages(draft, files, plain, maxLength) {
  // A selection can contain thumbnails. Release their slots before checking
  // limits, but keep the entire selection intact if no file is accepted.
  const selected = [];
  for (const match of draft.value.matchAll(imageMarker)) {
    if (plain !== undefined && match.index >= draft.start && match.index < draft.end) selected.push(draft.images[match[1] - 1]);
  }
  const { value, start, end, images } = withoutImages(draft, selected);
  const { added, text, warning } = planImageInsert(files, images,
    { value, selectionStart: start, selectionEnd: end, maxLength }, plain);
  if (!added.length) return { warning };
  const next = images.concat(added.map(({ type, size }) => ({ type, size, url: '', data: '' })));
  const caret = start + text.length;
  return { added, warning, draft: { images: next, start: caret, end: caret,
    value: value.slice(0, start) + text + value.slice(end) } };
}

function photo(image, index) {
  const img = document.createElement('img');
  img.draggable = false;
  img.src = image.url;
  return ui(img, '待发送' + label(index), 'alt');
}

function thumbnail(image, index, remove) {
  const item = document.createElement('span');
  item.className = 'route-image';
  item.contentEditable = 'false';
  item.dataset.index = index;
  if (image.url) {
    item.append(photo(image, index));
  } else {
    const loading = document.createElement('span');
    loading.className = 'route-image-loading';
    item.append(ui(loading, '读取中…'));
  }
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'route-image-remove';
  button.textContent = '×';
  ui(button, '移除' + label(index), 'aria-label');
  button.onclick = () => remove(image);
  item.append(button);
  return item;
}

// Translate browser selection boundaries to UTF-16 offsets without reading
// button labels, copying image bytes, or rewriting the DOM during IME input.
function read(view, images) {
  const selection = window.getSelection();
  const range = selection.rangeCount && selection.getRangeAt(0);
  const seen = new Set();
  let value = '', start, end;
  function point(node, index) {
    if (node === range.startContainer && index === range.startOffset) start = value.length;
    if (node === range.endContainer && index === range.endOffset) end = value.length;
  }
  function visit(node) {
    if (node.nodeType === Node.TEXT_NODE) {
      if (node === range.startContainer) start = value.length + range.startOffset;
      if (node === range.endContainer) end = value.length + range.endOffset;
      value += node.data;
    } else if (node.classList.contains('route-image')) {
      const index = Number(node.dataset.index);
      if (!images[index] || seen.has(index)) return;
      seen.add(index);
      value += marker(index);
    } else if (node.nodeName === 'BR') {
      if (node.nextSibling) value += '\n';
    } else {
      let index = 0;
      for (const child of node.childNodes) {
        point(node, index++);
        visit(child);
      }
      point(node, index);
    }
  }
  visit(view);
  start ??= value.length;
  end ??= start;
  return { value, start, end, images, missing: images.filter((_, i) => !seen.has(i)) };
}

function place(view, start, end) {
  const range = document.createRange();
  function boundary(method, position) {
    let index = 0;
    for (const node of view.childNodes) {
      if (!position) return range[method](view, index);
      if (node.nodeType === Node.TEXT_NODE && position <= node.length) return range[method](node, position);
      position -= node.nodeType === Node.TEXT_NODE ? node.length : marker(Number(node.dataset.index)).length;
      index++;
    }
    range[method](view, index);
  }
  boundary('setStart', start);
  boundary('setEnd', end);
  const selection = window.getSelection();
  selection.removeAllRanges();
  selection.addRange(range);
}

export function imageComposer(input, view, { getImages, onImages, onRemove, onLimit }) {
  let displayed = '', composing = false;
  const undo = [], redo = [];
  const field = () => view.hidden ? input : view;
  function snapshot() {
    return { value: input.value, start: input.selectionStart, end: input.selectionEnd, images: getImages() };
  }
  function remember() {
    const draft = snapshot();
    if (undo.at(-1)?.value === draft.value && undo.at(-1).images === draft.images) return;
    undo.push(draft);
    redo.length = 0;
    if (undo.length > 40) undo.shift();
    // Keep at most two full sets of attachments in edit history. Text edits
    // share the same image objects and should not count them repeatedly.
    if (undo.at(-2)?.images !== draft.images) {
      const seen = new Set();
      let bytes = 0;
      for (let i = undo.length - 1; i >= 0; i--) {
        for (const image of undo[i].images) {
          if (!seen.has(image)) bytes += image.size;
          seen.add(image);
        }
        if (bytes > 20 * 1024 * 1024) { undo.splice(0, i + 1); break; }
      }
    }
  }
  function clearHistory() { undo.length = redo.length = 0; }

  function paint(focus = field() === document.activeElement) {
    const { value, start, end, images } = snapshot();
    displayed = value;
    view.hidden = !images.length;
    input.hidden = !view.hidden;
    const nodes = [];
    if (images.length) {
      let offset = 0;
      const used = new Set();
      for (const match of value.matchAll(imageMarker)) {
        const index = match[1] - 1;
        if (!images[index] || used.has(index)) continue;
        used.add(index);
        if (match.index > offset) nodes.push(value.slice(offset, match.index));
        nodes.push(thumbnail(images[index], index, remove));
        offset = match.index + match[0].length;
      }
      if (offset < value.length) nodes.push(value.slice(offset));
    }
    view.replaceChildren(...nodes);
    if (focus) {
      field().focus({ preventScroll: true });
      if (images.length) place(view, start, end);
    }
  }
  function commit(draft, redraw = true) {
    input.value = displayed = draft.value;
    input.setSelectionRange(draft.start, draft.end);
    onImages(draft.images);
    if (redraw) paint(true);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  }
  function remove(image) {
    if (input.readOnly || composing) return;
    remember();
    commit(withoutImages(snapshot(), [image]));
    onRemove();
  }
  function history(back) {
    const source = back ? undo : redo;
    if (!source.length || composing || input.readOnly) return false;
    const target = source.at(-1);
    if (target.images.some(image => !image.url)) return false;
    source.pop();
    (back ? redo : undo).push(snapshot());
    commit(target);
    return true;
  }
  function syncSelection() {
    if (view.hidden || composing || !view.contains(window.getSelection()?.anchorNode)) return;
    const { start, end, value } = read(view, getImages());
    if (value === input.value && (start !== input.selectionStart || end !== input.selectionEnd)) input.setSelectionRange(start, end);
  }
  document.addEventListener('selectionchange', syncSelection);
  for (const editor of [input, view]) {
    editor.addEventListener('keydown', event => {
      if (event.target !== editor || composing || event.isComposing || input.readOnly) return;
      if ((event.metaKey || event.ctrlKey) && !event.altKey && event.key.toLowerCase() === 'z') {
        if (history(!event.shiftKey)) event.preventDefault();
        return;
      }
      if (editor !== view || (event.key !== 'Backspace' && event.key !== 'Delete')) return;
      syncSelection();
      const { value, start, end, images } = snapshot();
      if (start !== end || event.metaKey || event.ctrlKey || event.altKey) return;
      for (const match of value.matchAll(imageMarker)) {
        const at = match.index + (event.key === 'Backspace' ? match[0].length : 0);
        const image = images[match[1] - 1];
        if (at === start && image) {
          event.preventDefault();
          remove(image);
          break;
        }
      }
    });
  }
  input.addEventListener('input', () => {
    if (input.value === displayed) return;
    clearHistory();
    if (!view.hidden) paint();
  });
  view.addEventListener('beforeinput', event => {
    if (composing || event.isComposing) return;
    if (event.inputType === 'historyUndo' || event.inputType === 'historyRedo') {
      event.preventDefault();
      history(event.inputType === 'historyUndo');
      return;
    }
    syncSelection();
    remember();
  });
  function edit() {
    const draft = read(view, getImages());
    const next = draft.missing.length ? withoutImages(draft, draft.missing) : draft;
    if (next.value.length > input.maxLength) {
      paint(true);
      onLimit();
      return;
    }
    commit(next, !!draft.missing.length);
  }
  view.addEventListener('input', () => { if (!composing) edit(); });
  view.addEventListener('compositionstart', () => { syncSelection(); remember(); composing = true; });
  view.addEventListener('compositionend', () => { composing = false; edit(); });
  view.addEventListener('dragstart', event => event.preventDefault());
  view.addEventListener('drop', event => event.preventDefault());

  return {
    field, clearHistory,
    reset() { clearHistory(); paint(); },
    ready(image) {
      const index = getImages().indexOf(image);
      // Replacing the chip itself moves a caret after it to the other side.
      const pending = view.querySelector('.route-image[data-index="' + index + '"] .route-image-loading');
      if (pending) pending.replaceWith(photo(image, index));
    },
    add(files, plain) {
      syncSelection();
      const result = insertImages(snapshot(), files, plain, input.maxLength);
      if (result.draft) {
        remember();
        commit(result.draft);
      }
      return result;
    },
  };
}
