import { ui } from '../i18n.mjs';

export const apiVersion = 1;

function bytes(n) {
  let unit = 0;
  while (n >= 1024 && unit < 4) { n /= 1024; unit++; }
  return Number(n.toFixed(n < 10 ? 2 : 1)) + ' ' + ['B', 'KiB', 'MiB', 'GiB', 'TiB'][unit];
}

export function resourceValues({ system, service }) {
  const { logicalCores, loadAverage, totalBytes, freeBytes } = system;
  const { rssBytes, heapUsedBytes, uptimeSeconds } = service;
  if (![totalBytes, freeBytes, rssBytes, heapUsedBytes, uptimeSeconds].every(n => Number.isSafeInteger(n) && n >= 0) ||
      !totalBytes || freeBytes > totalBytes || (logicalCores !== null && (!Number.isSafeInteger(logicalCores) || logicalCores <= 0)) ||
      (loadAverage !== null && (!Array.isArray(loadAverage) || loadAverage.length !== 3 ||
        !loadAverage.every(n => Number.isFinite(n) && n >= 0)))) throw new Error('Invalid resource sample');
  const minutes = Math.floor(uptimeSeconds / 60);
  const hours = Math.floor(minutes / 60);
  const uptime = hours >= 24 ? Math.floor(hours / 24) + 'd ' + hours % 24 + 'h'
    : hours ? hours + 'h ' + minutes % 60 + 'm'
      : minutes ? minutes + 'm ' + uptimeSeconds % 60 + 's' : uptimeSeconds + 's';
  return {
    cores: logicalCores, load: loadAverage?.map(n => n.toFixed(2)) ?? null,
    total: bytes(totalBytes), free: bytes(freeBytes), rss: bytes(rssBytes), heap: bytes(heapUsedBytes), uptime,
  };
}

function node(tag, cls = '', zh, en) {
  const el = document.createElement(tag);
  el.className = cls;
  if (tag === 'button') el.type = 'button';
  return zh ? ui(el, zh, '', en) : el;
}

function group(zh, en, items) {
  const section = node('section');
  const list = node('dl');
  for (const [key, label, translation, value] of items) {
    const cell = node('div');
    const data = node('dd', 'resources-' + key);
    if (value === null) ui(data, '未提供', '', 'Unavailable');
    else if (key === 'uptime') ui(data, value.replace('d', ' 天').replace('h', ' 时').replace('m', ' 分').replace('s', ' 秒'), '', value);
    else data.textContent = value;
    cell.append(node('dt', '', label, translation), data);
    list.append(cell);
  }
  section.append(node('h3', '', zh, en), list);
  return section;
}

function display(values) {
  const system = group('本机系统', 'System', [
    ['cores', '逻辑核心', 'Logical cores', values.cores],
    ['total', '内存总量', 'Total memory', values.total],
    ['free', '空闲内存', 'Free memory', values.free],
  ]);
  const load = group('平均负载', 'Load average', values.load ? [1, 5, 15].map((n, i) =>
    ['load', n + ' 分钟', n + ' min', values.load[i]]) : []);
  if (!values.load) load.querySelector('dl').replaceWith(
    node('p', 'resources-note', '此系统未提供平均负载。', 'Load averages are unavailable on this system.'));
  const service = group('SuperA 工作区服务', 'SuperA workspace service', [
    ['rss', '常驻内存', 'Resident RAM', values.rss],
    ['heap', '已用 JS 堆', 'JS heap used', values.heap],
    ['uptime', '运行时间', 'Uptime', values.uptime],
  ]);
  service.append(node('p', 'resources-note', '仅统计工作区服务进程，不含终端工具和模型进程。',
    'Service process only. CLI and model processes are excluded.'));
  return [system, load, service];
}

export function activate({ signal, list }) {
  if (signal.aborted || !['127.0.0.1', 'localhost'].includes(location.hostname) ||
      document.querySelector('script[src="/_phone.mjs"],script[data-supera-ssh]')) return;
  const css = node('link');
  css.rel = 'stylesheet';
  css.href = '/extensions/resources.css';
  document.head.append(css);
  const option = node('button', 'choice-row');
  option.id = 'show-resources';
  option.role = 'menuitem';
  option.setAttribute('aria-haspopup', 'dialog');
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  const pulse = document.createElementNS(svg.namespaceURI, 'path');
  pulse.setAttribute('d', 'M2 12h5l3-8 4 16 3-8h5');
  svg.append(pulse);
  option.append(svg, node('span', '', '机器资源概览', 'System resources'));
  document.getElementById('rail-choices').append(option);

  const dialog = node('dialog', 'session-dialog resources-dialog');
  const header = node('header');
  const title = node('h2', '', '机器资源概览', 'System resources');
  title.id = 'resources-heading';
  title.tabIndex = -1;
  title.autofocus = true;
  dialog.setAttribute('aria-labelledby', title.id);
  const refresh = node('button', 'resources-refresh', '刷新', 'Refresh');
  const close = node('button', 'resources-close', '×');
  ui(close, '关闭', 'aria-label', 'Close');
  header.append(title, refresh, close);
  const status = node('p', 'resources-status');
  status.setAttribute('role', 'status');
  const body = node('div', 'resources-body');
  dialog.append(header, status, body);
  document.body.append(dialog);
  let pending;
  function clear() {
    pending?.abort();
    pending = null;
    body.replaceChildren();
    ui(status, '');
    refresh.disabled = false;
  }

  async function load() {
    if (signal.aborted || pending || !dialog.open) return;
    const attempt = pending = new AbortController();
    refresh.disabled = true;
    ui(status, '正在读取…', '', 'Reading…');
    try {
      const sample = await list(attempt.signal);
      if (attempt !== pending || !dialog.open) return;
      body.replaceChildren(...display(resourceValues(sample)));
      const time = new Date().toTimeString().slice(0, 8);
      ui(status, time + ' 更新 · 手动刷新', '', 'Updated ' + time + ' · Manual refresh');
    } catch {
      if (attempt !== pending || !dialog.open) return;
      body.replaceChildren();
      ui(status, '暂时无法读取本机数据，请刷新重试。', '', 'Couldn’t read local resources. Refresh to retry.');
    } finally {
      if (attempt === pending) { refresh.disabled = false; pending = null; }
    }
  }
  option.onclick = event => {
    if (!event.isTrusted || dialog.open || signal.aborted) return;
    clear();
    dialog.showModal();
    void load();
  };
  refresh.onclick = event => { if (event.isTrusted) void load(); };
  close.onclick = () => dialog.close();
  dialog.onclose = () => {
    if (dialog.open) return;
    clear();
    if (!signal.aborted) document.getElementById('rail-view')?.focus({ preventScroll: true });
  };
  window.addEventListener('pagehide', () => { clear(); dialog.close(); }, { signal });
  signal.addEventListener('abort', () => {
    clear();
    dialog.close();
    for (const el of [dialog, option, css]) el.remove();
  }, { once: true });
}
