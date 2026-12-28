import { ui } from '../i18n.mjs';

const SIDE_ASK_HARNESSES = new Set(['claude', 'codex']);
const HARNESS_NAMES = { claude: 'Claude', codex: 'Codex' };

// Only an explicit click inserts text. Never submit or alter the routing mode.
export function quotedDraft(text, draft, limit) {
  const quote = text.trim().split(/\r?\n/).map(line => '> ' + line).join('\n');
  const next = quote + '\n\n' + draft;
  return next.length <= limit ? next : null;
}

export function canSideAskSession(session) {
  return Boolean(
    session &&
    typeof session.id === 'string' &&
    session.id &&
    !session.archived &&
    session.state !== 'finished' &&
    session.chat &&
    SIDE_ASK_HARNESSES.has(session.harness)
  );
}

function svgIcon(paths, size = 14) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('width', String(size));
  svg.setAttribute('height', String(size));
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '1.9');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');
  for (const d of paths) {
    const path = document.createElementNS(svg.namespaceURI, 'path');
    path.setAttribute('d', d);
    svg.append(path);
  }
  return svg;
}

function createSideAskPanel({ signal, replyQuote, renderMarkdown }) {
  const renderRich = (body, text, opts) => {
    if (typeof renderMarkdown === 'function') renderMarkdown(body, text, opts);
    else body.textContent = text;
  };
  const panel = document.createElement('section');
  panel.id = 'side-ask-panel';
  panel.className = 'side-ask-panel';
  panel.setAttribute('role', 'dialog');
  panel.setAttribute('aria-label', '旁问');
  panel.hidden = true;

  const header = document.createElement('header');
  header.className = 'side-ask-header';
  const titleWrap = document.createElement('div');
  titleWrap.className = 'side-ask-title-wrap';
  const title = document.createElement('strong');
  title.className = 'side-ask-title';
  ui(title, '旁问');
  const note = document.createElement('span');
  note.className = 'side-ask-note';
  ui(note, '不计入主会话');
  titleWrap.append(title, note);

  const actions = document.createElement('div');
  actions.className = 'side-ask-header-actions';
  const clearBtn = document.createElement('button');
  clearBtn.type = 'button';
  clearBtn.className = 'button subtle side-ask-clear';
  ui(clearBtn, '清空');
  ui(clearBtn, '清空旁问记录', 'title');
  clearBtn.hidden = true;
  const closeBtn = document.createElement('button');
  closeBtn.type = 'button';
  closeBtn.className = 'button subtle icon-button side-ask-close';
  ui(closeBtn, '关闭旁问', 'aria-label');
  ui(closeBtn, '关闭旁问（Esc）', 'title');
  closeBtn.textContent = '×';
  actions.append(clearBtn, closeBtn);
  header.append(titleWrap, actions);

  const quoteBox = document.createElement('button');
  quoteBox.type = 'button';
  quoteBox.className = 'side-ask-quote';
  quoteBox.setAttribute('aria-expanded', 'false');
  const quoteText = document.createElement('span');
  quoteBox.append(quoteText);

  const thread = document.createElement('div');
  thread.className = 'side-ask-thread';
  thread.setAttribute('role', 'log');
  thread.setAttribute('aria-live', 'polite');

  const emptyHint = document.createElement('p');
  emptyHint.className = 'side-ask-empty';
  ui(emptyHint, '针对选中内容提问，不污染主会话，运行中也能随时问。');

  const form = document.createElement('form');
  form.className = 'side-ask-form';
  const input = document.createElement('textarea');
  input.className = 'side-ask-input';
  input.rows = 1;
  input.maxLength = 8000;
  ui(input, '继续旁问…', 'placeholder');
  ui(input, '旁问内容', 'aria-label');

  const submitBtn = document.createElement('button');
  submitBtn.type = 'submit';
  submitBtn.className = 'button primary side-ask-send';
  ui(submitBtn, '发送旁问', 'aria-label');
  ui(submitBtn, '发送旁问', 'title');
  submitBtn.disabled = true;
  submitBtn.append(svgIcon(['M12 19V5', 'm6 11 6-6 6 6'], 16));

  const stopBtn = document.createElement('button');
  stopBtn.type = 'button';
  stopBtn.className = 'button side-ask-stop';
  ui(stopBtn, '停止旁问', 'aria-label');
  ui(stopBtn, '停止旁问', 'title');
  stopBtn.hidden = true;
  const stopSvg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  stopSvg.setAttribute('width', '13');
  stopSvg.setAttribute('height', '13');
  stopSvg.setAttribute('viewBox', '0 0 16 16');
  stopSvg.setAttribute('fill', 'currentColor');
  stopSvg.setAttribute('aria-hidden', 'true');
  const rect = document.createElementNS(stopSvg.namespaceURI, 'rect');
  rect.setAttribute('x', '3');
  rect.setAttribute('y', '3');
  rect.setAttribute('width', '10');
  rect.setAttribute('height', '10');
  rect.setAttribute('rx', '2');
  stopSvg.append(rect);
  stopBtn.append(stopSvg);

  form.append(input, stopBtn, submitBtn);
  panel.append(header, quoteBox, thread, form);
  document.body.append(panel);

  let state = null;
  let controller = null;
  let composing = false;

  function resizeInput() {
    input.style.height = 'auto';
    input.style.height = Math.min(120, Math.max(32, input.scrollHeight)) + 'px';
  }

  function syncButtons() {
    const running = Boolean(controller);
    stopBtn.hidden = !running;
    submitBtn.hidden = running;
    submitBtn.disabled = running || composing || !input.value.trim();
    clearBtn.hidden = !state?.history.length && !running;
  }

  function scrollBottom() {
    thread.scrollTop = thread.scrollHeight;
  }

  function renderEmpty() {
    thread.replaceChildren(emptyHint);
  }

  function addTurnRow(role, text) {
    if (emptyHint.parentElement === thread) emptyHint.remove();
    const row = document.createElement('div');
    row.className = 'side-ask-msg ' + role;
    const body = document.createElement('div');
    body.className = role === 'assistant' ? 'side-ask-body markdown' : 'side-ask-body';
    if (role === 'assistant') {
      if (text) renderRich(body, text, { streaming: true });
      else {
        const loading = document.createElement('span');
        loading.className = 'side-ask-loading';
        ui(loading, '思考中…');
        body.append(loading);
      }
    } else {
      body.textContent = text;
    }
    row.append(body);
    thread.append(row);
    scrollBottom();
    return { row, body };
  }

  function attachReplyTools(row, text) {
    if (!text) return;
    const bar = document.createElement('div');
    bar.className = 'side-ask-msg-actions';

    const copyBtn = document.createElement('button');
    copyBtn.type = 'button';
    copyBtn.className = 'button subtle';
    ui(copyBtn, '复制');
    copyBtn.addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(text);
        ui(copyBtn, '已复制');
        setTimeout(() => ui(copyBtn, '复制'), 1500);
      } catch {}
    });

    const insertBtn = document.createElement('button');
    insertBtn.type = 'button';
    insertBtn.className = 'button subtle';
    ui(insertBtn, '转入主输入框');
    insertBtn.addEventListener('click', () => {
      const mainInput = document.getElementById('route-draft');
      if (replyQuote && mainInput && !mainInput.disabled && !mainInput.readOnly) {
        replyQuote.set(text, state?.session?.id || null);
        const field = mainInput.hidden ? document.getElementById('route-images') : mainInput;
        field?.focus({ preventScroll: true });
      }
    });

    bar.append(copyBtn, insertBtn);
    row.append(bar);
  }

  function abortStream() {
    if (!controller) return;
    controller.abort();
    controller = null;
    syncButtons();
  }

  function close() {
    abortStream();
    panel.hidden = true;
    state = null;
    input.value = '';
    resizeInput();
  }

  function open({ session, quote }) {
    abortStream();
    const cleanQuote = quote.trim();
    const harnessLabel = HARNESS_NAMES[session.harness] || session.harness;
    state = {
      session,
      quote: cleanQuote,
      sideThreadId: null,
      history: [],
    };
    ui(title, '旁问 · ' + harnessLabel);
    quoteText.textContent = cleanQuote;
    quoteBox.title = cleanQuote;
    quoteBox.classList.remove('expanded');
    quoteBox.setAttribute('aria-expanded', 'false');
    quoteBox.hidden = !cleanQuote;
    renderEmpty();
    input.value = '';
    resizeInput();
    panel.hidden = false;
    syncButtons();
    requestAnimationFrame(() => input.focus({ preventScroll: true }));
  }

  async function submitQuestion() {
    if (!state || controller) return;
    const question = input.value.trim();
    if (!question) return;
    const current = state;
    const priorHistory = current.history.slice();
    input.value = '';
    resizeInput();

    addTurnRow('user', question);
    const assistant = addTurnRow('assistant', '');
    controller = new AbortController();
    const runController = controller;
    syncButtons();

    let answer = '';
    let paintFrame = 0;
    const schedulePaint = (final = false) => {
      if (final) {
        cancelAnimationFrame(paintFrame);
        paintFrame = 0;
        renderRich(assistant.body, answer, { streaming: false });
        scrollBottom();
        return;
      }
      if (paintFrame) return;
      paintFrame = requestAnimationFrame(() => {
        paintFrame = 0;
        renderRich(assistant.body, answer, { streaming: true });
        scrollBottom();
      });
    };

    try {
      const response = await fetch('/api/sessions/' + encodeURIComponent(current.session.id) + '/chat/side-ask', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: runController.signal,
        body: JSON.stringify({
          quote: current.quote,
          question,
          sideThreadId: current.sideThreadId,
          history: priorHistory,
        }),
      });
      if (!response.ok) {
        const failed = await response.json().catch(() => ({}));
        throw new Error(failed.error || '旁问请求失败。');
      }
      const reader = response.body?.getReader();
      if (!reader) throw new Error('旁问响应不可读。');
      const decoder = new TextDecoder();
      let buffer = '';
      let streamError = null;
      const processLine = line => {
        const trimmed = line.trim();
        if (!trimmed) return;
        let event;
        try { event = JSON.parse(trimmed); } catch { return; }
        if (event.sideThreadId && state === current) current.sideThreadId = event.sideThreadId;
        if (event.type === 'delta' && typeof event.text === 'string') {
          answer += event.text;
          schedulePaint(false);
        } else if (event.type === 'done') {
          if (typeof event.text === 'string' && event.text && !answer) answer = event.text;
        } else if (event.type === 'error') {
          streamError = event.error || '旁问执行失败。';
        }
      };
      while (true) {
        const { value, done } = await reader.read();
        if (value) {
          buffer += decoder.decode(value, { stream: true });
          let idx;
          while ((idx = buffer.indexOf('\n')) >= 0) {
            processLine(buffer.slice(0, idx));
            buffer = buffer.slice(idx + 1);
          }
        }
        if (done) {
          buffer += decoder.decode();
          if (buffer) processLine(buffer);
          break;
        }
      }
      if (streamError) throw new Error(streamError);
      if (state !== current) return;
      if (answer) {
        schedulePaint(true);
        current.history.push({ role: 'user', text: question }, { role: 'assistant', text: answer });
        attachReplyTools(assistant.row, answer);
      } else {
        assistant.body.textContent = '';
        const empty = document.createElement('span');
        empty.className = 'side-ask-error';
        ui(empty, '模型未返回内容。');
        assistant.body.append(empty);
      }
    } catch (error) {
      cancelAnimationFrame(paintFrame);
      if (state !== current) return;
      if (error?.name === 'AbortError') {
        if (answer) {
          schedulePaint(true);
          current.history.push({ role: 'user', text: question }, { role: 'assistant', text: answer });
          attachReplyTools(assistant.row, answer);
        } else {
          assistant.row.remove();
        }
      } else {
        assistant.body.textContent = '';
        const errNode = document.createElement('span');
        errNode.className = 'side-ask-error';
        errNode.textContent = error?.message || '旁问失败，请稍后重试。';
        assistant.body.append(errNode);
        if (!answer && !input.value) {
          input.value = question;
          resizeInput();
        }
      }
    } finally {
      if (controller === runController) controller = null;
      syncButtons();
      if (state === current && !panel.hidden) input.focus({ preventScroll: true });
    }
  }

  quoteBox.addEventListener('click', () => {
    const expanded = quoteBox.classList.toggle('expanded');
    quoteBox.setAttribute('aria-expanded', String(expanded));
  });
  clearBtn.addEventListener('click', () => {
    if (!state) return;
    abortStream();
    state.history = [];
    state.sideThreadId = null;
    renderEmpty();
    syncButtons();
    input.focus({ preventScroll: true });
  });
  closeBtn.addEventListener('click', close);
  stopBtn.addEventListener('click', abortStream);
  input.addEventListener('compositionstart', () => { composing = true; syncButtons(); });
  input.addEventListener('compositionend', () => { composing = false; syncButtons(); });
  input.addEventListener('input', () => { resizeInput(); syncButtons(); });
  input.addEventListener('keydown', event => {
    if (event.key === 'Enter' && !event.shiftKey && !event.isComposing && !composing && event.keyCode !== 229) {
      event.preventDefault();
      if (!submitBtn.disabled) void submitQuestion();
    } else if (event.key === 'Escape' && !event.isComposing && !composing) {
      event.preventDefault();
      if (controller) abortStream();
      else close();
    }
  });
  form.addEventListener('submit', event => {
    event.preventDefault();
    void submitQuestion();
  });

  window.addEventListener('supera:session-change', event => {
    if (!state || panel.hidden) return;
    if (event.detail?.sessionId !== state.session.id) close();
  }, { signal });
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && !panel.hidden && !event.isComposing && !composing) {
      if (controller) abortStream();
      else close();
    }
  }, { signal });

  signal.addEventListener('abort', () => {
    abortStream();
    panel.remove();
  }, { once: true });

  return { open, close, isOpen: () => !panel.hidden };
}

