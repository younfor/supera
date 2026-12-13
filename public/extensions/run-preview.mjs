import { icon } from '../controls.mjs';
import { ui } from '../i18n.mjs';
import { localPage, visiblePreview, watchTerminal } from './dev-address.mjs';

export const apiVersion = 1;

export function activate({ host, signal, register }) {
  if (signal.aborted || !localPage()) return;
  const css = document.createElement('link');
  css.rel = 'stylesheet';
  css.href = '/extensions/run-preview.css';
  document.head.append(css);
  let link;
  const { current, update } = watchTerminal(host, signal, render);

  function clearLink() {
    if (!link) return;
    link.removeAttribute('href');
    link.remove();
    link = null;
  }

  function render(terminal, addresses) {
    const address = addresses.at(-1);
    if (!address) return clearLink();
    if (link?.href === address) return;
    clearLink();
    const source = terminal;
    const anchor = document.createElement('a');
    anchor.className = 'run-preview';
    anchor.dataset.superaPreview = '';
    anchor.target = '_blank';
    anchor.rel = 'noopener noreferrer';
    anchor.href = address;
    anchor.title = address;
    ui(anchor, '打开本机预览 ' + address, 'aria-label', 'Open local preview ' + address);
    anchor.append(ui(document.createElement('span'), '预览', '', 'Preview'), ':' + anchor.port, icon('open'));
    function verify(event) {
      if (!event.isTrusted || link !== anchor || anchor.href !== address || current() !== source ||
          visiblePreview(source, location.port) !== address) {
        event.preventDefault();
        event.stopPropagation();
      }
    }
    anchor.addEventListener('click', verify);
    anchor.addEventListener('auxclick', verify);
    // Use an existing toolbar slot so the detected line never changes the
    // size of the underlying PTY, including in the narrower summary pane.
    const detail = source.element.closest('#hub-terminal');
    document.getElementById(detail ? 'hub-side-close' : 'terminal-find').before(anchor);
    link = anchor;
  }

  signal.addEventListener('abort', () => {
    css.remove();
    document.dispatchEvent(new Event('supera:preview-off'));
  }, { once: true });
  register({ update });
  update();
}
