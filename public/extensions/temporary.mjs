import { ui } from '../i18n.mjs';
import { icon } from '../controls.mjs';

export const apiVersion = 1;
const description = '不参与汇总、自动路由和分类。原生工具仍可能保留记录。';

// Only the creation switch is optional. Existing temporary sessions retain
// their identity and direct-only delivery even if the extension is disabled.
export function activate({ host, signal }) {
  const toggle = document.createElement('button');
  toggle.id = 'temporary-toggle';
  toggle.type = 'button';
  toggle.className = 'button subtle';
  toggle.append(icon('current'), ui(document.createElement('span'), '临时会话'));
  const hint = ui(document.createElement('p'), description);
  hint.id = 'temporary-hint';
  toggle.setAttribute('aria-describedby', hint.id);
  ui(toggle, description, 'title');
  document.getElementById('new-heading').after(toggle);
  document.getElementById('new-intro').append(hint);
  signal.addEventListener('abort', () => {
    toggle.remove();
    hint.remove();
    host.install(null);
  }, { once: true });
  toggle.addEventListener('click', () => host.toggle(), { signal });
  host.install((active, busy) => {
    const value = String(active);
    if (toggle.getAttribute('aria-pressed') !== value) {
      toggle.setAttribute('aria-pressed', value);
      hint.hidden = !active;
    }
    if (toggle.disabled !== busy) toggle.disabled = busy;
  });
}