export function activate({ signal, activeSession, replyQuote, markdown }) {
  const bar = document.createElement('div');
  bar.className = 'quote-selection';
  bar.setAttribute('role', 'toolbar');
  ui(bar, '选文操作', 'aria-label');
  bar.hidden = true;

  const sideAskBtn = document.createElement('button');
  sideAskBtn.type = 'button';
  sideAskBtn.className = 'quote-action quote-side-ask';
  sideAskBtn.append(
    svgIcon(['M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z', 'M9.5 9.5a2.5 2.5 0 0 1 4.8.8c0 1.7-2.3 2.2-2.3 3.2', 'M12 16.5h.01'], 13),
    Object.assign(document.createElement('span'), { textContent: '' })
  );
  ui(sideAskBtn.lastChild, '旁问');
  ui(sideAskBtn, '旁问（不计入主会话）', 'title');

  const divider = document.createElement('span');
  divider.className = 'quote-divider';
  divider.setAttribute('aria-hidden', 'true');

  const replyBtn = document.createElement('button');
  replyBtn.type = 'button';
  replyBtn.className = 'quote-action quote-reply';
  replyBtn.append(
    svgIcon(['M9 14 4 9l5-5', 'M20 20v-7a4 4 0 0 0-4-4H4'], 13),
    Object.assign(document.createElement('span'), { textContent: '' })
  );
  ui(replyBtn.lastChild, '回复');
  ui(replyBtn, '引用到输入框', 'title');

  bar.append(sideAskBtn, divider, replyBtn);
  document.body.append(bar);

  const sideAskPanel = createSideAskPanel({ signal, replyQuote, renderMarkdown: markdown });

  let source;
  let frame;
  const hide = () => { bar.hidden = true; source = null; };

  function update() {
    frame = 0;
    const selection = document.getSelection();
    if (selection.isCollapsed || selection.rangeCount !== 1 || document.querySelector('dialog[open]')) return hide();
    const range = selection.getRangeAt(0);
    const common = range.commonAncestorContainer;
    const root = common.nodeType === Node.ELEMENT_NODE ? common : common.parentElement;
    const body = root?.closest('.chat-message-body.markdown');
    if (!body || body.classList.contains('hub-stream') || root.closest('.code-tools, .side-ask-panel') ||
        body.closest('.thinking-summary, .live-content') || !selection.toString().trim()) return hide();
    const inHub = Boolean(body.closest('#hub-thread'));
    const input = document.getElementById(inHub ? 'hub-draft' : 'route-draft');
    const field = input.id === 'route-draft' && input.hidden ? document.getElementById('route-images') : input;
    if (input.disabled || input.readOnly || !field.getClientRects().length) return hide();
    const rect = range.getBoundingClientRect();
    if (!rect.height) return hide();
    const session = activeSession?.(inHub) || null;
    const allowSideAsk = !inHub && canSideAskSession(session);
    source = { input, body, text: selection.toString(), range, top: rect.top, session, inHub };
    sideAskBtn.hidden = !allowSideAsk;
    divider.hidden = !allowSideAsk;
    ui(replyBtn.lastChild, allowSideAsk ? '回复' : '引用到输入框');
    bar.hidden = false;
    const left = Math.min(window.innerWidth - bar.offsetWidth - 8, Math.max(8, rect.left + (rect.width - bar.offsetWidth) / 2));
    const top = rect.top > 46 ? rect.top - bar.offsetHeight - 6 : rect.bottom + 6;
    bar.style.left = left + 'px';
    bar.style.top = Math.max(6, Math.min(window.innerHeight - bar.offsetHeight - 6, top)) + 'px';
  }

  function queue() {
    if (!frame) frame = requestAnimationFrame(update);
  }
  document.addEventListener('selectionchange', queue, { signal });
  document.addEventListener('scroll', event => {
    if (!source) return;
    // A rolling native transcript may change scrollTop under a stationary
    // selection. Only keep the control if its original range stayed put.
    if (event.target.id === 'chat-scroll' && source.body.isConnected &&
        Math.abs(source.range.getBoundingClientRect().top - source.top) < 1) return;
    hide();
  }, { signal, capture: true, passive: true });
  window.addEventListener('resize', hide, { signal });
  document.addEventListener('keydown', event => { if (event.key === 'Escape') hide(); }, { signal });
  bar.addEventListener('pointerdown', event => event.preventDefault());

  sideAskBtn.addEventListener('click', () => {
    if (!source?.body.isConnected || !canSideAskSession(source.session)) return hide();
    const { session, text } = source;
    hide();
    document.getSelection().removeAllRanges();
    sideAskPanel.open({ session, quote: text });
  });

  replyBtn.addEventListener('click', () => {
    if (!source?.body.isConnected) return hide();
    const { input, text, session, inHub } = source;
    if (input.disabled || input.readOnly) return hide();
    const field = input.id === 'route-draft' && input.hidden ? document.getElementById('route-images') : input;
    if (!field.getClientRects().length) return hide();
    if (!inHub && replyQuote && input.id === 'route-draft') {
      replyQuote.set(text, session?.id || null);
      hide();
      document.getSelection().removeAllRanges();
      field.focus({ preventScroll: true });
      return;
    }
    const next = quotedDraft(text, input.value, input.maxLength);
    if (!next) { ui(replyBtn.lastChild, '选文过长，请缩短'); return; }
    input.value = next;
    hide();
    document.getSelection().removeAllRanges();
    input.setSelectionRange(next.length, next.length);
    field.focus({ preventScroll: true });
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });

  signal.addEventListener('abort', () => {
    cancelAnimationFrame(frame);
    bar.remove();
  }, { once: true });
}
