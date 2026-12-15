// Visual only. A preview is never a chat record or an instruction to dispatch.
export const apiVersion = 1;

const lift = 185;
const ease = 'cubic-bezier(.19,.74,.23,1)';
const at = ([x, y], scale = 1) => 'translate3d(' + x + 'px,' + y + 'px,0) translate(-50%,-50%) scale(' + scale + ')';
const middle = box => [box.left + box.width / 2, box.top + box.height / 2];
const arc = ([x, y], [u, v]) => [(x + u) / 2, (y + v) / 2 - Math.min(62, Math.abs(x - u) * .14, Math.min(y, v) / 3)];

export function flightPath(input, row, panel) {
  if (!input?.width || !row?.width || !panel?.width || !panel.height || !row.height) return;
  if (row.left < 0 || row.right > panel.left + 1 || row.bottom <= 0) return;
  const origin = [input.left + Math.min(120, input.width / 3), input.top + Math.min(16, input.height / 2)];
  return { origin, target: middle(row), center: middle(panel) };
}

function decoration(parent, name, value = '') {
  const el = document.createElement('span');
  el.className = name;
  if (value) el.textContent = value.slice(0, 256).replace(/\s+/gu, ' ');
  parent.append(el);
  return el;
}

export function activate({ signal, register }) {
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  let current;
  function cancel() {
    const run = current;
    current = null;
    if (!run) return;
    clearTimeout(run.timer);
    run.slot?.remove();
    run.layer.remove();
    for (const animation of run.animations) animation.cancel();
  }
  signal.addEventListener('abort', cancel, { once: true });
  reduced.addEventListener('change', cancel, { signal });
  window.addEventListener('resize', cancel, { signal });
  document.addEventListener('visibilitychange', cancel, { signal });

  function start() {
    const layer = document.createElement('div');
    layer.className = 'route-flight';
    layer.setAttribute('aria-hidden', 'true');
    layer.inert = true;
    const animations = [];
    function animate(el, frames, duration, delay = 0, easing = 'linear', fill = 'backwards') {
      const animation = el.animate(frames, { duration, delay, easing, fill });
      animations.push(animation);
      return animation;
    }
    current = { layer, animations, animate };
    document.body.append(layer);
    return current;
  }

  function begin({ input, text, panel, scroll }) {
    cancel();
    if (document.hidden || reduced.matches || !text?.trim() || !panel?.animate) return;
    const from = input.getBoundingClientRect(), pane = panel.getBoundingClientRect();
    if (!from.width || !pane.width || pane.height < 90) return;
    const run = start();
    const msg = run.message = decoration(run.layer, 'flight-message', text);
    msg.style.maxWidth = Math.min(540, from.width * .82) + 'px';
    const size = msg.getBoundingClientRect();
    const origin = [from.left + size.width / 2 - 12, from.top + Math.min(14, from.height / 2)];
    // Reserve a visual slot below the transcript, never inside the live log.
    // Leave the reading position alone when viewing earlier messages.
    let x = from.left + from.width, y = pane.bottom - size.height / 2 - 32;
    if (scroll) {
      const slot = run.slot = decoration(scroll, 'flight-slot');
      slot.setAttribute('aria-hidden', 'true');
      slot.style.height = size.height + 23 + 'px';
      scroll.scrollTop = scroll.scrollHeight;
      const box = slot.getBoundingClientRect();
      x = box.right;
      y = box.top + size.height / 2;
    }
    const rest = run.rest = [x - size.width / 2, y - 6];
    run.text = text.trim();
    run.layer.dataset.phase = 'matching';
    msg.style.transform = at(rest);
    run.lift = run.animate(msg, [
      { transform: at(origin, .96), opacity: .8 }, { transform: at(rest), opacity: 1 },
    ], lift, 0, ease);
    // Once in place the preview follows output, reflow and the slow-route bar.
    run.lift.finished.then(() => {
      if (current !== run || !run.slot) return;
      run.slot.append(msg);
      msg.style.transform = '';
    }, () => {});
    return true;
  }

  function settle() {
    const run = current;
    if (!run?.message) return;
    run.layer.dataset.phase = 'landing';
    run.message.classList.add('landing');
    run.animate(run.message, [{ translate: '0 0' }, { translate: '0 6px' }],
      100, Math.max(0, lift - run.lift.currentTime), ease, 'both');
  }

  // A native prompt may be painted before the HTTP receipt. Replace the
  // preview in that same paint, including when a local match was immediate.
  function echo(text, body) {
    const run = current;
    if (!run?.message || run.layer.dataset.phase !== 'landing' || text.trim() !== run.text) return;
    const before = run.message.getBoundingClientRect();
    cancel();
    const after = body.getBoundingClientRect();
    if (!after.width) return;
    const dx = before.right - after.right, dy = before.top - after.top;
    body.parentElement.classList.remove('turn-enter');
    if (Math.abs(dx) + Math.abs(dy) > 3) {
      body.animate([{ transform: 'translate(' + dx + 'px,' + dy + 'px)' }, { transform: 'none' }], { duration: 150, easing: ease });
    }
  }

  function finish(sent) {
    const run = current;
    if (!run?.message) return;
    if (!sent || run.layer.dataset.phase !== 'landing') return cancel();
    // Terminal-only sessions and queued prompts may have no chat echo.
    run.timer = setTimeout(() => { if (current === run) cancel(); }, run.slot ? 2400 : 320);
  }

  // Navigation tears down the old view. Take just the coordinates so the
  // outbound leg can continue from the moving bubble across that boundary.
  function departure() {
    const run = current;
    if (!run?.message) return;
    const box = run.message.getBoundingClientRect();
    return { origin: middle(box), width: box.width, rest: run.rest, remaining: Math.max(0, lift - run.lift.currentTime) };
  }

  function play({ input, row, list, panel, text, title, departure, color }) {
    cancel();
    if (document.hidden || reduced.matches || !panel.animate || !text?.trim()) return false;
    const pane = panel.getBoundingClientRect(), bounds = list.getBoundingClientRect();
    const box = row?.getBoundingClientRect();
    const path = flightPath(input.getBoundingClientRect(), box, pane);
    const visible = path && box.bottom <= bounds.bottom + 1 && box.top >= bounds.top - 1;
    if (!visible && (!departure || !pane.width || !pane.height)) return false;
    const center = middle(pane);
    // A collapsed sidebar stays collapsed. Surface only the destination label.
    const width = visible ? box.width : Math.min(188, pane.width - 24);
    const target = visible ? path.target : [pane.left + 12 + width / 2, pane.top + pane.height * .28];
    const run = start(), { layer, animate } = run;
    layer.dataset.phase = 'switch';
    if (color) layer.style.setProperty('--flight-color', color);
    const delay = departure?.remaining || 0;
    const cover = decoration(layer, 'flight-cover');
    const diameter = Math.ceil(Math.hypot(pane.width, pane.height) * 1.14);
    Object.assign(cover.style, {
      left: pane.left + 'px', top: pane.top + 'px', width: pane.width + 'px', height: pane.height + 'px',
    });
    animate(cover, [
      { maskSize: '0px 0px, 100% 100%', opacity: .78 },
      { maskSize: diameter + 'px ' + diameter + 'px, 100% 100%', opacity: 0 },
    ], 340, delay + 550, ease);
    const message = decoration(layer, 'flight-message', text);
    message.style.maxWidth = (departure?.width || Math.min(width, 232)) + 'px';
    const session = decoration(layer, 'flight-session', title);
    session.style.width = width + 'px';
    const origin = departure ? (delay ? departure.rest : departure.origin) : path.origin;
    if (delay) animate(message, [{ transform: at(departure.origin), opacity: 1 }, { transform: at(origin), opacity: 1 }], delay, 0, ease);
    const travel = [
      { transform: at(origin), opacity: 1 },
      { transform: at(arc(origin, target), .76), opacity: 1, offset: .48 },
      { transform: at(target, .12), opacity: 0 },
    ];
    animate(message, travel, 300, delay, 'ease-in-out', 'none');
    for (let i = 0; i < 5; i++) {
      const spark = decoration(layer, 'flight-spark');
      animate(spark, [
        { transform: at(origin), opacity: 0 },
        { transform: at(arc(origin, target), 1 - i * .14), opacity: .95 - i * .16, offset: .48 },
        { transform: at(target, .7), opacity: 0 },
      ], 300, delay + i * 10, 'ease-in-out');
    }
    if (visible) animate(row, [{ opacity: 1 }, { opacity: .5 }, { opacity: 1 }], 230, delay + 205);
    animate(session, [
      { transform: at(target, .9), opacity: 0 },
      { transform: at(target), opacity: 1, offset: .14 },
      { transform: at(target), opacity: 1, offset: .26 },
      { transform: at(arc(target, center), 1.05), opacity: 1, offset: .56 },
      { transform: at(center, .94), opacity: 1, offset: .84 },
      { transform: at(center, 1.23), opacity: 0 },
    ], 425, delay + 233, 'ease-in-out');
    for (let i = 0; i < 12; i++) {
      const ray = decoration(layer, 'flight-ray');
      const angle = i * Math.PI / 6;
      const distance = Math.min(pane.width, pane.height, 360) * (i % 2 ? .34 : .44);
      const end = [center[0] + Math.cos(angle) * distance, center[1] + Math.sin(angle) * distance];
      animate(ray, [
        { transform: at(center) + ' rotate(' + angle + 'rad)', opacity: .95 },
        { transform: at(end, .28) + ' rotate(' + angle + 'rad)', opacity: 0 },
      ], 330, delay + 550, ease, 'none');
    }
    const ring = decoration(layer, 'flight-ring');
    const end = animate(ring, [{ transform: at(center, .08), opacity: .92 }, { transform: at(center), opacity: 0 }],
      360, delay + 540, ease, 'none');

    const cleanup = () => { if (current === run) cancel(); };
    end.finished.then(cleanup, cleanup);
    return true;
  }
  register({ begin, settle, echo, departure, play, finish, cancel });
}
