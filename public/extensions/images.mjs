import { ui, original } from '../i18n.mjs';
import { icon } from '../controls.mjs';

function button(label, className) {
  const el = document.createElement('button');
  el.type = 'button';
  ui(el, label, 'title');
  ui(el, label, 'aria-label');
  el.className = className;
  return el;
}

function preview(thumb, list, label = '待发送图片预览') {
  const images = [...list.querySelectorAll('img')];
  let index = images.indexOf(thumb);
  const dialog = document.createElement('dialog');
  dialog.className = 'image-viewer';
  ui(dialog, label, 'aria-label');
  dialog.autofocus = true;
  const stage = document.createElement('div');
  stage.tabIndex = -1;
  const photo = document.createElement('img');
  photo.draggable = false;
  stage.append(photo);
  const controls = document.createElement('footer');
  const status = document.createElement('span');
  status.setAttribute('role', 'status');
  const close = button('关闭预览', 'button subtle icon-button');
  close.textContent = '×';
  close.onclick = () => dialog.close();
  const zoom = button('查看原始大小', 'button subtle');
  function setZoom(expanded, x = 0.5, y = 0.5) {
    stage.classList.toggle('actual-size', expanded);
    zoom.setAttribute('aria-pressed', String(expanded));
    ui(zoom, expanded ? '适应' : '1:1');
    stage.scrollLeft = photo.offsetWidth * x - stage.clientWidth / 2;
    stage.scrollTop = photo.offsetHeight * y - stage.clientHeight / 2;
  }
  zoom.onclick = () => setZoom(!stage.classList.contains('actual-size'));
  photo.onclick = event => {
    if (!zoom.hidden) setZoom(!stage.classList.contains('actual-size'),
      event.offsetX / photo.offsetWidth, event.offsetY / photo.offsetHeight);
  };
  function show(offset) {
    index = (index + offset + images.length) % images.length;
    const image = images[index];
    ui(photo, original(image, 'alt'), 'alt');
    photo.src = image.src;
    ui(status, '图片 ' + (index + 1) + ' / ' + images.length);
    setZoom(false);
  }
  function updateFit() {
    zoom.hidden = photo.naturalWidth <= stage.clientWidth && photo.naturalHeight <= stage.clientHeight;
    if (zoom.hidden) setZoom(false);
    photo.classList.toggle('zoomable', !zoom.hidden);
  }
  const resize = new ResizeObserver(updateFit);
  resize.observe(stage);
  photo.onload = updateFit;
  photo.onerror = () => {
    zoom.hidden = true;
    ui(status, '图片不可用');
  };
  if (images.length > 1) {
    for (const step of [-1, 1]) {
      const arrow = button(step < 0 ? '上一张' : '下一张', 'button subtle icon-button');
      arrow.append(icon('down'));
      arrow.onclick = () => show(step);
      controls.append(arrow);
    }
    dialog.onkeydown = event => {
      if (event.altKey || event.ctrlKey || event.metaKey || !['ArrowLeft', 'ArrowRight'].includes(event.key)) return;
      event.preventDefault();
      show(event.key === 'ArrowLeft' ? -1 : 1);
    };
  }
  controls.append(status, zoom, close);
  dialog.append(stage, controls);
  dialog.onclick = event => {
    if (event.target === dialog || event.target === stage) dialog.close();
  };
  dialog.onclose = () => {
    resize.disconnect();
    dialog.remove();
  };
  document.body.append(dialog);
  dialog.showModal();
  show(0);
  return dialog;
}

// Strip only markers backed by attachments. Literal markers in ordinary
// messages (including explanations of this UI) are plain user text.
export function imageCaption(text, count) {
  if (!count) return text;
  return text.replace(/^\[图片 ×\d+\]\s*/u, '').replace(/［图片 ([1-9]\d*)］/gu,
    (marker, n) => Number(n) <= count ? '' : marker).trim();
}

