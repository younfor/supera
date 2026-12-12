// Only visual copies of the submitted line and the destination label travel.
// The editor, the live terminal and the conversation DOM never change owners.
export const apiVersion = 1;

export function flightPath(input, row, panel) {
  if (!input?.width || !row?.width || !panel?.width || !panel.height || !row.height) return;
  if (row.left < 0 || row.right > panel.left + 1 || row.bottom <= 0) return;
  const origin = [input.left + Math.min(120, input.width / 3), input.top + Math.min(16, input.height / 2)];
  const target = [row.left + row.width / 2, row.top + row.height / 2];
  const center = [panel.left + panel.width / 2, panel.top + panel.height / 2];
  return { origin, target, center };
}

const at = ([x, y], scale) => 'translate3d(' + x + 'px,' + y + 'px,0) translate(-50%,-50%) scale(' + scale + ')';
const arc = ([x, y], [u, v]) => [(x + u) / 2, (y + v) / 2 - Math.min(52, Math.abs(x - u) * .12, Math.min(y, v) / 3)];

export function activate({ signal, register }) {
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  let current;
  function cancel() {
    const run = current;
    current = null;
    if (!run) return;
    run.layer.remove();
    for (const animation of run.animations) animation.cancel();
  }
  signal.addEventListener('abort', cancel, { once: true });
  reduced.addEventListener('change', cancel, { signal });
  window.addEventListener('resize', cancel, { signal });
  document.addEventListener('visibilitychange', cancel, { signal });

  function play({ input, row, list, panel, text, title }) {
    cancel();
    if (document.hidden || reduced.matches || !row || !panel.animate || !text?.trim()) return false;
    const box = row.getBoundingClientRect();
    const bounds = list.getBoundingClientRect();
    if (box.bottom > bounds.bottom + 1 || box.top < bounds.top - 1) return false;
    const path = flightPath(input.getBoundingClientRect(), box, panel.getBoundingClientRect());
    if (!path) return false;
    const { origin, target, center } = path;
    const layer = document.createElement('div');
    layer.className = 'route-flight';
    layer.setAttribute('aria-hidden', 'true');
    layer.inert = true;
    const run = current = { layer, animations: [] };
    const add = (name, value) => {
      const tag = document.createElement('span');
      tag.className = name;
      tag.textContent = value.slice(0, 96).replace(/\s+/gu, ' ');
      tag.style.maxWidth = Math.min(232, box.width) + 'px';
      layer.append(tag);
      return tag;
    };
    const message = add('flight-message', text);
    const session = add('flight-session', title);
    document.body.append(layer);
    function animate(element, frames, duration, delay = 0, easing = 'linear') {
      const animation = element.animate(frames, { duration, delay, easing, fill: 'backwards' });
      run.animations.push(animation);
      return animation;
    }
    // Each moving label fades out before its own animation ends. Only the
    // live destination remains. No screenshots, per-frame layout or timers.
    animate(message, [
      { transform: at(origin, 1), opacity: .78 },
      { transform: at(arc(origin, target), .94), opacity: 1, offset: .47 },
      { transform: at(target, .78), opacity: .94, offset: .88 },
      { transform: at(target, .66), opacity: 0 },
    ], 255, 0, 'cubic-bezier(.33,.08,.27,1)');
    animate(row, [{ opacity: 1 }, { opacity: .52 }, { opacity: 1 }], 200, 154);
    animate(session, [
      { transform: at(target, .86), opacity: 0 },
      { transform: at(target, 1), opacity: 1, offset: .13 },
      { transform: at(arc(target, center), 1.04), opacity: 1, offset: .46 },
      { transform: at(center, 1.09), opacity: 1, offset: .8 },
      { transform: at(center, 1.22), opacity: 0 },
    ], 290, 198, 'cubic-bezier(.32,.02,.28,1)');
    const end = animate(panel, [
      { opacity: .06, transform: 'translate3d(-4%,0,0) scale(.86)' },
      { opacity: 1, transform: 'translate3d(0,0,0) scale(1)' },
    ], 215, 362, 'cubic-bezier(.2,.74,.24,1)');
    const finish = () => { if (current === run) cancel(); };
    end.finished.then(finish, finish);
    return true;
  }
  register({ play, cancel });
}
