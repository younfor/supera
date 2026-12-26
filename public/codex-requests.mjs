import { renderDiffBody, renderDiffStats } from './codex-diff.mjs';

const DECISION_LABELS = {
  accept: '仅允许这次',
  acceptForSession: '本次会话允许',
  decline: '拒绝',
  cancel: '取消本轮',
};

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

export function createRequestDeck({ container, onOpenTerminal, onResolved }) {
  let activeSession = null;
  let activeToken = null;
  let polling = null;
  let inflight = null;
  let submitted = new Set();

  function clear() {
    clearTimeout(polling);
    polling = null;
    inflight?.abort();
    inflight = null;
    activeToken = null;
    container.replaceChildren();
    container.hidden = true;
  }

  async function postRequest(sessionId, payload, signal) {
    const response = await fetch('/api/sessions/' + encodeURIComponent(sessionId) + '/chat/requests', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal,
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || '请求失败');
    return data;
  }

  function renderCard(session, req) {
    const card = el('section', 'cx-req-card');
    card.dataset.kind = req.kind;
    card.setAttribute('aria-label', '等待你的确认');

    const head = el('div', 'cx-req-head');
    const titleWrap = el('div', 'cx-req-title-wrap');
    const badge = el('span', 'cx-req-badge', req.harness === 'claude' ? 'Claude' : 'Codex');
    const titleText = req.kind === 'command' ? '允许执行这条命令？'
      : req.kind === 'fileChange' ? '允许修改这些文件？'
      : req.kind === 'permissions' ? '允许授予以下权限？'
      : '请回答以下问题以继续';
    titleWrap.append(badge, el('strong', 'cx-req-title', titleText));

    const termBtn = el('button', 'cx-req-link', '查看终端 ↗');
    termBtn.type = 'button';
    termBtn.addEventListener('click', () => {
      if (req.harness === 'claude') {
        void postRequest(session.id, { action: 'decide', token: req.token, decision: 'fallback' }).catch(() => {});
      }
      onOpenTerminal?.();
    });
    head.append(titleWrap, termBtn);
    card.append(head);

    if (req.reason) card.append(el('p', 'cx-req-reason', req.reason));

    const status = el('span', 'cx-req-status');
    status.setAttribute('role', 'status');

    if (req.kind === 'command') {
      if (req.cwd) card.append(el('div', 'cx-req-meta', req.cwd));
      const pre = el('pre', 'cx-req-code', req.command || '');
      card.append(pre);
    } else if (req.kind === 'fileChange') {
      if (req.grantRoot) card.append(el('div', 'cx-req-meta', '目录授权：' + req.grantRoot));
      const list = el('div', 'cx-req-files');
      for (const change of (req.changes || []).slice(0, 8)) {
        const det = el('details', 'cx-file-change');
        det.open = (req.changes || []).length === 1;
        const sum = el('summary', 'cx-file-head');
        sum.append(el('span', 'cx-file-path', change.path), renderDiffStats(change.added, change.removed));
        det.append(sum, renderDiffBody(change, { maxLines: 80 }));
        list.append(det);
      }
      if (list.childElementCount) card.append(list);
    } else if (req.kind === 'permissions') {
      const pre = el('pre', 'cx-req-code', JSON.stringify(req.permissions || {}, null, 2));
      card.append(pre);
    } else if (req.kind === 'userInput') {
      const form = el('div', 'cx-req-questions');
      const values = new Map();
      for (const q of req.questions || []) {
        const group = el('div', 'cx-req-question');
        if (q.header) group.append(el('div', 'cx-req-q-head', q.header));
        group.append(el('p', 'cx-req-q-text', q.question));
        const input = el('input', 'cx-req-input');
        input.type = q.isSecret ? 'password' : 'text';
        input.placeholder = q.options?.length ? '或输入自定义回答…' : '请输入回答…';
        input.addEventListener('input', () => {
          values.set(q.id, input.value);
          group.querySelectorAll('.cx-req-opt').forEach(b => b.removeAttribute('aria-pressed'));
        });
        if (q.options?.length) {
          const opts = el('div', 'cx-req-opts');
          for (const opt of q.options) {
            const btn = el('button', 'cx-req-opt');
            btn.type = 'button';
            btn.append(el('strong', '', opt.label));
            if (opt.description) btn.append(el('span', '', opt.description));
            btn.addEventListener('click', () => {
              opts.querySelectorAll('.cx-req-opt').forEach(b => b.setAttribute('aria-pressed', String(b === btn)));
              values.set(q.id, opt.label);
              input.value = '';
            });
            opts.append(btn);
          }
          group.append(opts);
        }
        if (q.isOther || !q.options?.length) group.append(input);
        form.append(group);
      }
      card.append(form);
      const actions = el('div', 'cx-req-actions');
      const submitBtn = el('button', 'cx-req-btn cx-req-primary', '提交回答');
      submitBtn.type = 'button';
      submitBtn.addEventListener('click', async () => {
        if (submitted.has(req.token)) return;
        const answers = Object.fromEntries(values.entries());
        submitted.add(req.token);
        submitBtn.disabled = true;
        status.textContent = '正在提交…';
        try {
          await postRequest(session.id, { action: 'decide', token: req.token, revision: session.revision || '', answers });
          clear();
          onResolved?.();
        } catch (err) {
          submitted.delete(req.token);
          submitBtn.disabled = false;
          status.textContent = err.message;
        }
      });
      actions.append(status, submitBtn);
      card.append(actions);
      container.replaceChildren(card);
      container.hidden = false;
      return;
    }

    const actions = el('div', 'cx-req-actions');
    actions.append(status);
    for (const decision of (req.decisions || ['accept', 'decline'])) {
      const btn = el('button', 'cx-req-btn' + (decision === 'accept' ? ' cx-req-primary' : ''), DECISION_LABELS[decision] || decision);
      btn.type = 'button';
      btn.addEventListener('click', async () => {
        if (submitted.has(req.token)) return;
        submitted.add(req.token);
        if (submitted.size > 128) submitted.delete(submitted.values().next().value);
        actions.querySelectorAll('button').forEach(b => { b.disabled = true; });
        status.textContent = '正在提交…';
        try {
          await postRequest(session.id, { action: 'decide', token: req.token, decision, revision: session.revision || '' });
          clear();
          onResolved?.();
        } catch (err) {
          status.textContent = err.message;
          actions.querySelectorAll('button').forEach(b => { b.disabled = false; });
        }
      });
      actions.append(btn);
    }
    card.append(actions);
    container.replaceChildren(card);
    container.hidden = false;
  }

  async function inspect(session, shouldShow) {
    activeSession = session;
    if (!session || !shouldShow) {
      clear();
      return;
    }
    if (inflight) return;
    const ctrl = inflight = new AbortController();
    try {
      const data = await postRequest(session.id, { action: 'inspect', revision: session.revision || '' }, ctrl.signal);
      if (activeSession?.id !== session.id || ctrl.signal.aborted) return;
      const req = data?.request;
      if (!req || submitted.has(req.token)) {
        if (activeToken) clear();
        polling = setTimeout(() => { if (activeSession?.id === session.id) void inspect(session, true); }, 1200);
        return;
      }
      if (activeToken !== req.token) {
        activeToken = req.token;
        renderCard(session, req);
      }
    } catch {
      if (activeSession?.id === session.id && !ctrl.signal.aborted) {
        polling = setTimeout(() => { if (activeSession?.id === session.id) void inspect(session, true); }, 1800);
      }
    } finally {
      if (inflight === ctrl) inflight = null;
    }
  }

  return { inspect, clear };
}
