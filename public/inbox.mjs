import { choiceControl } from './controls.mjs';

// Use native turn IDs, never a text comparison, to reconcile pending sends
// against the history reported asynchronously by several Codex processes.
export function inboxRows(sessions, snapshots, receipts, pending) {
  const rows = new Map();
  for (const session of sessions) {
    if (session.archived || session.state === 'finished') continue;
    for (const turn of snapshots.get(session.id)?.timeline || []) {
      const key = session.id + '/' + turn.id;
      rows.set(key, { key, session, ...turn, startedAt: turn.startedAt ?? session.updatedAt ?? 0 });
    }
    for (const receipt of receipts.values()) {
      if (receipt.session.id !== session.id) continue;
      const row = rows.get(receipt.key);
      if (row) {
        row.reason = receipt.reason;
        row.startedAt = receipt.startedAt;
        if (!row.messages.some(m => m.role === 'user')) row.messages = [...receipt.messages, ...row.messages];
      } else if (!receipt.seen) rows.set(receipt.key, { ...receipt, session });
    }
  }
  const result = [...rows.values()].sort((a, b) => a.startedAt - b.startedAt || a.key.localeCompare(b.key));
  if (pending && !rows.has(pending.key)) result.push(pending);
  return result.slice(-80);
}

export function categoryColor(label = '') {
  const colors = ['#77b6ff', '#72d5b3', '#b99afa', '#ffb675', '#f394af', '#79d2ec'];
  let hash = 0;
  for (const ch of label) hash = (hash * 31 + ch.codePointAt(0)) >>> 0;
  return colors[hash % colors.length];
}

const formatTime = new Intl.DateTimeFormat('zh-CN', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
const statusNames = { inProgress: '正在回复', interrupted: '已中断', failed: '执行失败', declined: '未批准', native: '已送到终端' };
const fileNames = { add: '新增', update: '修改', delete: '删除' };
const category = session => session?.category || '未分类';
const byId = id => document.getElementById(id);
function action(label, className, onClick) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = className;
  button.textContent = label;
  button.addEventListener('click', onClick);
  return button;
}