export function messageGallery(session, tokens, local) {
  const gallery = document.createElement('div');
  gallery.className = 'chat-images';
  gallery.dataset.count = String((local || tokens).length);
  function missing() {
    if (gallery.querySelector('.image-unavailable')) return;
    const note = ui(document.createElement('span'), '图片不可用');
    note.className = 'image-unavailable';
    gallery.append(note);
  }
  for (const [index, item] of (local || tokens).entries()) {
    let src;
    if (local && /^data:image\/(?:png|jpeg|webp);base64,/.test(item)) src = item;
    else if (/^t[0-9a-z]+$/.test(session?.id) && /^[0-9a-f]{64}$/.test(item)) {
      src = '/api/sessions/' + session.id + '/chat/images/' + item;
    }
    if (!src) { missing(); continue; }
    const img = document.createElement('img');
    img.loading = 'lazy';
    img.decoding = 'async';
    ui(img, '图片 ' + (index + 1), 'alt');
    const thumb = button('预览图片 ' + (index + 1), 'chat-image');
    thumb.setAttribute('aria-haspopup', 'dialog');
    thumb.onclick = () => preview(img, gallery, '查看图片');
    img.onerror = () => { thumb.remove(); missing(); };
    thumb.append(img);
    gallery.append(thumb);
    img.src = src;
  }
  return gallery;
}

export function previewLocalImage(src, alt = '图片预览') {
  const holder = document.createElement('div');
  const thumb = document.createElement('img');
  thumb.src = src;
  ui(thumb, alt || '图片预览', 'alt');
  holder.append(thumb);
  const dialog = preview(thumb, holder, '查看图片');
  const footer = dialog.querySelector('footer');
  if (footer) {
    const open = document.createElement('a');
    open.className = 'button subtle';
    open.href = src;
    open.target = '_blank';
    open.rel = 'noreferrer noopener';
    ui(open, '打开原图 ↗');
    const closeBtn = footer.lastElementChild;
    if (closeBtn) closeBtn.before(open);
    else footer.append(open);
  }
  return dialog;
}

export function activate({ signal, imageInput }) {
  const form = document.getElementById('route-form');
  const list = document.getElementById('route-images');
  const style = document.createElement('link');
  style.rel = 'stylesheet';
  style.href = '/extensions/images.css';
  document.head.append(style);

  function clear() { form.classList.remove('image-drop'); }
  function drag(event) {
    const data = event.dataTransfer;
    if (!data?.types.includes('Files')) return;
    // Dropping a file elsewhere must not navigate away from the workspace.
    event.preventDefault();
    const here = form.contains(event.target) && imageInput.available() && form.getClientRects().length &&
      !document.querySelector('dialog[open]');
    if (event.type === 'drop') {
      clear();
      if (here && data.files.length) imageInput.add(Array.from(data.files));
      return;
    }
    const accepts = here && [...data.items].some(item => item.kind === 'file' &&
      (!item.type || item.type.startsWith('image/')));
    form.classList.toggle('image-drop', Boolean(accepts));
    data.dropEffect = accepts ? 'copy' : 'none';
  }
  for (const name of ['dragenter', 'dragover', 'drop']) document.addEventListener(name, drag, { signal });
  form.addEventListener('dragleave', event => {
    if (!form.contains(event.relatedTarget)) clear();
  }, { signal });
  window.addEventListener('blur', clear, { signal });
  window.addEventListener('dragend', clear, { signal });

  let dialog;
  function decorate() {
    if (list.hidden) dialog?.close();
    for (const img of list.querySelectorAll('img')) {
      if (img.nextElementSibling?.classList.contains('image-preview')) continue;
      const trigger = button('预览' + original(img, 'alt'), 'image-preview');
      trigger.setAttribute('aria-haspopup', 'dialog');
      trigger.onclick = () => { dialog = preview(img, list); };
      img.after(trigger);
    }
  }
  const changes = new MutationObserver(decorate);
  changes.observe(list, { childList: true, subtree: true });
  decorate();
  signal.addEventListener('abort', () => {
    changes.disconnect();
    clear();
    dialog?.close();
    for (const trigger of list.querySelectorAll('.image-preview')) trigger.remove();
    style.remove();
  }, { once: true });
}