export function createInbox({ request, element, chatMessageBody, messageActions, durationLabel, stepList, open, home, renderDraft, renderRouter, setModal }) {
  const root = document.querySelector('.workspace');
  const scroll = byId('hub-scroll');
  const log = byId('hub-log');
  const side = byId('hub-side');
  const toggle = byId('hub-panel-toggle');
  const wide = matchMedia('(min-width: 1025px)');
  const selector = byId('hub-provider');
  const replyChip = byId('hub-reply');
  const composer = byId('route-draft');
  let replyTo;
  function reply(session) {
    replyTo = session?.id;
    replyChip.hidden = !session;
    if (session) {
      replyChip.querySelector('span').textContent = '仅本条追问 · ' + session.title;
      replyChip.style.setProperty('--task-hue', categoryColor(category(session)));
    }
  }
  replyChip.querySelector('button').addEventListener('click', () => {
    reply();
    composer.focus({ preventScroll: true });
  });
  composer.addEventListener('keydown', event => {
    if (event.key === 'Escape' && replyTo && !event.isComposing) {
      event.preventDefault();
      reply();
    }
  });
  const receipts = new Map();
  const snapshots = new Map();
  const streams = new Map();
  const views = new Map();
  const queue = new Set();
  const inflight = new Map();
  let sessions = [];
  let active = false;
  let combined = false;
  let panel = wide.matches;
  let pending = null;
  let last = '';
  let router = {};
  let panelSignature = '';
  let sequence = 0;
  let timer;
  let frame;
  let previousTop = null;

  function panelState(visible) {
    panel = visible;
    const show = active && visible;
    side.hidden = !show;
    byId('hub-shade').hidden = !show || wide.matches;
    toggle.setAttribute('aria-expanded', String(show));
    root.dataset.panel = String(show && wide.matches);
    const modal = show && !wide.matches;
    root.querySelector('main').inert = modal;
    setModal(modal);
    if (modal) byId('hub-side-close').focus({ preventScroll: true });
  }

  function closePanel() {
    panelState(false);
    toggle.focus({ preventScroll: true });
  }
  wide.addEventListener('change', () => panelState(wide.matches));
  toggle.addEventListener('click', () => panelState(!panel));
  byId('hub-side-close').addEventListener('click', closePanel);
  byId('hub-shade').addEventListener('click', closePanel);
  side.addEventListener('keydown', event => { if (event.key === 'Escape') closePanel(); });
  byId('hub-home').addEventListener('click', home);
  byId('hub-return').addEventListener('click', home);
  for (const button of document.querySelectorAll('.hub-examples button')) button.addEventListener('click', () => {
    const input = byId('route-draft');
    input.setRangeText(button.textContent, input.selectionStart, input.selectionEnd, 'end');
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.focus({ preventScroll: true });
  });

  const follow = () => scroll.scrollHeight - scroll.clientHeight - scroll.scrollTop < 56;
  const motion = () => matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth';
  function syncJump() { byId('hub-jump').hidden = follow(); }
  scroll.addEventListener('scroll', syncJump, { passive: true });
  new ResizeObserver(syncJump).observe(scroll);
  byId('hub-jump').addEventListener('click', () => scroll.scrollTo({ top: scroll.scrollHeight, behavior: motion() }));
  function jump(key) {
    if (!wide.matches) closePanel();
    const row = views.get(key)?.node;
    row?.scrollIntoView({ block: 'center', behavior: motion() });
    if (row && motion() === 'smooth') row.animate([{ opacity: .55 }, { opacity: 1 }], { duration: 460 });
  }

  function stamp(session) {
    const tag = element('span', 'hub-tag', category(session));
    tag.style.setProperty('--task-hue', categoryColor(category(session)));
    return tag;
  }

  function turnNode(row) {
    const { session, messages, status, reason } = row;
    const node = element('article', 'hub-turn');
    node.dataset.key = row.key;
    for (const message of messages.filter(item => item.role === 'user')) {
      const bubble = element('div', 'chat-message user');
      bubble.append(chatMessageBody(message.text, true));
      node.append(bubble);
    }
    if (session) {
      const meta = element('div', 'hub-meta');
      const title = session.id ? action(session.title, 'hub-target', () => open(session.id))
        : element('span', 'hub-target', session.title);
      title.title = '打开独立会话 · ' + session.title;
      meta.append(stamp(session), title);
      if (reason) {
        const tip = element('details', 'hub-why');
        const summary = element('summary', '', '归线依据');
        summary.title = reason;
        tip.append(summary, element('p', '', reason));
        meta.append(tip);
      }
      if (row.startedAt) meta.append(element('time', '', formatTime.format(row.startedAt)));
      node.append(meta);
    }
    const answers = messages.filter(item => item.role === 'assistant');
    for (const message of answers) {
      const body = chatMessageBody(message.text, false);
      body.dataset.source = message.text;
      body.classList.add('hub-answer');
      node.append(body);
    }
    if (row.approval) {
      node.append(action('等待确认 · 查看终端 ↗', 'hub-approval', () => open(session.id, true)));
    } else if (row.note || statusNames[status]) {
      const state = element('div', 'hub-progress', row.note || statusNames[status]);
      if (row.note || status === 'inProgress') state.classList.add('loading');
      node.append(state);
    }
    if (answers.length) {
      const actions = messageActions({ dataset: { source: answers.map(m => m.text).join('\n\n') } });
      const duration = durationLabel(row.durationMs);
      if (duration) actions.prepend(element('span', '', duration));
      const ask = action('追问', 'hub-ask', () => {
        reply(session);
        composer.focus({ preventScroll: true });
      });
      ask.title = '只将下一条消息发到「' + session.title + '」';
      actions.append(ask);
      node.append(actions);
    }
    return node;
  }

  function sideContent(rows) {
    const notices = sessions.filter(s => ['blocked', 'waiting', 'failed'].includes(s.state) ||
      ['approval', 'starting', 'unavailable'].includes(snapshots.get(s.id)?.status));
    const recent = [...rows].reverse().filter(row => row.session);
    const signature = JSON.stringify([recent.map(row => [row.key, row.status, row.session.title, row.session.category,
      row.messages[0]?.text?.slice(0, 120), row.messages.at(-1)?.text?.slice(0, 120), row.files]), notices.map(s => [s.id, s.title])]);
    if (signature === panelSignature) return;
    panelSignature = signature;
    const alerts = byId('hub-alerts');
    alerts.hidden = !notices.length;
    alerts.querySelector('div').replaceChildren(...notices.map(s => action(s.title + ' ↗', 'hub-notice', () => open(s.id, true))));
    const trail = recent.slice(0, 6).map((row, index) => {
      const item = action('', 'hub-route-item', () => jump(row.key));
      const tag = stamp(row.session);
      item.style.setProperty('--task-hue', categoryColor(category(row.session)));
      const continued = recent.slice(index + 1).some(older => older.session.id === row.session.id);
      const prompt = row.messages.find(m => m.role === 'user')?.text;
      const line = element('span', 'hub-route-label');
      line.append(tag);
      if (continued) line.append(element('span', 'hub-returning', '追问'));
      item.append(line, element('time', '', row.startedAt ? formatTime.format(row.startedAt) : ''),
        element('span', 'hub-route-title', continued && prompt ? prompt.slice(0, 120) : row.session.title));
      item.title = row.reason || row.session.title;
      return item;
    });
    byId('hub-routes').replaceChildren(...(trail.length ? trail : [element('p', 'hub-muted', '发送后，这里会显示消息归到了哪个任务。')]));
    const outputs = [];
    const done = new Set();
    for (const row of recent) {
      if (outputs.length >= 6) break;
      for (const file of row.files || []) {
        if (outputs.length >= 6 || done.has(row.session.id + '/' + file.name)) continue;
        done.add(row.session.id + '/' + file.name);
        const item = action('', 'hub-output', () => jump(row.key));
        item.append(element('strong', '', file.name), element('span', '', fileNames[file.kind] + ' · ' + row.session.title));
        outputs.push(item);
      }
      const answer = row.messages.findLast(m => m.role === 'assistant');
      if (row.status !== 'completed' || !answer || done.has(row.session.id) || outputs.length >= 6) continue;
      done.add(row.session.id);
      const item = action('', 'hub-output', () => jump(row.key));
      item.append(element('strong', '', row.session.title), element('span', '', answer.text.slice(0, 120)));
      outputs.push(item);
    }
    byId('hub-outputs').replaceChildren(...(outputs.length ? outputs : [element('p', 'hub-muted', '完成后，回复和文件变更会汇总在这里。')]));
  }

  let progressSignature = '';
  function taskProgress(rows) {
    const native = sessions.find(s => !s.chat && s.state === 'working');
    const current = pending || rows.findLast(row => row.status === 'inProgress') ||
      (native && { key: native.id, session: native, status: 'inProgress', messages: [], note: native.harness + ' · 正在执行' }) ||
      rows.findLast(row => row.session?.id === last);
    const section = byId('hub-process');
    if (current?.status === 'inProgress' && wide.matches && section.hidden && !panel) panelState(true);
    section.hidden = !current;
    if (!current) { progressSignature = ''; return; }
    const partial = [...(receipts.get(current.key)?.parts?.values() || [])].at(-1);
    const preview = partial || current.messages.findLast(m => m.role === 'assistant')?.text || '';
    const state = current.approval ? '等待确认' : current.note || statusNames[current.status] || '已完成';
    const signature = JSON.stringify([current.key, state, current.steps, preview.slice(-300), current.session?.title]);
    if (signature === progressSignature) return;
    progressSignature = signature;
    const box = section.querySelector('div');
    const title = current.session?.title || '智能路由';
    const status = element('span', 'hub-stage', state);
    status.dataset.busy = String(Boolean(current.note || current.status === 'inProgress') && !current.approval);
    box.replaceChildren(element('strong', '', title), status);
    if (current.steps?.length) box.append(stepList(current.steps.slice(-4)));
    if (preview) box.append(element('p', '', preview.slice(-300)));
    if (current.approval) box.append(action('查看终端 ↗', 'hub-approval', () => open(current.session.id, true)));
  }

  function render() {
    frame = null;
    if (!active) return;
    const pinned = follow() || !log.children.length;
    const rows = inboxRows(sessions, snapshots, receipts, pending);
    const keys = new Set(rows.map(row => row.key));
    for (const [key, view] of views) if (!keys.has(key)) { view.node.remove(); views.delete(key); }
    for (const [index, row] of rows.entries()) {
      row.approval = row.status === 'inProgress' && snapshots.get(row.session?.id)?.status === 'approval';
      const signature = JSON.stringify([row.status, row.approval, row.note, row.messages, row.session?.category,
        row.session?.title, row.durationMs, row.reason, row.startedAt]);
      let view = views.get(row.key);
      if (view?.signature !== signature) {
        const node = turnNode(row);
        if (view?.node.querySelector('.hub-why[open]')) node.querySelector('.hub-why')?.setAttribute('open', '');
        view?.node.replaceWith(node);
        view = { node, signature };
        views.set(row.key, view);
      }
      if (row.status === 'inProgress') paintStream(view.node, row);
      if (log.children[index] !== view.node) log.insertBefore(view.node, log.children[index] || null);
    }
    byId('hub-welcome').hidden = Boolean(rows.length);
    log.hidden = !rows.length;
    const count = new Set(sessions.map(s => s.category).filter(Boolean)).size;
    const working = sessions.filter(s => s.chat ? snapshots.get(s.id)?.status === 'busy' : s.state === 'working').length;
    const live = byId('hub-live');
    live.hidden = !sessions.length;
    live.textContent = working ? working + ' 个任务处理中' : count + ' 个分类 · ' + sessions.length + ' 个任务';
    sideContent(rows);
    taskProgress(rows);
    renderDraft();
    if (previousTop !== null) {
      scroll.scrollTop = previousTop === -1 ? scroll.scrollHeight : previousTop;
      previousTop = null;
    } else if (pinned) scroll.scrollTop = scroll.scrollHeight;
    syncJump();
  }

  function schedule() {
    if (!frame && active) frame = requestAnimationFrame(render);
  }


  // The persisted native turn always wins over a live text fragment. Paint
  // incremental text in its own node to preserve selection and scroll position.
  function paintStream(node, row) {
    const parts = receipts.get(row.key)?.parts;
    if (!parts?.size) return;
    const text = [...parts].filter(([id]) => !row.messages.some(message => message.id === id))
      .map(([, text]) => text).join('\n\n');
    let body = node.querySelector('.hub-stream');
    if (!text) { body?.remove(); return; }
    if (!body) {
      body = element('div', 'hub-stream');
      node.insertBefore(body, node.querySelector('.hub-progress, .hub-approval, .message-actions'));
    }
    if (body.textContent !== text) body.textContent = text;
  }

  async function streamReply(receipt, turnId) {
    const { session, key } = receipt;
    const controller = new AbortController();
    streams.set(key, controller);
    const parts = new Map();
    receipt.parts = parts;
    try {
      await readReplyStream(session.id, turnId, controller, parts, schedule);
    }
    finally {
      streams.delete(key);
      controller.abort();
      if (active && !document.hidden) { queue.add(session.id); drain(); }
    }
  }

  // Idle conversations only refresh on session changes. Limit concurrent
  // socket reads when restoring the workspace or returning to the tab.
  function drain() {
    if (document.hidden || !active) return;
    for (const id of queue) {
      if (inflight.size >= 3) break;
      if (inflight.has(id)) continue;
      queue.delete(id);
      if (!sessions.some(s => s.id === id && s.chat)) continue;
      const controller = new AbortController();
      inflight.set(id, controller);
      request('/api/sessions/' + encodeURIComponent(id) + '/chat?view=inbox', { signal: controller.signal })
        .then(snapshot => {
          if (controller.signal.aborted) return;
          const old = snapshots.get(id);
          if (!snapshot.timeline && ['starting', 'unavailable'].includes(snapshot.status)) snapshot.timeline = old?.timeline;
          for (const turn of snapshot.timeline || []) {
            const receipt = receipts.get(id + '/' + turn.id);
            if (receipt) {
              receipt.seen = true;
              if (turn.status !== 'inProgress') {
                streams.get(receipt.key)?.abort();
                delete receipt.parts;
              }
            }
          }
          snapshots.set(id, snapshot);
          if (JSON.stringify(old) !== JSON.stringify(snapshot)) schedule();
        })
        .catch(() => {
          if (!controller.signal.aborted) {
            snapshots.set(id, { ...snapshots.get(id), status: 'unavailable' });
            schedule();
          }
        }).finally(() => { inflight.delete(id); drain(); });
    }
  }

  function tick() {
    clearTimeout(timer);
    if (!active || document.hidden) return;
    for (const s of sessions) {
      if (!s.chat) continue;
      const snapshot = snapshots.get(s.id);
      if (snapshot?.status === 'busy') queue.add(s.id);
    }
    for (const r of receipts.values()) {
      if (!r.seen && r.session.chat && Date.now() - r.startedAt < 60000) queue.add(r.session.id);
    }
    drain();
    timer = setTimeout(tick, 1050);
  }
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) for (const stream of streams.values()) stream.abort();
    if (active && !document.hidden) {
      for (const s of sessions.slice(0, 24)) if (s.chat) queue.add(s.id);
      tick();
    }
  });

  function update(next) {
    const prev = new Map(sessions.map(s => [s.id, s]));
    sessions = next.filter(s => !s.archived && s.harness !== 'shell' && s.state !== 'finished')
      .sort((a, b) => b.updatedAt - a.updatedAt);
    const allowed = new Set(sessions.map(s => s.id));
    for (const id of snapshots.keys()) if (!allowed.has(id)) snapshots.delete(id);
    for (const [id, read] of inflight) if (!allowed.has(id)) read.abort();
    for (const [key, r] of receipts) if (!allowed.has(r.session.id)) {
      streams.get(key)?.abort();
      receipts.delete(key);
    }
    for (const s of sessions.slice(0, 24)) {
      const before = prev.get(s.id);
      if (s.chat && (snapshots.get(s.id)?.status !== 'ready' || before?.updatedAt !== s.updatedAt || before?.state !== s.state)) queue.add(s.id);
    }
    tick();
    schedule();
  }

  const preference = 'supera.route-provider';
  const settings = byId('settings-provider');
  const providers = { dsh: 'DeepSeek Harness', codex: 'Codex', deepseek: 'DeepSeek API', http: '兼容接口' };
  const syncProvider = choiceControl(selector, 'router');
  const syncSettings = choiceControl(settings, 'settings');
  const probe = byId('route-probe');
  const note = byId('route-probe-note');
  const hint = note.textContent;
  let testing;
  function resetProbe() {
    testing?.abort();
    testing = null;
    note.textContent = hint;
    note.removeAttribute('data-matched');
    probe.disabled = !selector.value;
  }
  byId('settings-dialog').addEventListener('close', resetProbe);
  probe.addEventListener('click', async () => {
    const controller = testing = new AbortController();
    probe.disabled = true;
    note.removeAttribute('data-matched');
    note.textContent = '正在匹配示例话题…';
    try {
      const result = await request('/api/route/probe', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(routeProfile()), signal: controller.signal,
      }, 25000);
      if (testing !== controller) return;
      note.dataset.matched = String(result.matched);
      note.textContent = result.message + ' · ' + (result.durationMs / 1000).toFixed(1) + ' 秒';
    } catch {
      if (testing === controller) note.textContent = '测试失败，请检查连接。';
    } finally {
      if (testing === controller) {
        testing = null;
        probe.disabled = false;
      }
    }
  });
  function routeProfile() {
    if (!selector.value) return null;
    return selector.value === router.provider ? {} : { provider: selector.value };
  }
  let choice;
  try { choice = localStorage.getItem(preference); } catch { /* Session only. */ }

  function modelName({ model, provider }) {
    if (provider === 'deepseek') return 'DeepSeek Flash · API';
    if (provider === 'dsh') return 'DeepSeek Flash';
    return model === 'gpt-6.2-astra' ? 'GPT-6.2 Astra' : model;
  }
  function showRouter() {
    resetProbe();
    const configured = Boolean(selector.value);
    const chosen = router.alternatives?.find(item => item.provider === selector.value) || router;
    const label = byId('hub-status');
    settings.value = selector.value;
    syncProvider();
    syncSettings();
    label.dataset.ready = String(configured);
    label.textContent = configured ? '智能路由 · 自动分类' : '请选择路由模型';
    selector.parentElement.title = configured ? '路由模型 · ' + providers[chosen.provider] + ' · ' + chosen.model : '请选择路由模型';
    byId('hub-intro').textContent = configured
      ? (combined ? '新话题自动分类，追问接回原任务。所有回复都在这里。' : '直接提问，页面自动跟随任务。每个话题保留自己的上下文。')
      : '请先在设置中选择路由模型，或直接启动原生工具。';
    byId('settings-routing-note').textContent = configured
      ? providers[chosen.provider] + ' 会收到消息文字、候选标题和任务摘要，用于匹配与分类。更换路由不影响执行模型。'
      : '请选择服务。未配置时仍可在独立会话中直接发送。';
    renderRouter({ ...chosen, configured });
  }
  for (const input of [selector, settings]) input.addEventListener('change', () => {
    selector.value = choice = input.value;
    try { localStorage.setItem(preference, choice); } catch { /* Session only. */ }
    showRouter();
  });
  return {
    update,
    configure(config) {
      if (!config) return;
      if (JSON.stringify(config) === JSON.stringify(router)) return;
      router = config;
      const profiles = [...(router.configured ? [router] : []), ...(router.alternatives || [])];
      const selected = choice ? profiles.find(option => option.provider === choice) : router.configured && router;
      for (const input of [selector, settings]) {
        const options = profiles.map(profile => {
          const title = modelName(profile);
          return new Option(input === settings && profile.provider === 'dsh' ? title + ' · DSH' : title, profile.provider);
        });
        if (!selected) {
          const placeholder = new Option(options.length ? '选择模型' : '未配置', '');
          placeholder.disabled = true;
          options.unshift(placeholder);
        }
        input.replaceChildren(...options);
        input.value = selected?.provider || '';
        input.disabled = options.length < 2;
      }
      showRouter();
    },
    routeProfile,
    setActive(home, merged) {
      if (active && !(home && merged)) previousTop = follow() ? -1 : scroll.scrollTop;
      combined = merged;
      active = home && combined;
      if (!active) {
        reply();
        for (const stream of streams.values()) stream.abort();
      }
      root.dataset.inbox = String(home);
      root.dataset.view = combined ? 'inbox' : 'follow';
      byId('hub-heading').hidden = !home;
      byId('hub-return').hidden = home || !combined;
      byId('hub-home').setAttribute('aria-current', home ? 'page' : 'false');
      byId('hub-route').hidden = !home;
      toggle.hidden = !combined;
      if (!active) {
        log.hidden = true;
        byId('hub-live').hidden = true;
        byId('hub-welcome').hidden = false;
      }
      if (home && router.provider) showRouter();
      panelState(panel && (active || wide.matches));
      if (active) {
        for (const s of sessions.slice(0, 24)) if (s.chat) queue.add(s.id);
        tick();
        schedule();
      }
    },
    context() {
      if (sessions.some(s => s.id === last)) return last;
      return inboxRows(sessions, snapshots, receipts).at(-1)?.session.id;
    },
    ready(id) { return snapshots.get(id)?.status === 'ready'; },
    replyTarget() { return replyTo; },
    begin(text, imageCount, body) {
      if (active && wide.matches && !panel) panelState(true);
      previousTop = -1;
      pending = {
        key: 'sending-' + ++sequence, startedAt: Date.now(), note: body.currentOnly ? '正在投递…' : '正在匹配任务…',
        replyTarget: body.currentOnly ? replyTo : null,
        messages: [{ role: 'user', text: text || '[图片 ×' + imageCount + ']' }],
      };
      schedule();
      return pending;
    },
    planned(plan) {
      if (!pending) return;
      pending.note = plan.action === 'create' ? '正在新建任务…' : '正在投递…';
      pending.reason = plan.reason;
      pending.session = sessions.find(s => s.id === plan.sessionId) ||
        { title: plan.title, category: plan.category, harness: plan.harness };
      schedule();
    },
    complete(result, next) {
      const { session, turnId } = result;
      if (result.delivery === 'sent' && pending) {
        if (pending.replyTarget && replyTo === session.id) reply();
        last = session.id;
        const key = session.id + '/' + (turnId || pending.key);
        const receipt = { ...pending, session, key, note: '', status: session.chat ? 'inProgress' : 'native' };
        if (!session.chat || turnId) receipts.set(key, receipt);
        if (session.chat && turnId && active && !document.hidden) void streamReply(receipt, turnId);
        if (receipts.size > 80) {
          const oldest = receipts.keys().next().value;
          streams.get(oldest)?.abort();
          receipts.delete(oldest);
        }
      }
      pending = null;
      if (session.chat) queue.add(session.id);
      update(next);
    },
    cancel() { pending = null; schedule(); },
  };
}


export async function readReplyStream(id, turnId, controller, parts, paint) {
  try {
    const response = await fetch('/api/sessions/' + encodeURIComponent(id) + '/chat?view=live', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: controller.signal,
      body: JSON.stringify({ turnId }),
    });
    if (!response.ok || !response.body) return;
    const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
    let buffer = '';
    let total = 0;
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      total += value.length;
      if (total > 2000000) break;
      const lines = (buffer + value).split('\n');
      buffer = lines.pop();
      for (const line of lines) {
        const event = JSON.parse(line);
        parts.set(event.id, event.text ?? (parts.get(event.id) || '') + event.delta);
      }
      paint();
    }
  } catch { /* History polling is independent of live event support. */ }
  finally { controller.abort(); }
}
