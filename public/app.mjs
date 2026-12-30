import { imageCaption, messageGallery, previewLocalImage } from './extensions/images.mjs';
import { renderUsage, replyStamp } from './chat-usage.mjs';
import { monitorCodex } from './codex-startup.mjs';
import { agyImageCaptionAllowed, agyMessage, agyModelMatches, agyReadyState, agyVisiblePrompt } from './antigravity-prompt.mjs';
import { installPersonalModel } from './personal-model.mjs';
import { trainingChats, trainingTag } from './training.mjs';
import { sessionTraining } from './rsi.mjs';
import { installSubscription } from './subscription.mjs';
import { installSkyDive } from './skydive.mjs';
import { attachTerminalLinks } from './terminal-links.mjs';
import { attachTerminalIme } from './terminal-ime.mjs';
import { attachTerminalTouch } from './terminal-touch.mjs';
import { installLanguage, ui, original, t, translateLabel } from './i18n.mjs';
import {
  compactWorkspaceQuery, pendingDraftState, chatReadDelay, visualFrame, drawerAction, atChatEnd,
  cancelLatestJump, jumpToLatest, sessionTabs, composerPrimaryAction,
  filterSessions, sessionAge, durationLabel, matchingSessions, rememberInput, stepInputHistory, chatBlocks, chatInlines,
  themeFamily, themePair, selectTheme,
} from './workspace.mjs';
import { imageComposer, imageMarker, normalizeImageMessageText, textWithoutImages, withoutImages } from './image-composer.mjs';

import { conversation, lifecycle, mountExtensions, needsSetup, suggestions } from './extensions.mjs';
import { choiceFolders } from './choice-folders.mjs';
import { createHandoffUI, handoffDivider } from './handoff-ui.mjs';
import { markdown } from './markdown.mjs';
import { applyCodexEvent } from './codex-flow.mjs';
import { createCodexThreadRenderer, normalizePendingPromptText, reconcilePendingPrompts } from './codex-thread.mjs';
import { createRequestDeck } from './codex-requests.mjs';
import { installLegacyHistory } from './legacy-history.mjs';
import { installSessionBrief } from './session-brief.mjs';
import { createActivityView, processLabel, sameTrace, stepCountLabel, turnSummary } from './activity-view.mjs';
import { bindPopover, choiceControl, codexWheel, icon, keepPressTarget, matchingModels, agyEffortCatalog, agyModelRows, catalogRows, alternateModels, modelGroups, modelChoices, modelSource, popoverOpen, readingAnchor, resizablePanels, restoreReadingAnchor, taskDirectory, trimChatRows, unavailableConfigured } from './controls.mjs';
import { createInbox, categoryColor, deliveryNotice, directRoute, draftKeyFor, draftRecipient, explainRoute, readChatSnapshot, readReplyStream, recentChats, routeIdentity, sameRecipient, sameSession, sessionKey } from './inbox.mjs';

installLanguage();

const byId = id => document.getElementById(id);
const toolMarks = { codex: '⌘', claude: '✳', pi: 'π', trae: 'T', antigravity: 'Λ', shell: '›_' };
const tools = new Map();
const states = new Map([
  ['live', ['运行中', 'running']],
  ['running', ['运行中', 'running']],
  ['working', ['运行中', 'running']],
  ['idle', ['空闲', '']],
  ['ready', ['就绪', '']],
  ['blocked', ['等待输入', 'blocked']],
  ['waiting', ['等待输入', 'blocked']],
  ['done', ['已完成', '']],
  ['finished', ['已退出', '']],
  ['exited', ['已退出', '']],
  ['stopped', ['已停止', '']],
  ['failed', ['已失败', 'failed']],
  ['error', ['已失败', 'failed']],
]);
const encoder = new TextEncoder();
const list = byId('session-list');
const newSession = byId('new-session');
let composingNew = false;
let composingCategory = '';
let composingTemporary = false;
let renderTemporary, temporaryReturn, otherTitle = '';
const isTemporary = () => composingTemporary || Boolean(selected?.temporary);
const ordinaryTask = s => !s.temporary && !s.archived && s.state !== 'finished' && s.harness !== 'shell';
const activeRename = byId('active-rename');
const activeModel = byId('active-model');
const activeModelControl = byId('active-model-control');
const activeTool = byId('active-tool');
const modelField = byId('session-model-field');
const sourceTabs = byId('source-tabs');
const modelFast = byId('model-fast');
const modelEffort = byId('model-effort');
const sourcesBack = byId('model-sources-back');
const modelOrigin = byId('model-origin');
const modelTerminal = byId('model-terminal');
const modelTerminalOpen = byId('model-terminal-open');
const activeModelName = byId('active-model-name');
const agyRoute = byId('agy-route');
const agyReload = byId('agy-reload');
const activeModelSource = byId('active-model-source');
const activeModelToggle = byId('active-model-toggle');
const modelPicker = byId('model-picker');
const quickModels = byId('quick-models');
const pickerTools = byId('picker-tools');
const pickerToolList = byId('picker-tool-list');
const pickerHandoff = byId('native-handoff');
pickerHandoff.prepend(icon('handoff'));
const quickCatalog = byId('quick-catalog');
const quickSearch = byId('quick-search');
const quickManage = byId('quick-manage');
const quickOptions = byId('quick-options');
const quickEmpty = byId('quick-empty');
const quickRetry = byId('quick-retry');
// Let the 30 s native lookup return its own error before aborting the HTTP request.
const agyCatalogTimeout = 35000;
const modelPickerBack = byId('model-picker-back');
const modelPickerStatus = byId('model-picker-status');
const modelPickerOptions = byId('model-picker-options');
const modelPickerCurrent = byId('model-picker-current');
const modelPickerManaged = byId('model-picker-managed');
const modelPickerNative = byId('model-picker-native');
const modelPickerSearch = byId('model-picker-search');
const modelPickerRefresh = byId('model-picker-refresh');
const modelPickerProvider = byId('model-picker-provider');
const modelPickerSettings = byId('model-picker-settings');
const modelPickerSelection = byId('model-picker-selection');
const modelPickerEffortField = byId('model-picker-effort-field');
const modelPickerEffort = byId('model-picker-effort');
const modelPickerApply = byId('model-picker-apply');
const modelPickerDefault = byId('model-picker-default');
const modelPickerNativeOpen = byId('model-picker-native-open');
const modelPickerNativeNote = byId('model-picker-native-note');
const modelTabs = [...modelPicker.querySelectorAll('[data-model-tab]')];
const renameDialog = byId('rename-dialog');
const renameTitle = byId('rename-title');
const renameGenerate = byId('rename-generate');
const activeGenerate = byId('active-generate');
activeGenerate.append(renameGenerate.querySelector('svg').cloneNode(true));
const renameUndo = byId('rename-undo');
const renameError = byId('rename-error');
const renameCancel = byId('rename-cancel');
const renameSave = byId('rename-save');
const archiveNotices = byId('archive-notices');
const settingsDialog = byId('settings-dialog');
const themeToggle = byId('theme-toggle');
const themeControls = settingsDialog.querySelectorAll('.theme-settings input[type="radio"]');
const themes = new Map();
let activeFamily = 'classic';
let subscription;
const archiveToggle = byId('toggle-archives');
let createHarness = '';
let launchTarget = null;
let launchDefaults = null;
let launchRead = null;
let initialModel = null;
const chooseDirectory = byId('choose-directory');
const directoryDialog = byId('directory-dialog');
const directoryList = byId('directory-list');
const directoryUp = byId('directory-up');
const directoryHome = byId('directory-home');
const directoryHidden = byId('directory-hidden');
const directoryConfirm = byId('directory-confirm');
const surface = byId('terminal-surface');
const terminalFrame = byId('terminal-frame');
const sessionBar = byId('session-bar');
const routePanel = byId('route-panel');
const routeResize = byId('route-resize');
const routeFold = byId('route-fold');
const routeFoldStatus = byId('route-fold-status');
const routeForm = byId('route-form');
const routeAssist = routeForm.querySelector('.route-assist');
const routeEditor = byId('route-editor');
const routeInput = byId('route-draft');
const routeToolbar = byId('route-toolbar');
const routeImageList = byId('route-images');
const routePromptHint = byId('route-prompt-hint');
const routePromptHintText = byId('route-prompt-hint-text');
const routeImageStatus = byId('route-image-status');
const routeSend = byId('route-send');
const codexStopButton = byId('codex-stop');
const replyQuoteBox = byId('reply-quote');
const replyQuoteText = byId('reply-quote-text');
const replyQuoteClear = byId('reply-quote-clear');
let activeTurnInterruptible = false;
let replyQuoteState = null;

function setReplyQuote(quote, sessionId = selected?.id || null) {
  const clean = typeof quote === 'string' ? quote.trim() : '';
  if (!clean) return clearReplyQuote();
  replyQuoteState = { text: clean, sessionId };
  if (replyQuoteText) {
    replyQuoteText.textContent = clean.replace(/\s+/g, ' ');
    replyQuoteText.title = clean;
  }
  if (replyQuoteBox) replyQuoteBox.hidden = false;
  setComposerFolded(false);
  renderRouteControls();
}

function clearReplyQuote() {
  if (!replyQuoteState && (!replyQuoteBox || replyQuoteBox.hidden)) return;
  replyQuoteState = null;
  if (replyQuoteText) {
    replyQuoteText.textContent = '';
    replyQuoteText.removeAttribute('title');
  }
  if (replyQuoteBox) replyQuoteBox.hidden = true;
}

function composeWithReplyQuote(text, targetSessionId, harness = selected?.harness) {
  if (!replyQuoteState) return text;
  if (replyQuoteState.sessionId && targetSessionId && replyQuoteState.sessionId !== targetSessionId) return text;
  const next = harness === 'claude'
    ? '[回复：「' + replyQuoteState.text.replace(/\s+/g, ' ').trim() + '」] ' + text
    : replyQuoteState.text.split(/\r?\n/).map(line => '> ' + line).join('\n') + (text ? '\n\n' + text : '');
  return next.length <= routeInput.maxLength ? next : null;
}

replyQuoteClear?.addEventListener('click', () => {
  clearReplyQuote();
  inlineDraft.field().focus({ preventScroll: true });
});

document.addEventListener('click', event => {
  const target = event.target?.closest?.('.chat-md-image-btn, a.chat-local-image-link');
  if (!target) return;
  const src = target.dataset.localImageSrc;
  if (!src) return;
  if (target.tagName === 'A' && (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0)) return;
  event.preventDefault();
  previewLocalImage(src, target.dataset.localImageAlt || '');
});
const conversationMode = byId('conversation-mode');
try {
  if (localStorage.getItem('supera.view') === 'inbox') conversationMode.value = 'inbox';
} catch { /* Follow tasks by default. */ }
choiceControl(conversationMode, 'view');
const followsTask = () => conversationMode.value === 'follow';
let initialView = true;
let recentTask = '';
const routeFeedback = byId('route-feedback');
const routeFeedbackText = byId('route-feedback-text');
const routePreview = byId('route-preview');
const routeTarget = byId('route-target');
const routeReason = byId('route-reason');
const routeHandoff = byId('route-handoff');
const routeOriginal = byId('route-original');
const routeResume = byId('route-resume');
const routeDismiss = byId('route-dismiss');
const routeKept = byId('route-kept');
const routeCopy = byId('route-copy');
const routeOpenTerminal = byId('route-takeover');
const routeFill = byId('route-fill');
const terminalTab = byId('terminal-tab');
const chatTab = byId('chat-tab');
const sessionMenu = byId('session-menu');
const chatCount = byId('chat-count');
const chatUsage = byId('chat-usage');
const chatPanel = byId('chat-panel');
const chatHistory = byId('chat-history');
const chatScroll = byId('chat-scroll');
const engineIndicator = document.querySelector('.engine');
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
const modes = new Map([['chat', chatTab], ['terminal', terminalTab]]);
const tabs = sessionTabs();
const chatSnapshots = recentChats();
const chatPositions = new Map();
const terminalPositions = new Map();
const chatLabels = {
  ready: '会话就绪',
  starting: '正在启动聊天',
  busy: '正在回复',
  approval: '等待终端确认',
  unavailable: '聊天暂不可用',
};
const folderStorageKey = 'supera.session-folders';
const archiveVisibilityKey = 'supera.show-archives';
const appearanceThemeKey = 'supera.theme';
const themeMeta = document.querySelector('meta[name="theme-color"]');
const routeHeightStorageKey = 'supera.route-editor-height';
const modelHistoryStorageKey = 'supera.model-picker-history';
const modelHistory = new Map();
const maxModelScopes = 12;
const maxModelFavorites = 24;
const maxRecentModels = 12;
const effortLabels = new Map([
  ['default', '默认'], ['none', '无'], ['minimal', '最低'], ['low', '低'], ['medium', '中'], ['high', '高'], ['xhigh', '极高'], ['max', '最高'], ['ultra', '超高'],
]);
const folderStates = new Map();
let showArchives = false;
let preferredRouteHeight = null;
try {
  const height = Number(localStorage.getItem(routeHeightStorageKey));
  if (Number.isFinite(height) && height > 0) preferredRouteHeight = height;
} catch { /* Resizing still works when storage is unavailable. */ }
try {
  showArchives = localStorage.getItem(archiveVisibilityKey) === 'true';
  for (const [key, open] of JSON.parse(localStorage.getItem(folderStorageKey) || '[]')) {
    if (typeof key === 'string' && typeof open === 'boolean') folderStates.set(key, open);
  }
} catch { /* Folder controls also work when storage is unavailable. */ }
try {
  const history = JSON.parse(localStorage.getItem(modelHistoryStorageKey) || '[]');
  if (Array.isArray(history)) for (const entry of history.slice(-maxModelScopes)) {
    if (!entry || !['codex', 'claude', 'pi', 'trae', 'antigravity'].includes(entry.harness) ||
        (entry.provider !== null && !validModelValue(entry.provider))) continue;
    const { harness, provider } = entry;
    modelHistory.set(JSON.stringify([harness, provider]), {
      harness, provider, favorites: modelValues(entry.favorites, maxModelFavorites),
      recent: modelValues(entry.recent, maxRecentModels),
    });
  }
} catch { /* Model history still works when storage is unavailable. */ }

let sessions = [];
let personalModel, trainingStream;
let selected = null;
let activeModelState = null;
// Presentation only. Never pass fallback labels to the picker or its actions.
const recentModelLabels = new Map();
let modelPickerView = null;
let modelAction = null;
let attachment = null;
let detailTerminal = null;
let mode = 'terminal';
let viewRevision = 0;
let sessionOpenRevision = 0;
let routeBusy = false;
let routeComposing = false;
let routeResizeDrag = null;
let routeTargetResult = null;
let routeDraftSession = null;
let routeDraftRecipient = null;
let routeDraftImages = [];
let routeDraftNativeInput = '';
let routeDraftFillUnknown = false;
let routeDraftReason = '';
let trustDraft = null;
let agyWait = null;
let routePrefill = null;
let routePrefillActivity = 0;
let routeEditorRevision = 0;
let submittedRevision;
let routeImages = [];
const inlineDraft = imageComposer(routeInput, routeImageList, {
  getImages: () => routeImages,
  onImages(images) {
    if (routeDraftImages.some(image => !images.includes(image))) routeDraftNativeInput = '';
    routeImages = images;
  },
  onRemove: () => showRouteImageStatus(''),
  onLimit: () => showRouteImageStatus('输入框空间不足，请先缩短文字再添加图片。'),
});
const routeImageRemovals = new Set();
let activeChat = null;
let launchPreview = null;
let switchMotion = null;
let defaultCwd = '';
let listRequest = 0;
let pendingReads = 0;
let listFingerprint = '';
let revealedSession = '';
let creating = false;
let renameTarget = null;
let savingTitle = false;
const pendingArchives = new Set();
const startupLocal = ['127.0.0.1', 'localhost', '[::1]'].includes(location.hostname) &&
  !document.querySelector('script[src="/_phone.mjs"], script[data-supera-ssh]');
const legacyHistory = installLegacyHistory({
  request, markdown,
  current: () => startupLocal && selected?.legacyHistory && !pendingArchives.has(selected.id)
    ? sessions.find(session => sameRecipient(session, selected)) : null,
});
const sessionBrief = installSessionBrief({
  current: () => selected, active: () => activeChat, snapshots: chatSnapshots,
  model: () => inbox.categoryModel(), request,
  jump(id, threadId) {
    selectTab('chat', false);
    if (!activeChat) return;
    activeChat.briefTarget = { id, threadId };
    if (activeChat.verified) revealBriefTarget(activeChat);
  },
});
let workingDirectory = '';
let directoryView = null;
let directoryBase = '';
let lookupTimer, lookupRequest;
function stopLookup() {
  clearTimeout(lookupTimer);
  lookupRequest?.abort();
  lookupRequest = null;
}
let directoryRequest = null;
let sessionSearch = '';
let sessionFilter = '';
let recentSessionIds = [];
let notificationWatcher;
const routeInputHistory = new Map();
let routeHistoryCursor = null;
let drawerOpen = false;
let drawerSwipe = null;

const handoffUI = createHandoffUI({
  scope: () => conversation.handoffScope,
  request, selected: () => selected?.temporary ? null : selected, busy: () => routeBusy || creating, feedback: showRouteFeedback,
  start: startHandoff, cancelSetup: () => { if (selected) openSession(selected, null, { animate: false }); },
  change() {
    renderDirectRouteInput();
    renderRouteControls();
    renderDraftActions();
    if (modelPickerView?.kind === 'managed') renderModelPicker(modelPickerView);
  },
});

function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function toolLabel(id) {
  return tools.get(id)?.label ?? id ?? '终端';
}

function stateLabel(session) {
  return states.get(session.state) ?? ['状态未知', ''];
}

function toolSymbol(id) {
  const symbol = element('span', 'tool-symbol', toolMarks[id] ?? '›_');
  symbol.dataset.tool = id;
  symbol.setAttribute('aria-hidden', 'true');
  return symbol;
}

async function request(path, init, timeoutMs = 12000) {
  const timeout = AbortSignal.timeout(timeoutMs);
  const response = await fetch(path, {
    ...init,
    headers: { Accept: 'application/json', ...init?.headers },
    signal: init?.signal ? AbortSignal.any([init.signal, timeout]) : timeout,
  });
  const data = await response.json();
  if (!response.ok) {
    const error = new Error(data.error || '请求失败');
    if (data.delivery === 'not_sent' || data.delivery === 'unknown') error.delivery = data.delivery;
    throw error;
  }
  return data;
}

function renderToolOptions(harnesses) {
  tools.clear();
  for (const item of harnesses) tools.set(item.id, item);
  const first = harnesses.find(item => item.available);
  createHarness = tools.get(createHarness)?.available ? createHarness : first?.id ?? '';
  const routeTools = harnesses.filter(item => item.available && item.id !== 'shell');
  renderRouteControls();
  ui(byId('empty-message'), routeTools.length ? '直接输入任务，或选择工具新建会话。'
    : first ? '新建终端，选择工作目录后即可开始。' : '当前没有可用工具。');
  const presets = harnesses.map(item => {
    const button = element('button', 'preset');
    button.type = 'button';
    button.disabled = !item.available;
    button.append(toolSymbol(item.id), element('strong', '', item.label));
    button.append(ui(element('span', 'preset-action'), item.available ? '启动' : '不可用'));
    button.addEventListener('click', () => showCreate(item.id));
    return button;
  });
  byId('session-presets').replaceChildren(...presets);
  const directory = byId('empty-directory');
  directory.hidden = !defaultCwd;
  directory.querySelector('code').textContent = defaultCwd;
}

function renderTitle(node, session) {
  // Only translate the built-in placeholder, never a custom title.
  if (session.temporary && session.title === '临时会话') ui(node, '临时会话');
  else node.textContent = session.title;
  return node;
}

const resuming = new Set();
const resumeFailures = new Map();
let resumeSelection = 0;

async function resumeSession(previous, selection) {
  if (resuming.has(previous.id)) return;
  const revision = viewRevision;
  const detail = inbox.selectedId();
  resuming.add(previous.id);
  resumeFailures.delete(previous.id);
  renderSessions(true);
  try {
    const { session } = await request('/api/sessions/' + previous.id + '/resume', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-SuperA-Local': '1' },
      body: JSON.stringify({ createdAt: previous.createdAt }),
    }, 30000);
    await refreshSessions();
    const current = sessions.find(s => sameRecipient(s, session));
    if (selection !== resumeSelection || revision !== viewRevision || detail !== inbox.selectedId() ||
        !current || current.archived || current.state === 'finished' || routeBusy) return;
    openSession(current, findSessionRow(current.id), { animate: false });
  } catch (error) {
    resumeFailures.set(previous.id, error.name === 'TimeoutError' ? '原生工具尚未就绪，请稍后再点一次。' : error.message);
  } finally {
    resuming.delete(previous.id);
    renderSessions(true);
  }
}

function syncHighlightedSessionRow() {
  const highlighted = selected || sessions.find(s => s.id === inbox.selectedId());
  const activeKey = sessionFolderKey(highlighted);
  const activeSession = highlighted ? JSON.stringify([highlighted.id, activeKey]) : '';
  const changed = activeSession !== revealedSession;
  for (const current of list.querySelectorAll('[data-session-id][aria-current="true"]')) {
    if (current.dataset.sessionId !== highlighted?.id) current.setAttribute('aria-current', 'false');
  }
  const row = highlighted && findSessionRow(highlighted.id);
  if (row) {
    row.setAttribute('aria-current', 'true');
    const folder = row.closest('details');
    if (changed && folder) folder.open = true;
    if (changed) row.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'instant' });
  }
}

function rowVisualState(session) {
  const [state, tone] = stateLabel(session);
  const harness = toolLabel(session.harness);
  const scope = { codex: '原生归档', workspace: 'SuperA 归档', pending: '原生归档待确认' };
  const pending = resuming.has(session.id);
  const failure = session.resumable && resumeFailures.get(session.id);
  const detail = session.archived ? scope[session.archiveScope] || '已归档'
    : session.resumable ? (pending ? '正在恢复…' : '点击恢复对话') : state;
  const label = [session.title, harness, detail, session.chat && '可对话'].filter(Boolean).join(' · ');
  const enLabel = [session.title, harness, translateLabel(detail), session.chat && 'Chat available'].filter(Boolean).join(' · ');
  const age = session.resumable ? (pending ? '正在恢复…' : failure ? '重试' : '待恢复') : sessionAge(session.updatedAt);
  return { tone, harness, pending, failure, label, enLabel, age };
}

function sessionRow(session) {
  const { tone, harness, pending, failure, label, enLabel, age } = rowVisualState(session);
  const entry = element('div', 'session-entry');
  // Keep bound metadata mutable so in-place poll updates reuse the DOM node
  // without breaking clicks, hover states, or sameRecipient checks.
  let boundSession = session;
  let openCurrentRow = null;
  const onCurrent = action => () => {
    const current = sessions.find(item => item.id === boundSession.id);
    if (!current || !!boundSession.archived !== !!current.archived) return;
    if (sameRecipient(boundSession, current)) return void action(current);
    // For opening a row, allow a live session at the same id whose metadata
    // (such as cwd/revision) just refreshed between polls instead of silently
    // swallowing the user's click; destructive actions still require exact match.
    if (action === openCurrentRow && !current.temporary && !boundSession.temporary && current.harness === boundSession.harness) {
      action(current);
    }
  };
  const row = element(session.archived ? 'div' : 'button', 'session-row');
  row.dataset.sessionId = session.id;
  ui(row, label, 'title', enLabel);
  ui(row, label, 'aria-label', enLabel);
  const harnessBadge = element('span', 'row-harness');
  harnessBadge.dataset.tool = session.harness || 'api';
  harnessBadge.setAttribute('aria-hidden', 'true');
  harnessBadge.append(icon(session.harness || 'api'));
  const titleNode = renderTitle(element('span', 'row-title'), session);
  const ageNode = ui(element('span', 'row-age'), age || harness);
  row.append(harnessBadge, titleNode, ageNode);
  entry.append(row);
  let status = null;
  let rename = null;
  if (!session.archived) {
    row.type = 'button';
    if (pending) row.setAttribute('aria-busy', 'true');
    if (failure) {
      const notice = element('p', 'resume-error');
      notice.setAttribute('role', 'status');
      entry.append(ui(notice, failure));
    }
    row.setAttribute('aria-current', String((selected?.id || inbox.selectedId()) === session.id));
    status = element('span', 'status-dot');
    status.dataset.tone = tone;
    status.setAttribute('aria-hidden', 'true');
    harnessBadge.append(status);
    openCurrentRow = current => {
      personalModel?.close();
      if (resuming.has(current.id)) return;
      const selection = ++resumeSelection;
      if (current.resumable) return void resumeSession(current, selection);
      if (!composingNew && !selected && !followsTask() && ordinaryTask(current)) {
        setDrawer(false);
        inbox.inspect(current.id);
      } else if (selected?.id !== current.id) openSession(current, row, { animate: false });
      else { setDrawer(false); focusSessionInput(); }
    };
    const activateRow = onCurrent(openCurrentRow);
    let rowTap = null;
    let rowPointerActivated = false;
    row.addEventListener('pointerdown', event => {
      rowTap = null;
      rowPointerActivated = false;
      if (!event.isPrimary || event.button !== 0 || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
      if (row.draggable) return;
      // On desktop mouse/trackpad pointers outside inbox drag mode, switch immediately
      // on pointerdown (matching top mode tabs) so macOS WKWebView never drops a light
      // tap to hover reflow, slight pointer drift, or a concurrent poll refresh.
      // When in the combined inbox view (where dragging a row into the composer is
      // active), wait for pointerup so dragging does not immediately inspect the row.
      const inboxDragEligible = Boolean(
        !composingNew && !selected && !followsTask() &&
        !row.closest('[data-folder="temporary"]') &&
        workspace.dataset.inbox === 'true' && workspace.dataset.view === 'inbox',
      );
      if (event.pointerType !== 'touch' && !inboxDragEligible) {
        rowPointerActivated = true;
        activateRow();
        return;
      }
      rowTap = { pointerId: event.pointerId, x: event.clientX, y: event.clientY, time: Date.now() };
    });
    row.addEventListener('pointerup', event => {
      const tap = rowTap;
      rowTap = null;
      if (!tap || event.pointerId !== tap.pointerId || !event.isPrimary || event.button !== 0) return;
      if (Math.hypot(event.clientX - tap.x, event.clientY - tap.y) > 12) return;
      if (Date.now() - tap.time > 600) return;
      rowPointerActivated = true;
      activateRow();
    });
    row.addEventListener('pointercancel', () => { rowTap = null; });
    row.addEventListener('click', () => {
      if (rowPointerActivated) {
        rowPointerActivated = false;
        return;
      }
      activateRow();
    });
    rename = element('button', 'session-rename');
    rename.type = 'button';
    rename.disabled = pending;
    rename.dataset.renameSessionId = session.id;
    ui(rename, '重命名会话', 'title');
    ui(rename, '重命名：' + session.title, 'aria-label');
    rename.append(activeRename.firstElementChild.cloneNode(true));
    rename.addEventListener('click', onCurrent(current => showRename(current)));
    entry.append(rename);
    if (ordinaryTask(session)) conversation.paired?.row(entry, session);
  }
  const archive = element('button', 'session-archive');
  archive.type = 'button';
  archive.dataset.archiveSessionId = session.id;
  ui(archive, session.archived ? '取消归档' : '归档会话', 'title');
  ui(archive, (session.archived ? '恢复：' : '归档：') + session.title, 'aria-label');
  archive.append(byId(session.archived ? 'restore-icon' : 'archive-icon').content.cloneNode(true));
  archive.disabled = pending || pendingArchives.has(session.id);
  archive.addEventListener('click', onCurrent(current => toggleArchive(current)));
  entry.append(archive);
  entry._updateSession = next => {
    boundSession = next;
    const state = rowVisualState(next);
    ui(row, state.label, 'title', state.enLabel);
    ui(row, state.label, 'aria-label', state.enLabel);
    renderTitle(titleNode, next);
    ui(ageNode, state.age || state.harness);
    if (status) status.dataset.tone = state.tone;
    if (!next.archived) {
      if (state.pending) row.setAttribute('aria-busy', 'true');
      else row.removeAttribute('aria-busy');
      row.setAttribute('aria-current', String((selected?.id || inbox.selectedId()) === next.id));
      const existingNotice = entry.querySelector('.resume-error');
      if (state.failure) {
        if (existingNotice) ui(existingNotice, state.failure);
        else {
          const notice = element('p', 'resume-error');
          notice.setAttribute('role', 'status');
          row.after(ui(notice, state.failure));
        }
      } else existingNotice?.remove();
    }
    if (rename) {
      rename.disabled = state.pending;
      ui(rename, '重命名：' + next.title, 'aria-label');
    }
    archive.disabled = state.pending || pendingArchives.has(next.id);
    ui(archive, (next.archived ? '恢复：' : '归档：') + next.title, 'aria-label');
  };
  return entry;
}

function sessionFolderKey(session) {
  if (session?.archived) return 'archived';
  if (session?.temporary) return 'temporary';
  if (session?.state === 'finished' && !session.resumable) return 'finished';
  return session?.category ? 'category:' + session.category : 'uncategorized';
}

function rememberFolderState(folder) {
  const key = folder.dataset.folder;
  if (folderStates.get(key) === folder.open) return;
  folderStates.set(key, folder.open);
  try { localStorage.setItem(folderStorageKey, JSON.stringify([...folderStates])); } catch { /* Keep the in-memory preference. */ }
}

function renderSessionFolder(key, label, items, reveal) {
  const secondary = key === 'finished' || key === 'archived';
  const folder = element('details', secondary ? 'session-folder ' + key + '-sessions' : 'session-folder');
  folder.dataset.folder = key;
  if (key.startsWith('category:')) folder.style.setProperty('--folder-hue', categoryColor(label));
  folder.open = reveal || (folderStates.get(key) ?? (key !== 'finished'));
  const summary = element('summary', 'folder-toggle');
  if (key.startsWith('category:')) summary.title = label;
  else ui(summary, label, 'title');
  const icon = element('span', 'folder-icon');
  icon.setAttribute('aria-hidden', 'true');
  icon.append(byId('folder-open-icon').content.cloneNode(true));
  const name = element('span', 'folder-name', label);
  if (!key.startsWith('category:')) ui(name, label);
  summary.append(icon, name, element('span', 'session-count', items.length));
  if (key.startsWith('category:')) {
    const actions = element('span', 'category-actions');
    const create = element('button', 'category-create');
    create.type = 'button';
    create.disabled = newSession.disabled;
    for (const attr of ['title', 'aria-label']) {
      ui(create, '在「' + label + '」中新建会话', attr, 'New session in “' + label + '”');
    }
    create.append(newSession.firstElementChild.cloneNode(true));
    create.addEventListener('click', event => {
      event.preventDefault();
      event.stopPropagation();
      showCreate(undefined, label);
    });
    const edit = element('button', 'session-rename category-rename');
    edit.type = 'button';
    ui(edit, '重命名分类', 'title');
    ui(edit, '重命名分类 ' + label, 'aria-label');
    edit.append(activeRename.firstElementChild.cloneNode(true));
    edit.addEventListener('click', event => {
      event.preventDefault();
      event.stopPropagation();
      showRename({ title: label }, { category: label });
    });
    actions.append(create, edit);
    summary.append(actions);
  }
  const rows = element('div', 'folder-sessions');
  for (const item of items) {
    const entry = sessionRow(item);
    rows.append(entry);
    if (conversation.subtasks && item.subtasks?.length) rows.append(conversation.subtasks.group(item, entry));
  }
  folder.append(summary, rows);
  folder.addEventListener('toggle', () => {
    if (folder.isConnected) rememberFolderState(folder);
  });
  return folder;
}

function sessionSearchText(session) {
  const recent = chatSnapshots.get(session)?.messages?.slice(-32).map(m => m.text).join('\n');
  return [recent, inbox.searchText(session.id)].filter(Boolean).join('\n');
}

function visibleSessions() {
  const listed = filterSessions(sessions, sessionFilter, showArchives);
  if (!sessionSearch) return listed;
  return matchingSessions(listed, sessionSearch, recentSessionIds, sessionSearchText);
}

const paintSessionList = keepPressTarget(list, renderSessionList);
let listStructureKey = '';

function renderSessions(force = false) {
  conversation.permissions?.main(selected);
  conversation.paired?.update();
  if (startupLocal) {
    const link=byId('rsi-last-chat');
    const recent=sessions.filter(s=>s.chat && s.state!=='finished' && trainingTag(s))
      .sort((a,b)=>b.createdAt-a.createdAt)[0];
    link.hidden=!recent;
    link.title=recent?.title || '';
    link.onclick=recent?()=>{
      if (!openTrainingChat(recent)) showRouteFeedback('请先处理当前草稿，再打开训练会话。','notice');
    }:null;
  }
  // Update selection highlight immediately even while keepPressTarget defers full DOM repaints,
  // so clicking a sidebar row gives instant visual feedback without a 120ms lag.
  syncHighlightedSessionRow();
  paintSessionList(force);
}

function renderSessionList(force) {
  const unarchived = sessions.filter(session => !session.archived);
  const hasArchives = unarchived.length < sessions.length;
  const visible = visibleSessions();
  const fingerprint = JSON.stringify([showArchives, sessionSearch, sessionFilter, sessionSearch && visible.map(item => item.id), Math.floor(Date.now() / 60000), sessions, [...tools.values()].map(item => [item.id, item.label])]);
  const highlighted = selected || sessions.find(s => s.id === inbox.selectedId());
  const activeKey = sessionFolderKey(highlighted);
  const activeSession = highlighted ? JSON.stringify([highlighted.id, activeKey]) : '';
  const reveal = activeSession !== revealedSession;
  revealedSession = activeSession;
  const active = selected?.id || inbox.selectedId();
  if (reveal) {
    for (const current of list.querySelectorAll('[data-session-id][aria-current="true"]')) {
      if (current.dataset.sessionId !== active) current.setAttribute('aria-current', 'false');
    }
    const row = active && findSessionRow(active);
    if (row) {
      row.setAttribute('aria-current', 'true');
      row.closest('details').open = true;
      row.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'instant' });
    }
  }
  if (!force && fingerprint === listFingerprint) return;
  const structureKey = JSON.stringify([
    showArchives, sessionSearch, sessionFilter, Boolean(conversation.paired),
    visible.map(s => [
      s.id, sessionFolderKey(s), s.harness, s.createdAt, s.revision || '', s.cwd || '',
      Boolean(s.archived), Boolean(s.temporary), ordinaryTask(s), Boolean(s.subtasks?.length),
      s.subtasks?.map(t => [t.id, t.state, t.title, t.archived, t.finished]) || null,
    ]),
  ]);
  listFingerprint = fingerprint;
  byId('session-count').textContent = visible.length;
  byId('session-count').hidden = false;
  // When only live metadata (updatedAt, state, title, minute tick) changed and the
  // folder/row layout is identical, patch rows in place instead of destroying DOM nodes.
  if (!force && structureKey === listStructureKey && visible.length) {
    let patchedAll = true;
    for (const session of visible) {
      const row = findSessionRow(session.id);
      const entry = row?.parentElement;
      if (typeof entry?._updateSession === 'function') entry._updateSession(session);
      else { patchedAll = false; break; }
    }
    if (patchedAll) {
      if (reveal && highlighted) {
        const row = findSessionRow(highlighted.id);
        if (row) {
          row.closest('details').open = true;
          row.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'instant' });
        }
      }
      return;
    }
  }
  listStructureKey = structureKey;
  for (const folder of list.querySelectorAll('[data-folder]')) rememberFolderState(folder);
  const sessionFolders = new Map();
  for (const session of visible) {
    const key = sessionFolderKey(session);
    const label = key === 'archived' ? '已归档' : key === 'temporary' ? '临时会话'
      : key === 'finished' ? '已退出' : session.category || '默认工作区';
    const folder = sessionFolders.get(key) ?? { label, items: [] };
    folder.items.push(session);
    sessionFolders.set(key, folder);
  }
  const folders = [];
  const order = [...sessionFolders.keys()].filter(key => key.startsWith('category:'));
  order.sort((a, b) => a.localeCompare(b, 'zh-CN'));
  for (const key of ['temporary', ...order, 'uncategorized', 'finished', 'archived']) {
    const folder = sessionFolders.get(key);
    if (folder) folders.push(renderSessionFolder(key, folder.label, folder.items, reveal && activeKey === key));
  }
  const focused = document.activeElement;
  const focusedId = list.contains(focused) ? focused.dataset.sessionId || focused.dataset.renameSessionId || focused.dataset.archiveSessionId : null;
  const focusedFolder = list.contains(focused) && focused.matches('summary') ? focused.parentElement.dataset.folder : null;
  const empty = sessionSearch ? '没有匹配的会话'
    : sessionFilter === 'running' ? '没有运行中的会话'
    : sessionFilter === 'archive' ? '没有已归档的会话'
    : hasArchives ? '没有未归档会话' : '还没有会话';
  list.replaceChildren(...(folders.length ? folders : [ui(element('p', 'rail-message'), empty)]));
  if (focusedId) {
    const row = findSessionRow(focusedId);
    const folder = row?.closest('details');
    const action = focused.dataset.renameSessionId ? '.session-rename' : focused.dataset.archiveSessionId ? '.session-archive' : '';
    const control = action ? row?.parentElement.querySelector(action) : row;
    (folder?.open ? control : folder?.querySelector('summary'))?.focus({ preventScroll: true });
  } else if (focusedFolder) {
    folders.find(folder => folder.dataset.folder === focusedFolder)?.querySelector('summary').focus({ preventScroll: true });
  }
  if (reveal && selected) findSessionRow(selected.id)?.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'instant' });
}

function findSessionRow(id) {
  return [...list.querySelectorAll('[data-session-id]')].find(row => row.dataset.sessionId === id);
}

function sessionIsArchived(session) {
  return sessions.find(item => item.id === session.id)?.archived ?? session.archived;
}

async function refreshSessions() {
  const requestId = ++listRequest;
  ++pendingReads;
  try {
    const active = selected ? '?active=' + encodeURIComponent(selected.id) : '';
    const data = await request('/api/sessions' + active);
    if (requestId !== listRequest) return;
    sessions = startup.sync(data, newSessionHarness, startupLocal, selected, !composingNew && !routeBusy && !routeDraftSession);
    legacyHistory.sync();
    chatSnapshots.retain(sessions);
    pruneTerminalPool(sessions);
    handoffUI.configure(data);
    syncExtensions(data.extensions, data.desktopWindow, needsSetup(data.harnesses, sessions));
    const changed = JSON.stringify([...tools.values()]) !== JSON.stringify(data.harnesses) || defaultCwd !== data.defaultCwd;
    defaultCwd = data.defaultCwd ?? '';
    if (changed) renderToolOptions(data.harnesses);
    subscription?.refresh(tools);
    inbox.configure(data.router, engineIndicator.dataset.ready === 'false');
    inbox.update(sessions);
    if (initialView) {
      initialView = false;
      if (followsTask() && !selected && !routeBusy && !viewRevision) showLatestTask(false);
    }
    syncSubtasks();
    engineIndicator.dataset.ready = 'true';
    byId('list-error').hidden = true;
    if (selected) {
      const before = selected;
      const current = sessions.find(item => item.id === selected.id);
      const stale = (before.temporary || current?.temporary) && (!sameRecipient(before, current) || current.archived);
      if (current && !stale) selected = current;
      if (stale) leaveTemporary();
      else if (selected.archived) clearSessionSelection();
      else if (!sameRecipient(before, selected) && !handoffUI.pending?.sending) reopenTool(selected);
      else {
        renderSessionHeader();
        const changed = selected.state !== before.state || selected.updatedAt !== before.updatedAt;
        if (changed) {
          if (activeChat && routeDraftSession && selected.state !== before.state) renderChatStatus(activeChat);
          conversation.sessionMessage?.(activeChat);
          refreshChat();
        }
        if (changed || mode === 'terminal' || !activeModelState?.checked || Date.now() - activeModelState.checked >= 30000) {
          void refreshActiveModel();
        }
        if (mode !== 'terminal' && !selected.chat) switchMode('terminal');
      }
    }
    renderDraftActions();
    renderRouteTarget();
    renderSessions();
    noteSessionActivity();
    // Only a fresh inventory can release a deferred send. Consume it before
    // planRoute renders again, and pin the original session instead of routing.
    if (agyWait && agyReadyState(sessions.find(s => sameRecipient(routeDraftSession, s))?.state) &&
        !cannotSubmitDraft() && !document.hidden && !document.querySelector('dialog[open]')) {
      stopAgyWait();
      void planRoute(true);
    }
  } catch (error) {
    if (requestId !== listRequest) return;
    engineIndicator.dataset.ready = 'false';
    renderDirectRouteInput();
    const message = byId('list-error');
    ui(message, '读取会话失败 · ' + error.message);
    message.hidden = false;
    if (!listFingerprint) list.replaceChildren(ui(element('p', 'rail-message'), '暂时无法读取会话'));
  } finally {
    --pendingReads;
  }
}

function pickerModelId(state) {
  return state?.recent && state.display ? state.display.id : state?.model ?? null;
}

function modelLabel(state) {
  if (!state.display && selected?.harness === 'antigravity' && state.model?.includes('/')) return '已选模型';
  if (state.display?.variants) return state.display.source.title;
  return (state.display?.label || state.model)?.split(' · ')[0].replace(
    /^(?:codex\/)?gpt-(\d+\.\d+)-(astra|sol|luna|terra)$/i,
    (_, number, family) => 'GPT-' + number + ' ' + family[0].toUpperCase() + family.slice(1));
}

function rememberModelLabel(state) {
  clearTimeout(state.retry);
  state.missing = false;
  state.checked = Date.now();
  if (!state.key || !state.model) return;
  recentModelLabels.delete(state.key);
  recentModelLabels.set(state.key, { label: modelLabel(state), at: state.checked });
  if (recentModelLabels.size > 32) recentModelLabels.delete(recentModelLabels.keys().next().value);
}

function paintSessionModel() {
  activeModel.hidden = activeModelState === null;
  if (!activeModelState) {
    ui(activeModelName, '');
    ui(activeModelSource, '');
    activeModelSource.hidden = true;
    activeModel.removeAttribute('title');
    activeModel.removeAttribute('aria-label');
    return;
  }
  const state = activeModelState;
  const { model, recent, effort } = state;
  const cached = !model && recentModelLabels.get(state.key);
  const last = cached && Date.now() - cached.at < 5 * 60_000 ? cached.label : '';
  const hint = !model && (last || state.launchLabel || state.configuredLabel);
  const text = (model && modelLabel(state)) || hint || (model === undefined ? '—' : '选择模型');
  const source = hint ? (last ? '最近使用' : state.launchLabel ? '启动模型' : '配置默认')
    : model && recent ? '最近使用' : (effortLabels.get(effort) || effort || '');
  const label = model ? (recent ? '终端最近使用的模型 ' : '当前会话模型 ') + (selected?.harness === 'antigravity' ? text : model)
    : hint ? source + ' · ' + hint + ' · 当前模型尚未确认'
    : model === undefined ? '正在读取当前会话模型' : '当前模型尚未确认';
  activeModel.dataset.known = String(Boolean(model));
  const tool = tools.get(selected?.harness)?.label;
  if (original(activeModelName) !== text) ui(activeModelName, text, '', model || hint ? text : undefined);
  if (original(activeModelSource) !== source) ui(activeModelSource, source);
  activeModelSource.hidden = !source || (!hint && (modelPickerKind() === 'managed' || selected?.harness === 'antigravity'));
  ui(activeModel, tool ? tool + ' · ' + label : label, 'title');
  ui(activeModel, original(activeModel, 'title'), 'aria-label');
}

function renderActiveModel() {
  renderModelTrigger();
  if (!activeModelState || launchTarget) return;
  const view = modelPickerView;
  if (view?.kind === 'native' && modelPickerOwns(view) && view.id === activeModelState.id) {
    const { recent } = activeModelState;
    const pickerId = pickerModelId(activeModelState);
    if (view.model === pickerId && view.recent === recent && view.effort === activeModelState.effort) return;
    view.effort = activeModelState.effort;
    view.model = pickerId;
    view.recent = recent;
    renderModelPicker(view);
  }
}

function resetModelControls(state) {
  state.controlsChecked = 0;
  state.fast = undefined;
  state.efforts = [];
}

// Terminal mode stops the full chat stream. Fetch numeric counters only.
async function refreshTerminalUsage(state) {
  if (!state || mode !== 'terminal' || !selected?.chat ||
      state.readingUsage || Date.now() - (state.usageAt || 0) < 5000) return;
  state.readingUsage = true;
  state.usageAt = Date.now();
  const revision = viewRevision;
  try {
    const data = await request('/api/sessions/' + encodeURIComponent(state.id) + '/chat?view=usage', {}, 5000);
    if (state === activeModelState && mode === 'terminal' && selected?.id === state.id && revision === viewRevision) {
      renderUsage(chatUsage, data);
    }
  } catch {
    if (state === activeModelState && mode === 'terminal' && revision === viewRevision) renderUsage(chatUsage, null);
  } finally {
    state.readingUsage = false;
  }
}

async function refreshActiveModel() {
  const id = selected && !selected.archived && selected.state !== 'finished' &&
    ['codex', 'claude', 'pi', 'antigravity'].includes(selected.harness) ? selected.id : null;
  const key = id && draftKeyFor(selected);
  if ((activeModelState?.key ?? null) !== key) {
    clearTimeout(activeModelState?.retry);
    activeModelState?.pending?.abort();
    activeModelState = id ? { id, key, model: undefined, recent: false, pending: null } : null;
    renderActiveModel();
  }
  const state = activeModelState;
  void refreshTerminalUsage(state);
  if (!state || state.pending || modelAction?.state === state) return;
  clearTimeout(state.retry);
  const pending = new AbortController();
  state.pending = pending;
  let observed = false;
  try {
    // Piggyback on the existing session poll and limit capability reads.
    const controls = modelPickerKind() === 'managed' && selected.state !== 'working' &&
      (!state.controlsChecked || Date.now() - state.controlsChecked >= 60000);
    const path = '/api/sessions/' + encodeURIComponent(id) + '/model' + (controls ? '?controls=1' : '');
    const headers = startupLocal && selected.harness === 'claude' ? { 'X-SuperA-Local': '1' } : {};
    const { model, source, effort, display, fast, efforts, launchLabel, configuredLabel, quota, picker, authError } =
      await request(path, { signal: pending.signal, headers }, 6000);
    if (state.pending !== pending || state !== activeModelState) return;
    const next = typeof model === 'string' ? model.trim() : '';
    state.quota = quota || null;
    state.picker = picker === true;
    state.authError = authError === true;
    state.launchLabel = validModelValue(launchLabel) ? launchLabel.split(' · ')[0] : null;
    state.configuredLabel = validModelValue(configuredLabel) ? configuredLabel.split(' · ')[0] : null;
    if (!validModelValue(next) || /^(unknown|none|no-model|synthetic)$/i.test(next)) return;
    const nextEffort = validModelValue(effort) ? effort : null;
    if (selected?.harness === 'claude') {
      state.display = validModelValue(display?.id) && validModelValue(display.label) ? display : null;
    } else if (selected?.harness === 'antigravity' && display?.id === next && validModelValue(display.label)) {
      state.display = display;
    } else if (selected?.harness === 'antigravity' && state.display &&
        agyModelMatches(state.display, { model: next, effort: nextEffort || state.display.defaultEffort })) {
      if (nextEffort && state.display.variants?.has(nextEffort)) state.display = state.display.variants.get(nextEffort);
    } else if (state.model !== next) state.display = null;
    if (state.model !== next || selected?.state === 'working') resetModelControls(state);
    state.model = next;
    state.recent = source === 'recent';
    state.effort = nextEffort || (selected?.harness === 'antigravity' && state.display?.defaultEffort) || null;
    observed = true;
    rememberModelLabel(state);
    if (controls && selected?.state !== 'working') {
      state.controlsChecked = Date.now();
      state.fast = fast;
      state.efforts = modelValues(efforts, 20);
    }
  } catch {
    // A transient read failure and an empty snapshot both lack a live model.
  } finally {
    if (state.pending === pending && state === activeModelState && selected?.id === id) {
      state.pending = null;
      if (!observed) {
        resetModelControls(state);
        state.model = state.display = state.effort = null;
        state.recent = false;
        state.checked = 0;
        // One quick retry per outage. Further reads follow normal session polls.
        if (!state.missing && !selected.legacyHistory) {
          state.retry = setTimeout(() => {
            if (state === activeModelState && !document.hidden) void refreshActiveModel();
          }, 1200);
        }
        state.missing = true;
      }
      renderActiveModel();
    }
  }
}

function modelPickerKind() {
  if (!selected || selected.archived || selected.state === 'finished') return '';
  if (selected.harness === 'codex' && selected.chat) return 'managed';
  if (['claude', 'pi', 'antigravity'].includes(selected.harness)) return 'native';
  return selected.harness === 'shell' ? '' : 'browse';
}

function renderAgyRoute() {
  const state = activeModelState;
  agyRoute.hidden = selected?.harness !== 'antigravity' || !state || state.id !== selected.id || !!launchTarget;
  if (agyRoute.hidden) return;
  const gateway = state.display?.channel || state.display?.source?.gateway;
  const channel = gateway || (state.model?.includes('/') ? '渠道待确认' : '原生');
  const name = state.model ? modelLabel(state) : '选择模型';
  const quota = state.quota;
  agyRoute.disabled = Boolean(modelAction);
  agyRoute.setAttribute('aria-expanded', String(modelPicker.open && modelPickerView?.trigger === agyRoute));
  agyRoute.dataset.quota = String(Boolean(quota || state.authError));
  ui(byId('agy-route-name'), name);
  ui(byId('agy-route-channel'), state.authError ? channel + ' · 认证失败' : quota ? (gateway ? channel + ' · 额度提示' : '额度提示') : state.model ? channel : '切换');
  ui(agyRoute, [name, state.model && channel, state.authError && '网关拒绝了本次请求的认证', quota && '终端曾提示个人额度用尽',
    quota?.reset, '切换会话模型'].filter(Boolean).join(' · '), 'title');
}

agyRoute.addEventListener('click', () => {
  if (selected?.harness === 'antigravity' && !modelAction && modelPickerKind() === 'native') {
    openModelPicker('native', 'antigravity', 'home', agyRoute);
  }
});
agyReload.addEventListener('click', () => {
  const view = modelPickerView;
  if (!view?.reloadId || !modelPickerOwns(view) || modelAction) return;
  void applySessionModel(view, { model: view.reloadId, reload: true }, agyReload);
});

function renderModelTrigger() {
  renderSessionTool();
  syncLaunchTarget();
  renderAgyRoute();
  if (!launchTarget) paintSessionModel();
  const kind = launchTarget ? (readableCatalogs.has(launchTarget.harness) ? 'launch' : '') : modelPickerKind();
  modelField.hidden = !kind && Boolean(launchTarget || !activeModelState);
  activeModelControl.hidden = modelField.hidden;
  const agy = kind === 'native' && selected.harness === 'antigravity';
  const state = launchTarget ? launchModelState()
    : (kind === 'managed' || agy) && activeModelState?.id === selected.id ? activeModelState : null;
  const pending = Boolean(modelAction || (launchTarget && (routeBusy || creating)));
  modelFast.hidden = typeof state?.fast !== 'boolean';
  modelFast.dataset.fast = String(state?.fast === true);
  const speed = state?.fast ? 'Fast 模式' : '标准速度';
  for (const attr of ['title', 'aria-label']) {
    ui(modelFast, '响应速度 · ' + speed, attr, 'Response speed · ' + translateLabel(speed));
  }
  const effort = effortLabels.get(state?.effort) || state?.effort || '默认';
  const agyHasEffort = agy && (!state?.display || Boolean(state.display.efforts?.length));
  modelEffort.hidden = !state?.model || (!state.effort && !state.efforts?.length && !agyHasEffort);
  // Native variants are looked up on demand, never on every session poll.
  modelEffort.disabled = pending || (!agy && !state?.efforts?.length);
  ui(modelEffort, effort);
  ui(modelEffort, !agy && modelEffort.disabled ? 'Codex 暂未提供此模型的可选推理等级。' : '推理等级', 'title');
  ui(modelEffort, '推理等级 · ' + effort, 'aria-label', 'Reasoning effort · ' + translateLabel(effort));
  modelFast.disabled = pending;
  if (launchTarget) {
    activeModel.hidden = !kind;
    activeModelSource.hidden = true;
    activeModel.dataset.known = String(Boolean(state));
    const name = state?.source.title;
    ui(activeModelName, name || '默认模型', '', name);
    const detail = state ? [name, sourceLabel(state.source), !state.source.gateway && state.id].filter(Boolean).join(' · ') : '默认模型';
    const scope = composingNew ? '' : '新任务 · ' + toolLabel(launchTarget.harness) + ' · ';
    const en = composingNew ? '' : 'New tasks · ' + toolLabel(launchTarget.harness) + ' · ';
    for (const attr of ['title', 'aria-label']) ui(activeModel, scope + detail, attr, en + (state ? detail : 'Default model'));
  } else if (!activeModelState) {
    activeModel.hidden = !kind;
    ui(activeModelName, kind ? '选择模型' : '');
  }
  const label = kind === 'browse' || launchTarget ? '选择模型' : '切换当前会话模型';
  activeModelToggle.hidden = !kind;
  activeModelToggle.disabled = pending;
  const title = original(activeModel, 'title');
  ui(activeModelToggle, title ? title + '\n' + label : label, 'title',
    title ? translateLabel(title) + '\n' + translateLabel(label) : undefined);
  ui(activeModelToggle, label, 'aria-label');
  activeModelToggle.setAttribute('aria-busy', String(pending));
  for (const button of [activeModelToggle, modelFast, modelEffort]) {
    button.setAttribute('aria-expanded', String(modelPicker.open && modelPickerView?.trigger === button));
  }
}

function placeModelPicker() {
  if (!modelPicker.open) return;
  const launch = modelPickerView?.kind === 'launch';
  const trigger = modelPickerView?.trigger || activeModelToggle;
  const anchor = trigger.getBoundingClientRect();
  const viewport = window.visualViewport;
  const edge = (viewport?.offsetTop || 0) + 8;
  const bottom = (viewport ? viewport.offsetTop + viewport.height : innerHeight) - 8;
  const above = anchor.top - 5 - edge;
  const below = bottom - anchor.bottom - 5;
  // The new composer is centered. Keep the menu on the same side as the
  // catalog loads, search results shrink or the user drills into sources.
  if (launch) modelPicker.style.setProperty('--launch-height', Math.max(230, above, below) + 'px');
  const popup = { width: modelPicker.offsetWidth, height: modelPicker.offsetHeight };
  const left = modelPickerView?.page === 'full' ? anchor.left : anchor.right - popup.width;
  const openBelow = launch ? below > above : below >= popup.height;
  const top = openBelow ? anchor.bottom + 5 : anchor.top - 5 - popup.height;
  modelPicker.style.top = Math.max(edge, Math.min(top, bottom - popup.height)) + 'px';
  modelPicker.style.left = Math.max(8, Math.min(left, innerWidth - popup.width - 8)) + 'px';
}

function setModelPickerStatus(message, error = false) {
  ui(modelPickerStatus, message);
  modelPickerStatus.hidden = !message;
  modelPickerStatus.dataset.error = String(error);
  placeModelPicker();
}

function isCurrentModelView(view) {
  if (view.kind === 'launch') return view.target === launchTarget;
  if (view.route) return view.trigger.isConnected;
  return view.id === selected?.id && view.revision === viewRevision;
}

function modelPickerOwns(view) {
  return modelPickerView === view && isCurrentModelView(view);
}

function closeModelPicker(restoreFocus = true) {
  pickerTools.hidePopover();
  const view = modelPickerView;
  if (!view) return;
  modelPickerView = null;
  view.read?.abort();
  modelPicker.close();
  if (view.route) {
    view.trigger.setAttribute('aria-expanded', 'false');
    if (restoreFocus) view.trigger.focus({ preventScroll: true });
    return;
  }
  renderModelTrigger();
  if (restoreFocus && isCurrentModelView(view) && !modelAction) {
    (view.trigger.hidden || view.trigger.disabled ? activeModelToggle : view.trigger).focus({ preventScroll: true });
  }
}

function validModelValue(value) {
  return typeof value === 'string' && value.length <= 200 && value === value.trim() &&
    Boolean(value) && !/[\u0000-\u001f\u007f-\u009f]/u.test(value);
}

function modelValues(values, limit) {
  return Array.isArray(values) ? [...new Set(values.filter(validModelValue))].slice(0, limit) : [];
}

function modelPickerHistory(view) {
  const { harness, provider } = view;
  return modelHistory.get(JSON.stringify([harness, provider])) ?? { harness, provider, favorites: [], recent: [] };
}

function saveModelPickerHistory(entry) {
  const key = JSON.stringify([entry.harness, entry.provider]);
  modelHistory.delete(key);
  modelHistory.set(key, entry);
  while (modelHistory.size > maxModelScopes) modelHistory.delete(modelHistory.keys().next().value);
  try { localStorage.setItem(modelHistoryStorageKey, JSON.stringify([...modelHistory.values()])); }
  catch { /* Keep the current model history in memory. */ }
}

function modelPickerChoice(view) {
  return view.models.find(model => model.id === view.choice);
}

function chooseModelPickerOption(view, id) {
  const option = view.models.find(model => model.id === id);
  if (!option) return;
  view.choice = id;
  view.chosenEffort = id === view.model
    ? (option.efforts.includes(view.effort) ? view.effort : null)
    : option.defaultEffort;
}

function toggleModelPickerFavorite(view, id) {
  const entry = modelPickerHistory(view);
  const favorites = entry.favorites.includes(id) ? entry.favorites.filter(model => model !== id) : [id, ...entry.favorites];
  saveModelPickerHistory({ ...entry, favorites: favorites.slice(0, maxModelFavorites) });
  renderModelPicker(view);
}

function renderModelPickerRows(view, busy) {
  const { favorites, recent } = modelPickerHistory(view);
  const catalog = new Map(view.models.map(model => [model.id, model]));
  const filtered = view.tab === 'available' ? view.models
    : (view.tab === 'favorites' ? favorites : recent).map(id => catalog.get(id)).filter(Boolean);
  const query = modelPickerSearch.value.trim();
  const models = matchingModels(filtered, query);
  const focused = modelPickerOptions.contains(document.activeElement) ? document.activeElement : null;
  const scrollTop = modelPickerOptions.scrollTop;
  let nextFocus;
  const rows = models.map(model => {
    const row = element('div', 'model-row');
    const choice = element('button', 'button model-option');
    choice.type = 'button';
    choice.title = model.id;
    choice.dataset.modelId = model.id;
    choice.dataset.current = String(model.id === view.model);
    choice.setAttribute('aria-pressed', String(model.id === view.choice));
    choice.disabled = busy;
    choice.append(element('span', 'model-option-name', model.label));
    if (model.label !== model.id) choice.append(element('span', 'model-option-id', model.id));
    choice.addEventListener('click', () => {
      chooseModelPickerOption(view, model.id);
      renderModelPicker(view);
    });
    const starred = favorites.includes(model.id);
    const favorite = element('button', 'button model-favorite', starred ? '★' : '☆');
    favorite.type = 'button';
    favorite.disabled = busy;
    favorite.dataset.modelId = model.id;
    ui(favorite, starred ? '取消收藏' : '收藏模型', 'title');
    ui(favorite, (starred ? '取消收藏 ' : '收藏 ') + model.label, 'aria-label');
    favorite.setAttribute('aria-pressed', String(starred));
    favorite.addEventListener('click', () => toggleModelPickerFavorite(view, model.id));
    if (focused?.dataset.modelId === model.id) {
      nextFocus = focused.classList.contains('model-favorite') ? favorite : choice;
    }
    row.append(choice, favorite);
    return row;
  });
  if (!rows.length && view.catalogReady) {
    const message = query ? '没有符合搜索条件的模型。'
      : view.tab === 'favorites' ? '还没有可用的收藏模型。'
      : view.tab === 'recent' ? '还没有在此切换过模型。'
      : '当前会话没有可选模型。';
    rows.push(ui(element('p', 'model-picker-empty'), message));
  }
  modelPickerOptions.replaceChildren(...rows);
  modelPickerOptions.scrollTop = scrollTop;
  if (nextFocus && !nextFocus.disabled) nextFocus.focus({ preventScroll: true });
  else if (focused && !busy) modelPickerSearch.focus({ preventScroll: true });
}

function renderModelPickerActions(view, choice, busy) {
  modelPickerApply.disabled = busy || !choice ||
    (view.choice === view.model && (view.chosenEffort === null || view.chosenEffort === view.effort));
  modelPickerDefault.hidden = !view.defaultModel;
  modelPickerDefault.disabled = busy ||
    (view.defaultModel === view.model && (view.defaultEffort === null || view.defaultEffort === view.effort));
  ui(modelPickerDefault, view.defaultModel
    ? ['恢复', view.defaultModel, view.defaultEffort && (effortLabels.get(view.defaultEffort) || view.defaultEffort)].filter(Boolean).join(' ')
    : '', 'title');
}

function quickModelPage(view, page, focusKey) {
  if (page === 'full') {
    view.tab = 'available';
    modelPickerSearch.value = quickSearch.value;
    modelPickerOptions.scrollTop = 0;
  }
  view.page = page;
  if (view.kind === 'launch' && page === 'home' && !view.models.length && !view.read) void readModelCatalog(view);
  renderModelPicker(view);
  modelPicker.scrollTop = 0;
  const target = page === 'full' ? modelPickerSearch
    : page === 'home' && !focusKey ? quickSearch
    : quickModels.querySelector(focusKey ? '[data-key="' + focusKey + '"]' : '[aria-current="true"]') ||
      quickModels.querySelector('button:enabled');
  target?.focus({ preventScroll: true });
  target?.scrollIntoView({ block: 'nearest' });
}

const approvalLabels = { 'on-request': '按需确认', untrusted: '谨慎确认', never: '从不询问' };
async function applyPreference(view, setting) {
  if (view.kind === 'launch') return setLaunchPreference(view, setting);
  if (view.kind !== 'managed' || !modelPickerOwns(view) || modelAction || view.read) return;
  const action = modelAction = { id: view.id, state: activeModelState };
  activeModelState?.pending?.abort();
  if (activeModelState) activeModelState.pending = null;
  setModelPickerStatus('正在更新当前会话…');
  renderModelPicker(view);
  try {
    const changed = await request('/api/sessions/' + encodeURIComponent(view.id) + '/preferences', {
      method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(setting),
    });
    if (modelPickerOwns(view)) {
      Object.assign(view, changed);
      if (activeModelState === action.state && typeof changed.fast === 'boolean') {
        activeModelState.fast = changed.fast;
        activeModelState.controlsChecked = Date.now();
      }
      if (view.page === 'speed') {
        modelAction = null;
        return closeModelPicker();
      }
      view.page = 'home';
      setModelPickerStatus('');
    }
  } catch (error) {
    if (modelPickerOwns(view)) setModelPickerStatus(error.message, true);
  } finally {
    if (action === modelAction) modelAction = null;
    renderModelTrigger();
    if (modelPickerOwns(view)) {
      renderModelPicker(view);
      quickModels.querySelector('[data-key="' + Object.keys(setting)[0] + '"]')?.focus({ preventScroll: true });
    }
  }
}

function highlightQuickModel(option, scroll = true) {
  if (option?.classList.contains('highlight')) return;
  quickOptions.querySelector('.highlight')?.classList.remove('highlight');
  quickSearch.removeAttribute('aria-activedescendant');
  quickOptions.removeAttribute('aria-activedescendant');
  if (!option) return;
  option.classList.add('highlight');
  const owner = modelPickerView?.drill ? quickOptions : quickSearch;
  owner.setAttribute('aria-activedescendant', option.id);
  if (scroll) option.scrollIntoView({ block: 'nearest' });
}

function renderPickerTools() {
  const session = selected;
  const current = byId('picker-current-tool');
  current.parentElement.hidden = !session || session.harness === 'shell';
  if (session) {
    current.dataset.harness = session.harness;
    current.replaceChildren(icon(session.harness), element('span', '', toolLabel(session.harness)));
  }
  pickerHandoff.disabled = Boolean(modelAction || routeBusy || isTemporary());
  const launching = composingNew;
  const checked = launching ? createHarness : newSessionHarness;
  ui(byId('picker-tools-label'), launching ? '执行工具' : '新任务默认工具');
  const choices = launching ? [...tools.values()] : [{ id: '', label: '自动选择', available: true },
    ...[...tools.values()].filter(tool => tool.available && tool.id !== 'shell')];
  const rows = choices.map(({ id, label, available }) => {
    const button = element('button', 'picker-tool');
    button.type = 'button';
    button.dataset.harness = id;
    button.disabled = Boolean(modelAction || !available);
    button.setAttribute('role', 'menuitemradio');
    button.setAttribute('aria-checked', String(checked === id));
    button.append(icon(id), ui(element('span'), label));
    if (checked === id) button.append(icon('check'));
    button.addEventListener('click', () => {
      pickerTools.hidePopover();
      if (modelAction || routeBusy || creating || selected?.id !== session?.id || (id && !tools.get(id)?.available)) return;
      if (composingNew !== launching) return;
      if (!launching) newSessionHarness = id;
      else if (createHarness !== id) {
        createHarness = id;
        renderRouteControls();
        syncCodexUiClass();
      }
      renderDirectRouteInput();
      activeTool.focus({ preventScroll: true });
    });
    return button;
  });
  pickerToolList.replaceChildren(...rows);
}

bindPopover(activeTool, pickerTools, 'session-tool', renderPickerTools);
pickerHandoff.addEventListener('click', () => pickerTools.hidePopover());

// The directory is only a filter. The session owns the execution harness,
// its model IDs, native picker revision and all model writes for this dialog.
const readableCatalogs = new Set(['claude', 'codex', 'pi', 'antigravity']);
// Extra catalogs live behind source filtering, never as a second harness
// switcher. They are read on demand, with the original session as owner.
function appendDirectories(view) {
  const group = element('optgroup');
  ui(group, '其他模型目录', 'label');
  for (const id of new Set([view.harness, ...readableCatalogs])) {
    if (id === view.directory || (id !== view.harness && !tools.get(id)?.available)) continue;
    const option = new Option(toolLabel(id), ':directory:' + id);
    option.dataset.directory = id;
    if (id === view.harness) ui(option, '返回当前目录');
    group.append(option);
  }
  if (group.children.length) modelOrigin.append(group);
}

function filterCatalog(view, kind = 'all') {
  if ((view.filter === 'alternate') !== (kind === 'alternate')) quickSearch.value = '';
  view.drill = null;
  view.filter = kind;
  renderModelOrigins(view);
  renderQuickCatalog(view);
  if (!matchMedia('(pointer: coarse)').matches) quickSearch.focus({ preventScroll: true });
  placeModelPicker();
}

function categoryEntries(view, kind = view.filter) {
  if (kind === 'alternate') return view.alternatives;
  if (kind === 'available') return view.entries.filter(m => m.targetId);
  if (kind === 'all') return view.entries.filter(m => !unavailableConfigured(m));
  return view.entries.filter(m => m.source.kind === kind);
}

// Sources narrow the selected category within a single harness directory.
function renderModelOrigins(view) {
  const counts = new Map();
  const entries = categoryEntries(view);
  const mixed = !view.route && entries.some(m => m.source.magpie) && entries.some(m => !m.source.magpie);
  for (const { source } of entries) {
    counts.set(source.name, (counts.get(source.name) || 0) + 1);
  }
  modelOrigin.replaceChildren(ui(new Option('', ''), '全部来源'));
  if (mixed) {
    const native = ui(new Option('', ':native'), '原生配置');
    const gateway = new Option('via Magpie', ':magpie');
    native.dataset.gateway = 'no';
    gateway.dataset.gateway = 'yes';
    modelOrigin.append(native, gateway);
  }
  for (const [name, count] of counts) {
    const label = name + ' · ' + count;
    const option = new Option(label, name);
    if (view.route || name === '自动路由组' || name === '自定义模型') ui(option, label);
    modelOrigin.append(option);
  }
  if (!view.route && view.kind !== 'launch') appendDirectories(view);
  byId('model-origins').hidden = !mixed && counts.size < 2 && !modelOrigin.querySelector('optgroup');
  view.origin = '';
}

modelOrigin.addEventListener('change', () => {
  const view = modelPickerView;
  if (!view || !modelPickerOwns(view) || modelAction || view.read) return;
  const directory = modelOrigin.selectedOptions[0]?.dataset.directory;
  if (directory) return openModelPicker(view.kind, directory);
  view.drill = null;
  view.origin = modelOrigin.value;
  renderQuickCatalog(view);
});

modelTerminalOpen.addEventListener('click', () => {
  const view = modelPickerView;
  if (view?.kind !== 'browse' || !modelPickerOwns(view)) return;
  closeModelPicker(false);
  focusNativeTerminal(selected);
});

const sourceKinds = { all: '全部', plan: '订阅', third: '第三方', configured: '本机配置' };
const routeKinds = { all: '全部', magpie: 'Magpie', client: '客户端', api: 'API', local: '本机服务' };

function renderSourceTabs(view) {
  const kinds = view.route ? routeKinds : view.compareAgyRoutes
    ? { all: '全部', available: '可切换', alternate: '其他来源' } : sourceKinds;
  const tabs = [];
  for (const [key, label] of Object.entries(kinds)) {
    const entries = categoryEntries(view, key);
    if (key === 'available' && entries.length === view.entries.length) continue;
    const count = modelChoices(entries).length;
    if (!count) continue;
    const button = element('button');
    button.type = 'button';
    button.dataset.source = key;
    button.append(ui(element('span'), label), element('small', '', count));
    button.addEventListener('click', () => {
      if (!modelPickerOwns(view) || modelAction || view.read) return;
      filterCatalog(view, key);
    });
    tabs.push(button);
  }
  sourceTabs.hidden = tabs.length <= (view.route ? 2 : 1);
  if (sourceTabs.hidden || !tabs.some(button => button.dataset.source === view.filter)) view.filter = 'all';
  sourceTabs.replaceChildren(...tabs);
  renderModelOrigins(view);
}

const originLabels = { settings: '本机配置', alias: '原生别名', custom: '自定义模型', allowed: '允许列表',
  profile: '配置档案', cache: '本机缓存', cli: '原生目录' };

function showSources(view, key) {
  const previous = view.drill;
  view.drill = key;
  renderModelPicker(view);
  if (key) quickOptions.focus({ preventScroll: true });
  else {
    quickSearch.focus({ preventScroll: true });
    const parent = [...quickOptions.children].find(item => item.dataset.group === previous);
    if (parent) highlightQuickModel(parent);
  }
}

sourcesBack.addEventListener('click', () => {
  if (modelPickerView && !modelAction) showSources(modelPickerView, null);
});

function sourceLabel(source) {
  return [source.name, source.detail, originLabels[source.origin]]
    .filter(Boolean).join(' · ');
}

function catalogOption(view, choice, index, favorites, recent) {
  const { options, title } = choice;
  const multiple = options.length > 1;
  // agy reports the model name in its footer and the catalog ID after a switch.
  const isCurrent = item => view.harness === 'antigravity'
    ? agyModelMatches(item, { model: view.model, effort: view.effort }) ||
      (!view.effort && Boolean(item.variants) && agyModelMatches(item, { model: view.model, effort: item.defaultEffort }))
    : item.targetId === view.model;
  const selected = options.find(item => (choice.follow || item.targetId) && isCurrent(item));
  const { source, id, targetId, origin, ambiguous } = selected || options[0];
  const option = element('div', 'quick-row');
  option.id = 'quick-option-' + index;
  option.dataset.harness = source.symbol;
  option.setAttribute('role', 'option');
  const lastUsed = selected && view.harness === 'claude' && view.recent;
  const current = Boolean(selected && !lastUsed);
  option.setAttribute('aria-selected', String(current));
  const text = element('span', 'quick-model-name');
  const provider = sourceLabel(source);
  const label = element('span', 'quick-label', title);
  if (view.drill) ui(label, provider);
  else if (choice.follow) ui(label, title);
  text.append(label);
  if (view.route && multiple && selected) text.append(ui(element('span', 'quick-id'), selected.source.name));
  else if (!source.gateway && (view.drill || (view.route && !multiple && id && id !== title))) text.append(element('span', 'quick-id', id));
  option.append(icon(source.symbol), text);
  option.title = multiple ? title : [title, provider, !source.gateway && id, !view.route && source.magpie && 'via Magpie'].filter(Boolean).join(' · ');
  const value = element('span', 'quick-value');
  if (multiple) {
    option.dataset.group = choice.key;
    ui(value, options.length + ' 个来源', '', options.length + ' sources');
  } else if (view.drill) {
    if (source.magpie && !view.route) value.textContent = 'via Magpie';
  } else if (choice.follow) {
    value.textContent = provider;
  } else {
    value.append(ui(element('span', 'source-name'), provider));
  }
  option.append(value);
  if (!multiple && !choice.follow && (!targetId || view.kind === 'browse')) {
    option.setAttribute('aria-disabled', 'true');
    const native = origin && view.directory === 'claude' && view.harness === 'claude';
    const reason = native ? '请用下方终端选择器确认此模型。'
      : origin ? '已在本机发现，当前会话未提供此选项。'
      : ambiguous ? '匹配到多条线路，请在当前会话目录中选择具体来源'
      : view.compareAgyRoutes ? '当前会话没有匹配此模型和思考强度的 Antigravity 线路' : '当前会话未配置对应模型';
    option.append(ui(element('span', 'model-hint'), native ? '在终端选择' : ambiguous ? '多条线路' : '仅查看'));
    ui(option, view.ownerUnavailable ? '暂时无法读取当前会话的模型列表，请重新打开。' : reason, 'title');
    return option;
  }
  if (current) option.append(icon('check'));
  else if (lastUsed) option.append(ui(element('span', 'model-hint'), '最近使用'));
  else if (!multiple && favorites.includes(targetId)) option.append(element('span', 'quick-star', '★'));
  else if (!multiple && recent.includes(targetId)) option.append(ui(element('span', 'model-hint'), '最近'));
  if (multiple) option.append(element('span', 'quick-chevron'));
  option.addEventListener('pointermove', event => {
    if (event.pointerType === 'mouse') highlightQuickModel(option, false);
  });
  option.addEventListener('click', () => {
    if (!modelPickerOwns(view) || view.page !== 'home' || modelAction || view.read || !option.isConnected) return;
    if (multiple) return showSources(view, choice.key);
    if (view.kind === 'launch') {
      if (choice.follow) initialModel = null;
      else if (!current) initialModel = options[0];
      clearLaunchModelError();
      return closeModelPicker();
    }
    if (view.route) {
      view.route.choose(targetId);
      return closeModelPicker();
    }
    if (current && view.harness === 'antigravity' && source.gateway) {
      return void applySessionModel(view, { model: targetId, prepareReload: true }, quickSearch);
    }
    if (current) return closeModelPicker();
    if (view.harness === 'pi') return void openNativeModelPicker(view, targetId);
    void applySessionModel(view, { model: targetId }, quickSearch);
  });
  return option;
}

function renderQuickCatalog(view) {
  const { favorites, recent } = view.route ? { favorites: [], recent: [] } : modelPickerHistory(view);
  for (const tab of sourceTabs.children) {
    tab.disabled = Boolean(view.read || modelAction);
    tab.setAttribute('aria-pressed', String(tab.dataset.source === view.filter));
  }
  modelOrigin.disabled = Boolean(view.read || modelAction);
  const category = categoryEntries(view);
  const gateway = modelOrigin.selectedOptions[0]?.dataset.gateway;
  const entries = gateway ? category.filter(m => Boolean(m.source.magpie) === (gateway === 'yes'))
    : view.origin ? category.filter(m => m.source.name === view.origin) : category;
  byId('source-gateway').hidden = !entries.length || !entries.every(model => model.source.magpie);
  const note = byId('catalog-note');
  const alternate = view.filter === 'alternate';
  const message = alternate ? '同名模型，使用下方所选来源的额度和设置。'
    : view.ownerUnavailable ? '暂时无法读取当前会话的模型列表，请重新打开。'
    : view.compareAgyRoutes && view.entries.length && !view.entries.some(m => m.targetId)
      ? '当前会话没有可直接切换的 Antigravity 线路。' : '';
  note.hidden = !message;
  ui(note, message);
  byId('directory-cache').hidden = alternate;
  const ids = new Map(entries.map(m => [m.targetId, m.id]));
  const priority = [view.model, ...favorites, ...recent].filter(Boolean).map(id => ids.get(id)).filter(Boolean);
  const variants = !view.route && entries.some(item => item.variants);
  const choices = variants
    ? modelChoices(agyModelRows(entries, quickSearch.value, priority, view.model, view.effort))
    : modelChoices(entries, quickSearch.value, priority);
  const drill = choices.find(choice => choice.key === view.drill && choice.options.length > 1);
  if (!drill) view.drill = null;
  modelPicker.dataset.drill = String(Boolean(drill));
  sourcesBack.hidden = !drill;
  sourcesBack.disabled = Boolean(modelAction);
  const scope = byId('model-scope');
  if (drill) ui(scope, drill.title, '', drill.title);
  else ui(scope, view.directory === view.harness ? '选择模型' : toolLabel(view.directory));
  if (drill) ui(byId('model-scope-note'), '选择来源');
  else if (view.route) ui(byId('model-scope-note'), view.route.label);
  else if (view.kind === 'launch') ui(byId('model-scope-note'), '新建会话');
  else if (view.directory === view.harness) ui(byId('model-scope-note'), view.kind === 'browse' ? '仅查看' : '仅当前会话');
  else {
    const name = toolLabel(view.harness);
    ui(byId('model-scope-note'), '当前会话 · ' + name, '', 'Session · ' + name);
  }
  const visible = drill ? drill.options.map(item => ({ title: drill.title, options: [item] })) : choices;
  const sections = visible.map((choice, i) => catalogOption(view, choice, i, favorites, recent));
  // Following is a preference, not a provider. Keep it out of model counts,
  // source drill-down and exact-ID matches, even if the router is unavailable.
  const follow = view.kind === 'launch' ? toolLabel(view.harness) : view.route?.follow;
  const followTitle = '默认模型';
  if (follow != null && (view.route || view.model || entries.length) && !drill && view.filter === 'all' && !view.origin &&
      t(followTitle).toLowerCase().includes(quickSearch.value.trim().toLowerCase())) {
    const source = { symbol: 'follow', name: follow };
    sections.unshift(catalogOption(view, {
      follow: true, title: followTitle, options: [{ source, targetId: '' }],
    }, 'follow', favorites, recent));
  }
  quickManage.disabled = Boolean(modelAction);
  const count = quickSearch.value ? modelChoices(entries).length : choices.length;
  modelPicker.dataset.compact = String(count > 0 && count < 6 && !view.read);
  ui(quickSearch, count ? '搜索 ' + count + ' 个模型' : '搜索模型或 ID', 'placeholder');
  ui(quickSearch, [view.route?.label || toolLabel(view.directory), view.origin && modelOrigin.selectedOptions[0]?.textContent, '搜索名称或模型 ID'].filter(Boolean).join(' · '), 'title');
  quickSearch.disabled = Boolean(modelAction);
  quickOptions.setAttribute('aria-busy', String(Boolean(view.read || modelAction)));
  quickOptions.replaceChildren(...sections);
  quickOptions.scrollTop = 0;
  quickEmpty.hidden = Boolean(sections.length) && !(view.kind === 'launch' && !view.entries.length);
  quickRetry.hidden = !view.catalogError || Boolean(view.read || modelAction);
  if (!quickEmpty.hidden) {
    const loading = view.directory === 'antigravity'
      ? '正在读取 Antigravity 模型，首次加载可能需要约 30 秒…' : '正在读取可用模型…';
    ui(byId('quick-empty-message'), view.read ? loading : view.catalogError ||
      (entries.length ? '没有匹配的模型'
        : view.kind === 'managed' && view.directory === view.harness ? '暂无可用模型，可在管理中刷新' : '未找到可读取的模型配置'));
  }
  const first = ((view.route || view.kind === 'launch') && !quickSearch.value && quickOptions.querySelector('[aria-selected="true"]')) ||
    quickOptions.querySelector('[role="option"]:not([aria-disabled="true"])');
  if (view.harness === 'claude') {
    ui(modelPickerNativeNote, first ? '↑↓ 选择　↵ 切换' : view.directory === 'claude' ? '在终端选择' : '仅查看');
  }
  highlightQuickModel(first, false);
}

function renderQuickModels(view, busy) {
  const focused = quickModels.contains(document.activeElement) ? document.activeElement.dataset.key : '';
  const rows = [];
  function row(key, title, action, disabled = busy) {
    const button = element('button', 'quick-row');
    button.type = 'button';
    button.dataset.key = key;
    button.disabled = disabled;
    button.append(ui(element('span', 'quick-label'), title));
    button.addEventListener('click', () => {
      if (modelPickerOwns(view)) action(button);
    });
    rows.push(button);
    return button;
  }
  const agy = view.harness === 'antigravity';
  const current = view.kind === 'launch' ? launchModelState()
    : agy ? (view.models.find(option => option.variants && agyModelMatches(option, view)) ||
      (!view.effort && view.models.find(option => option.variants && agyModelMatches(option, { model: view.model, effort: option.defaultEffort }))))
    : view.models.find(option => option.id === view.model);
  if (view.page === 'home') {
    const link = (key, title, value, disabled) => {
      const button = row(key, title, () => quickModelPage(view, key), disabled);
      button.append(ui(element('span', 'quick-value'), value), element('span', 'quick-chevron'));
      ui(button, title + ' · ' + value, 'title');
    };
    renderQuickCatalog(view);
    if (view.kind !== 'launch' || current?.efforts.length) {
      const value = effortLabels.get(view.effort) || view.effort ||
        (view.read ? '…' : current?.efforts.length ? '默认' : '不可用');
      link('effort', '推理等级', value, busy || !current?.efforts.length);
    }
    if (view.kind !== 'launch' && !busy && !current?.efforts.length) {
      ui(rows.at(-1), 'Codex 暂未提供此模型的可选推理等级。', 'title');
      if (view.effort) rows.at(-1).lastChild.remove();
    }
    if (!conversation.permissions && approvalLabels[view.approval]) link('approval', '确认模式', approvalLabels[view.approval], busy);
    if (typeof view.fast === 'boolean') {
      const fast = row('fast', 'Fast 模式', () => void applyPreference(view, { fast: !view.fast }), busy);
      fast.setAttribute('role', 'switch');
      fast.setAttribute('aria-checked', String(view.fast));
      fast.append(ui(element('span', 'quick-value'), '用量较高'), element('span', 'quick-switch'));
    }
  } else if (view.page === 'speed') {
    row('back', '响应速度', () => quickModelPage(view, 'home')).prepend(element('span', 'quick-chevron'));
    if (typeof view.fast !== 'boolean') {
      row('unavailable', busy ? '正在读取可用模型…' : '当前模型不支持 Fast 模式', null, true);
    } else for (const fast of [false, true]) {
      const active = view.fast === fast;
      const option = row(fast ? 'priority' : 'standard', fast ? 'Fast 模式' : '标准速度', () => {
        if (active) return closeModelPicker();
        void applyPreference(view, { fast });
      });
      option.setAttribute('aria-current', String(active));
      if (fast) option.append(ui(element('span', 'quick-value'), '用量较高'));
      if (active) option.append(icon('check'));
    }
  } else if (view.page === 'approval') {
    row('back', '确认模式', () => quickModelPage(view, 'home', 'approval')).prepend(element('span', 'quick-chevron'));
    for (const [approval, note] of [['on-request', '由 Codex 判断何时询问'], ['untrusted', '更多命令需先征得同意']]) {
      const button = row(approval, approvalLabels[approval], () => void applyPreference(view, { approval }), busy);
      button.append(ui(element('span', 'quick-value'), note));
      button.setAttribute('aria-current', String(view.approval === approval));
      if (view.approval === approval) button.append(element('span', 'quick-check', '✓'));
    }
  } else {
    const back = row('back', '推理等级', () => quickModelPage(view, 'home', view.page));
    back.prepend(element('span', 'quick-chevron'));
    if (!current?.efforts.length) {
      const unavailable = agy ? view.catalogError || '此模型暂无可选推理等级。' : 'Codex 暂未提供此模型的可选推理等级。';
      row('unavailable', busy ? '正在读取可用模型…' : unavailable, null, true);
    }
    for (const [index, effort] of (current?.efforts || []).entries()) {
      const active = effort === view.effort;
      const button = row('option-' + index, effortLabels.get(effort) || effort, trigger => {
        if (active) return closeModelPicker();
        if (current.variants) {
          const variant = current.variants.get(effort);
          if (view.kind === 'launch') {
            // agy takes only the variant ID. initialEffort belongs to Codex.
            initialModel = { ...variant, source: current.source, variants: current.variants,
              efforts: current.efforts, defaultEffort: effort };
            clearLaunchModelError();
            return closeModelPicker();
          }
          return void applySessionModel(view, { model: variant.id }, trigger);
        }
        if (view.kind === 'launch') return setLaunchPreference(view, { effort });
        void applySessionModel(view, { model: view.model, effort }, trigger);
      });
      button.setAttribute('aria-current', String(active));
      if (active) button.append(element('span', 'quick-check', '✓'));
    }
  }
  quickModels.replaceChildren(...rows);
  if (focused) rows.find(item => item.dataset.key === focused)?.focus({ preventScroll: true });
  placeModelPicker();
}

quickSearch.addEventListener('input', () => {
  const view = modelPickerView;
  if (view?.page === 'home' && modelPickerOwns(view)) {
    view.drill = null;
    renderQuickCatalog(view);
    placeModelPicker();
  }
});
quickManage.addEventListener('click', () => {
  if (modelPickerView?.kind === 'managed' && modelPickerView.page === 'home') quickModelPage(modelPickerView, 'full');
});
modelPickerBack.addEventListener('click', () => {
  if (!modelPickerView || modelAction) return;
  quickSearch.value = modelPickerSearch.value;
  quickModelPage(modelPickerView, 'home');
});
modelPicker.addEventListener('keydown', event => {
  const view = modelPickerView;
  if (!view || view.page === 'full' || modelAction || event.isComposing || event.keyCode === 229) return;
  if (modelTerminal.contains(event.target) || event.target === modelOrigin) return;
  if (view.drill && ['Escape', 'ArrowLeft'].includes(event.key)) {
    event.preventDefault();
    showSources(view, null);
    return;
  }
  if (event.target === quickSearch || event.target === quickOptions) {
    const selected = quickOptions.querySelector('.highlight');
    if (event.key === 'Escape' && quickSearch.value) {
      event.preventDefault();
      quickSearch.value = '';
      renderQuickCatalog(view);
      placeModelPicker();
    } else if (event.key === 'Enter') {
      event.preventDefault();
      selected?.click();
    } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      const rows = [...quickOptions.querySelectorAll('[role="option"]:not([aria-disabled="true"])')];
      const index = rows.indexOf(selected) + (event.key === 'ArrowDown' ? 1 : -1);
      if (rows.length) highlightQuickModel(rows[(index + rows.length) % rows.length]);
    }
    return;
  }
  if (sourceTabs.contains(event.target)) {
    if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
      event.preventDefault();
      const tabs = [...sourceTabs.children];
      const index = tabs.indexOf(event.target) + (event.key === 'ArrowRight' ? 1 : -1);
      tabs[(index + tabs.length) % tabs.length].focus();
    }
    return;
  }
  if (event.key === 'ArrowLeft' && view.page !== 'home') {
    event.preventDefault();
    quickModelPage(view, 'home', view.page);
  } else if (event.key === 'ArrowRight' && ['effort', 'approval'].includes(event.target.dataset.key)) {
    event.preventDefault();
    event.target.click();
  } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
    event.preventDefault();
    const buttons = [...quickModels.querySelectorAll('button:enabled')];
    if (view.page === 'home') {
      const action = view.kind === 'browse' ? modelTerminalOpen : quickManage.hidden ? modelPickerNativeOpen : quickManage;
      if (action.getClientRects().length) buttons.unshift(action);
      buttons.unshift(quickSearch);
    }
    if (!buttons.length) return;
    const step = event.key === 'ArrowDown' ? 1 : -1;
    buttons[(buttons.indexOf(event.target) + step + buttons.length) % buttons.length].focus();
  }
});


function renderModelPicker(view) {
  const quick = view.page !== 'full';
  const native = view.kind === 'native';
  modelPicker.dataset.home = String(view.page === 'home');
  modelPicker.dataset.quick = String(quick);
  modelPicker.dataset.native = String(native);
  const browse = view.kind === 'browse';
  const launch = view.kind === 'launch' ? launchModelState() : null;
  const showControls = view.harness === 'antigravity' ? view.page === 'effort'
    : view.kind === 'managed' || launch?.efforts.length || typeof launch?.fast === 'boolean';
  const catalogOnly = !showControls || view.directory !== view.harness;
  modelTerminal.hidden = !browse;
  quickManage.hidden = view.kind === 'launch' || catalogOnly;
  quickCatalog.hidden = view.page !== 'home';
  modelPickerBack.hidden = quick || native;
  modelPickerBack.disabled = Boolean(modelAction);
  quickModels.hidden = !quick || catalogOnly;
  modelPickerManaged.hidden = quick || native;
  modelPickerNative.hidden = !native || view.page === 'effort';
  if (catalogOnly && quick) {
    modelPickerNativeOpen.disabled = Boolean(view.read || modelAction);
    renderQuickCatalog(view);
    placeModelPicker();
    return;
  }
  if (quick) return renderQuickModels(view, Boolean(view.read || modelAction));
  const busy = Boolean(view.read || modelAction);
  const current = view.recent ? '最近使用' : '当前模型';
  const effort = view.effort && (effortLabels.get(view.effort) || view.effort);
  ui(modelPickerCurrent, view.model ? [current, view.model, effort].filter(Boolean).join(' · ') : '当前模型尚未确认',
    '', view.model ? [translateLabel(current), view.model, translateLabel(effort)].filter(Boolean).join(' · ') : undefined);
  if (view.kind === 'native') {
    modelPickerNativeOpen.disabled = busy;
    placeModelPicker();
    return;
  }

  modelPickerProvider.textContent = view.provider || toolLabel(view.harness);
  modelPickerRefresh.disabled = busy;
  modelPickerSearch.disabled = busy;
  for (const button of modelTabs) {
    button.setAttribute('aria-pressed', String(view.tab === button.dataset.modelTab));
    button.disabled = busy;
  }
  renderModelPickerRows(view, busy);

  const choice = modelPickerChoice(view);
  modelPickerSettings.hidden = !choice && !view.defaultModel;
  ui(modelPickerSelection, choice ? choice.label : '选择模型', '', choice?.label);
  modelPickerEffortField.hidden = !choice?.efforts.length;
  modelPickerEffort.disabled = busy;
  if (choice?.efforts.length) {
    const entries = choice.efforts.map(value => ui(new Option('', value), effortLabels.get(value) || value));
    if (view.chosenEffort === null) entries.unshift(ui(new Option('', ''), '选择力度'));
    modelPickerEffort.replaceChildren(...entries);
    modelPickerEffort.value = view.chosenEffort ?? '';
  } else {
    modelPickerEffort.replaceChildren();
  }
  renderModelPickerActions(view, choice, busy);
  placeModelPicker();
}

function agyModelIssue(issue) {
  if (issue === 'timeout') return '读取 Antigravity 模型超时';
  if (issue === 'empty') return 'Antigravity CLI 未返回可识别的模型';
  return '无法读取 Antigravity 模型，请检查网络和登录状态';
}

quickRetry.addEventListener('click', () => {
  const view = modelPickerView;
  if (view?.catalogError && modelPickerOwns(view) && !view.read && !modelAction) void readModelCatalog(view);
});

function normalizeCatalog(harness, data) {
  const catalog = new Map();
  const scope = { harness, provider: harness === 'antigravity' ? toolLabel(harness)
    : validModelValue(data.provider) ? data.provider : null, magpie: data.magpie === true,
    subscription: data.subscription === 'ChatGPT' ? data.subscription : null };
  if (Array.isArray(data.models)) for (const option of data.models) {
    const id = option?.id;
    if (!validModelValue(id) || catalog.has(id)) continue;
    const efforts = modelValues(option.efforts, 20);
    const label = validModelValue(option.label) ? option.label : id;
    const provider = validModelValue(option.provider) ? option.provider : null;
    const source = modelSource(scope, { ...option, label, provider });
    if (harness === 'antigravity') source.symbol = harness;
    catalog.set(id, {
      id, label, source, provider: provider || scope.provider, efforts, cached: data.cached === true,
      defaultEffort: efforts.includes(option.defaultEffort) ? option.defaultEffort : null,
      defaultFast: option.supportsFast === true ? data.defaultFast === true : undefined,
    });
  }
  return catalog;
}

// Native profiles and configuration are useful for discovery, but must
// never enter the session allowlist, matching, keyboard actions or PATCH.
function showDirectory(view, data) {
  const directory = view.directory;
  const foreign = directory !== view.harness;
  let foreignCatalog;
  if (foreign) {
    foreignCatalog = normalizeCatalog(directory, data);
    if (directory !== 'codex') agyEffortCatalog(foreignCatalog);
  }
  const entries = foreign ? [...foreignCatalog.values()] : view.models;
  view.entries = catalogRows(view.harness, view.models, directory, entries);
  for (const option of data.discovered || []) {
    if (!validModelValue(option?.id) || !validModelValue(option.label) || !Object.hasOwn(originLabels, option.origin)) continue;
    const source = modelSource({ harness: directory }, option);
    view.entries.push({ id: option.id, label: option.label, origin: option.origin, source, targetId: null });
  }
  // Prefer direct plans and providers to automatic routes when names
  // overlap. A user's current model and pinned IDs still win in the UI.
  view.entries = modelGroups(view.entries, '', []).flatMap(group => group.models);
  view.alternatives = view.compareAgyRoutes ? alternateModels(view.harness, view.models, view.entries) : [];
  ui(byId('directory-cache'), data.cached ? '本机缓存' : '');
  renderSourceTabs(view);
}

async function readModelCatalog(view) {
  const launching = view.kind === 'launch';
  const native = view.kind === 'native';
  if (!modelPickerOwns(view) || view.read || modelAction) return;
  const pending = new AbortController();
  view.read = pending;
  view.catalogError = '';
  renderModelPicker(view);
  if (view.page === 'full') setModelPickerStatus('正在读取可用模型…');
  let errorMessage = '';
  try {
    // Cache only completed reads for this open menu. A refresh, closing the
    // dialog or switching sessions discards the cache and its native revision.
    const read = async (harness, refresh = false) => {
      if (!refresh && view.catalogs.has(harness)) return view.catalogs.get(harness);
      const owner = !launching && harness === view.harness && view.kind !== 'browse';
      if (!owner && !readableCatalogs.has(harness)) return { models: [] };
      const session = encodeURIComponent(view.id);
      const path = launching ? '/api/' + harness + '/models?cwd=' + encodeURIComponent(view.cwd)
        : owner ? '/api/sessions/' + session + (native ? '/' + harness + '-models' : '/models')
        : '/api/' + harness + '/models?from=' + session;
      const agy = harness === 'antigravity';
      const preview = (harness === 'codex' || (agy && launching)) && !refresh ? (owner ? '?preview=1' : '&preview=1') : '';
      const data = await request(path + preview, { signal: pending.signal, headers: { 'X-SuperA-Local': '1' } },
        agy ? agyCatalogTimeout : 10000);
      // Let the server recheck Antigravity snapshots. A failed lookup must be retryable.
      if (!pending.signal.aborted && !agy && !data.refreshing && modelPickerOwns(view)) view.catalogs.set(harness, data);
      return data;
    };
    const foreign = view.directory !== view.harness;
    // A browsed catalog supplies the list, never the target session ID.
    // If the session lookup fails, preserve browsing without enabling writes.
    const readOnly = view.kind === 'browse';
    const [data, other] = await Promise.all([
      foreign && readOnly ? { models: [] } : read(view.harness).catch(error => {
        if (!foreign) throw error;
        return null;
      }),
      foreign ? read(view.directory) : null,
    ]);
    if (!modelPickerOwns(view) || view.read !== pending) return;
    view.ownerUnavailable = !data;
    const catalog = normalizeCatalog(view.harness, data ?? {});
    if (view.harness === 'antigravity' && (native || launching)) agyEffortCatalog(catalog);
    else if (view.harness !== 'codex') agyEffortCatalog(catalog);
    if (native && view.harness === 'antigravity' && !foreign && activeModelState?.picker) {
      view.quotaNotice = '请先在终端按 Esc 退出 /model，再从顶栏切换。';
    } else if (native && view.harness === 'antigravity' && !foreign && activeModelState?.authError) {
      view.quotaNotice = '网关拒绝了上次请求的认证。点选当前模型可重新加载授权，保留原对话。';
    } else if (native && view.harness === 'antigravity' && !foreign && activeModelState?.quota) {
      const quota = activeModelState.quota;
      view.quotaNotice = '终端提示个人额度用尽' + (quota.reset ? '（' + quota.reset + '）' : '') +
        '。当前选项仅表示所选线路，切换不会重发消息。';
    }
    view.provider = validModelValue(data?.provider) ? data.provider : null;
    view.models = [...catalog.values()];
    if (launching) syncLaunchCatalog(view, catalog, data);
    const directory = other ?? data;
    showDirectory(view, directory);
    if (view.directory === 'codex' && directory.refreshing) {
      // Never steal focus or change a keyboard selection while the user
      // browses the first results. A completed lookup survives reopening.
      void read('codex', true).then(latest => {
        if (!modelPickerOwns(view) || modelAction || view.page !== 'home' ||
            quickSearch.value || view.origin || view.drill || view.filter !== 'all' || quickOptions.scrollTop) return;
        const highlighted = quickOptions.querySelector('.highlight');
        if (highlighted && highlighted !== quickOptions.querySelector('[role="option"]')) return;
        if (launching) {
          const catalog = normalizeCatalog(view.harness, latest);
          view.models = [...catalog.values()];
          syncLaunchCatalog(view, catalog, latest);
          view.provider = latest.provider;
        }
        showDirectory(view, latest);
        renderModelPicker(view);
      }).catch(() => {}); // The primary list remains usable offline.
    }
    if (view.directory === 'antigravity' && !view.entries.length) {
      view.catalogError = agyModelIssue(directory.issue || 'empty');
    }
    if (launching || readOnly || !data) return;
    if (native) {
      view.catalogRevision = data.revision;
      view.catalogReady = true;
      if (!foreign && activeModelState?.id === view.id) {
        activeModelState.display = catalog.get(view.model);
        const cached = recentModelLabels.get(activeModelState.key);
        if (cached && activeModelState.model) cached.label = modelLabel(activeModelState);
        renderActiveModel();
        renderDirectRouteInput();
      }
      return;
    }
    view.model = validModelValue(data.model) ? data.model : null;
    view.approval = data.approval;
    view.fast = data.fast;
    view.effort = validModelValue(data.effort) ? data.effort : null;
    view.defaultModel = validModelValue(data.defaultModel) ? data.defaultModel : null;
    view.defaultEffort = validModelValue(data.defaultEffort) ? data.defaultEffort : null;
    view.catalogReady = true;
    if (!foreign && activeModelState?.id === view.id && view.model) {
      activeModelState.pending?.abort();
      activeModelState.pending = null;
      if (activeModelState.model !== view.model) activeModelState.display = null;
      activeModelState.model = view.model;
      rememberModelLabel(activeModelState);
      activeModelState.effort = view.effort;
      activeModelState.controlsChecked = Date.now();
      activeModelState.fast = view.fast;
      activeModelState.efforts = catalog.get(view.model)?.efforts || [];
      renderActiveModel();
    }
    if (!catalog.has(view.choice)) {
      view.choice = null;
      view.chosenEffort = null;
      chooseModelPickerOption(view, view.model);
    } else if (!catalog.get(view.choice).efforts.includes(view.chosenEffort)) {
      chooseModelPickerOption(view, view.choice);
    }
  } catch (error) {
    if (view.directory === 'antigravity') {
      view.catalogError = agyModelIssue(error.name === 'TimeoutError' ? 'timeout' : 'unavailable');
    } else if (launching) view.catalogError = error.message || '无法读取可用模型。';
    else errorMessage = error.message || '无法读取可用模型。';
  } finally {
    if (view.read === pending) view.read = null;
    if (modelPickerOwns(view)) {
      setModelPickerStatus(errorMessage || view.quotaNotice || '', Boolean(errorMessage));
      renderModelPicker(view);
      if (document.activeElement === document.body || document.activeElement === modelPicker) {
        const focusTarget = view.page === 'full' ? modelPickerSearch
          : view.page === 'home' ? quickSearch : quickModels.querySelector('button:enabled');
        focusTarget?.focus({ preventScroll: true });
      }
    }
  }
}

function openRoutePicker(route) {
  if (modelAction || modelPickerView) return;
  showModelPicker({
    kind: 'routing', page: 'home', filter: 'all', route,
    trigger: route.trigger, model: route.model, entries: route.entries,
  });
}

function openModelPicker(kind, directory = selected.harness, page = 'home', anchor) {
  modelPickerView?.read?.abort();
  const state = activeModelState;
  const view = {
    id: selected.id, harness: selected.harness, revision: modelPickerView?.revision ?? ++viewRevision, kind,
    directory, entries: [], origin: '', catalogs: modelPickerView?.catalogs ?? new Map(),
    compareAgyRoutes: directory === 'antigravity' && kind !== 'browse', alternatives: [],
    read: null, model: pickerModelId(state), recent: state?.recent ?? false, effort: state?.effort ?? null,
    page, filter: 'all', trigger: anchor || (page === 'effort' ? modelEffort : page === 'speed' ? modelFast : activeModelToggle),
    tab: 'available', provider: null, models: [], catalogReady: false,
    choice: null, chosenEffort: null, defaultModel: null, defaultEffort: null,
  };
  showModelPicker(view);
  void readModelCatalog(view);
}

function showModelPicker(view) {
  const { kind, page, route } = view;
  modelPickerView = view;
  agyReload.hidden = true;
  modelPicker.dataset.routing = String(Boolean(route));
  modelPicker.dataset.launch = String(kind === 'launch');
  ui(byId('model-picker-title'), route?.label || (kind === 'launch' ? '新建会话' : '会话模型'));
  ui(quickOptions, route?.label || (kind === 'launch' ? '选择模型' : '切换当前会话模型'), 'aria-label');
  ui(byId('directory-cache'), '');
  renderSourceTabs(view);
  quickSearch.value = '';
  // A tap should show the list before the phone's software keyboard.
  quickManage.autofocus = kind === 'managed' && matchMedia('(pointer: coarse)').matches;
  modelPicker.scrollTop = 0;
  renderModelPicker(view);
  if (kind === 'native') {
    ui(modelPickerNativeNote, view.harness === 'claude' ? '↑↓ 选择　↵ 切换'
      : view.harness === 'antigravity' ? '切换会立即在当前终端生效。' : '在终端确认后也会更新 Pi 默认模型。');
    ui(modelPickerNativeOpen, '终端选择器');
  }
  modelPickerSearch.value = '';
  setModelPickerStatus('');
  if (!modelPicker.open) {
    view.trigger.focus({ preventScroll: true });
    modelPicker.showModal();
  }
  placeModelPicker();
  if (route) view.trigger.setAttribute('aria-expanded', 'true');
  else renderModelTrigger();
  if (page === 'home' && !matchMedia('(pointer: coarse)').matches) quickSearch.focus({ preventScroll: true });
}

function offerAgyReload(view, id, cwd) {
  if (!modelPickerOwns(view)) return;
  if (!cwd) return setModelPickerStatus('请在本机 SuperA 确认重新加载。', true);
  view.reloadId = id;
  view.reloadCwd = cwd;
  const name = view.models.find(option => option.id === id)?.label || '网关模型';
  setModelPickerStatus('将退出空闲的 Antigravity 进程，用 ' + name + ' 在 ' + cwd + ' 恢复原对话。不会重发消息。');
  agyReload.hidden = false;
  placeModelPicker();
}

async function applySessionModel(view, body, trigger) {
  if (view.route || view.kind === 'launch' || view.kind === 'browse' || view.harness !== selected?.harness) return;
  const claude = view.harness === 'claude';
  const agy = view.harness === 'antigravity';
  if (modelAction || !modelPickerOwns(view) || (!claude && !agy && view.kind !== 'managed') || view.read) return;
  const state = activeModelState;
  if (!state || state.id !== view.id) return;
  const action = { id: view.id, state };
  modelAction = action;
  state.pending?.abort();
  state.pending = null;
  agyReload.hidden = true;
  view.reloadId = null;
  setModelPickerStatus(body.reload ? '正在恢复原会话…' : '正在切换模型…');
  renderModelPicker(view);
  renderModelTrigger();
  let confirmed = false;
  try {
    const path = claude ? '/claude-models' : agy ? '/antigravity-models' : '/model';
    const payload = claude || agy ? { model: body.model, revision: view.catalogRevision,
      ...(agy && body.reload && { reload: true, cwd: view.reloadCwd }),
      ...(agy && body.prepareReload && { prepareReload: true }) } : body;
    const result = await request('/api/sessions/' + encodeURIComponent(view.id) + path, {
      method: 'PATCH', headers: { 'Content-Type': 'application/json',
        ...(agy && startupLocal && { 'X-SuperA-Local': '1' }) }, body: JSON.stringify(payload),
    }, body.reload ? 70000 : agy ? agyCatalogTimeout + 15000 : 15000);
    if (agy && result.needsReload) return offerAgyReload(view, body.model, result.cwd);
    if (agy && result.session) {
      if (modelPickerOwns(view)) closeModelPicker(false);
      await refreshSessions();
      const restored = sessions.find(s => sameRecipient(s, result.session));
      if (restored && selected?.id === view.id && !restored.archived && !routeBusy) {
        openSession(restored, findSessionRow(restored.id), { animate: false });
        if (!result.confirmed) showRouteFeedback('已恢复原对话，尚未确认目标线路。请核对终端模型。', 'error');
      }
      return;
    }
    if (!validModelValue(result?.model) || result.source !== 'current' || ((claude || agy) && result.model !== body.model)) {
      throw new Error('未能确认会话模型已切换。');
    }
    const history = modelPickerHistory(view);
    saveModelPickerHistory({ ...history, recent: [result.model, ...history.recent.filter(id => id !== result.model)].slice(0, maxRecentModels) });
    if (isCurrentModelView(view) && activeModelState === state) {
      if (state.model !== result.model) resetModelControls(state);
      state.model = result.model;
      state.quota = null;
      state.authError = false;
      state.display = view.models.find(option => option.id === result.model);
      state.effort = agy ? state.display?.defaultEffort ?? null
        : validModelValue(result.effort) ? result.effort : null;
      state.recent = false;
      rememberModelLabel(state);
      renderActiveModel();
    }
    confirmed = true;
  } catch (error) {
    if (modelPickerOwns(view)) setModelPickerStatus(error.message || '无法切换模型。', true);
  } finally {
    if (modelAction === action) modelAction = null;
    if (confirmed && state === activeModelState && view.kind === 'managed' && !state.controlsChecked) {
      void refreshActiveModel();
    }
    renderModelTrigger();
    if (modelPickerOwns(view)) {
      if (confirmed) closeModelPicker();
      else {
        renderModelPicker(view);
        if (document.activeElement === document.body && !trigger.hidden) {
          (view.drill ? quickOptions : trigger).focus({ preventScroll: true });
        }
      }
    }
  }
}

async function openNativeModelPicker(view, piModel) {
  if (modelAction || !modelPickerOwns(view) || view.kind !== 'native' || selected.harness !== view.harness) return;
  switchMode('terminal', false);
  view.revision = ++viewRevision;
  const action = { id: view.id };
  modelAction = action;
  setModelPickerStatus('正在打开原生选择器…');
  renderModelPicker(view);
  renderModelTrigger();
  try {
    const path = '/api/sessions/' + encodeURIComponent(view.id);
    const result = piModel ? await request(path + '/pi-models', {
      method: 'PATCH', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: piModel, revision: view.catalogRevision }),
    }, 8000) : await request(path + '/model-picker', { method: 'POST' }, 8000);
    if (result?.requested !== true) throw new Error('未能确认终端模型选择器已打开。');
    if (!modelPickerOwns(view) || mode !== 'terminal') return;
    closeModelPicker(false);
    if (piModel && !result.filtered) showRouteFeedback('请在 Pi 选择器里搜索并确认模型。');
    if (canUseTerminal(attachment)) attachment.terminal.focus();
    else surface.focus({ preventScroll: true });
  } catch (error) {
    if (modelPickerOwns(view)) setModelPickerStatus(error.message || '无法打开终端模型选择器。', true);
  } finally {
    if (modelAction === action) modelAction = null;
    renderModelTrigger();
    if (modelPickerOwns(view)) {
      renderModelPicker(view);
      if (document.activeElement === document.body) modelPickerNativeOpen.focus({ preventScroll: true });
    }
  }
}

function renderSessionTool() {
  const setup = mode === 'terminal' && handoffUI.pending?.setup;
  const next = tools.get(newSessionHarness)?.label || '自动选择';
  const inspected = !composingNew && !selected ? sessions.find(s => s.id === inbox.selectedId()) : null;
  const harness = composingNew ? createHarness : setup ? handoffUI.pending.to : selected?.harness || inspected?.harness || newSessionHarness;
  const currentHarness = composingNew || setup || selected || inspected ? harness : null;
  subscription?.select(currentHarness);
  const family = themeFamily(currentHarness);
  if (family !== activeFamily) {
    activeFamily = family;
    applyAppearanceTheme();
  }
  const label = composingNew ? toolLabel(harness) : selected ? toolLabel(harness) + (setup ? ' · 待接续' : '') : next;
  activeTool.hidden = !composingNew && !selected && ![...tools.values()].some(t => t.available && t.id !== 'shell');
  activeTool.disabled = Boolean(modelAction || routeBusy || (composingNew ? creating : isTemporary()) || handoffUI.pending);
  if (activeTool.dataset.harness !== harness) {
    activeTool.dataset.harness = harness;
    byId('active-symbol').replaceChildren(icon(harness));
    byId('active-symbol').dataset.tool = harness;
  }
  if (!activeTool.lastElementChild.matches('svg')) activeTool.append(icon('down'));
  ui(byId('active-harness'), label);
  const sharedHarness = !setup && selected?.harness === newSessionHarness;
  const preference = byId('new-task-preference');
  preference.hidden = !selected || !newSessionHarness || sharedHarness || isTemporary() || Boolean(handoffUI.pending);
  if (!preference.hidden && preference.dataset.harness !== newSessionHarness) {
    preference.dataset.harness = newSessionHarness;
    byId('preferred-symbol').replaceChildren(icon(newSessionHarness));
  }
  if (!preference.hidden) ui(byId('preferred-harness'), next);
  const description = composingNew ? label : sharedHarness
    ? '当前会话与新任务 · ' + label
    : (selected ? '当前会话 · ' + label + '\n' : '') + '新任务默认工具 · ' + next;
  ui(activeTool, '选择执行工具 · ' + description, 'aria-label');
  ui(activeTool, description, 'title');
}

function renderSessionHeader() {
  trainingStream?.(selected);
  legacyHistory.sync();
  sessionBrief.sync();
  handoffUI.render();
  byId('temporary-label').hidden = !selected.temporary || selected.title === '临时会话';
  renderTitle(byId('active-title'), selected);
  activeGenerate.hidden = !canSuggestTitle(selected);
  byId('menu-generate-title').hidden = activeGenerate.hidden;
  byId('menu-session-brief').hidden = sessionBrief.hidden;
  byId('menu-directory').hidden = !selected.cwd;
  renderModelTrigger();
  const location = byId('active-cwd');
  if (location.textContent !== (selected.cwd || '')) {
    location.textContent = location.title = selected.cwd || '';
    const heading = byId('active-title').closest('.session-identity');
    heading.querySelector('.task-directory')?.remove();
    if (selected.cwd) heading.append(taskDirectory(selected.cwd));
  }
  if (selected.state === 'finished') {
    byId('reconnect').hidden = true;
    if (!detailTerminal) ui(byId('connection'), '已退出');
  }
  chatTab.hidden = !selected.chat;
  renderTerminalInput();
  renderDraftActions();
  renderDirectRouteInput();
}

function setConnection(state, error = '') {
  if (state === 'closed' && !detailTerminal) legacyHistory.reset();
  const label = byId('connection');
  const labels = { connecting: '连接中', attached: '',
    closed: (detailTerminal || selected)?.state === 'finished' ? '已退出' : '已断开', error: '连接异常' };
  label.closest('.terminal-footer').hidden = state === 'attached';
  label.dataset.state = state;
  ui(label, labels[state]);
  byId('reconnect').hidden = (detailTerminal || selected)?.state === 'finished' || (state !== 'closed' && state !== 'error');
  const panel = byId('connection-error');
  panel.hidden = !error;
  ui(panel, error);
  renderTerminalInput();
  renderDraftActions();
}

function control(view, message) {
  if (!view || view.ws.readyState !== WebSocket.OPEN) return;
  if (message.type === 'credit' || attachment === view) view.ws.send(JSON.stringify(message));
}

let inlineApproval = false;
function showApproval(open) {
  if (open === inlineApproval) return;
  inlineApproval = open;
  const panel = byId('terminal-panel');
  byId('active-workspace').classList.toggle('awaiting-confirmation', open);
  if (mode !== 'chat') return;
  panel.hidden = panel.inert = !open;
  if (open) {
    if (!attachment) attachTerminal(selected);
    else fitTerminal(attachment);
    renderTerminalInput();
  } else {
    // Stop forwarding keystrokes immediately after the native prompt closes.
    if (panel.contains(document.activeElement)) inlineDraft.field().focus({ preventScroll: true });
    stopTerminal();
  }
}

function canUseTerminal(view) {
  const owner = detailTerminal || selected;
  return Boolean(view?.attached && !view.error && attachment === view && (detailTerminal || mode === 'terminal' || inlineApproval) &&
    owner?.id === view.sessionId && owner.state !== 'finished' && view.ws.readyState === WebSocket.OPEN);
}

function input(view, data, binary = false) {
  if (!canUseTerminal(view)) return;
  if (document.activeElement === view.terminal.textarea) {
    noteRoutePrefillActivity();
    if (agyWait && view.sessionId === routeDraftSession.id) {
      stopAgyWait();
      renderDraftActions();
    }
  }
  const bytes = binary ? Uint8Array.from(data, character => character.charCodeAt(0)) : encoder.encode(data);
  // Keep each websocket message small while preserving the input byte stream.
  for (let start = 0; start < bytes.length; start += 16 * 1024) {
    view.ws.send(bytes.subarray(start, start + 16 * 1024));
  }
}

// The full task and the summary panel are mutually exclusive hosts for one
// xterm instance. Detaching only closes the socket, never the native process.
function showDetailTerminal(session, focus = false) {
  if (session?.id !== detailTerminal?.id || session?.revision !== detailTerminal?.revision) {
    if (detailTerminal) stopTerminal();
    if (session && !selected) {
      detailTerminal = session;
      const panel = byId('terminal-panel');
      byId('hub-terminal').append(panel);
      panel.setAttribute('aria-labelledby', 'hub-terminal-tab');
      panel.hidden = panel.inert = false;
      attachTerminal(session);
    }
  }
  if (focus && detailTerminal) {
    if (canUseTerminal(attachment)) attachment.terminal.focus();
    else surface.focus({ preventScroll: true });
  }
}

function rememberTerminalPosition(view = attachment) {
  if (!view?.terminal || view.setup || view.hydrating) return;
  const buf = view.terminal.buffer?.active;
  if (!buf) return;
  const key = view.sessionId;
  if (buf.type === 'alternate') {
    terminalPositions.delete(key);
    return;
  }
  const offsetFromBottom = Math.max(0, buf.baseY - buf.viewportY);
  if (offsetFromBottom === 0) {
    terminalPositions.delete(key);
    return;
  }
  terminalPositions.set(key, { offsetFromBottom, createdAt: view.createdAt });
  if (terminalPositions.size > 64) terminalPositions.delete(terminalPositions.keys().next().value);
}

function restoreTerminalPosition(view) {
  const buf = view?.terminal?.buffer?.active;
  if (!buf) return;
  if (buf.type === 'alternate') return;
  const saved = terminalPositions.get(view.sessionId);
  if (saved && saved.createdAt === view.createdAt && saved.offsetFromBottom > 0) {
    const targetLine = Math.max(0, buf.baseY - saved.offsetFromBottom);
    view.terminal.scrollToLine(targetLine);
  } else {
    view.terminal.scrollToBottom();
  }
}

const MAX_TERMINAL_POOL = 6;
const terminalPool = new Map();

function terminalPoolKey(session) {
  if (!session?.id || session.archived || session.state === 'finished') return '';
  return JSON.stringify([session.id, session.createdAt || 0, session.revision || '', session.harness || '']);
}

function disposeTerminalView(view) {
  if (!view || view.disposed) return;
  view.disposed = true;
  view.cancelReveal?.();
  view.resize?.disconnect();
  cancelAnimationFrame(view.resizeFrame);
  view.foldFrame?.dispose();
  try { view.ws.close(); } catch { /* Already closing or closed. */ }
  view.detachLinks?.();
  view.detachIme?.();
  view.detachTouch?.();
  view.terminal?.dispose();
  view.element?.remove();
}

function parkTerminalView(view) {
  if (!view || view.disposed || view.setup || !view.poolKey || view.error ||
      view.ws.readyState >= WebSocket.CLOSING || !view.element) {
    disposeTerminalView(view);
    return;
  }
  view.resize?.disconnect();
  cancelAnimationFrame(view.resizeFrame);
  view.foldFrame?.dispose();
  view.terminal.options.disableStdin = true;
  if (view.terminal.textarea) {
    view.terminal.textarea.disabled = true;
    view.terminal.textarea.tabIndex = -1;
    view.terminal.textarea.blur();
  }
  view.element.hidden = true;
  if (view.element.parentElement !== surface) surface.append(view.element);
  const existing = terminalPool.get(view.poolKey);
  if (existing && existing !== view) disposeTerminalView(existing);
  terminalPool.delete(view.poolKey);
  terminalPool.set(view.poolKey, view);
  while (terminalPool.size > MAX_TERMINAL_POOL) {
    const oldestKey = terminalPool.keys().next().value;
    const oldest = terminalPool.get(oldestKey);
    terminalPool.delete(oldestKey);
    disposeTerminalView(oldest);
  }
}

function pruneTerminalPool(activeSessions = sessions) {
  if (!terminalPool.size) return;
  const liveKeys = new Set();
  for (const s of activeSessions) {
    const k = terminalPoolKey(s);
    if (k) liveKeys.add(k);
  }
  for (const [k, view] of terminalPool) {
    if (!liveKeys.has(k) || view.error || view.disposed || view.ws.readyState >= WebSocket.CLOSING) {
      terminalPool.delete(k);
      disposeTerminalView(view);
    }
  }
}

function clearTerminalPool() {
  for (const view of terminalPool.values()) disposeTerminalView(view);
  terminalPool.clear();
}

function stopTerminal({ dispose = false } = {}) {
  legacyHistory.reset();
  cancelSwitchMotion();
  if (detailTerminal) {
    detailTerminal = null;
    const panel = byId('terminal-panel');
    byId('active-workspace').prepend(panel);
    panel.setAttribute('aria-labelledby', 'terminal-tab');
    if (!terminalSearch.hidden) setTerminalSearch(false);
  }
  const old = attachment;
  if (old) {
    rememberTerminalPosition(old);
    stopRoutePrefill(old);
    if (dispose || old.setup) old.cancelReveal?.();
  }
  attachment = null;
  delete surface.dataset.hydrating;
  conversation.runPreview?.update();
  if (!old) return;
  if (dispose) {
    if (old.poolKey && terminalPool.get(old.poolKey) === old) terminalPool.delete(old.poolKey);
    disposeTerminalView(old);
  } else {
    parkTerminalView(old);
  }
}

// A TUI may send erase-display and the new grid in separate PTY writes.
// Keep just the painted rows available across that gap. Never copy the input
// element, queue terminal bytes, or inject display controls into the stream.
function keepFoldFrame(view) {
  const { terminal } = view;
  const live = terminal.element?.querySelector('.xterm-screen > .xterm-rows');
  if (!live) return;
  // A second toggle may land while the first repaint is still blank.
  const previous = live.textContent.trim() ? live : view.foldFrame?.rows;
  if (!previous) return;
  const rows = previous.cloneNode(true);
  view.foldFrame?.dispose();
  rows.classList.add('terminal-fold-frame');
  rows.hidden = false;
  rows.inert = true;
  terminal.element.append(rows);
  const paint = terminal.onRender(() => {
    rows.hidden = Boolean(live.textContent.trim());
  });
  // A quiet terminal or an intentional clear may never send another frame.
  const timeout = setTimeout(dispose, 350);
  function dispose() {
    clearTimeout(timeout);
    paint.dispose();
    rows.remove();
    view.foldFrame = null;
  }
  view.foldFrame = { rows, dispose };
}

function fitTerminal(view) {
  if ((!detailTerminal && mode !== 'terminal' && !inlineApproval) || attachment !== view) return;
  const folded = routeForm.hidden;
  if (view.attached && view.folded !== folded) keepFoldFrame(view);
  view.folded = folded;
  const size = view.fit.proposeDimensions();
  if (!size) return;
  const nextCols = Math.min(500, size.cols);
  const nextRows = Math.min(300, size.rows);
  if (view.terminal.cols !== nextCols || view.terminal.rows !== nextRows) {
    view.terminal.resize(nextCols, nextRows);
  }
  const { cols, rows } = view.terminal;
  if (view.attached && (view.cols !== cols || view.rows !== rows)) {
    control(view, { type: 'resize', cols, rows });
    view.cols = cols;
    view.rows = rows;
  }
}

function fitGrid(terminal, fit) {
  const size = fit.proposeDimensions();
  if (!size) return;
  const nextCols = Math.min(500, size.cols);
  const nextRows = Math.min(300, size.rows);
  if (terminal.cols !== nextCols || terminal.rows !== nextRows) {
    terminal.resize(nextCols, nextRows);
  }
}

function cancelSwitchMotion() {
  conversation.flight?.cancel();
  switchMotion?.cancel();
  switchMotion = null;
}

function playSwitchMotion() {
  const frame = mode === 'chat' ? chatPanel : surface;
  if (reducedMotion.matches || typeof frame.animate !== 'function') return;
  // An uncached session has no content to transition until its first read.
  if (mode === 'chat' && activeChat && !activeChat.snapshot && !activeChat.readError) {
    activeChat.animateOnRead = true;
    return;
  }
  cancelSwitchMotion();
  // Crisp opacity-only fade (110ms) avoids the sluggish 260ms transform lag on tab/session switch.
  const animation = frame.animate([{ opacity: .78 }, { opacity: 1 }],
    { duration: 110, easing: 'ease-out' });
  switchMotion = animation;
  animation.finished.then(() => {
    if (switchMotion === animation) switchMotion = null;
  }, () => {});
}

function showLatestTask(animate = true) {
  if (personalModel?.visible()) return;
  const available = sessions.filter(ordinaryTask);
  const prior = isTemporary() && available.find(s => sameRecipient(temporaryReturn, s));
  const latest = prior || available.find(s => s.id === recentTask) || tabs.last(available) ||
    available.sort((a, b) => b.updatedAt - a.updatedAt)[0];
  if (latest && latest.id !== selected?.id) openSession(latest, null, { animate });
  else if (!latest || !selected) clearSessionSelection();
  else inbox.setActive(false, false);
}

function clearSessionSelection() {
  if (switchTemporaryDraft(false) === false) return;
  switchComposerDraft(null);
  temporaryReturn = null;
  if (!routeBusy) endWait();
  handoffUI.reset();
  if (composingNew) setNewView(false);
  setComposerFolded(false);
  ++viewRevision;
  closeModelPicker(false);
  stopChat();
  stopTerminal();
  const previous = selected?.temporary ? undefined : selected?.id;
  selected = null;
  sessionBrief.sync();
  void refreshActiveModel();
  byId('active-workspace').hidden = true;
  byId('empty').hidden = false;
  inbox.setActive(true, !followsTask(), previous);
  inbox.update(sessions);
  renderSessions();
  sessionMenu.open = false;
  syncTerminalComposerState();
  syncCodexUiClass();
  renderDirectRouteInput();
}

function openSession(session, source, { animate = true, flight, created = false, terminal, adoptLaunch } = {}) {
  if (sessionIsArchived(session)) return;
  if (source || created) personalModel?.close();
  if (switchTemporaryDraft(session.temporary ? session : false, created) === false) return;
  if (!session.temporary) switchComposerDraft(session, created);
  if (!session.temporary) temporaryReturn = null;
  else if (selected && !selected.temporary) temporaryReturn = selected;
  if (!routeBusy) endWait();
  handoffUI.reset();
  // The launch layout is already visible, including when setup is required.
  if (launchPreview && created) animate = false;
  const launch = adoptLaunch ? launchPreview : undefined;
  if (launch) clearLaunchPreview(true);
  if (composingNew) setNewView(false);
  const departure = flight && conversation.flight?.departure(activeChat?.pendingPrompt?.body, inlineDraft.field());
  sessionOpenRevision = ++viewRevision;
  closeModelPicker(false);
  if (!launch) stopChat();
  stopTerminal();
  sessionMenu.open = false;
  setComposerFolded(false);
  mode = tabs.open(session, { terminal: launch ? false : terminal, created });
  if (sessionFilter && !filterSessions([session], sessionFilter, showArchives).length) setSessionFilter('');
  source?.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'instant' });
  selected = session;
  if (!session.temporary) recentSessionIds = [session.id, ...recentSessionIds.filter(id => id !== session.id)].slice(0, 20);
  setDrawer(false);
  renderSessions();
  renderSessionHeader();
  void refreshActiveModel();
  renderMode();
  inbox.setActive(false, !followsTask(), ordinaryTask(session) ? session.id : undefined);
  if (session.temporary) byId('hub-return').hidden = false;
  byId('empty').hidden = true;
  byId('active-workspace').hidden = false;
  if (mode !== 'terminal') startChat(launch);
  else {
    syncCodexUiClass();
    attachTerminal(session);
  }
  const flying = flight && conversation.flight?.play({
    text: flight, title: session.title, departure, color: categoryColor(session.category || ''),
    input: inlineDraft.field(), row: findSessionRow(session.id),
    list, panel: mode === 'chat' ? chatPanel : surface,
  });
  if (animate && !flying) playSwitchMotion();
  if (!compactQuery.matches) focusSessionInput();
}

function focusSessionInput(terminal = selected?.harness === 'shell' || mode === 'terminal') {
  if (!terminal) {
    setComposerFolded(false);
    return inlineDraft.field().focus({ preventScroll: true });
  }
  // The attachment handshake transfers focus from the surface to xterm.
  // Never capture command text in a pending chat draft.
  if (canUseTerminal(attachment)) attachment.terminal.focus();
  else surface.focus({ preventScroll: true });
}

function renderTerminalInput() {
  conversation.runPreview?.update();
  const view = attachment;
  const enabled = canUseTerminal(view);
  if (view) view.terminal.options.disableStdin = !enabled;
  const field = view?.terminal.textarea;
  if (field) {
    field.disabled = !enabled;
    field.tabIndex = enabled ? 0 : -1;
    if (!enabled) field.blur();
  }
}

function terminalTheme() {
  const style = getComputedStyle(document.documentElement);
  const theme = {};
  const tokens = {
    background: '--terminal', foreground: '--terminal-ink', cursor: '--terminal-cursor', cursorAccent: '--terminal',
    selectionBackground: '--terminal-selection', selectionInactiveBackground: '--terminal-selection',
    black: '--ansi-black', red: '--ansi-red', green: '--ansi-green', yellow: '--ansi-yellow',
    blue: '--ansi-blue', magenta: '--ansi-magenta', cyan: '--ansi-cyan', white: '--ansi-white',
    brightBlack: '--ansi-bright-black', brightRed: '--ansi-bright-red', brightGreen: '--ansi-bright-green',
    brightYellow: '--ansi-bright-yellow', brightBlue: '--ansi-bright-blue', brightMagenta: '--ansi-bright-magenta',
    brightCyan: '--ansi-bright-cyan', brightWhite: '--ansi-bright-white',
  };
  for (const [name, token] of Object.entries(tokens)) {
    const color = style.getPropertyValue(token).trim();
    if (color) theme[name] = color;
  }
  return theme;
}

function readAppearanceThemes() {
  let legacy;
  try { legacy = localStorage.getItem(appearanceThemeKey); } catch { /* In-memory preferences. */ }
  for (const family of ['codex', 'claude', 'antigravity', 'classic']) {
    let saved;
    try { saved = JSON.parse(localStorage.getItem(appearanceThemeKey + '.' + family)); } catch { /* Ignore invalid data. */ }
    themes.set(family, themePair(family, saved, legacy));
  }
}

function applyAppearanceTheme() {
  const pair = themes.get(activeFamily);
  if (!pair) return;
  const theme = pair[pair.mode];
  const root = document.documentElement;
  // A warmer surface inherits the native light controls and tool accent.
  const warm = theme === activeFamily + '-yellow';
  root.dataset.themeFamily = activeFamily;
  root.dataset.theme = warm ? activeFamily + '-light' : theme;
  root.toggleAttribute('data-warm-paper', warm);
  for (const choice of themeControls) {
    const config = themes.get(choice.closest('[data-family]')?.dataset.family || 'classic');
    choice.checked = choice.value === config[config.mode];
  }
  const action = pair.mode === 'dark' ? '切换到浅色' : '切换到深色';
  ui(themeToggle, action, 'aria-label');
  ui(themeToggle, action, 'title');
  themeToggle.setAttribute('aria-pressed', String(pair.mode === 'dark'));
  themeMeta.content = getComputedStyle(root).getPropertyValue('--status-bar').trim();
  const nextTheme = terminalTheme();
  if (attachment) attachment.terminal.options.theme = nextTheme;
  for (const pooled of terminalPool.values()) pooled.terminal.options.theme = nextTheme;
}

function makeTerminal() {
  const terminal = new globalThis.Terminal({
    fontFamily: 'SFMono-Regular, Cascadia Code, Consolas, Liberation Mono, monospace',
    fontSize: matchMedia(compactWorkspaceQuery).matches ? 12 : 13,
    lineHeight: 1.15,
    cursorBlink: !reducedMotion.matches,
    disableStdin: true,
    scrollback: 2500,
    // Some native onboarding prompts use literal white, even on a light terminal.
    minimumContrastRatio: 4.5,
    theme: terminalTheme(),
  });
  const fit = new globalThis.FitAddon.FitAddon();
  terminal.loadAddon(fit);
  return { terminal, fit };
}

function attachTerminal(session) {
  if (session.state === 'finished') {
    setConnection('closed', '进程已退出。');
    return;
  }
  const setup = mode === 'terminal' && selected?.id === session.id && handoffUI.pending?.setup;
  const poolKey = setup ? '' : terminalPoolKey(session);

  // Instant reuse from LRU keep-alive pool when switching back to a recently
  // viewed terminal session: zero WebSocket reconnect, zero replay, zero re-parse.
  if (poolKey) {
    const cached = terminalPool.get(poolKey);
    if (cached && !cached.disposed && !cached.error && cached.ws.readyState < WebSocket.CLOSING && cached.element) {
      terminalPool.delete(poolKey);
      if (cached.element.parentElement !== surface) surface.append(cached.element);
      cached.element.hidden = false;
      cached.terminal.options.theme = terminalTheme();
      cached.terminal.options.cursorBlink = !reducedMotion.matches;
      attachment = cached;
      if (cached.hydrating) surface.dataset.hydrating = 'true';
      else delete surface.dataset.hydrating;
      setConnection(cached.attached ? 'attached' : 'connecting');
      cached.resize.observe(surface);
      fitTerminal(cached);
      if (!cached.hydrating) restoreTerminalPosition(cached);
      renderTerminalInput();
      if (document.activeElement === surface && canUseTerminal(cached)) cached.terminal.focus();
      tryRoutePrefill(cached);
      conversation.runPreview?.update();
      return;
    }
    if (cached) {
      terminalPool.delete(poolKey);
      disposeTerminalView(cached);
    }
  }

  setConnection('connecting');

  if (typeof globalThis.Terminal !== 'function' || typeof globalThis.FitAddon?.FitAddon !== 'function') {
    setConnection('error', '终端组件加载失败，刷新页面后重试。');
    return;
  }
  const { terminal, fit } = makeTerminal();
  const search = typeof globalThis.SearchAddon?.SearchAddon === 'function' ? new globalThis.SearchAddon.SearchAddon() : null;
  if (search) terminal.loadAddon(search);
  search?.onDidChangeResults?.(({ resultIndex, resultCount }) => {
    if (attachment !== view) return;
    ui(byId('terminal-search-status'), resultCount > 0 ? (resultIndex + 1) + ' / ' + resultCount : '无匹配');
  });
  terminal.open(surface);
  const detachLinks = attachTerminalLinks(terminal);
  const detachIme = attachTerminalIme(terminal);
  const detachTouch = attachTerminalTouch(terminal, compactWorkspaceQuery);
  if ((setup ? handoffUI.pending.to : session.harness) === 'codex') codexWheel(terminal);
  fitGrid(terminal, fit);
  const cols = terminal.cols;
  const rows = terminal.rows;

  const url = new URL('/terminal', location.href);
  url.protocol = location.protocol === 'https:' ? 'wss:' : 'ws:';
  // A handoff's logical session can point at a different physical terminal.
  // Only bind createdAt when it belongs to the terminal being attached.
  const createdAt = !setup && !session.revision && !session.temporary && !session.archived &&
    Number.isSafeInteger(session.createdAt) && session.createdAt > 0 ? session.createdAt : null;
  url.search = new URLSearchParams({ sessionId: session.id, cols, rows, revision: session.revision || '',
    ...(createdAt && { createdAt }), ...(setup && { setup }) }).toString();
  const ws = new WebSocket(url);
  ws.binaryType = 'arraybuffer';
  let revealTimer = 0;
  let revealFrame = 0;
  let hydrateChunks = [];
  let hydrateBytes = 0;
  let hydrateStartedAt = 0;
  let serverCoalesced = false;
  const MAX_HYDRATE_MS = 1800;
  const MAX_HYDRATE_BYTES = 1024 * 1024;
  const flushHydrate = () => {
    clearTimeout(revealTimer);
    revealTimer = 0;
    cancelAnimationFrame(revealFrame);
    revealFrame = 0;
    if (view.disposed || !view.hydrating) return;
    const chunks = hydrateChunks;
    const total = hydrateBytes;
    hydrateChunks = [];
    hydrateBytes = 0;
    const finishReveal = () => {
      if (view.disposed || !view.hydrating) return;
      if (attachment === view) restoreTerminalPosition(view);
      view.hydrating = false;
      if (attachment === view) {
        delete surface.dataset.hydrating;
        if (routeDraftSession) renderDraftActions();
        tryRoutePrefill(view);
      }
    };
    if (!chunks.length) {
      revealFrame = requestAnimationFrame(finishReveal);
      return;
    }
    const merged = chunks.length === 1 ? chunks[0] : (() => {
      const out = new Uint8Array(total);
      let offset = 0;
      for (const chunk of chunks) {
        out.set(chunk, offset);
        offset += chunk.length;
      }
      return out;
    })();
    terminal.write(merged, () => {
      // Snap synchronously inside xterm's write completion callback before the
      // next paint, then clear opacity:0 on the following frame so the user
      // lands at the final position in one step with zero visible scrolling.
      if (attachment === view) restoreTerminalPosition(view);
      revealFrame = requestAnimationFrame(finishReveal);
    });
  };
  const revealSurface = () => {
    flushHydrate();
  };
  const scheduleReveal = (delay = 110) => {
    clearTimeout(revealTimer);
    const elapsed = hydrateStartedAt ? performance.now() - hydrateStartedAt : 0;
    const remaining = hydrateStartedAt ? Math.max(0, MAX_HYDRATE_MS - elapsed) : delay;
    const wait = Math.min(delay, remaining);
    if (wait === 0 || hydrateBytes >= MAX_HYDRATE_BYTES) {
      flushHydrate();
      return;
    }
    revealTimer = setTimeout(() => {
      revealTimer = 0;
      flushHydrate();
    }, wait);
  };
  const view = { sessionId: session.id, createdAt, setup, poolKey, element: terminal.element,
    terminal, fit, search, detachLinks, detachIme, detachTouch, ws, cols, rows,
    attached: false, disposed: false, error: '', resizeFrame: 0, resize: null, folded: routeForm.hidden, foldFrame: null,
    hydrating: true,
    cancelReveal() {
      clearTimeout(revealTimer);
      revealTimer = 0;
      cancelAnimationFrame(revealFrame);
      revealFrame = 0;
      hydrateChunks = [];
      hydrateBytes = 0;
      view.hydrating = false;
    },
  };
  surface.dataset.hydrating = 'true';
  // Generous fallback only: wait for server 'attached' + 'hydrated' so mobile
  // / VPN handshake latency never reveals an empty terminal mid-replay.
  revealTimer = setTimeout(() => {
    revealTimer = 0;
    flushHydrate();
  }, 2500);
  attachment = view;
  renderTerminalInput();

  terminal.onData(data => input(view, data));
  terminal.onBinary(data => input(view, data, true));
  terminal.onKey(({ key, domEvent }) => {
    view.foldFrame?.dispose();
    // Observe the user's own confirmation. Never select an option or
    // synthesize a confirmation key, even when "Yes" is the default.
    if (!trustDraft || !canUseTerminal(view)) return;
    trustDraft.confirmed = null;
    if (key === '\r' && domEvent.isTrusted && document.activeElement === terminal.textarea &&
        routeHandoff.dataset.phase === 'trust' && !routeBusy && !routeComposing && !view.setup &&
        sameRecipient(routeDraftSession, detailTerminal || selected) &&
        agyVisiblePrompt(terminal) === 'yes') {
      void resumeAfterTrust(view);
    }
  });
  terminal.textarea?.addEventListener('focus', () => {
    if (!canUseTerminal(view)) return;
    ++viewRevision;
    control(view, { type: 'focus' });
  });

  view.resize = new ResizeObserver(() => {
    cancelAnimationFrame(view.resizeFrame);
    view.resizeFrame = requestAnimationFrame(() => fitTerminal(view));
  });
  view.resize.observe(surface);

  ws.addEventListener('message', event => {
    if (view.disposed) return;
    const isActive = attachment === view;
    const isPooled = !isActive && Boolean(view.poolKey && terminalPool.get(view.poolKey) === view);
    if (!isActive && !isPooled) return;
    if (event.data instanceof ArrayBuffer) {
      const data = new Uint8Array(event.data);
      if (view.hydrating) {
        if (!hydrateStartedAt) hydrateStartedAt = performance.now();
        // When the server coalesces the initial replay burst, it already
        // credited herdr-core locally; only send credit for legacy servers.
        if (!serverCoalesced) control(view, { type: 'credit', bytes: data.length });
        hydrateChunks.push(data);
        hydrateBytes += data.length;
        if (serverCoalesced) {
          scheduleReveal(900);
        } else {
          scheduleReveal(90);
        }
        return;
      }
      terminal.write(data, () => {
        if (view.disposed) return;
        control(view, { type: 'credit', bytes: data.length });
        if (attachment === view) {
          if (routeDraftSession) renderDraftActions();
          tryRoutePrefill(view);
        }
      });
      return;
    }
    let message;
    try {
      message = JSON.parse(event.data);
    } catch {
      return;
    }
    if (message.type === 'error') {
      view.error = message.error || '终端连接失败';
      view.attached = false;
      if (isPooled) {
        terminalPool.delete(view.poolKey);
        disposeTerminalView(view);
        return;
      }
      revealSurface();
      setConnection('error', view.error);
      stopRoutePrefill(view);
    } else if (message.type === 'status' && message.status === 'attached') {
      view.attached = true;
      serverCoalesced = Boolean(message.replayCoalesced);
      if (!hydrateStartedAt) hydrateStartedAt = performance.now();
      if (isActive) {
        setConnection('attached');
        fitTerminal(view);
        if (view.hydrating) scheduleReveal(serverCoalesced ? 1200 : 180);
        if (document.activeElement === surface && canUseTerminal(view)) terminal.focus();
        tryRoutePrefill(view);
      } else if (view.hydrating) {
        scheduleReveal(serverCoalesced ? 1200 : 180);
      }
    } else if (message.type === 'status' && message.status === 'hydrated') {
      revealSurface();
    } else if (message.type === 'status' && message.status === 'closed') {
      view.attached = false;
      if (isPooled) {
        terminalPool.delete(view.poolKey);
        disposeTerminalView(view);
        return;
      }
      revealSurface();
      setConnection('closed');
      stopRoutePrefill(view);
    } else if (message.type === 'route-prefill') {
      if (isActive) receiveRoutePrefill(view, message);
    }
  });
  ws.addEventListener('error', () => {
    if (view.disposed) return;
    if (view.poolKey && terminalPool.get(view.poolKey) === view) {
      terminalPool.delete(view.poolKey);
      disposeTerminalView(view);
      return;
    }
    if (attachment !== view || view.error) return;
    revealSurface();
    view.error = '无法连接本地终端服务。';
    setConnection('error', view.error);
    stopRoutePrefill(view);
  });
  ws.addEventListener('close', () => {
    if (view.disposed) return;
    if (view.poolKey && terminalPool.get(view.poolKey) === view) {
      terminalPool.delete(view.poolKey);
      disposeTerminalView(view);
      return;
    }
    if (attachment !== view) return;
    revealSurface();
    view.attached = false;
    if (!view.error) setConnection('closed');
    stopRoutePrefill(view);
    void refreshSessions();
  });
}

function syncTerminalComposerState() {
  const hideForTerminal = Boolean(selected && mode === 'terminal' && !composingNew);
  routePanel.toggleAttribute('data-terminal', hideForTerminal);
  routePanel.toggleAttribute('data-terminal-mode', hideForTerminal);
  routePanel.hidden = hideForTerminal;
}

function renderMode() {
  renderSessionTool();
  for (const [name, tab] of modes) {
    const active = mode === name;
    const panel = byId(tab.getAttribute('aria-controls'));
    panel.hidden = panel.inert = !active;
    tab.setAttribute('aria-selected', String(active));
    tab.tabIndex = active ? 0 : -1;
  }
  byId('terminal-find').hidden = mode !== 'terminal';
  // The native prompt already accepts input in the terminal tab. Hide the
  // shared composer there so it never competes with the terminal's own line.
  document.querySelector('.chat-footer').hidden = mode === 'terminal';
  chatCount.hidden = mode === 'terminal' || !chatCount.textContent;
  if (mode === 'terminal') {
    chatUsage.hidden = true;
    codexRequests?.clear();
    activeTurnInterruptible = false;
  }
  syncPrimaryComposerAction();
  syncTerminalComposerState();
  syncCodexUiClass();
  renderTerminalInput();
  renderDraftActions();
}

function pauseChat() {
  const view = activeChat;
  if (!view) return;
  rememberChatPosition();
  clearTimeout(view.timer);
  view.timer = null;
  view.read?.abort();
  view.read = null;
  view.stream?.abort();
  view.stream = null;
  view.richStream?.abort();
  view.richStream = null;
  view.paused = true;
}

function resumeChat() {
  const view = activeChat;
  if (!view || view.sessionId !== selected?.id) return startChat();
  view.paused = false;
  view.session = selected;
  syncCodexUiClass();
  restoreChatPosition(view);
  void readChat(view, { initial: true });
}

function switchMode(next, moveFocus = false) {
  if (!selected || (next !== 'terminal' && !selected.chat)) return;
  // The Mac shortcuts activate the same tabs as a click. Keep automatic
  // switches passive, and don't bring up a keyboard on a compact touch UI.
  const focus = moveFocus && (!compactQuery.matches || document.documentElement.dataset.superaMac === 'true' ||
    matchMedia('(pointer: fine)').matches);
  if (next === mode) {
    if (focus) focusSessionInput(next === 'terminal');
    return;
  }
  rememberChatPosition();
  ++viewRevision;
  mode = next;
  cancelSwitchMotion();
  renderMode();
  if (mode !== 'terminal') {
    attachment?.foldFrame?.dispose();
    if (attachment?.setup) stopTerminal({ dispose: true });
    if (!terminalSearch.hidden) setTerminalSearch(false);
    if (!activeChat || activeChat.sessionId !== selected.id) startChat();
    else if (activeChat.paused) resumeChat();
    else if (mode === 'chat') restoreChatPosition(activeChat);
  } else {
    // Keep the chat DOM mounted when toggling Chat -> Terminal on the same session
    // so switching back to Chat is instantaneous without rebuilding turns.
    pauseChat();
    if (activeModelState) activeModelState.usageAt = 0;
    void refreshTerminalUsage(activeModelState);
    syncCodexUiClass();
    if (attachment) fitTerminal(attachment);
    else attachTerminal(selected);
  }
  if (mode === 'chat') playSwitchMotion();
  if (focus) focusSessionInput(next === 'terminal');
}

let newSessionHarness = '';
let pinnedDraft;
// Ordinary conversations share one editor. A temporary chat has its own
// in-memory buffer, including attachments, failed sends and their recipients.
// Even with the extension turned off, never put that buffer in tab storage.
// Keep per-session composer drafts and feedback isolated when switching sessions
// or entering/leaving New Session, while keeping temporary-session drafts out of tab storage.
const sessionDrafts = new Map();
let activeDraftKey = '';
function composerDraftKey(target) {
  if (target === 'new') return 'new';
  if (target && typeof target === 'object' && target.id) return 'session:' + draftKeyFor(target);
  return 'inbox';
}
function saveComposerDraft(key) {
  if (!key || routeDraftSession || routeBusy || creating || routeComposing) return;
  const hasFeedback = !routeFeedback.hidden && Boolean(original(routeFeedbackText));
  const hasContent = Boolean(routeInput.value || routeImages.length || routeKept.childElementCount || routeFeedback.dataset.delivery || hasFeedback);
  if (!hasContent) {
    sessionDrafts.delete(key);
    return;
  }
  sessionDrafts.set(key, {
    text: routeInput.value,
    images: routeImages.slice(),
    kept: [...routeKept.children],
    pin: pinnedDraft,
    delivery: routeFeedback.dataset.delivery || '',
    feedbackText: hasFeedback ? original(routeFeedbackText) : '',
    feedbackTone: hasFeedback ? (routeFeedback.dataset.tone || '') : '',
    feedbackReason: hasFeedback && !routeReason.hidden ? original(routeReason.querySelector('p')) : '',
    feedbackPreview: hasFeedback && !routePreview.hidden ? routePreview.textContent : '',
  });
}
function switchComposerDraft(nextTarget, created = false) {
  const nextKey = composerDraftKey(nextTarget);
  if (nextKey === activeDraftKey) return;
  // Don't swap out an active submission or prefill; keep existing delivery safety intact.
  if (routeDraftSession || routeBusy || creating || routeComposing || routeImages.some(image => !image.url)) return;
  if (created && activeDraftKey === 'new') {
    sessionDrafts.delete('new');
    activeDraftKey = nextKey;
    return;
  }
  if (activeDraftKey) saveComposerDraft(activeDraftKey);
  activeDraftKey = nextKey;
  const saved = sessionDrafts.get(nextKey);
  sessionDrafts.delete(nextKey);
  ++routeEditorRevision;
  routeHistoryCursor = null;
  routeInput.value = saved?.text ?? '';
  routeImages = saved?.images ?? [];
  routeKept.replaceChildren(...(saved?.kept ?? []));
  routeKept.hidden = !routeKept.childElementCount;
  pinnedDraft = saved?.pin ?? null;
  if (saved?.delivery) {
    draftWarning(saved.feedbackText, saved.delivery);
  } else if (saved?.feedbackText) {
    showRouteFeedback(saved.feedbackText, saved.feedbackTone, null, saved.feedbackReason, saved.feedbackPreview);
  } else {
    showRouteFeedback('');
  }
  showRouteImageStatus('');
  notifyAgComposerTextChange(routeInput.value.length);
  renderRouteImages();
}

const parkedDrafts = new Map();
let draftScope = '';
function switchTemporaryDraft(next, created = false) {
  const scope = next === true ? 'new' : next?.temporary ? draftKeyFor(next) : '';
  if (scope === draftScope) return true;
  // Only the receipt of this launch can adopt the temporary launcher's
  // buffer. A sidebar click during startup must never inherit its text.
  if (created && draftScope === 'new' && next?.temporary) {
    draftScope = scope;
    return true;
  }
  if (routeDraftSession || routeBusy || creating || routeComposing || routeImages.some(image => !image.url)) {
    if (!routeFeedback.dataset.delivery) showRouteFeedback(routeDraftSession
      ? '请先处理或取消待提交的消息。' : '请等当前操作结束后再切换临时会话。', 'notice');
    return false;
  }
  if (routeInput.value || routeImages.length || routeKept.childElementCount || editorRecipient() || routeFeedback.dataset.delivery) {
    parkedDrafts.set(draftScope, {
      text: routeInput.value, images: routeImages, kept: [...routeKept.children],
      pin: pinnedDraft, reply: inbox.replyTarget(), delivery: routeFeedback.dataset.delivery,
      warning: routeFeedback.dataset.delivery && original(routeFeedbackText),
    });
  }
  const saved = parkedDrafts.get(scope);
  parkedDrafts.delete(scope);
  draftScope = scope;
  ++routeEditorRevision;
  routeHistoryCursor = null;
  routeInput.value = saved?.text ?? '';
  routeImages = saved?.images ?? [];
  routeKept.replaceChildren(...(saved?.kept ?? []));
  routeKept.hidden = !routeKept.childElementCount;
  pinnedDraft = saved?.pin ?? null;
  inbox.restoreReply(saved?.reply ?? null);
  draftWarning(saved?.warning || '', saved?.delivery);
  showRouteImageStatus('');
  renderRouteImages();
  return true;
}
function trackPinnedDraft() {
  const previous = pinnedDraft;
  if (inbox.replyTarget() || (!routeInput.value.trim() && !routeImages.length)) pinnedDraft = null;
  else if (!pinnedDraft && !composingNew && !handoffUI.pending) pinnedDraft = selected;
  if (previous !== pinnedDraft) routeInput.dispatchEvent(new Event('draft-context'));
}

function activePromptHint() {
  if (composingNew || handoffUI.pending || isTemporary() || mode !== 'chat') return '';
  if (!selected || !activeChat || activeChat.sessionId !== selected.id || !activeChat.verified) return '';
  const snapshot = activeChat.snapshot;
  if (!snapshot || snapshot.status !== 'ready') return '';
  return typeof snapshot.promptHint === 'string' ? snapshot.promptHint.trim() : '';
}

function renderPromptHint() {
  if (!routePromptHint) return;
  const hint = activePromptHint();
  const show = Boolean(hint && !routeInput.readOnly && !routeInput.value && !routeImages.length && !routeBusy);
  routePromptHint.hidden = !show;
  if (show && routePromptHintText) routePromptHintText.textContent = hint;
}

function acceptPromptHint() {
  const hint = activePromptHint();
  if (!hint || routeInput.readOnly || routeInput.value || routeImages.length || routeBusy) return false;
  routeHistoryCursor = null;
  routeInput.value = hint;
  trackPinnedDraft();
  ++routeEditorRevision;
  renderRouteControls();
  renderDirectRouteInput();
  routeInput.focus();
  routeInput.setSelectionRange(hint.length, hint.length);
  return true;
}

function renderDirectRouteInput() {
  workspace.toggleAttribute('data-temporary', isTemporary());
  if (!tools.get(newSessionHarness)?.available) newSessionHarness = '';
  renderModelTrigger();
  const targetFamily = composingNew ? themeFamily(createHarness) : activeChatStyle(selected);
  const nativeHint = activePromptHint();
  const placeholder = composingNew
    ? (createHarness === 'shell' ? '打开终端后输入命令' : targetFamily === 'antigravity' ? '提出任何问题，@ 添加上下文，/ 调用工作流' : '描述你想做的事…')
    : selected
      ? (nativeHint || (targetFamily === 'antigravity' ? '提出任何问题，@ 添加上下文，/ 调用工作流' : '发送到当前会话'))
      : '说说你想做的事，或直接追问…';
  if (nativeHint && !composingNew && !handoffUI.pending) {
    routeInput.placeholder = nativeHint;
  } else {
    ui(routeInput, placeholder, 'placeholder');
  }
  if (handoffUI.pending) ui(routeInput, '交给 ' + toolLabel(handoffUI.pending.to) + ' 继续…', 'placeholder');
  renderPromptHint();
  const terminalOnly = selected?.harness === 'shell';
  byId('route-direct').hidden = !selected || selected.state === 'finished' || !terminalOnly;
  if (routePanel.hasAttribute('data-shell') !== terminalOnly) {
    routePanel.toggleAttribute('data-shell', terminalOnly);
    renderRouteControls();
  }
}

function showRouteFeedback(text, tone = '', target = null, reason = '', preview = '') {
  routeFeedback.dataset.tone = tone;
  delete routeFeedback.dataset.delivery;
  ui(routeFeedbackText, text);
  routePreview.textContent = preview;
  routePreview.hidden = !preview;
  routeFeedback.hidden = !text;
  routeTargetResult = target;
  renderRouteTarget();
  ui(routeReason.querySelector('summary'), tone === 'error' ? '查看详情' : '发送详情');
  ui(routeReason.querySelector('p'), reason);
  routeReason.open = false;
  routeReason.hidden = !reason;
}

function renderRouteTarget() {
  routeTarget.hidden = !routeTargetResult || Boolean(sessionIsArchived(routeTargetResult.result.session));
}

function routeSessionTitle(session) {
  return sessions.some(other => !other.archived && other.id !== session.id && other.title === session.title)
    ? session.title + '（' + session.id + '）'
    : session.title;
}

function routeResizeBounds() {
  const minimum = Math.ceil(parseFloat(getComputedStyle(inlineDraft.field()).minHeight));
  const panelLimit = Math.floor(parseFloat(getComputedStyle(routePanel).maxHeight));
  const panelChrome = routePanel.offsetHeight - routeForm.offsetHeight;
  const entryChrome = routeEditor.parentElement.offsetHeight - routeEditor.offsetHeight;
  const editorChrome = routeEditor.scrollHeight - inlineDraft.field().offsetHeight;
  const assistChrome = routeAssist.scrollHeight
    ? Math.min(routeAssist.scrollHeight, Math.floor(parseFloat(getComputedStyle(routeAssist).maxHeight))) +
      parseFloat(getComputedStyle(routeForm).rowGap)
    : 0;
  const maximum = Math.max(minimum, panelLimit - panelChrome - entryChrome - editorChrome - assistChrome);
  return { minimum, maximum };
}

function renderRouteResize({ minimum, maximum } = routeResizeBounds()) {
  routePanel.style.setProperty('--route-editor-limit', maximum + 'px');
  if (preferredRouteHeight === null) routePanel.style.removeProperty('--route-editor-height');
  else routePanel.style.setProperty('--route-editor-height', preferredRouteHeight + 'px');
  routeResize.setAttribute('aria-valuemin', String(minimum));
  routeResize.setAttribute('aria-valuemax', String(maximum));
  routeResize.setAttribute('aria-valuenow', String(inlineDraft.field().offsetHeight));
}

function setComposerFolded(folded) {
  if (routeForm.hidden === folded) return;
  // Only change visibility. The pending delivery, image objects and saved height
  // belong to the same editor throughout a collapse/expand cycle.
  routeForm.hidden = folded;
  routeFold.setAttribute('aria-expanded', String(!folded));
  const label = folded ? '展开输入框' : '收起输入框';
  ui(routeFold, label, 'title');
  ui(routeFold, label, 'aria-label');
  if (folded) renderDraftActions();
  else {
    ui(routeFoldStatus, '');
    refreshRouteResize();
  }
}

function refreshRouteResize() {
  if (routeForm.hidden) return;
  // Leave room for the session header, terminal footer and at least one output row.
  const reserve = Math.max(108, sessionBar.offsetHeight + 74);
  routePanel.style.setProperty('--route-view-reserve', reserve + 'px');
  renderRouteResize();
}

function setRouteHeight(height, bounds = routeResizeBounds()) {
  const { minimum, maximum } = bounds;
  preferredRouteHeight = height === null ? null : Math.min(maximum, Math.max(minimum, Math.round(height)));
  renderRouteResize(bounds);
}

function saveRouteHeight() {
  try {
    if (preferredRouteHeight === null) localStorage.removeItem(routeHeightStorageKey);
    else localStorage.setItem(routeHeightStorageKey, String(preferredRouteHeight));
  } catch { /* The current height does not depend on storage. */ }
}

function endRouteResize(event) {
  if (event.pointerId !== routeResizeDrag?.pointerId) return;
  const drag = routeResizeDrag;
  routeResizeDrag = null;
  routeResize.classList.remove('resizing');
  if (event.type === 'pointerup') {
    if (drag.moved) saveRouteHeight();
  } else if (drag.moved) {
    preferredRouteHeight = drag.previous;
    renderRouteResize();
  }
}

function renderRouteControls() {
  const shell = composingNew && createHarness === 'shell';
  const busy = routeBusy || creating;
  renderTemporary?.(composingTemporary, busy);
  chooseDirectory.disabled = byId('session-title').disabled = busy;
  if (composingNew || newSessionHarness || launchTarget) renderModelTrigger();
  const cannotCreate = busy || !createHarness;
  if (newSession.disabled !== cannotCreate) {
    newSession.disabled = cannotCreate;
    for (const button of list.querySelectorAll('.category-create')) button.disabled = cannotCreate;
  }
  byId('launch').hidden = !composingNew;
  if (routePanel.hasAttribute('data-new-shell') !== shell) {
    routePanel.toggleAttribute('data-new-shell', shell);
    // Shell has no editor or Send button. Keep its primary action next to the tool.
    if (shell) {
      setComposerFolded(false);
      activeTool.after(byId('launch'));
    } else chooseDirectory.after(byId('launch'));
  }
  const newIntroTitle = byId('new-intro')?.querySelector('h2');
  const isAgNew = composingNew && !shell && themeFamily(createHarness) === 'antigravity';
  if (newIntroTitle) {
    ui(newIntroTitle, shell ? '选择终端工作区' : isAgNew ? '有什么可以帮您？' : '今天想做什么？');
  }
  routeInput.readOnly = shell || selected?.harness === 'shell';
  const editable = routeInput.readOnly ? 'false' : 'plaintext-only';
  if (routeImageList.contentEditable !== editable) routeImageList.contentEditable = editable;
  byId('launch').disabled = busy;
  ui(byId('launch').querySelector('span'), creating ? '正在打开…' : '打开终端');
  byId('launch').classList.toggle('standalone', shell || creating);
  byId('route-image-pick').hidden = shell;
  byId('route-image-pick').disabled = !canAddImages();
  if (composingNew && replyQuoteState) clearReplyQuote();
  routeSend.disabled = Boolean(routeDraftSession) || cannotSubmitDraft();
  syncPrimaryComposerAction();
  routeOriginal.hidden = routeInput.value === routeOriginal.textContent;
  renderPromptHint();
  renderDraftActions();
}

function syncPrimaryComposerAction() {
  const action = composerPrimaryAction({
    shell: composingNew && createHarness === 'shell',
    creating,
    interruptible: activeTurnInterruptible,
    mode,
    composingNew,
    hasDraftSession: Boolean(routeDraftSession),
    handoffPending: Boolean(handoffUI?.pending),
    text: routeInput.value,
    imageCount: routeImages.length,
    composing: routeComposing,
  });
  if (codexStopButton) codexStopButton.hidden = action !== 'stop';
  routeSend.hidden = action !== 'send';
}

function cannotSubmitDraft() {
  return personalModel?.visible() || routeBusy || creating || Boolean(handoffUI.pending && !handoffUI.pending.token) ||
    routeInput.readOnly || routeComposing || Boolean(routePrefill?.sent) ||
    routeImages.some(image => !image.url) || (!routeInput.value.trim() && routeImages.length === 0);
}

function showRouteImageStatus(message) {
  ui(routeImageStatus, message);
  routeImageStatus.hidden = !message;
}

function routeMessageText(text, imageCount) {
  return normalizeImageMessageText(text, imageCount);
}

function removeRouteImages(removed) {
  if (routeComposing) {
    for (const image of removed) routeImageRemovals.add(image);
    return;
  }
  const { value, selectionStart: start, selectionEnd: end, selectionDirection } = routeInput;
  const next = withoutImages({ value, start, end, images: routeImages }, removed);
  if (next.images.length === routeImages.length) return;
  routeImages = next.images;
  if (next.value !== value) {
    routeInput.value = next.value;
    routeInput.setSelectionRange(next.start, next.end, selectionDirection);
    ++routeEditorRevision;
  }
  trackPinnedDraft();
  renderRouteImages();
}

function renderRouteImages() {
  inlineDraft.reset();
  renderRouteControls();
}

function readRouteImage(file, image) {
  const reader = new FileReader();
  const failed = () => {
    if (!routeImages.includes(image)) return;
    removeRouteImages([image]);
    showRouteImageStatus('图片读取失败，请重新添加。');
  };
  reader.addEventListener('error', failed);
  reader.addEventListener('load', () => {
    if (!routeImages.includes(image)) return;
    const prefix = 'data:' + image.type + ';base64,';
    if (typeof reader.result !== 'string' || !reader.result.startsWith(prefix)) {
      failed();
      return;
    }
    image.url = reader.result;
    image.data = reader.result.slice(prefix.length);
    inlineDraft.ready(image);
    renderRouteControls();
  });
  reader.readAsDataURL(file);
}

function canAddImages() {
  return !routeInput.readOnly && !routeInput.disabled && !routeComposing && !(routeBusy && routeImages.length) &&
    !creating && !handoffUI.pending && !routePrefill?.sent;
}

function addImages(files, pastedText) {
  if (!canAddImages()) {
    showRouteImageStatus('现在无法添加图片，请稍后再试。');
    return false;
  }
  const { added, draft, warning } = inlineDraft.add(files, pastedText);
  showRouteImageStatus(warning);
  if (!draft) return false;
  added.forEach((file, index) => readRouteImage(file, draft.images.at(index - added.length)));
  return true;
}

function pasteRouteImages(event) {
  const clipboard = event.clipboardData;
  if (!clipboard) return;
  const files = Array.from(clipboard.items)
    .filter(item => item.kind === 'file')
    .map(item => item.getAsFile())
    .filter(file => file?.type.startsWith('image/'));
  if (!files.length) files.push(...Array.from(clipboard.files).filter(file => file.type.startsWith('image/')));
  if (!files.length) return;
  const plain = clipboard.getData('text/plain').replace(/\r\n?/g, '\n');
  event.preventDefault();
  addImages(files, plain);
}

async function routeRequest(endpoint, body, signal, timeout = 28000) {
  if (endpoint === 'plan' && body.currentSessionId && body.currentRevision === undefined) {
    const source = sessions.find(item => item.id === body.currentSessionId);
    if (!source) throw new Error('会话已变化，请重新选择。草稿已保留。');
    body = { ...body, ...routeIdentity(source) };
  }
  return request('/api/route/' + endpoint, {
    method: 'POST', signal,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  }, timeout);
}

function stopAgyWait() {
  if (agyWait) clearInterval(agyWait.timer);
  agyWait = null;
}

function saveRouteOriginal(text, session, images, nativeInput, reason, recipient, fillUnknown, waitingFor, editorRevision) {
  stopAgyWait();
  // A pre-write deferral is valid only in this window for this unedited
  // submission. Never re-arm an automatic attempt or restore one on reload.
  if (!routeDraftSession && !fillUnknown && session.harness === 'antigravity' && waitingFor === 'antigravity-idle') {
    agyWait = { editorRevision, timer: setInterval(() => {
      if (!pendingReads && !routeBusy && !document.hidden) void refreshSessions();
    }, 1200) };
  }
  routeOriginal.textContent = text;
  ui(byId('route-copy-status'), '');
  routeDraftReason = reason;
  routeDraftSession = session;
  routeDraftRecipient = recipient;
  routeDraftImages = images;
  routeDraftFillUnknown = fillUnknown === true;
  trustDraft = !routeDraftFillUnknown && session.harness === 'antigravity' && waitingFor === 'workspace-trust'
    ? { confirmed: null } : null;
  routeDraftNativeInput = images.length && images.every(image => routeImages.includes(image)) && typeof nativeInput === 'string'
    ? nativeInput : '';
  routeHandoff.toggleAttribute('data-new-draft', composingNew);
  routeHandoff.hidden = false;
  syncTerminalComposerState();
  renderRouteControls();
}

function clearRouteOriginal(text, sessionId, images = []) {
  if (!routeDraftSession || routeOriginal.textContent !== text || routeDraftSession.id !== sessionId ||
      routeDraftImages.length !== images.length || routeDraftImages.some((image, index) => image !== images[index])) return;
  if (routeDraftSession.harness === 'codex') startup.stop();
  routeDraftSession = null;
  if (inlineApproval && activeChat) renderChatStatus(activeChat);
  routeDraftRecipient = null;
  routeDraftImages = [];
  routeDraftNativeInput = '';
  routeDraftFillUnknown = false;
  trustDraft = null;
  stopAgyWait();
  routeDraftReason = '';
  routeOriginal.textContent = '';
  routeHandoff.hidden = true;
  routeResume.hidden = true;
  byId('chat-state').parentElement.removeAttribute('data-draft');
  ui(routeSend, '发送', 'title');
  syncTerminalComposerState();
  renderRouteControls();
}

function sameEditorDraft(text, images) {
  return routeInput.value === text && routeImages.length === images.length &&
    images.every((image, index) => image === routeImages[index]);
}

function editorRecipient() {
  return inbox.replyTarget() || pinnedDraft || null;
}

function restoreRecipient(recipient) {
  const direct = recipient && sameRecipient(recipient, selected) && availableTarget(recipient);
  pinnedDraft = direct ? selected : null;
  inbox.restoreReply(direct ? null : recipient);
}

function draftWarning(warning, label) {
  showRouteFeedback(warning, warning ? 'error' : '');
  if (warning) routeFeedback.dataset.delivery = label;
}

function swapEditorDraft(text, images, recipient, label = '上次草稿', warning = '') {
  if (routeDraftSession || routeBusy || creating || routeComposing || handoffUI.pending || routeInput.readOnly || routeImages.some(image => !image.url)) {
    showRouteFeedback('请在输入框可用后恢复', 'notice');
    return false;
  }
  const previous = routeInput.value;
  const attachments = routeImages;
  const previousRecipient = draftRecipient(editorRecipient());
  const previousState = routeFeedback.dataset.delivery;
  const previousWarning = previousState ? original(routeFeedbackText) : '';
  routeInput.value = text;
  routeImages = images.slice();
  restoreRecipient(recipient);
  if (previous || attachments.length) keepDraft(previous, attachments, previousRecipient, previousState || '上次草稿', previousWarning);
  draftWarning(warning, label);
  renderRouteImages();
  routeInput.dispatchEvent(new Event('input', { bubbles: true }));
  inlineDraft.field().focus({ preventScroll: true });
  return true;
}

// If the user started a second message, preserve it verbatim. Switching
// between drafts swaps both recipients, including an unbound draft.
// No model, terminal input, route token or external storage is involved.
function keepDraft(text, images, recipient, label = '上次草稿', warning = '') {
  if (sameEditorDraft(text, images) && sameRecipient(recipient, editorRecipient())) {
    if (warning) draftWarning(warning, label);
    return;
  }
  const row = element('div', 'route-kept-row');
  const preview = element('span');
  if (recipient?.title) {
    preview.textContent = preview.title = routeSessionTitle(recipient);
    preview.style.setProperty('--task-hue', categoryColor(recipient.category));
  } else ui(preview, warning ? '上次草稿' : label);
  const sample = element('span', '', text.trim().slice(0, 90));
  if (warning) {
    sample.prepend(ui(element('span', 'draft-warning'), label), ' · ');
    ui(row, warning, 'title');
  }
  if (images.length) sample.append(' ', ui(element('span'), images.length + ' 张图片'));
  const restore = ui(element('button', 'button subtle'), '换回草稿');
  const discard = ui(element('button', 'button subtle icon-button', '×'), '丢弃上次草稿', 'aria-label');
  restore.type = discard.type = 'button';
  row.append(preview, sample, restore, discard);
  routeKept.prepend(row);
  routeKept.hidden = false;
  const remove = () => {
    row.remove();
    routeKept.hidden = !routeKept.childElementCount;
  };
  discard.addEventListener('click', remove);
  restore.addEventListener('click', () => {
    if (swapEditorDraft(text, images, recipient, label, warning)) remove();
  });
}

function dismissRouteDraft() {
  if (!routeDraftSession || routePrefill?.sent || routeBusy || creating || routeComposing) return;
  releaseRoutePrefill();
  const text = routeOriginal.textContent;
  const images = routeDraftImages;
  const recipient = routeDraftRecipient;
  clearRouteOriginal(text, routeDraftSession.id, images);
  keepDraft(text, images, recipient);
  inlineDraft.field().focus({ preventScroll: true });
}

function availableTarget(target) {
  return !target.stale && sessions.some(s => sameRecipient(target, s) && !s.archived && s.state !== 'finished');
}

function draftToolChanged() {
  return routeDraftSession && (handoffUI.pending || !availableTarget(routeDraftSession));
}

// Bracketed paste says nothing about whether the native prompt is empty.
// Only an interrupted, not-yet-written prefill may be started manually.
const prefillOffers = new WeakMap();
function pasteTarget() {
  const offer = prefillOffers.get(routeDraftSession);
  if (!offer || routePrefill?.sent || routeDraftFillUnknown || draftToolChanged() ||
      !sameSession(routeDraftSession, selected) || selected.state !== 'done' ||
      mode !== 'terminal' || !canUseTerminal(attachment) || attachment.setup ||
      attachment.sessionId !== selected.id || !attachment.terminal.modes.bracketedPasteMode ||
      (routeDraftImages.length && !routeDraftNativeInput)) return null;
  return offer;
}

async function resumeAfterTrust(view) {
  const attempt = trustDraft.confirmed = {};
  const revision = routeEditorRevision;
  const deadline = performance.now() + 10000;
  const active = () => trustDraft?.confirmed === attempt && performance.now() <= deadline &&
    !routeBusy && !routeComposing && !creating && !composingNew && !document.hidden &&
    !document.querySelector('dialog[open]') && revision === routeEditorRevision &&
    canUseTerminal(view) && sameRecipient(routeDraftSession, detailTerminal || selected) && !draftToolChanged() &&
    sameEditorDraft(routeOriginal.textContent, routeDraftImages) && sameRecipient(routeDraftRecipient, editorRecipient());
  // The first prompt repaint and core's blocked → idle transition may
  // arrive in either order. Only inspect after an explicit local Enter.
  for (const delay of [120, 200, 400, 750, 1200, 2000, 3000]) {
    await new Promise(resolve => setTimeout(resolve, delay));
    if (!active()) return;
    if (agyVisiblePrompt(view.terminal) !== 'ready') continue;
    await refreshSessions();
    if (!active() || agyVisiblePrompt(view.terminal) !== 'ready') return;
    if (routeResume.hidden || routeResume.disabled) continue;
    // Consume before submitting. planRoute(true) pins this exact session
    // and the server checks the foreground and prompt again before writing.
    trustDraft.confirmed = null;
    return planRoute(true);
  }
}

function renderDraftActions() {
  const target = routeDraftSession;
  if (!target) {
    if (routeForm.hidden) {
      const draft = routeInput.value || routeImages.length || !routeKept.hidden;
      ui(routeFoldStatus, routeBusy ? '正在发送…' :
        routeFeedback.dataset.delivery || (draft ? '有草稿' : ''));
    }
    return;
  }
  const here = sameRecipient(target, selected);
  byId('chat-state').parentElement.toggleAttribute('data-draft', here);
  const session = sessions.find(s => sameRecipient(target, s));
  const available = Boolean(session) && !draftToolChanged();
  const unchanged = sameEditorDraft(routeOriginal.textContent, routeDraftImages) &&
    sameRecipient(routeDraftRecipient, editorRecipient());
  const inTerminal = here && mode === 'terminal';
  const original = routeMessageText(routeOriginal.textContent, routeDraftImages.length);
  // Antigravity accepts verified multiline text (including image captions).
  // Paths may start with "/" or contain separators. Only test the user's
  // caption for commands. The server rechecks the actual TUI on resume.
  const nativeImages = routeDraftImages.length > 0 && ['pi', 'trae', 'antigravity', 'claude'].includes(target.harness);
  const agy = target.harness === 'antigravity';
  const terminalOnly = agy ? (nativeImages ? !agyImageCaptionAllowed(original) : !agyMessage(original))
    : (nativeImages || target.harness === 'claude') && /[\u0000-\u001f\u007f-\u009f\u2028\u2029]|^\s*[!/]/u.test(original);
  const canResume = !composingNew && (!selected || here);
  const claudeIdle = canResume && target.harness === 'claude' && session?.state === 'idle' && !terminalOnly;
  const visible = agy && sameRecipient(target, detailTerminal || selected) && canUseTerminal(attachment) && !attachment.setup;
  const prompt = visible && agyVisiblePrompt(attachment.terminal);
  const trust = trustDraft && (!visible || prompt === 'yes' || prompt === 'no');
  const agyReady = canResume && agy && agyReadyState(session?.state) && !terminalOnly;
  const retryImages = nativeImages && canResume && !terminalOnly && ['live', 'idle', 'done'].includes(session?.state);
  const ready = (agyReady && prompt === 'ready') || (canResume && target.chat && (claudeIdle || target.harness === 'codex') && (selected
    ? sameSession(target, activeChat?.session) && activeChat.verified && activeChat.snapshot?.status === 'ready'
    : inbox.ready(target.id)));
  const sameState = target.state === session?.state && target.updatedAt === session?.updatedAt;
  const reason = (sameState && !trustDraft && !prefillOffers.has(target) && routeDraftReason) ||
    (terminalOnly ? (agy ? '请在终端中发送命令或特殊字符。' : '请在终端中发送多行消息或命令。') : '');
  const blocked = ['blocked', 'waiting'].includes(session?.state) ||
    (here && activeChat?.verified && activeChat.snapshot?.status === 'approval');
  if (agyWait && (!available || !unchanged || blocked || !canResume || routeComposing ||
      agyWait.editorRevision !== routeEditorRevision || terminalOnly ||
      (session.state !== 'working' && !agyReady))) stopAgyWait();
  const canFill = Boolean(pasteTarget());
  const { phase, title, hint } = pendingDraftState({
    awaitingIdle: Boolean(agyWait),
    starting: target.harness === 'codex' && startup.awaiting(target, routeEditorRevision),
    writing: routePrefill?.sent, unknown: routeDraftFillUnknown, sending: routeBusy, available, unchanged,
    ready, blocked, canFill, inTerminal, reason, claudeIdle, retryImages,
    trust, retryNative: (agyReady && !ready) || (canResume && target.harness === 'claude' && !terminalOnly &&
      ['working', 'done'].includes(session?.state) && !canFill),
    connected: inTerminal && canUseTerminal(attachment) && !attachment.setup && attachment.sessionId === target.id,
  });
  const busy = routeBusy || creating || routeComposing || phase === 'writing';
  routeHandoff.dataset.phase = phase;
  ui(byId('route-draft-state'), title);
  if (routeForm.hidden) ui(routeFoldStatus, title);
  const name = toolLabel(target.harness) + ' · ' + routeSessionTitle(session || target);
  const caption = byId('route-draft-target');
  if (caption.textContent !== name) caption.textContent = caption.title = name;
  const nativeHint = (nativeImages || target.harness === 'antigravity') &&
    (phase === 'unknown' ? routeDraftReason : phase === 'ready' && reason);
  ui(byId('route-draft-hint'), nativeHint || hint);
  ui(routeDismiss, routeDraftFillUnknown ? '已核对' : '取消等待');
  ui(routeDismiss, routeDraftFillUnknown ? '已核对终端，保留草稿' : '取消等待，保留草稿', 'title');
  routeDismiss.disabled = busy;
  routeResume.hidden = phase !== 'ready' && phase !== 'review';
  routeResume.disabled = cannotSubmitDraft();
  routeSend.disabled = routeResume.hidden || routeResume.disabled;
  ui(routeSend, routeResume.hidden ? '发送' : '发送到此会话', 'title');
  routeCopy.hidden = ['writing', 'unknown', 'sending', 'deferred'].includes(phase) ||
    (!routeDraftNativeInput && (!original || (unchanged && !inTerminal)));
  ui(routeCopy, routeDraftNativeInput
    ? (original && !['antigravity', 'trae'].includes(target.harness) ? '复制原文和图片路径' : '复制图片路径')
    : '复制原文');
  routeFill.hidden = phase !== 'fill';
  routeFill.disabled = busy;
  routeOpenTerminal.hidden = phase === 'trust' ? visible && document.activeElement === attachment.terminal.textarea
    : !available || inTerminal || !['waiting', 'unknown'].includes(phase);
  ui(routeOpenTerminal, phase === 'trust' ? '去确认' : '打开终端');
  syncPrimaryComposerAction();
}

function showRouteResult(result, text, plan, target = null, imageCount = 0) {
  const name = toolLabel(result.session.harness) + ' · ' + routeSessionTitle(result.session);
  const original = Array.from(routeMessageText(text, imageCount).replace(/\s+/gu, ' ').trim());
  let excerpt = original.slice(0, 72).join('') + (original.length > 72 ? '…' : '');
  if (imageCount) excerpt += (excerpt ? ' · ' : '') + imageCount + ' 张图片';
  const status = result.terminalSubmitted || result.queued ? '已提交到终端 · ' + name : '已发送到 ' + name;
  showRouteFeedback(status, 'ok', target, plan.reason, excerpt);
}

function openRouteTarget(session, options) {
  if (sessionIsArchived(session)) return;
  const row = findSessionRow(session.id);
  const folder = row?.closest('details');
  if (folder) folder.open = true;
  openSession(session, row, options);
}

function completeRouteFill(original, images, clearInput) {
  clearRouteOriginal(original, routeDraftSession.id, images);
  if (clearInput && sameEditorDraft(original, images)) {
    routeInput.value = '';
    pinnedDraft = null;
    if (inbox.replyTarget()) inbox.restoreReply(null);
    if (images.length) removeRouteImages(images);
  }
  showRouteFeedback('已填入终端 · 确认后按回车发送', 'ok');
  renderRouteControls();
}

function releaseRoutePrefill() {
  const pending = routePrefill;
  if (!pending) return;
  clearTimeout(pending.timer);
  routePrefill = null;
  if (pending.sent) renderRouteControls();
}

function noteRoutePrefillActivity() {
  ++routePrefillActivity;
  if (!routePrefill?.sent) releaseRoutePrefill();
}

function sameRoutePrefillDraft(pending) {
  return routeDraftSession?.id === pending.view.sessionId && routeDraftImages === pending.images &&
    routeOriginal.textContent === pending.text;
}

function receiveRoutePrefill(view, message) {
  const pending = routePrefill;
  if (pending?.view !== view || !pending.sent || pending.plan.routeId !== message.routeId ||
      !['filled', 'draft', 'unknown'].includes(message.status)) return;
  releaseRoutePrefill();
  if (!sameRoutePrefillDraft(pending)) return;
  if (message.status === 'filled') {
    const unedited = pending.editorRevision === routeEditorRevision && !routeComposing &&
      sameRecipient(routeDraftRecipient, editorRecipient());
    const safeFocus = unedited && pending.activity === routePrefillActivity && pending.revision === viewRevision &&
      document.activeElement === inlineDraft.field() && canUseTerminal(view);
    completeRouteFill(pending.text, pending.images, unedited);
    if (safeFocus) view.terminal.focus();
  } else if (message.status === 'unknown') {
    routeDraftFillUnknown = true;
    renderDraftActions();
  } else if (typeof message.message === 'string' && message.message) {
    routeDraftReason = message.message;
    renderDraftActions();
  }
}

function stopRoutePrefill(view) {
  const pending = routePrefill;
  if (pending?.view !== view) return;
  if (pending.sent) receiveRoutePrefill(view, { routeId: pending.plan.routeId, status: 'unknown' });
  else releaseRoutePrefill();
}

function tryRoutePrefill(view) {
  const pending = routePrefill;
  if (pending?.view !== view || pending.sent) return;
  if (!sameRoutePrefillDraft(pending) || draftToolChanged() || !sameSession(routeDraftSession, selected) ||
      !sameEditorDraft(pending.text, pending.images) || !sameRecipient(routeDraftRecipient, editorRecipient()) ||
      pending.revision !== viewRevision || view.setup ||
      pending.activity !== routePrefillActivity || attachment !== view || mode !== 'terminal' ||
      selected?.id !== view.sessionId || sessionIsArchived(selected) ||
      (pending.images.length && (!routeDraftNativeInput || pending.images.some(image => !routeImages.includes(image))))) {
    releaseRoutePrefill();
    return;
  }
  if (!canUseTerminal(view) || !view.terminal.modes.bracketedPasteMode) return;
  clearTimeout(pending.timer);
  prefillOffers.delete(routeDraftSession);
  pending.sent = true;
  pending.timer = setTimeout(() => stopRoutePrefill(view), 5000);
  renderRouteControls();
  try {
    control(view, { type: 'route-prefill', routeId: pending.plan.routeId });
  } catch {
    stopRoutePrefill(view);
  }
}

function beginRoutePrefill(plan, result, text, images, activity, editorRevision) {
  if (result.autoFill !== true || result.session !== routeDraftSession || result.session.harness !== 'claude' ||
      routeDraftImages !== images || routeOriginal.textContent !== text || routeDraftFillUnknown || routePrefill?.sent) return;
  prefillOffers.set(result.session, { plan, result });
  const view = attachment;
  if (!view || routePrefill || activity !== routePrefillActivity || mode !== 'terminal' ||
      selected?.id !== result.session.id || selected?.harness !== 'claude' ||
      view.sessionId !== selected.id || view.error || view.ws.readyState >= WebSocket.CLOSING) return;
  routePrefill = {
    view, plan, text, images, activity, editorRevision, revision: viewRevision,
    sent: false, timer: setTimeout(() => stopRoutePrefill(view), 2000),
  };
  tryRoutePrefill(view);
}

function showProgress(text) {
  const label = byId('follow-status');
  label.hidden = !text;
  ui(label, text);
}

// A local echo belongs to this view only. Keep it outside the verified log,
// history, unread counts and routing context until the harness echoes it back.
function countRichUserText(view, text) {
  const key = normalizePendingPromptText(text);
  if (!key) return 0;
  let count = 0;
  for (const turn of view?.snapshot?.richTurns || []) {
    for (const msg of turn.userMessages || []) {
      if (normalizePendingPromptText(msg.text) === key) count++;
    }
  }
  return count;
}

let chatProgrammaticScrollUntil = 0;
let chatScrollPinFrame = 0;
function scrollChatToBottom(view = activeChat, { smooth = false } = {}) {
  if (!view || view !== activeChat || mode !== 'chat') return;
  cancelLatestJump(chatScroll);
  view.follow = true;
  const maxTop = Math.max(0, chatScroll.scrollHeight - chatScroll.clientHeight);
  const gap = maxTop - chatScroll.scrollTop;
  // Skip no-op scroll writes during busy polling so streaming/CoT updates never micro-bounce.
  if (!smooth && gap <= 1) {
    syncChatJump();
    return;
  }
  chatProgrammaticScrollUntil = performance.now() + (smooth ? 480 : 220);
  const apply = behavior => {
    if (view !== activeChat || mode !== 'chat') return;
    const target = Math.max(0, chatScroll.scrollHeight - chatScroll.clientHeight);
    if (behavior === 'smooth' && !reducedMotion.matches) {
      chatScroll.scrollTo({ top: target, behavior: 'smooth' });
    } else if (Math.abs(chatScroll.scrollTop - target) > 0.5) {
      chatScroll.scrollTop = target;
    }
    syncChatJump();
  };
  apply(smooth ? 'smooth' : 'instant');
  cancelAnimationFrame(chatScrollPinFrame);
  chatScrollPinFrame = requestAnimationFrame(() => {
    chatScrollPinFrame = 0;
    if (view === activeChat && view.follow && mode === 'chat') {
      const target = Math.max(0, chatScroll.scrollHeight - chatScroll.clientHeight);
      if (target - chatScroll.scrollTop > 1) {
        chatProgrammaticScrollUntil = Math.max(chatProgrammaticScrollUntil, performance.now() + 140);
        chatScroll.scrollTop = target;
      }
      syncChatJump();
    }
  });
}

// A reply quoted from selected text answers something the user is still reading.
// When they have scrolled up to it, sending must not pull them to the newest turn.
function holdsReadingPosition(activeReplyQuote, chat) {
  return Boolean(activeReplyQuote) && Boolean(chat) && !atChatEnd(chatScroll, 40);
}

function previewPrompt(view, text, localImages, launch = false, holdPosition = false) {
  const isNativeRich = Boolean(view.rich && activeChatStyle(view.session) !== 'classic');
  // In Rich mode, if a previous prompt was already dispatched and hasn't echoed into
  // transcript yet, promote it to followUps instead of deleting it so rapid multi-sends
  // all stay visible on screen in order.
  if (isNativeRich && view.pendingPrompt && view.pendingPrompt.dispatched && !view.pendingPrompt.echoed) {
    view.pendingPrompt.steered();
  } else {
    view.pendingPrompt?.remove();
  }
  const trimmed = text.trim();
  const normalized = normalizePendingPromptText(trimmed);
  const queuedSameText = normalized
    ? (view.followUps || []).filter(item => !item.echoed && normalizePendingPromptText(item.text) === normalized).length
    : 0;
  const baselineCount = countRichUserText(view, trimmed) + queuedSameText;
  const imgCount = localImages?.length || 0;
  const baselineImageCount = imgCount
    ? (view?.snapshot?.richTurns || []).reduce(
      (sum, t) => sum + (t.userMessages || []).filter(m => {
        const mc = m.images?.length || Number(/^\s*[\[［]图片\s*[×xX]\s*(\d+)[\]］]/u.exec(m.text || '')?.[1] || 0);
        return mc === imgCount;
      }).length, 0,
    ) + (view.followUps || []).filter(item => !item.echoed && item.imageCount === imgCount).length
    : 0;
  const row = element('article', 'chat-message user pending-prompt');
  ui(row, '你', 'aria-label');
  const body = chatMessageBody(text, true, null, { localImages });
  body.dataset.source = text;
  row.append(body, messageActions(body, Date.now()));
  cancelLatestJump(chatScroll);
  view.follow = !holdPosition;
  // In native Rich mode, codexThread.render() renders the optimistic bubble inside #chat-history;
  // never append a legacy .pending-prompt sibling outside #chat-history where it would duplicate or orphan.
  if (!isNativeRich) {
    (view.followUps?.at(-1)?.row || chatHistory).after(row);
  }
  let timer;
  const prompt = {
    row, body, text: trimmed, images: localImages, imageCount: imgCount,
    launch, startedAt: Date.now(), baselineCount, baselineImageCount,
    sending(here) {
      prompt.dispatched = here;
      prompt.creating = !here;
      if (!here) {
        if (view === activeChat && view.rich && activeChatStyle(view.session) !== 'classic') renderChat(view);
        else renderChatStatus(view);
      }
    },
    // Codex/Claude/Antigravity can accept several queued inputs while a turn is busy.
    // Promote acknowledged bubbles to followUps so consecutive sends stay visible.
    steered() {
      if (view.pendingPrompt !== prompt || prompt.echoed || !prompt.dispatched) return;
      clearTimeout(timer);
      view.pendingPrompt = null;
      (view.followUps ??= []).push(prompt);
      timer = setTimeout(prompt.remove, 180000);
      if (view === activeChat && view.rich && activeChatStyle(view.session) !== 'classic') renderChat(view);
    },
    finish(sent) {
      if (view.pendingPrompt !== prompt) return;
      if (!sent || !prompt.dispatched) return prompt.remove();
      // In native Rich mode, promote dispatched prompt into followUps immediately and keep it
      // visible up to 3m until echoed by JSONL (a busy Claude/Codex/Antigravity terminal queues
      // multiple messages and only flushes them to transcript once the current turn finishes).
      if (isNativeRich) {
        prompt.steered();
        return;
      }
      const waitMs = launch ? 12000 : 2400;
      timer = setTimeout(prompt.remove, waitMs);
    },
    release() {
      clearTimeout(timer);
      if (row.parentNode && row.parentNode !== chatHistory) row.remove();
      if (view.pendingPrompt === prompt) view.pendingPrompt = null;
      if (view.followUps) view.followUps = view.followUps.filter(item => item !== prompt);
    },
    remove() {
      if (!prompt.echoed || row.parentNode !== chatHistory) row.remove();
      prompt.release();
      if (view === activeChat) {
        if (view.rich && activeChatStyle(view.session) !== 'classic') renderChat(view);
        else renderChatStatus(view);
      }
    },
  };
  view.pendingPrompt = prompt;
  if (isNativeRich && view === activeChat) renderChat(view);
  else renderChatStatus(view);
  if (holdPosition) syncChatJump();
  else scrollChatToBottom(view);
  return prompt;
}

// Show the destination layout immediately, but keep the real new-session
// draft, tool, folder and editor revision intact until dispatch succeeds.
function previewNewChat(text, localImages) {
  cancelSwitchMotion();
  launchPreview = { readError: '', session: { harness: createHarness } };
  workspace.removeAttribute('data-new');
  workspace.setAttribute('data-launching', '');
  byId('new-intro').hidden = chooseDirectory.hidden = true;
  byId('active-workspace').hidden = false;
  byId('mode-tabs').inert = true;
  byId('chat-empty').hidden = true;
  chatTab.hidden = false;
  mode = 'chat';
  renderMode();
  return previewPrompt(launchPreview, text, localImages, true);
}

function clearLaunchPreview(adopt = false) {
  if (!launchPreview) return;
  const view = launchPreview;
  launchPreview = null;
  workspace.removeAttribute('data-launching');
  byId('mode-tabs').inert = false;
  // Only the matching send receipt can promote this local bubble.
  if (adopt) return view.pendingPrompt.sending(true);
  view.pendingPrompt?.remove();
  stopChat();
  byId('active-workspace').hidden = true;
  workspace.setAttribute('data-new', '');
  byId('new-intro').hidden = chooseDirectory.hidden = false;
}

function restorePendingDraft(text, images, editorRevision, recipient) {
  if (editorRevision !== routeEditorRevision || routeComposing ||
      (editorRecipient() && !sameRecipient(editorRecipient(), recipient))) return;
  if (routeInput.value || routeImages.length) return;
  routeInput.value = text;
  routeImages = images.slice();
  if (recipient && !editorRecipient()) restoreRecipient(recipient);
  if (images.length) renderRouteImages();
}

async function dispatchRoute(plan, text, revision, images, activity, editorRevision, unified, recipient, holdPosition = false) {
  const plannedSession = plan.action === 'continue'
    ? sessions.find(session => session.id === plan.sessionId && !session.archived && session.state !== 'finished')
    : null;
  let awaitingReceipt = false, sent = false;
  try {
    const here = revision === viewRevision && plannedSession && plannedSession.id === selected?.id;
    const preview = revision === viewRevision && (here || plan.action === 'create') && activeChat?.pendingPrompt;
    if (preview) preview.sending(Boolean(here));
    if (!unified && plannedSession && plannedSession.id !== selected?.id && revision === viewRevision && !settingsDialog.open) {
      openRouteTarget(plannedSession, { animate: true });
      revision = viewRevision;
    }
    if (unified) inbox.planned(plan);
    else if (preview || launchPreview || here || revision !== viewRevision) showProgress('');
    else if (plan.action === 'create' && plan.harness === 'codex') showProgress('正在启动 Codex…');
    else showProgress(plan.action === 'create' ? '新建 · ' + plan.title : '正在投递 · ' + (plannedSession?.title || '当前任务'));
    const body = { routeId: plan.routeId };
    if (plan.startupThreadId) body.startupThreadId = plan.startupThreadId;
    if (plan.reference) body.reference = plan.reference;
    if (images.length) body.images = images.map(({ type, data }) => ({ type, data }));
    awaitingReceipt = true;
    const agyLaunch = plan.action === 'create' && plan.harness === 'antigravity';
    const result = await routeRequest('dispatch', body, undefined, agyLaunch ? 58000 : undefined);
    const { session: deliveredSession, delivery } = result;
    if (!deliveredSession?.id || (plan.action === 'continue' && deliveredSession.id !== plan.sessionId) ||
        !['sent', 'draft'].includes(delivery)) throw new Error('服务未确认投递结果。');
    awaitingReceipt = false;
    sent = delivery === 'sent';
    if (sent) inbox.delivered(recipient, deliveredSession);
    const existing = sessions.find(item => item.id === deliveredSession.id);
    // A later inventory may already refer to another native thread. A late
    // acknowledgment must never replace it or start a stream on that thread.
    if ((existing && (existing.archived || existing.state === 'finished' || !sameSession(existing, deliveredSession) ||
        existing.createdAt !== deliveredSession.createdAt)) ||
        (!existing && plannedSession)) {
      if (unified) inbox.cancel();
      clearRouteOriginal(text, deliveredSession.id, images);
      if (delivery === 'sent') {
        if (routeInput.value === text && editorRevision === routeEditorRevision && !routeComposing) routeInput.value = '';
        if (images.length) removeRouteImages(images);
        showRouteFeedback('消息已送达原会话，当前会话已变化。', 'notice');
      } else {
        restorePendingDraft(text, images, editorRevision, recipient);
        keepDraft(text, images, recipient, '原会话的草稿');
        showRouteFeedback('会话已变化，原文未发送。请重新选择会话。', 'notice');
      }
      void refreshSessions();
      return;
    }
    ++listRequest;
    const session = deliveredSession;
    sessions = existing ? sessions.map(item => item.id === session.id ? session : item) : [session, ...sessions];
    if (delivery === 'sent') {
      if (preview && (result.steered || result.queued || result.terminalSubmitted)) preview.steered();
      // A new send supersedes the old reading position, even on a cold read.
      if (!unified) chatPositions.delete(session.id);
      if (!session.temporary) recentTask = session.id;
      if (!result.queued) notificationWatcher?.sent(session);
      if (activeChat?.sessionId === session.id) refreshChat();
      const recalled = textWithoutImages(text, images.length);
      if (unified && !session.temporary) rememberInput(routeInputHistory, 'inbox', recalled, { delivery, queued: result.queued });
      if (!session.temporary) rememberInput(routeInputHistory, sessionKey(session), recalled, { delivery, queued: result.queued });
      if (routeInput.value === text && editorRevision === routeEditorRevision && !routeComposing) routeInput.value = '';
      clearRouteOriginal(text, session.id, images);
      if (images.length) removeRouteImages(images);
    }
    const alreadyActive = selected?.id === session.id;
    if (unified) inbox.complete({ ...result, session }, sessions);
    const canNavigate = !unified && !session.archived && revision === viewRevision && !settingsDialog.open;
    const target = !session.archived && !alreadyActive && !canNavigate ? { plan, result, text, imageCount: images.length } : null;
    // A native queue receipt confirms delivery. Only surface the destination
    // when the user has moved away from the receiving conversation.
    if (delivery === 'sent' && (unified ? selected : target)) {
      showRouteResult(result, text, plan, target, images.length);
    } else if (!unified || delivery === 'draft') showRouteFeedback('');
    if (delivery === 'draft') {
      restorePendingDraft(text, images, editorRevision, recipient);
      const reason = result.starting ? '目标 Codex 尚未启动完成，原文已保留。'
        : !images.length && !session.chat && !['codex', 'antigravity', 'claude'].includes(session.harness) && plan.action === 'create' ? '' : result.message;
      saveRouteOriginal(text, session, images, result.nativeInput, reason, recipient, result.fillUnknown, result.waitingFor, editorRevision);
    }
    renderSessions();
    const needsSetup = delivery === 'draft' && session.harness === 'codex' && session.chat &&
      (result.starting === true || result.waitingFor === 'codex-startup' || session.state === 'blocked') && revision === viewRevision &&
      !settingsDialog.open && editorRevision === routeEditorRevision && !routeComposing;
    const autoStart = needsSetup && plan.action === 'create' && result.waitingFor === 'codex-startup' &&
      !result.fillUnknown && sameEditorDraft(text, images) && sameRecipient(recipient, editorRecipient());
    const setup = needsSetup && {
      terminal: alreadyActive && mode === 'terminal',
      ...(autoStart && { routeId: plan.routeId, editorRevision }),
    };
    const openedSetup = startup.committed(session, setup);
    if (!alreadyActive && canNavigate && !openedSetup) {
      const created = plan.action === 'create';
      const adoptLaunch = launchPreview && sent && created && session.chat && session.harness === plan.harness;
      openRouteTarget(session, { created, adoptLaunch });
    } else {
      if (alreadyActive) {
        selected = session;
        renderSessionHeader();
      }
    }
    if (!unified && activeChat?.sessionId === session.id) {
      if (delivery === 'sent' && !holdPosition) scrollChatToBottom(activeChat);
      if (result.turnId) void followReply(activeChat, result.turnId);
    }
    if (delivery === 'draft' && result.autoFill === true && canNavigate) {
      if (session.harness === 'claude' && mode === 'chat') switchMode('terminal', false);
      beginRoutePrefill(plan, result, text, images, activity, editorRevision);
    }
    void refreshSessions();
    if (sent) return session;
  } catch (error) {
    // A view update failing after acknowledgment is not a failed write.
    if (sent) {
      showRouteFeedback('消息已送达原会话，当前会话已变化。', 'notice');
      void refreshSessions();
      return;
    }
    if (awaitingReceipt && error.delivery !== 'not_sent') {
      conversation.deliveryReview?.remember(text, recipient || plannedSession || { title: plan.title }, images);
    }
    if (unified) inbox.cancel();
    restorePendingDraft(text, images, editorRevision, recipient);
    clearRouteOriginal(text, plan.sessionId, images);
    keepDraft(text, images, recipient, error.delivery === 'not_sent' ? '未发送' : '待核对', deliveryNotice(error));
  }
}

const waitBox = byId('route-wait');
const waitOptions = byId('wait-options');
let closeSuggestions;
function endWait() {
  closeSuggestions?.();
  closeSuggestions = null;
  waitBox.hidden = true;
  waitOptions.replaceChildren();
}

// Keep the latest-first order. No message content is needed to list recipients.
function chooseRecipient(candidates, choose) {
  endWait();
  const title = byId('wait-title');
  waitBox.dataset.pending = 'false';
  function chooseVisible(target) {
    endWait();
    const current = sessions.find(s => s.id === target.id);
    if (!sameRecipient(target, current) || current.archived || current.state === 'finished') {
      const reason = '会话已变化，请重新选择。草稿已保留。';
      showRouteFeedback(reason, 'notice');
      return;
    }
    choose(target);
  }
  const valid = candidates.slice(0, 2);
  const folders = choiceFolders(candidates);
  if (valid.length) waitOptions.append(ui(element('span', ''), '直接发给'));
  for (const target of valid) {
    const folder = folders.get(target.id);
    const button = element('button', 'wait-target', folder ? folder + ' · ' + target.title : target.title);
    button.type = 'button';
    const label = '将刚才的消息发给「' + target.title + '」';
    ui(button, folder ? label + ' · ' + (target.cwd || folder) : label, 'title');
    ui(button, folder ? label + ' · ' + folder : label, 'aria-label');
    button.style.setProperty('--task-hue', categoryColor(target.category));
    button.addEventListener('click', () => {
      if (!waitOptions.contains(button)) return;
      chooseVisible(target);
      inlineDraft.field().focus({ preventScroll: true });
    });
    waitOptions.append(button);
  }
  const reason = '先选择要发送的会话';
  ui(title, reason);
  closeSuggestions = suggestions.render?.({
    targets: candidates, folders, text: '', reason, title, container: waitOptions, categoryColor, toolLabel,
    choose: chooseVisible,
    create() {
      endWait();
      showCreate();
    },
  });
  waitBox.hidden = false;
}

function startHandoff() {
  if (routeBusy || isTemporary()) return;
  endWait();
  sessionMenu.open = false;
  closeModelPicker(false);
  setComposerFolded(false);
  void handoffUI.prepare();
}

function reopenTool(session) {
  chatSnapshots.delete(session.id);
  const key = terminalPoolKey(session);
  if (key && terminalPool.has(key)) {
    disposeTerminalView(terminalPool.get(key));
    terminalPool.delete(key);
  }
  if (attachment?.sessionId === session.id) stopTerminal({ dispose: true });
  clearTimeout(activeModelState?.retry);
  activeModelState?.pending?.abort();
  activeModelState = null;
  openSession(session, null, { animate: false });
}

async function sendHandoff(text) {
  const attempt = handoffUI.pending;
  if (!text.trim() || routeImages.length) return showRouteFeedback('接续首条消息仅支持文字，请先移除图片。', 'notice');
  const revision = routeEditorRevision;
  routeBusy = true;
  showRouteFeedback('');
  showProgress('正在连接 ' + toolLabel(attempt.to) + '…');
  renderRouteControls();
  try {
    const result = await handoffUI.send(text);
    if (result.sent) {
      ++listRequest;
      if (revision === routeEditorRevision && routeInput.value === text && !routeComposing) {
        routeInput.value = '';
        pinnedDraft = null;
      }
      rememberInput(routeInputHistory, sessionKey(result.session), text, { delivery: 'sent' });
      clearRouteOriginal(text, attempt.id, []);
      const { session } = result;
      if (session) {
        notificationWatcher?.sent(session);
        sessions = sessions.map(item => item.id === session.id ? session : item);
        inbox.update(sessions);
        if (handoffUI.pending === attempt) {
          reopenTool(session);
          if (result.turnId && activeChat?.sessionId === session.id) void followReply(activeChat, result.turnId);
        }
      }
      void refreshSessions();
    } else if (result.setup && handoffUI.pending === attempt) {
      stopTerminal({ dispose: true });
      if (mode !== 'terminal') switchMode('terminal', false);
      else {
        renderSessionTool();
        attachTerminal(selected);
      }
      showRouteFeedback(result.message, 'notice');
    }
  } catch (error) {
    if (handoffUI.pending === attempt) showRouteFeedback(error.message, 'error');
  } finally {
    routeBusy = false;
    showProgress('');
    renderRouteControls();
  }
}

async function planRoute(resume = false, chosen) {
  const text = routeInput.value;
  renderRouteControls();
  if (resume ? routeResume.hidden || routeResume.disabled : routeSend.disabled) return;
  // A new session or handoff cannot silently inherit a pinned draft.
  if (pinnedDraft && !inbox.replyTarget() && (composingNew || handoffUI.pending)) {
    inbox.restoreReply(pinnedDraft);
    pinnedDraft = null;
  }
  const replyTarget = inbox.replyTarget();
  if (replyTarget && (composingNew || handoffUI.pending ||
      (resume && !sameRecipient(replyTarget, routeDraftSession)) || (chosen && !sameRecipient(replyTarget, chosen)) ||
      (selected?.temporary && !sameRecipient(replyTarget, selected)))) {
    showRouteFeedback('这条草稿已指定追问对象。要发到别处，请先取消追问。', 'notice');
    return;
  }
  if (handoffUI.pending) return sendHandoff(text);
  // A pinned draft stays bound to its original native destination, even if
  // another tab switches tools, archives it or changes the working directory.
  if (pinnedDraft && !composingNew && !resume && !chosen && !replyTarget &&
      (!sameRecipient(pinnedDraft, selected) || !availableTarget(pinnedDraft))) {
    showRouteFeedback('草稿属于原会话，请切回原会话发送。', 'notice');
    return;
  }
  noteRoutePrefillActivity();
  // An expanded task is a temporary inspection view in the combined feed.
  endWait();
  const fresh = composingNew;
  const unified = !fresh && !selected && !followsTask();
  let target = replyTarget || chosen || (resume ? routeDraftSession : fresh ? null : selected);
  if ((selected?.temporary || target?.temporary) && !sameRecipient(selected, target)) {
    showRouteFeedback('临时对话只能直接发送，请重新选择会话。', 'notice');
    return;
  }
  if ((resume && !target) || (target && !availableTarget(target))) {
    showRouteFeedback('会话已变化，原文未发送。请重新点击「追问」或取消追问。', 'notice');
    return;
  }
  const images = routeImages.slice();
  inlineDraft.clearHistory();
  if (conversation.deliveryReview?.blocked(text, target, images)) return;
  const revision = viewRevision;
  const activity = routePrefillActivity;
  const editorRevision = routeEditorRevision;
  let shared;
  if (unified && !resume && !chosen && conversation.shared) {
    const review = conversation.shared.review({
      text: routeMessageText(text, images.length), imageCount: images.length, target, inbox,
    });
    if (review !== null) {
      shared = await review;
      if (!shared || routeBusy || revision !== viewRevision || editorRevision !== routeEditorRevision ||
          !sameEditorDraft(text, images) || (target && !availableTarget(target)) ||
          (shared.target && !availableTarget(shared.target))) return;
      if (shared.target) target = shared.target;
    }
  }
  const activeReplyQuote = !fresh && replyQuoteState && (!replyQuoteState.sessionId || !target || replyQuoteState.sessionId === target.id)
    ? replyQuoteState : null;
  const composedInput = activeReplyQuote ? composeWithReplyQuote(text, target?.id || selected?.id, target?.harness || selected?.harness) : text;
  if (composedInput === null) {
    showRouteFeedback('引用回复与正文总长度超出上限，请缩短后重试。', 'notice');
    return;
  }
  const body = { inbox: true, text: routeMessageText(composedInput, images.length) };
  if (images.length) body.imageCount = images.length;
  if (fresh) {
    Object.assign(body, newSessionOptions(), { createOnly: true, defaultHarness: createHarness });
    if (!body.temporary && !body.category) Object.assign(body, inbox.categoryProfile());
  } else if (target) {
    Object.assign(body, directRoute(target));
  } else {
    // An unaddressed message may only start the first conversation. Never
    // infer an existing recipient from the message or the last active tab.
    const latest = sessions.filter(ordinaryTask).sort((a, b) => b.updatedAt - a.updatedAt);
    if (latest.length) {
      chooseRecipient(latest, choice => {
        if (revision === viewRevision && editorRevision === routeEditorRevision && sameEditorDraft(text, images)) {
          void planRoute(false, choice);
        }
      });
      return;
    }
    const firstTool = newSessionHarness || [...tools.values()].find(t => t.available && t.id !== 'shell')?.id;
    if (!firstTool) return showRouteFeedback('请先打开一个会话，或点「新建会话」。原文已保留。', 'notice');
    Object.assign(body, inbox.categoryProfile(), { defaultHarness: firstTool });
    if (firstTool !== 'codex') body.createOnly = true;
  }
  submittedRevision = editorRevision;
  routeBusy = true;
  renderRouteControls();
  inlineDraft.field().focus({ preventScroll: true });
  showRouteFeedback('');
  const follow = !fresh && !unified && followsTask() && selected;
  const chat = !fresh && !unified && selected && mode === 'chat' && target?.id === selected.id && activeChat;
  if (!fresh && !unified && !chat) showProgress('正在投递…');
  const localImages = images.length ? images.map(image => image.url) : undefined;
  if (unified) inbox.begin(body.text, images.length, body, localImages);
  let prompt;
  let confirmed = false;
  // The pending preview owns the submitted text and images together. Reset
  // without an input event so a failed send can still restore this revision.
  const recipient = replyTarget || draftRecipient(target);
  const savedReplyQuote = activeReplyQuote;
  const holdPosition = holdsReadingPosition(activeReplyQuote, chat);
  routeInput.value = '';
  clearReplyQuote();
  notifyAgComposerTextChange(0);
  routeImages = [];
  pinnedDraft = null;
  if (replyTarget) inbox.restoreReply(null);
  if (images.length) renderRouteImages();
  try {
    const request = routeRequest('plan', body);
    if (fresh || chat) {
      const display = body.text || `[图片 ×${images.length}]`;
      prompt = fresh ? previewNewChat(display, localImages) : previewPrompt(chat, display, localImages, false, holdPosition);
    }
    const plan = await request;
    if (!plan.routeId) throw new Error('服务未返回可用的发送目标。');
    plan.reason = explainRoute(plan);
    if (plan.mode !== 'model' || !['continue', 'create'].includes(plan.action)) {
      throw new Error(plan.reason || '没有可用的发送目标。');
    }
    if (target ? !availableTarget(target) || plan.action !== 'continue' || plan.sessionId !== target.id : plan.action !== 'create') {
      throw new Error('会话已变化，请重新选择追问。');
    }
    if (shared?.reference) {
      if (!conversation.shared || !unified || revision !== viewRevision || !sameRecipient(shared.target, target)) {
        throw new Error('引用已失效，原文未发送。');
      }
      plan.reference = shared.reference;
    }
    const delivered = await dispatchRoute(
      plan, composedInput, revision, images, activity, editorRevision, unified, recipient, holdPosition);
    confirmed = Boolean(delivered);
  } catch (error) {
    if (unified) inbox.cancel();
    if (savedReplyQuote && !replyQuoteState) setReplyQuote(savedReplyQuote.text, savedReplyQuote.sessionId);
    restorePendingDraft(text, images, editorRevision, recipient);
    if (!routeDraftSession) keepDraft(text, images, recipient, fresh ? '未创建会话 · 上条原文' : '上条未发送的原文');
    showRouteFeedback(fresh ? (error.message || '创建失败，原文已保留。') : target ? '当前会话无法接收消息，原文已保留。' : '暂时无法发送，原文已保留。', 'error', null, fresh ? '' : error.message);
  } finally {
    if (fresh) clearLaunchPreview();
    prompt?.finish(confirmed);
    showProgress('');
    routeBusy = false;
    renderRouteControls();
  }
}

// Keep reading position independent per native thread, including across
// terminal and chat tabs. A conversation left at the end follows new replies.
function rememberChatPosition() {
  const view = activeChat;
  if (!view?.snapshot || mode !== 'chat' || chatPanel.hidden || !chatScroll.clientHeight) return;
  chatPositions.delete(view.sessionId);
  if (atChatEnd(chatScroll, 40)) return;
  const anchor = readingAnchor(chatScroll, view.messages);
  if (anchor) {
    chatPositions.set(view.sessionId, {
      anchor, key: sessionKey(view.session), createdAt: view.session.createdAt, thread: view.snapshot.threadId,
    });
    if (chatPositions.size > 64) chatPositions.delete(chatPositions.keys().next().value);
  }
}

function restoreChatPosition(view) {
  if (mode !== 'chat' || !view.snapshot) return;
  const saved = chatPositions.get(view.sessionId);
  view.follow = !saved || saved.key !== sessionKey(view.session) ||
    saved.createdAt !== view.session.createdAt || saved.thread !== view.snapshot.threadId;
  if (view.follow) chatScroll.scrollTop = chatScroll.scrollHeight;
  else restoreReadingAnchor(chatScroll, view.messages, saved.anchor);
  syncChatJump();
}

const activeChatStyle = session => themeFamily(session?.harness);
const usesRichChat = session => activeChatStyle(session) !== 'classic';
const codexScrollBottom = byId('codex-scroll-bottom');
codexScrollBottom?.addEventListener('click', () => {
  if (!activeChat) return;
  activeChat.follow = true;
  chatScroll.scrollTo({ top: chatScroll.scrollHeight, behavior: reducedMotion.matches ? 'instant' : 'smooth' });
  codexScrollBottom.hidden = true;
});
let codexThread = null;
let codexRequests = null;

function ensureCodexChatModules() {
  if (!codexThread) codexThread = createCodexThreadRenderer({ markdown, chatMessageBody });
  if (!codexRequests) {
    codexRequests = createRequestDeck({
      container: byId('codex-request-deck'),
      onOpenTerminal: () => activeChat && focusNativeTerminal(activeChat.session),
      onResolved: () => refreshChat(),
    });
  }
}

codexStopButton?.addEventListener('click', async () => {
  if (!activeChat?.rich || !selected) return;
  codexStopButton.disabled = true;
  try {
    await fetch('/api/sessions/' + encodeURIComponent(activeChat.sessionId) + '/chat/interrupt', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{}',
    });
    refreshChat();
  } finally {
    codexStopButton.disabled = false;
  }
});

let agSnowState = null;

// Authentic Antigravity seasonal frost & snow engine (ported from Antigravity
// holiday-frost-overlay & holiday-snow-overlay):
// - Inner .route-entry corner frost: deterministic Mulberry32 1300-speck 8-bucket
//   batch fill + branching curved ice ferns + radial haze + 1px corner rim,
//   melting smoothly as text is typed (BKc) and regrowing when empty.
// - Top composer snow ridge: smooth 1px-binned drift (3.2..12px) cached as Path2D
//   and gradient, 44 crisp arc() snowflakes landing onto the ridge, typing puffs
//   (5 particles) & send burst (22 particles), throttled to 70ms (~14fps) when idle
//   so the UI stays 100% responsive.
const AG_FROST_SPAN = 175 * 1.36;
const AG_FROST_DARK = {
  hazeRgb: '196,224,255', hazeAlpha0: 0.13, hazeAlpha1: 0.05,
  speckRgb: '230,242,255', speckAlphaScale: 1,
  fernRgb: '226,240,255', fernAlphaScale: 1,
  rimRgb: '235,246,255', rimAlpha: 0.42,
};
const AG_FROST_LIGHT = {
  hazeRgb: '110,162,218', hazeAlpha0: 0.14, hazeAlpha1: 0.055,
  speckRgb: '74,128,188', speckAlphaScale: 0.85,
  fernRgb: '62,118,182', fernAlphaScale: 1.05,
  rimRgb: '92,152,216', rimAlpha: 0.42,
};
const AG_SNOW_DARK = {
  flakeRgb: '255,255,255', flakeAlphaScale: 1,
  puffRgb: '255,255,255', puffAlphaScale: 0.85,
  driftTopRgba: 'rgba(255,255,255,0.98)',
  driftBottomRgba: 'rgba(206,224,246,0.95)',
};
const AG_SNOW_LIGHT = {
  flakeRgb: '110,162,218', flakeAlphaScale: 0.85,
  puffRgb: '92,152,216', puffAlphaScale: 0.78,
  driftTopRgba: 'rgba(235,245,255,0.98)',
  driftBottomRgba: 'rgba(168,204,240,0.92)',
  driftStrokeRgba: 'rgba(92,152,216,0.38)',
};
const agFrostSpeckCache = new Map();
const agFrostFernCache = new Map();

function agClamp01(v) { return Math.max(0, Math.min(1, v)); }

function agMulberry32(seed) {
  let a = seed | 0;
  return () => {
    a = (a + 1831565813) | 0;
    let c = Math.imul(a ^ (a >>> 15), 1 | a);
    c ^= c + Math.imul(c ^ (c >>> 7), 61 | c);
    return ((c ^ (c >>> 14)) >>> 0) / 4294967296;
  };
}

function agLruGet(map, key) {
  const val = map.get(key);
  if (val !== undefined) {
    map.delete(key);
    map.set(key, val);
  }
  return val;
}

function agLruSet(map, key, val) {
  if (map.size >= 16) {
    const first = map.keys().next().value;
    if (first !== undefined) map.delete(first);
  }
  map.set(key, val);
}

function agFrostGeometry(seed, scale, radius) {
  const baseKey = `${seed}:${scale.toFixed(3)}`;
  let specks = agLruGet(agFrostSpeckCache, baseKey);
  if (!specks) {
    const maxR = 175 * scale;
    const rand = agMulberry32(seed);
    const count = Math.round(1300 * scale);
    specks = [];
    for (let i = 0; i < count; i++) {
      const dist = Math.pow(rand(), 1.7) * maxR;
      const angle = rand() * Math.PI / 2;
      const p = rand();
      const big = rand() < 0.08;
      specks.push({
        x: Math.cos(angle) * dist,
        y: Math.sin(angle) * dist,
        d: dist,
        baseAlpha: 0.05 + p * 0.3,
        size: big ? 1.4 : 0.8,
      });
    }
    agLruSet(agFrostSpeckCache, baseKey, specks);
  }
  const fernKey = `${baseKey}:${radius.toFixed(1)}`;
  let ferns = agLruGet(agFrostFernCache, fernKey);
  if (!ferns) {
    const rand = agMulberry32(seed + 99);
    const raw = [];
    for (let h = radius - 2; h < 150 * scale; h += 9 + rand() * 7) {
      raw.push({ x: h, y: 0, a: Math.PI / 2 + (rand() - 0.5) * 0.9, d: h });
    }
    for (let h = radius - 2; h < 84 * scale + 12; h += 9 + rand() * 7) {
      raw.push({ x: 0, y: h, a: (rand() - 0.5) * 0.9, d: h * 1.7 });
    }
    for (let h = 0; h < 2; h++) {
      const k = Math.PI + ((h + 0.5) / 2) * (Math.PI / 2);
      raw.push({
        x: radius + Math.cos(k) * radius,
        y: radius + Math.sin(k) * radius,
        a: k + Math.PI + (rand() - 0.5) * 0.4,
        d: 30 * scale,
      });
    }
    ferns = raw.map((m, idx) => {
      const near = 1 - agClamp01(m.d / (150 * scale));
      const len = (5 + 24 * Math.pow(near, 1.3)) * Math.pow(scale, 0.5) * (0.6 + rand() * 0.7);
      return { seed: seed * 13 + idx * 101, x: m.x, y: m.y, a: m.a, len, near, baseAlpha: 0.1 + 0.3 * near };
    });
    agLruSet(agFrostFernCache, fernKey, ferns);
  }
  return { specks, ferns };
}

function agDrawFrostFern(ctx, seed, x, y, angle, len, depth, alpha, progress) {
  if (progress <= 0 || len < 2.5) return;
  const rand = agMulberry32(seed);
  const segs = Math.max(3, Math.round(len / 4.5));
  const step = len / segs;
  let cx = x;
  let cy = y;
  let curAngle = angle;
  for (let i = 1; i <= segs; i++) {
    curAngle += (rand() - 0.5) * 0.16;
    const t = i / segs;
    const u0 = (i - 1) / segs;
    const r1 = rand();
    const r2 = rand();
    const nx = cx + Math.cos(curAngle) * step;
    const ny = cy + Math.sin(curAngle) * step;
    if (u0 < progress) {
      const frac = agClamp01((progress - u0) * segs);
      ctx.globalAlpha = agClamp01(alpha * (1 - t * 0.7));
      ctx.lineWidth = Math.max(0.45, (1.05 - depth * 0.28) * (1 - t * 0.45));
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.lineTo(cx + (nx - cx) * frac, cy + (ny - cy) * frac);
      ctx.stroke();
      if ((depth < 1 || (depth < 2 && len > 13)) && i < segs && frac >= 1) {
        const branchLen = len * 0.36 * (1 - t * 0.8) * (0.7 + r1 * 0.6);
        const branchProg = agClamp01(((progress - t) / (1 - t + 0.001)) * 1.15);
        const subSeed = (seed * 31 + i * 7) % 2147483000;
        agDrawFrostFern(ctx, subSeed + 1, nx, ny, curAngle + 0.95, branchLen, depth + 1, alpha * 0.8, branchProg);
        agDrawFrostFern(ctx, subSeed + 2, nx, ny, curAngle - 0.95, branchLen * (0.6 + r2 * 0.6), depth + 1, alpha * 0.8, branchProg);
      }
    }
    cx = nx;
    cy = ny;
  }
}

function agDrawFrostCorner(ctx, tx, ty, sx, sy, scale, seed, grow, radius, palette) {
  const reach = 175 * scale * (0.25 + 0.75 * grow);
  if (reach <= 1) return;
  const r = Math.max(1, Math.min(radius, reach));
  const geom = agFrostGeometry(seed, scale, r);
  ctx.save();
  ctx.translate(tx, ty);
  ctx.scale(sx, sy);

  const haze = ctx.createRadialGradient(0, 0, 0, 0, 0, reach);
  haze.addColorStop(0, `rgba(${palette.hazeRgb},${palette.hazeAlpha0 * grow})`);
  haze.addColorStop(0.45, `rgba(${palette.hazeRgb},${palette.hazeAlpha1 * grow})`);
  haze.addColorStop(1, `rgba(${palette.hazeRgb},0)`);
  ctx.fillStyle = haze;
  ctx.fillRect(0, 0, reach, reach);

  const maxSpeckAlpha = 0.35 * palette.speckAlphaScale * grow;
  if (maxSpeckAlpha > 0.002) {
    const buckets = Array.from({ length: 8 }, () => []);
    for (const sp of geom.specks) {
      if (sp.d > reach) continue;
      const bi = Math.min(7, Math.floor(((1 - sp.d / reach) * sp.baseAlpha * palette.speckAlphaScale * grow / maxSpeckAlpha) * 8));
      buckets[bi].push(sp);
    }
    ctx.fillStyle = `rgb(${palette.speckRgb})`;
    for (let bi = 0; bi < 8; bi++) {
      const list = buckets[bi];
      if (!list.length) continue;
      ctx.globalAlpha = agClamp01(((bi + 0.5) / 8) * maxSpeckAlpha);
      for (const sp of list) ctx.fillRect(sp.x, sp.y, sp.size, sp.size);
    }
  }

  ctx.strokeStyle = `rgb(${palette.fernRgb})`;
  for (const fern of geom.ferns) {
    agDrawFrostFern(
      ctx, fern.seed, fern.x, fern.y, fern.a, fern.len, 0,
      fern.baseAlpha * palette.fernAlphaScale,
      agClamp01(grow * 1.7 - (1 - fern.near) * 0.7),
    );
  }

  ctx.globalAlpha = 1;
  const rim = ctx.createRadialGradient(0, 0, 0, 0, 0, reach * 0.9);
  rim.addColorStop(0, `rgba(${palette.rimRgb},${palette.rimAlpha * grow})`);
  rim.addColorStop(1, `rgba(${palette.rimRgb},0)`);
  ctx.strokeStyle = rim;
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(reach, 0.5);
  ctx.lineTo(r, 0.5);
  ctx.arc(r, r, Math.max(0.5, r - 0.5), -Math.PI / 2, Math.PI, true);
  ctx.lineTo(0.5, reach);
  ctx.stroke();
  ctx.restore();
}

function agDrawFrost(ctx, width, height, grow, topRightRadius, bottomLeftRadius, palette) {
  ctx.clearRect(0, 0, width, height);
  if (grow < 0.01 || width <= 0 || height <= 0) return;
  const k = Math.min(1, (width * 0.92) / AG_FROST_SPAN);
  if (k <= 0) return;
  agDrawFrostCorner(ctx, width, 0, -1, 1, k, 7, grow, topRightRadius, palette);
  agDrawFrostCorner(ctx, 0, height, 1, -1, 0.36 * k, 23, grow, bottomLeftRadius, palette);
}

function agFrostTargetGrow(textLength) {
  return 1 - Math.min(1, Math.max(0, textLength) / 24) * 0.94;
}

function createAgSnowEngine() {
  const rand = agMulberry32(5);
  const flakes = [];
  const puffs = [];
  let cw = 0;
  let ch = 0;
  let ridge = { x: 0, y: 0, w: 0 };
  let contextFraction = 0.08;
  let cornerRadius = 25;
  let inset = 16;
  let drift = new Float32Array(0);
  let target = new Float32Array(0);
  let rimDrop = new Float32Array(0);
  let dirty = true;
  let cachedPath = null;
  let cachedGrad = null;
  let cachedGradCtx = null;
  let cachedGradPal = null;
  let cachedGradY = -1;

  const computeTarget = len => {
    const baseHeight = 3.2 + 8.8 * Math.pow(agClamp01(contextFraction), 1.8);
    for (let i = 0; i < len; i++) {
      target[i] = Math.max(
        0.3,
        baseHeight * (0.72 + 0.16 * Math.sin(i * 0.045 + 1) + 0.08 * Math.sin(i * 0.13 + 4) + 0.04 * Math.sin(i * 0.31)),
      ) * agClamp01((Math.min(i, len - 1 - i) - inset) / 22);
    }
  };

  const resetFlake = (f, fromTop) => {
    f.x = rand() * cw;
    f.y = fromTop ? -4 : rand() * Math.max(1, ridge.y);
    f.vy = 13 + rand() * 16;
    f.r = 0.6 + rand();
    f.a = 0.35 + rand() * 0.5;
    f.sw = 0.6 + rand() * 1.2;
    f.ph = rand() * 6.28;
    return f;
  };

  const puff = (count, keepRatio, scaleAll = false) => {
    const len = drift.length;
    if (len <= 24) return;
    for (let i = 0; i < len; i++) {
      if (scaleAll) drift[i] *= keepRatio;
      else if (drift[i] > target[i]) drift[i] = target[i] + (drift[i] - target[i]) * keepRatio;
    }
    dirty = true;
    for (let i = 0; i < count; i++) {
      const idx = 12 + Math.floor(rand() * (len - 24));
      puffs.push({
        x: ridge.x + idx,
        y: ridge.y + rimDrop[idx] - drift[idx] - 1,
        vx: (rand() - 0.5) * 46,
        vy: -(8 + rand() * 30),
        life: 0,
        max: 0.7 + rand() * 0.6,
        r: 0.7 + rand() * 0.9,
      });
    }
  };

  return {
    resize(w, h, r) {
      cw = w;
      ch = h;
      ridge = r;
      const rad = r.cornerRadiusPx ?? 25;
      const radChanged = rad !== cornerRadius;
      cornerRadius = rad;
      inset = Math.min(16, Math.max(8, Math.round(cornerRadius * 0.62)));
      const len = Math.max(2, Math.round(ridge.w));
      if (len !== drift.length || radChanged) {
        drift = new Float32Array(len);
        target = new Float32Array(len);
        rimDrop = new Float32Array(len);
        computeTarget(len);
        for (let i = 0; i < len; i++) {
          drift[i] = target[i];
          const edge = Math.min(i, len - 1 - i);
          if (edge >= cornerRadius) {
            rimDrop[i] = 0;
          } else {
            const dx = cornerRadius - edge;
            rimDrop[i] = cornerRadius - Math.sqrt(Math.max(0, cornerRadius * cornerRadius - dx * dx));
          }
        }
      }
      dirty = true;
      if (!flakes.length && cw > 0 && ch > 0) {
        for (let i = 0; i < 44; i++) flakes.push(resetFlake({ x: 0, y: 0, vy: 0, r: 0, a: 0, sw: 0, ph: 0 }, false));
      }
    },
    setContextFraction(frac, snap = false) {
      const next = agClamp01(frac);
      if (Math.abs(next - contextFraction) < 0.01 && !snap) return;
      contextFraction = next;
      const len = drift.length;
      if (len > 0) {
        computeTarget(len);
        if (snap) {
          for (let i = 0; i < len; i++) drift[i] = target[i];
          dirty = true;
        }
      }
    },
    puff,
    clearPuffs() { puffs.length = 0; },
    hasActivePuffs() { return puffs.length > 0; },
    stepAndDraw(ctx, timeSec, dt, palette) {
      const len = drift.length;
      ctx.clearRect(0, 0, cw, ch);
      if (cw <= 0 || ch <= 0 || len <= inset * 2) return;

      if (dt > 0) {
        const relax = Math.min(1, dt * 4);
        let changed = false;
        for (let i = inset; i < len - inset; i++) {
          const base = target[i];
          const cap = base + 2.4 * agClamp01((Math.min(i, len - 1 - i) - inset) / 22);
          if (drift[i] < base - 0.02) {
            drift[i] += (base - drift[i]) * relax;
            changed = true;
          } else if (drift[i] > cap + 0.02) {
            drift[i] += (cap - drift[i]) * relax;
            changed = true;
          }
        }
        if (changed) dirty = true;

        const activeCount = Math.min(flakes.length, Math.round(20 + 24 * Math.pow(agClamp01(contextFraction), 1.5)));
        ctx.fillStyle = `rgb(${palette.flakeRgb})`;
        for (let i = 0; i < activeCount; i++) {
          const f = flakes[i];
          const prevY = f.y;
          f.y += f.vy * dt;
          f.x += Math.sin(timeSec * f.sw + f.ph) * 7 * dt;
          const idx = Math.round(f.x - ridge.x);
          if (idx > 8 && idx < len - 8) {
            const surfY = ridge.y + rimDrop[idx] - drift[idx];
            if (prevY < surfY && f.y >= surfY) {
              let grew = false;
              for (let off = -5; off <= 5; off++) {
                const pi = idx + off;
                if (pi >= 0 && pi < len) {
                  const maxH = target[pi] + 2.4 * agClamp01((Math.min(pi, len - 1 - pi) - inset) / 22);
                  const nextH = Math.min(maxH, drift[pi] + 0.3 * f.r * Math.exp((-off * off) / 8));
                  if (nextH > drift[pi]) {
                    drift[pi] = nextH;
                    grew = true;
                  }
                }
              }
              if (grew) dirty = true;
              resetFlake(f, true);
              continue;
            }
          }
          if (f.y > ch + 4) resetFlake(f, true);
          const alpha = f.a * palette.flakeAlphaScale * agClamp01(f.y / 22) * (f.y > ridge.y + 4 ? agClamp01(1 - (f.y - (ridge.y + 4)) / 18) : 1);
          if (alpha > 0.01) {
            ctx.globalAlpha = agClamp01(alpha);
            ctx.beginPath();
            ctx.arc(f.x, f.y, f.r, 0, Math.PI * 2);
            ctx.fill();
          }
        }
      }

      if (dt > 0 && puffs.length > 0) {
        ctx.fillStyle = `rgb(${palette.puffRgb})`;
        for (let i = puffs.length - 1; i >= 0; i--) {
          const p = puffs[i];
          p.life += dt;
          if (p.life > p.max) {
            puffs.splice(i, 1);
          } else {
            p.vy += 70 * dt;
            p.x += p.vx * dt;
            p.y += p.vy * dt;
            ctx.globalAlpha = agClamp01(palette.puffAlphaScale * (1 - p.life / p.max));
            ctx.beginPath();
            ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
            ctx.fill();
          }
        }
      }

      ctx.globalAlpha = 1;
      if (dirty || !cachedPath) {
        const path = new Path2D();
        path.moveTo(ridge.x + inset, ridge.y + rimDrop[inset] + 0.6);
        for (let i = inset; i < len - inset; i++) {
          path.lineTo(ridge.x + i, ridge.y + rimDrop[i] - drift[i]);
        }
        for (let i = len - inset - 1; i >= inset; i--) {
          path.lineTo(ridge.x + i, ridge.y + rimDrop[i] + 0.6);
        }
        path.closePath();
        cachedPath = path;
        dirty = false;
      }
      if (!cachedGrad || cachedGradCtx !== ctx || cachedGradPal !== palette || cachedGradY !== ridge.y) {
        const grad = ctx.createLinearGradient(0, ridge.y - 14.4, 0, ridge.y + 3);
        grad.addColorStop(0, palette.driftTopRgba);
        grad.addColorStop(1, palette.driftBottomRgba);
        cachedGrad = grad;
        cachedGradCtx = ctx;
        cachedGradPal = palette;
        cachedGradY = ridge.y;
      }
      ctx.fillStyle = cachedGrad;
      ctx.fill(cachedPath);
      if (palette.driftStrokeRgba) {
        ctx.strokeStyle = palette.driftStrokeRgba;
        ctx.lineWidth = 0.75;
        ctx.stroke(cachedPath);
      }
    },
  };
}

function notifyAgComposerTextChange(len) {
  if (!agSnowState) return;
  agSnowState.onTextLength(len);
}

function syncAgSnow() {
  const bgCanvas = byId('ag-snow-canvas');
  const capCanvas = byId('ag-snow-cap-canvas');
  const frostCanvas = byId('ag-entry-frost-canvas');
  // Real Antigravity has NO full-screen background snow canvas — keep #ag-snow-canvas hidden
  // to avoid wasting 60fps full-viewport GPU compositing bandwidth.
  if (bgCanvas) bgCanvas.hidden = true;
  if (!capCanvas && !frostCanvas) return;
  const root = document.querySelector('.workspace');
  const active = Boolean(
    root?.dataset.chatStyle === 'antigravity' &&
    mode !== 'terminal' &&
    !reducedMotion.matches
  );
  if (capCanvas) capCanvas.hidden = !active;
  if (frostCanvas) frostCanvas.hidden = !active;
  if (!active) {
    if (agSnowState) {
      agSnowState.dispose();
      agSnowState = null;
    }
    return;
  }
  if (agSnowState) {
    // Sync context usage fraction & theme changes without tearing down animation state
    agSnowState.syncMeta();
    return;
  }

  const capCtx = capCanvas?.getContext('2d') || null;
  const frostCtx = frostCanvas?.getContext('2d') || null;
  if (!capCtx && !frostCtx) return;

  const isLightTheme = () => ['codex-light', 'claude-light', 'antigravity-light', 'gallery', 'herdr-yellow', 'mint']
    .includes(document.documentElement.dataset.theme || '');

  const snowEngine = createAgSnowEngine();
  let disposed = false;
  let snowFrame = 0;
  let snowTimer = null;
  let snowLastTs = 0;
  let capW = 0;
  let capDpr = 1;

  let frostFrame = 0;
  let frostLastTs = 0;
  let frostW = 0;
  let frostH = 0;
  let frostDpr = 1;
  let frostTr = 15;
  let frostBl = 15;
  let frostTheme = isLightTheme();
  let lastTextLen = routeInput?.value?.length || 0;
  let frostTargetGrow = agFrostTargetGrow(lastTextLen);
  let frostCurGrow = frostTargetGrow;
  let lastPuffAt = 0;

  const getContextFraction = () => {
    const usage = activeChat?.snapshot?.usage;
    if (usage && Number.isFinite(usage.used) && Number.isFinite(usage.limit) && usage.limit > 0) {
      return agClamp01(usage.used / usage.limit);
    }
    return 0.08;
  };
  snowEngine.setContextFraction(getContextFraction(), true);

  const drawFrost = () => {
    if (!frostCanvas || !frostCtx || frostW <= 0 || frostH <= 0) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    if (dpr !== frostDpr) {
      frostDpr = dpr;
      frostCanvas.width = Math.max(1, Math.round(frostW * dpr));
      frostCanvas.height = Math.max(1, Math.round(frostH * dpr));
    }
    frostCtx.setTransform(1, 0, 0, 1, 0, 0);
    frostCtx.clearRect(0, 0, frostCanvas.width, frostCanvas.height);
    frostCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
    agDrawFrost(frostCtx, frostW, frostH, frostCurGrow, frostTr, frostBl, frostTheme ? AG_FROST_LIGHT : AG_FROST_DARK);
  };

  const stopFrostLoop = () => {
    if (frostFrame) {
      cancelAnimationFrame(frostFrame);
      frostFrame = 0;
    }
    frostLastTs = 0;
  };

  const stepFrost = ts => {
    frostFrame = 0;
    if (disposed || document.hidden) {
      frostLastTs = 0;
      return;
    }
    const dt = frostLastTs > 0 ? Math.min(0.05, (ts - frostLastTs) / 1000) : 0.016;
    frostLastTs = ts;
    const diff = frostTargetGrow - frostCurGrow;
    if (Math.abs(diff) > 0.003) {
      frostCurGrow += diff * Math.min(1, dt * (diff > 0 ? 1.1 : 3.4));
      drawFrost();
      frostFrame = requestAnimationFrame(stepFrost);
    } else {
      if (frostCurGrow !== frostTargetGrow) {
        frostCurGrow = frostTargetGrow;
        drawFrost();
      }
      frostLastTs = 0;
    }
  };

  const kickFrost = () => {
    if (disposed || document.hidden || frostFrame) return;
    if (Math.abs(frostTargetGrow - frostCurGrow) > 0.003) {
      frostLastTs = 0;
      frostFrame = requestAnimationFrame(stepFrost);
    }
  };

  const stopSnowLoop = () => {
    if (snowFrame) {
      cancelAnimationFrame(snowFrame);
      snowFrame = 0;
    }
    if (snowTimer !== null) {
      clearTimeout(snowTimer);
      snowTimer = null;
    }
    snowLastTs = 0;
  };

  const scheduleSnow = () => {
    if (disposed || document.hidden) return;
    if (snowEngine.hasActivePuffs()) {
      if (snowTimer !== null) {
        clearTimeout(snowTimer);
        snowTimer = null;
      }
      if (!snowFrame) snowFrame = requestAnimationFrame(stepSnow);
    } else if (!snowFrame && snowTimer === null) {
      // Exact Antigravity 70ms (~14fps) throttle when idle — crisp gentle snow, tiny CPU cost.
      snowTimer = setTimeout(() => {
        snowTimer = null;
        if (disposed || document.hidden) {
          snowLastTs = 0;
          return;
        }
        if (!snowFrame) snowFrame = requestAnimationFrame(stepSnow);
      }, 70);
    }
  };

  const stepSnow = ts => {
    snowFrame = 0;
    if (disposed || document.hidden) {
      snowLastTs = 0;
      return;
    }
    const dt = snowLastTs > 0 ? Math.min(0.1, (ts - snowLastTs) / 1000) : 0.016;
    snowLastTs = ts;
    if (capCanvas && capCtx && capW > 0) {
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      if (dpr !== capDpr) resize(true);
      capCtx.setTransform(1, 0, 0, 1, 0, 0);
      capCtx.clearRect(0, 0, capCanvas.width, capCanvas.height);
      capCtx.setTransform(capDpr, 0, 0, capDpr, 0, 0);
      snowEngine.stepAndDraw(capCtx, ts / 1000, dt, frostTheme ? AG_SNOW_LIGHT : AG_SNOW_DARK);
    }
    scheduleSnow();
  };

  const paintSnowStatic = () => {
    if (!capCanvas || !capCtx || capW <= 0) return;
    capCtx.setTransform(1, 0, 0, 1, 0, 0);
    capCtx.clearRect(0, 0, capCanvas.width, capCanvas.height);
    capCtx.setTransform(capDpr, 0, 0, capDpr, 0, 0);
    snowEngine.stepAndDraw(capCtx, 0, 0, frostTheme ? AG_SNOW_LIGHT : AG_SNOW_DARK);
  };

  const parseRadius = (style, prop, fallback) => {
    const val = Number.parseFloat(style[prop]);
    return Number.isFinite(val) && val > 0 ? val : fallback;
  };

  let lastHostRadius = -1;

  const resize = (force = false) => {
    if (disposed) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const light = isLightTheme();
    const themeChanged = light !== frostTheme;
    frostTheme = light;

    if (capCanvas && capCtx && capCanvas.parentElement) {
      const host = capCanvas.parentElement;
      const hostW = host.clientWidth;
      const hostStyle = hostW > 0 ? getComputedStyle(host) : null;
      const hostRadius = hostStyle ? parseRadius(hostStyle, 'borderTopLeftRadius', 20) : lastHostRadius;
      if (hostW > 0 && (force || hostW !== capW || dpr !== capDpr || hostRadius !== lastHostRadius)) {
        const cornerR = hostRadius + 5;
        lastHostRadius = hostRadius;
        capW = hostW;
        capDpr = dpr;
        const canvasW = hostW + 32;
        capCanvas.width = Math.max(1, Math.round(canvasW * dpr));
        capCanvas.height = Math.max(1, Math.round(124 * dpr));
        snowEngine.resize(canvasW, 124, { x: 11, y: 96, w: hostW + 10, cornerRadiusPx: cornerR });
        paintSnowStatic();
      } else if (themeChanged) {
        paintSnowStatic();
      }
    }

    if (frostCanvas && frostCtx && frostCanvas.parentElement) {
      const entry = frostCanvas.parentElement;
      const ew = entry.clientWidth;
      const eh = entry.clientHeight;
      if (ew > 0 && eh > 0 && (force || ew !== frostW || eh !== frostH || dpr !== frostDpr || themeChanged)) {
        const entryStyle = getComputedStyle(entry);
        frostTr = parseRadius(entryStyle, 'borderTopRightRadius', 15);
        frostBl = parseRadius(entryStyle, 'borderBottomLeftRadius', 15);
        frostW = ew;
        frostH = eh;
        frostDpr = dpr;
        frostCanvas.width = Math.max(1, Math.round(ew * dpr));
        frostCanvas.height = Math.max(1, Math.round(eh * dpr));
        drawFrost();
      }
    }
  };

  const onTextLength = len => {
    const nextLen = Math.max(0, Number(len) || 0);
    const nextGrow = agFrostTargetGrow(nextLen);
    if (nextGrow !== frostTargetGrow) {
      frostTargetGrow = nextGrow;
      kickFrost();
    }
    if (!disposed && !document.hidden) {
      const now = performance.now();
      let puffed = false;
      if (nextLen === 0 && lastTextLen >= 2) {
        snowEngine.puff(22, 0.04);
        puffed = true;
      } else if (nextLen > 0 && nextLen !== lastTextLen && now - lastPuffAt > 90) {
        lastPuffAt = now;
        snowEngine.puff(5, 0.74);
        puffed = true;
      }
      if (puffed) scheduleSnow();
    }
    lastTextLen = nextLen;
  };

  const onInputEvent = () => onTextLength(routeInput?.value?.length || 0);
  const onVisibility = () => {
    if (document.hidden) {
      stopSnowLoop();
      stopFrostLoop();
      snowEngine.clearPuffs();
    } else {
      resize(true);
      scheduleSnow();
      kickFrost();
    }
  };

  const resizeObserver = new ResizeObserver(() => resize(false));
  if (capCanvas?.parentElement) resizeObserver.observe(capCanvas.parentElement);
  if (frostCanvas?.parentElement) resizeObserver.observe(frostCanvas.parentElement);
  routeInput?.addEventListener('input', onInputEvent);
  document.addEventListener('visibilitychange', onVisibility);

  agSnowState = {
    onTextLength,
    syncMeta() {
      snowEngine.setContextFraction(getContextFraction(), false);
      resize(false);
    },
    dispose() {
      disposed = true;
      stopSnowLoop();
      stopFrostLoop();
      resizeObserver.disconnect();
      routeInput?.removeEventListener('input', onInputEvent);
      document.removeEventListener('visibilitychange', onVisibility);
    },
  };

  resize(true);
  scheduleSnow();
}

function syncAgComposerContext() {
  const bar = byId('ag-composer-context');
  if (!bar) return;
  const root = document.querySelector('.workspace');
  const active = Boolean(root?.dataset.chatStyle === 'antigravity' && composingNew);
  bar.hidden = !active;
  const mark = byId('new-intro')?.querySelector('.ag-home-mark');
  if (mark) mark.toggleAttribute('hidden', !(composingNew && root?.dataset.chatStyle === 'antigravity'));
  if (!active) {
    const folderMenu = byId('ag-folder-menu');
    if (folderMenu?.matches?.(':popover-open')) folderMenu.hidePopover();
    return;
  }
  const folder = byId('ag-ctx-folder');
  const folderBtn = byId('ag-ctx-folder-btn');
  const rawCwd = workingDirectory || defaultCwd;
  const cwd = (rawCwd || '').replace(/[\\/]+$/, '');
  const base = cwd ? cwd.split(/[\\/]/).filter(Boolean).at(-1) || cwd : '';
  if (folder && folderBtn) {
    folder.textContent = base || '选择目录';
    folderBtn.title = cwd ? ('工作区 ' + cwd + '，点击切换') : '选择项目目录';
    folderBtn.hidden = false;
  }
}

function syncCodexUiClass() {
  const root = document.querySelector('.workspace');
  const showRich = Boolean(activeChat?.rich && mode === 'chat');
  if (!root) return;
  const style = composingNew
    ? themeFamily(createHarness)
    : activeChatStyle(showRich ? activeChat.session : selected);
  root.classList.toggle('codex-ui', (showRich || composingNew) && style !== 'classic');
  if (style !== 'classic') root.dataset.chatStyle = style;
  else delete root.dataset.chatStyle;
  syncAgComposerContext();
  syncAgSnow();
}

async function followRichStream(view) {
  if (!view.rich || view.richStream || view.snapshot?.status !== 'busy') return;
  const controller = view.richStream = new AbortController();
  const state = view.richLive ??= {
    items: [],
    commandOutputs: new Map(),
    summaries: new Map(),
    summary: '',
    commentary: null,
    plan: null,
    turnDiff: '',
    finalParts: new Map(),
    finalText: '',
  };
  let frame = null;
  const schedule = () => {
    if (frame) return;
    frame = requestAnimationFrame(() => {
      frame = null;
      if (activeChat === view && view.richStream === controller) renderChat(view);
    });
  };
  try {
    const response = await fetch('/api/sessions/' + encodeURIComponent(view.sessionId) + '/chat?view=rich-live', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: controller.signal,
      body: JSON.stringify({ turnId: 'active' }),
    });
    if (!response.ok || !response.body) return;
    const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
    let buffer = '';
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      const lines = (buffer + value).split('\n');
      buffer = lines.pop();
      for (const line of lines) {
        if (!line) continue;
        let event;
        try { event = JSON.parse(line); } catch { continue; }
        if (view.richStream !== controller || controller.signal.aborted) return;
        const codex = view.session?.harness === 'codex';
        if (codex && applyCodexEvent(state, event)) {
          schedule();
          continue;
        }
        if (event.kind === 'refresh') {
          refreshChat();
          continue;
        }
        if (event.kind === 'itemStarted' || event.kind === 'itemCompleted') {
          for (const item of event.items || []) {
            const idx = state.items.findIndex(x => x.id === item.id);
            if (idx >= 0) state.items[idx] = item;
            else state.items.push(item);
            if (item.type === 'command' && item.output) state.commandOutputs.set(item.id, item.output);
          }
          schedule();
        } else if (event.kind === 'commandDelta' && event.itemId) {
          const prev = state.commandOutputs.get(event.itemId) || '';
          const next = (prev + event.delta).slice(-65536);
          state.commandOutputs.set(event.itemId, next);
          const liveOutEl = chatHistory.querySelector(`pre[data-cmd-out-id="${CSS.escape(event.itemId)}"]`);
          if (liveOutEl) {
            liveOutEl.textContent = next;
            liveOutEl.scrollTop = liveOutEl.scrollHeight;
            if (view.follow && mode === 'chat') chatScroll.scrollTop = chatScroll.scrollHeight;
          } else {
            schedule();
          }
        } else if (event.kind === 'turnPlan' && Array.isArray(event.steps)) {
          state.plan = { steps: event.steps };
          schedule();
        } else if (event.kind === 'turnDiff' && typeof event.diff === 'string') {
          state.turnDiff = event.diff;
          schedule();
        } else if (event.summary === true) {
          state.summaries.set(event.id, (state.summaries.get(event.id) || '') + event.delta);
          state.summary = [...state.summaries.values()].join('\n\n').slice(0, 16384);
          schedule();
        } else if (event.commentary === true) {
          const prior = state.commentary?.id === event.id ? state.commentary.text : '';
          state.commentary = { id: event.id, text: event.text ?? prior + (event.delta || '') };
          schedule();
        } else if (event.id && (typeof event.delta === 'string' || typeof event.text === 'string')) {
          state.finalParts.set(event.id, event.text ?? (state.finalParts.get(event.id) || '') + event.delta);
          state.finalText = [...state.finalParts.values()].join('\n\n');
          schedule();
        } else if (event.kind === 'turnCompleted' || event.kind === 'statusChanged') {
          refreshChat();
        }
      }
    }
  } catch {
    // Polling remains active as fallback.
  } finally {
    if (view.richStream === controller) {
      view.richStream = null;
      if (activeChat === view) refreshChat();
    }
  }
}

function startChat(view = {}) {
  const rich = usesRichChat(selected);
  Object.assign(view, {
    sessionId: selected.id,
    rich,
    path: '/api/sessions/' + encodeURIComponent(selected.id) + '/chat' + (rich ? '?view=rich' : ''),
    author: toolLabel(selected.harness),
    session: selected,
    snapshot: chatSnapshots.get(selected),
    follow: true,
    verified: false,
    readError: '',
    read: null,
    timer: null,
    richStream: null,
    richLive: null,
    messages: new Map(),
  });
  activeChat = view;
  syncCodexUiClass();
  chatHistory.replaceChildren();
  renderChat(view);
  restoreChatPosition(view);
  // WebKit may still report the window as obscured during a tab switch.
  // Read the selected view once. Background polling stays paused.
  void readChat(view, { initial: true });
}

function stopChat() {
  sessionBrief.close();
  cancelLatestJump(chatScroll);
  rememberChatPosition();
  conversation.replies?.clear(chatScroll);
  showApproval(false);
  byId('chat-approval')?.remove();
  codexRequests?.clear();
  activeTurnInterruptible = false;
  if (replyQuoteState?.sessionId && replyQuoteState.sessionId !== selected?.id) clearReplyQuote();
  window.dispatchEvent(new CustomEvent('supera:session-change', { detail: { sessionId: selected?.id || null } }));
  syncPrimaryComposerAction();
  if (codexScrollBottom) codexScrollBottom.hidden = true;
  const ws = document.querySelector('.workspace');
  ws?.classList.remove('codex-ui');
  if (ws) delete ws.dataset.chatStyle;
  byId('chat-live').hidden = true;
  byId('chat-live').inert = false;
  byId('chat-live').removeAttribute('data-preview');
  byId('chat-live').open = false;
  activityView.reset(byId('chat-live'));
  ui(byId('live-count'), '');
  const view = activeChat;
  activeChat = null;
  byId('chat-jump').hidden = true;
  ui(chatCount, '');
  chatCount.hidden = true;
  renderUsage(chatUsage, null);
  if (!view) return;
  view.pendingPrompt?.remove();
  view.followUps?.forEach(prompt => prompt.remove());
  chatScroll.querySelectorAll(':scope > .pending-prompt').forEach(node => node.remove());
  clearInterval(view.clock);
  clearTimeout(view.timer);
  view.read?.abort();
  view.stream?.abort();
  view.richStream?.abort();
  view.partial?.remove();
  chatHistory.replaceChildren();
  byId('turn-nav').replaceChildren();
}

function paintPartial(view) {
  const updates = view.snapshot?.trace?.at(-1)?.progress;
  const text = [...view.parts].filter(([id]) => !view.messages.has(id) && !updates?.some(p => p.id === id)).map(([, value]) => value).join('\n\n');
  view.partial.hidden = !text;
  if (text) markdown(view.partial, text);
  if (view.snapshot?.status === 'busy') updateProcess(view);
  if (view.follow && mode === 'chat') chatScroll.scrollTop = chatScroll.scrollHeight;
}

async function followReply(view, turnId) {
  if (view.streamingTurn === turnId) return;
  view.stream?.abort();
  view.streamingTurn = turnId;
  view.partial?.remove();
  view.summary = '';
  view.latestProgress = null;
  const controller = view.stream = new AbortController();
  view.parts = new Map();
  view.partial = element('div', 'chat-message-body hub-stream task-stream');
  view.partial.hidden = true;
  byId('chat-live').before(view.partial);
  let frame;
  await readReplyStream(view.sessionId, turnId, controller, view.parts, () => {
    if (frame) return;
    frame = requestAnimationFrame(() => {
      frame = null;
      if (view === activeChat && view.stream === controller) paintPartial(view);
    });
  }, text => {
    if (view !== activeChat || view.stream !== controller) return;
    view.summary = text;
  }, update => {
    if (view === activeChat && view.stream === controller) view.latestProgress = update;
  });
  if (view === activeChat && view.stream === controller) {
    view.streamingTurn = null;
    refreshChat();
  }
}

function refreshChat() {
  if (!activeChat || activeChat.paused || document.hidden) return;
  clearTimeout(activeChat.timer);
  activeChat.unchanged = 0;
  if (activeChat.read) activeChat.refreshPending = true;
  else void readChat(activeChat);
}

document.addEventListener('visibilitychange', refreshChat);

async function readChat(view, { initial = false } = {}) {
  if (activeChat !== view || view.paused || view.read || (!initial && document.hidden)) return;
  const checking = selected;
  let changed = true;
  let arrival;
  const read = new AbortController();
  view.read = read;
  try {
    const snapshot = await readChatSnapshot(view.path, view.snapshot, read.signal);
    if (activeChat !== view || view.read !== read) return;
    view.checked = checking;
    changed = !view.verified || view.snapshot !== snapshot;
    if (!changed) {
      return;
    }
    if (view.snapshot && snapshot.threadId !== view.snapshot.threadId) {
      view.followUps?.forEach(prompt => prompt.remove());
      cancelLatestJump(chatScroll);
      view.follow = true;
      conversation.replies?.clear(chatScroll);
      chatPositions.delete(view.sessionId);
    }
    if (view.verified && !view.follow && mode === 'chat') {
      arrival = conversation.replies?.completedReply(view.snapshot, snapshot);
    }
    view.snapshot = snapshot;
    chatSnapshots.set(view.session, snapshot);
    view.verified = true;
    view.readError = '';
  } catch (error) {
    if (activeChat !== view || view.read !== read) return;
    view.verified = false;
    conversation.sessionMessage?.(view);
    view.readError = error.message;
  } finally {
    if (activeChat === view && view.read === read) {
      view.read = null;
      if (changed) {
        const firstRead = !view.painted && view.verified;
        renderChat(view);
        // Large histories can outlive the in-memory snapshot cache.
        if (firstRead && chatPositions.has(view.sessionId)) restoreChatPosition(view);
        if (view.briefTarget) revealBriefTarget(view);
        if (arrival) conversation.replies?.mark(chatScroll, byId('chat-jump'),
          () => view.messages.get(arrival)?.querySelector('.chat-message-body'));
      }
      if (view.animateOnRead && mode === 'chat') {
        view.animateOnRead = false;
        playSwitchMotion();
      }
      view.unchanged = changed ? 0 : (view.unchanged || 0) + 1;
      // Some native CLIs write a response without changing terminal status.
      const awaitingAnswer = view.snapshot?.status !== 'unavailable' && ['antigravity', 'pi', 'trae'].includes(view.session.harness) &&
        view.snapshot?.messages?.at(-1)?.role === 'user';
      const delay = chatReadDelay({ pending: view.refreshPending, status: view.snapshot?.status,
        unchanged: awaitingAnswer ? 0 : view.unchanged, failed: !view.verified });
      view.refreshPending = false;
      // A just-launched CLI can return an empty ready snapshot before it
      // writes the first turn. Don't enter the long idle backoff during startup.
      const waiting = view.pendingPrompt?.launch && view.verified && !view.pendingPrompt.echoed &&
        ['ready', 'starting'].includes(view.snapshot?.status);
      view.timer = setTimeout(() => void readChat(view), waiting ? Math.min(delay, 500) : delay);
    }
  }
}

function chatInlineNode(token) {
  if (token.kind === 'code') return element('code', 'chat-code-inline', token.text);
  if (token.kind === 'link') {
    const link = element('a', 'chat-link', token.text);
    link.href = token.href;
    link.target = '_blank';
    link.rel = 'noreferrer noopener';
    return link;
  }
  return document.createTextNode(token.text);
}

function chatMessageBody(text, user, session, { images, localImages } = {}) {
  const body = element('div', 'chat-message-body');
  if (!user) {
    markdown(body, text);
    return body;
  }
  const count = localImages?.length || images?.length;
  if (count) {
    body.append(messageGallery(session, images, localImages));
    text = imageCaption(text, count);
  }
  const relay = !count && conversation.relay?.(text);
  if (relay) {
    if (session?.id) {
      relay.dataset.recipient = session.id;
      relay.dataset.recipientRevision = session.revision || '';
      relay.dataset.recipientCreated = String(session.createdAt);
      conversation.subtasks?.link(relay);
    }
    body.append(relay);
    return body;
  }
  for (const block of chatBlocks(text)) {
    if (block.kind === 'code') {
      const pre = element('pre', 'chat-code');
      pre.append(element('code', '', block.text.replace(/\n+$/u, '')));
      body.append(pre);
      continue;
    }
    for (const line of block.text.split(/\n{2,}/u)) {
      if (!line.trim()) continue;
      const paragraph = element('p', 'chat-line');
      for (const token of chatInlines(line)) paragraph.append(chatInlineNode(token));
      body.append(paragraph);
    }
  }
  return body;
}

const activityView = createActivityView({ element, markdown });
const rowTraces = new WeakMap();
const chatTime = new Intl.DateTimeFormat('zh-CN', {
  month: 'long', day: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
});

const englishChatTime = new Intl.DateTimeFormat('en', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });

function messageActions(body, startedAt, turn) {
  const actions = element('div', 'message-actions');
  if (startedAt) actions.append(ui(element('time', ''), chatTime.format(startedAt), '', englishChatTime.format(startedAt)));
  const reply = replyStamp(turn);
  if (reply) actions.append(reply);
  const copy = element('button', 'button subtle icon-button');
  copy.type = 'button';
  ui(copy, '复制消息', 'title');
  ui(copy, original(copy, 'title'), 'aria-label');
  copy.append(byId('copy-icon').content.cloneNode(true));
  const note = element('span', 'copy-note');
  note.setAttribute('role', 'status');
  let timer;
  copy.addEventListener('click', async () => {
    try {
      const count = Number(body.querySelector('.chat-images')?.dataset.count);
      await navigator.clipboard.writeText(imageCaption(body.dataset.source, count) || body.dataset.source);
      ui(note, '已复制');
    } catch {
      ui(note, '请选中文字复制');
    }
    clearTimeout(timer);
    timer = setTimeout(() => { ui(note, ''); }, 1800);
  });
  actions.append(copy, note);
  return actions;
}

function renderTurnNav(view, prompts) {
  const signature = JSON.stringify([...prompts]);
  view.promptRows = [...prompts.keys()].map(id => view.messages.get(id));
  if (signature === view.navSignature) return;
  view.navSignature = signature;
  const nav = byId('turn-nav');
  nav.hidden = prompts.size < 2;
  // Preserve keyboard focus on a question that is still in the window.
  const marks = view.marks ??= new Map();
  for (const [id, mark] of marks) if (!prompts.has(id)) {
    mark.remove();
    marks.delete(id);
  }
  let index = 0;
  for (const [id, title] of prompts) {
    let button = marks.get(id);
    if (!button) {
      button = element('button');
      button.type = 'button';
      button.addEventListener('click', () => {
        cancelLatestJump(chatScroll);
        view.messages.get(id)?.scrollIntoView({ block: 'start', behavior: reducedMotion.matches ? 'instant' : 'smooth' });
      });
      marks.set(id, button);
    }
    button.title = title.slice(0, 120);
    ui(button, '跳到提问 ' + button.title, 'aria-label');
    if (nav.children[index] !== button) nav.insertBefore(button, nav.children[index] || null);
    index++;
  }
}

function revealBriefTarget(view) {
  const { id, threadId } = view.briefTarget;
  delete view.briefTarget;
  if (!view.verified || view.snapshot.threadId !== threadId) return;
  const row = view.messages.get(id);
  if (!row) return;
  cancelLatestJump(chatScroll);
  view.follow = false;
  row.scrollIntoView({ block: 'center', behavior: reducedMotion.matches ? 'instant' : 'smooth' });
  const body = row.querySelector('.chat-message-body, .cx-user-bubble') || row;
  body.classList.add('brief-source');
  setTimeout(() => body.classList.remove('brief-source'), 1700);
}

function renderChat(view) {
  syncCodexUiClass();
  const style = view.rich ? activeChatStyle(view.session) : 'classic';
  if (view.rich && style !== 'classic' && Array.isArray(view.snapshot?.richTurns)) {
    ensureCodexChatModules();
    const pinned = view.follow;
    view.painted = view.verified || view.snapshot.richTurns.length > 0;
    if (view.snapshot.status !== 'busy') view.richLive = null;
    // Remove any legacy .pending-prompt siblings outside #chat-history and reconcile
    // followUps + pendingPrompt by occurrence count BEFORE rendering so consecutive sends
    // (including repeated text) stay visible in order without duplicating or disappearing.
    chatScroll.querySelectorAll(':scope > .pending-prompt').forEach(node => node.remove());
    const queued = [
      ...(view.followUps || []),
      ...(view.pendingPrompt ? [view.pendingPrompt] : []),
    ];
    const { echoed } = reconcilePendingPrompts(view.snapshot.richTurns, queued);
    let latestEchoedAt = 0;
    for (const item of echoed) {
      item.echoed = true;
      if (item.startedAt > latestEchoedAt) latestEchoedAt = item.startedAt;
      item.release();
    }
    for (const item of queued) {
      if (item.echoed || item.text || !item.imageCount) continue;
      const seenImages = (view.snapshot.richTurns || []).reduce(
        (sum, t) => sum + (t.userMessages || []).filter(m => m.images?.length === item.imageCount).length, 0,
      );
      if (seenImages > (item.baselineImageCount || 0)) {
        item.echoed = true;
        if (item.startedAt > latestEchoedAt) latestEchoedAt = item.startedAt;
        item.release();
      }
    }
    const rawTurns = view.snapshot.richTurns;
    const lastRawTurn = rawTurns.at(-1);
    if (latestEchoedAt && lastRawTurn && !lastRawTurn.finalMessage && lastRawTurn.status !== 'failed' && lastRawTurn.status !== 'interrupted') {
      view.pendingGrace = { turnId: lastRawTurn.id, startedAt: latestEchoedAt, until: Date.now() + 4500 };
    }
    const grace = view.pendingGrace;
    let renderTurns = rawTurns;
    if (grace) {
      const stillEligible = Boolean(
        lastRawTurn &&
        lastRawTurn.id === grace.turnId &&
        !lastRawTurn.finalMessage &&
        lastRawTurn.status !== 'failed' &&
        lastRawTurn.status !== 'interrupted' &&
        Date.now() < grace.until,
      );
      if (!stillEligible) {
        view.pendingGrace = null;
      } else if (lastRawTurn.status === 'inProgress') {
        if (!lastRawTurn.startedAt && grace.startedAt) {
          renderTurns = [...rawTurns.slice(0, -1), { ...lastRawTurn, startedAt: grace.startedAt }];
        }
        view.pendingGrace = null;
      } else {
        // Keep Working mounted seamlessly during the brief poll gap between USER_INPUT echo and herdr-core flipping busy.
        renderTurns = [...rawTurns.slice(0, -1), {
          ...lastRawTurn,
          status: 'inProgress',
          startedAt: lastRawTurn.startedAt || grace.startedAt,
        }];
      }
    }
    const pendingPrompts = [
      ...(view.followUps || []),
      ...(view.pendingPrompt ? [view.pendingPrompt] : []),
    ].filter(item => !item.echoed && (item.text || item.imageCount));
    const promptsMap = codexThread.render({
      container: chatHistory,
      turns: renderTurns,
      session: view.session,
      live: view.snapshot.status === 'busy' ? view.richLive : null,
      pendingPrompts,
      style,
    });
    const current = new Map();
    const prompts = new Map();
    for (const [id, info] of promptsMap) {
      current.set(id, info.node);
      prompts.set(id, info.title);
    }
    view.messages = current;
    conversation.sessionMessage?.(view);
    renderTurnNav(view, prompts);
    const turns = view.snapshot.trace ?? [];
    const steps = turns.flatMap(turn => turn.steps || []).reduce((total, step) => total + (step.count || 1), 0);
    const count = view.snapshot.richTurns.length ? view.snapshot.richTurns.length + ' 轮' + (steps ? ' ' + steps + ' 步' : '') : '';
    if (original(chatCount) !== count) ui(chatCount, count);
    chatCount.hidden = !chatCount.textContent;
    renderUsage(chatUsage, view.verified ? view.snapshot : null);
    byId('chat-empty').hidden = view.snapshot.richTurns.length > 0 || pendingPrompts.length > 0 || !view.verified || view.snapshot.status !== 'ready';
    renderChatStatus(view);
    renderDraftActions();
    if (pinned && mode === 'chat') scrollChatToBottom(view);
    else syncChatJump();
    return;
  }
  const relayChanged = view.relay !== conversation.relay;
  view.relay = conversation.relay;
  const source = view.snapshot?.messages ?? [];
  const records = !source.some(m => m.handoff) ? source : source.flatMap(m => m.handoff
    ? [{ role: 'handoff', id: m.handoff.stamp, info: m.handoff }, m] : [m]);
  const turns = view.snapshot?.trace ?? [];
  const turnsByMessage = new Map();
  for (const turn of turns) {
    if (turn.promptId) turnsByMessage.set(turn.promptId, turn);
    if (turn.answerId) turnsByMessage.set(turn.answerId, turn);
  }
  const pinned = view.follow;
  const append = view.painted && view.messages.size > 0 && records.some(m => view.messages.has(m.id));
  const restoreAnchor = trimChatRows(view.messages, records, !pinned && mode === 'chat' ? chatScroll : null);
  view.painted = view.verified || records.length > 0;
  const current = new Map();
  const prompts = new Map();
  for (const [index, message] of records.entries()) {
    if (message.role === 'handoff') {
      const divider = view.messages.get(message.id) || handoffDivider(message.info);
      if (chatHistory.children[index] !== divider) chatHistory.insertBefore(divider, chatHistory.children[index] || null);
      current.set(message.id, divider);
      continue;
    }
    const user = message.role === 'user';
    const trace = turnsByMessage.get(message.id);
    // During execution, show one disclosure below the last visible message.
    // Do not treat an interim assistant update as the final answer.
    const running = trace && trace === turns.at(-1) && trace.status === 'inProgress' && view.snapshot?.status === 'busy';
    const turn = running ? null : trace;
    let row = view.messages.get(message.id);
    // Reuse the actual bubble in the same render, even if the transcript
    // arrived before dispatch returned. Never match a previously painted row.
    const pending = !row && user && [...(view.followUps || []), view.pendingPrompt].find(item =>
      item?.dispatched && !item.echoed &&
      (message.text.trim() === item.text || (item.imageCount && item.imageCount === message.images?.length &&
        imageCaption(message.text, item.imageCount) === imageCaption(item.text, item.imageCount))));
    if (pending) {
      row = pending.row;
      pending.echoed = message.id;
      if (pending !== view.pendingPrompt) pending.release();
      row.classList.remove('pending-prompt');
    }
    if (!row) {
      row = element('article', 'chat-message ' + message.role);
      ui(row, user ? '你' : view.author, 'aria-label');
      row.append(element('div', 'chat-message-body'));
      if (append && pinned && !reducedMotion.matches) row.classList.add('turn-enter');
    }
    const body = row.querySelector(':scope > .chat-message-body');
    const imageKey = message.images ? JSON.stringify(message.images) : '';
    if (body.dataset.source !== message.text || (body.dataset.images || '') !== imageKey ||
        (user && (relayChanged || Boolean(message.referenced) !== body.hasAttribute('data-referenced')))) {
      body.dataset.source = message.text;
      if (user) {
        body.dataset.images = imageKey;
        body.replaceChildren(...chatMessageBody(message.text, true, view.session, message).childNodes);
        body.toggleAttribute('data-referenced', Boolean(message.referenced));
        if (message.referenced) body.append(ui(element('small', 'hub-reference-label'), '已附问答摘录'));
        ui(row, body.querySelector('.relay-card') ? '跨会话消息' : '你', 'aria-label');
      } else markdown(body, message.text);
    }
    if (user && !body.querySelector('.relay-card')) prompts.set(message.id, message.text);
    // A prompt with an answer only owns its timestamp. Keep trace data
    // out of DOM attributes and render a turn's details once, on demand.
    const displayed = user && turn?.answerId ? null : turn;
    const stamp = user && (message.startedAt ?? trace?.startedAt);
    const before = rowTraces.get(row);
    if (!before || before.stamp !== stamp || !sameTrace(before.turn, displayed)) {
      const finishing = displayed?.promptId && displayed.promptId === view.processPrompt && byId('chat-live').open;
      const previous = finishing ? byId('chat-live') : row.querySelector('.turn-details');
      const summaryOpen = finishing || row.querySelector('.thinking-summary')?.open;
      rowTraces.set(row, { turn: displayed, stamp });
      row.replaceChildren(body, messageActions(body, stamp, !user && displayed));
      if (displayed?.summary) {
        const summary = activityView.summary(displayed.summary, summaryOpen);
        if (user) row.append(summary);
        else row.prepend(summary);
      }
      if (displayed?.steps?.length || displayed?.progress?.length) {
        const title = !user && displayed.status === 'completed'
          ? '处理过程' + stepCountLabel(displayed.steps) : turnSummary(displayed);
        const details = activityView.history(displayed.steps, title, previous?.open, previous, displayed.progress);
        if (user) row.append(details);
        else row.prepend(details);
      } else if (!user && displayed && displayed.status !== 'completed') {
        const title = turnSummary(displayed);
        if (title) row.prepend(ui(element('div', 'turn-details'), title));
      }
    }
    if (chatHistory.children[index] !== row) chatHistory.insertBefore(row, chatHistory.children[index] || null);
    current.set(message.id, row);
  }
  const pending = view.pendingPrompt;
  if (pending?.launch && !pending.echoed && records.some(m => m.role === 'user')) {
    // Native tools can rewrite a prompt (for example, attachment paths).
    pending.remove();
  }
  if (pending?.echoed && (view.snapshot?.status !== 'ready' || records.at(-1)?.id !== pending.echoed)) {
    pending.release();
  }
  view.messages = current;
  conversation.sessionMessage?.(view);
  if (view.partial) paintPartial(view);
  renderTurnNav(view, prompts);
  const steps = turns.flatMap(turn => turn.steps).reduce((total, step) => total + step.count, 0);
  const count = turns.length ? turns.length + ' 轮' + (steps ? ' ' + steps + ' 步' : '') : '';
  if (original(chatCount) !== count) ui(chatCount, count);
  chatCount.hidden = !chatCount.textContent;
  renderUsage(chatUsage, view.verified ? view.snapshot : null);
  byId('chat-empty').hidden = records.length > 0 || !view.verified || view.snapshot?.status !== 'ready';
  renderChatStatus(view);
  renderDraftActions();
  restoreAnchor?.();
  if (pinned && mode === 'chat') scrollChatToBottom(view);
  else syncChatJump();
}


function updateProcess(view) {
  const live = byId('chat-live');
  const latest = view.snapshot?.trace?.at(-1);
  const turn = latest?.status === 'inProgress' ? latest : null;
  view.processPrompt = turn?.promptId;
  const label = processLabel(turn?.steps, view.partial && !view.partial.hidden);
  const caption = byId('chat-live-label');
  if (original(caption) !== label) ui(caption, label);
  if (view.processSteps !== turn?.steps || view.processUpdates !== turn?.progress) {
    ui(byId('live-count'), turn?.progress?.length ? '' : stepCountLabel(turn?.steps));
    view.processSteps = turn?.steps;
    view.processUpdates = turn?.progress;
  }
  activityView.progress(live, turn?.steps, turn?.summary || view.summary || '', null, turn?.progress, view.latestProgress);
}

byId('chat-live').addEventListener('toggle', event => {
  if (!event.target.open || !activeChat) return;
  updateProcess(activeChat);
  if (activeChat.follow) chatScroll.scrollTop = chatScroll.scrollHeight;
});

function updateElapsed(node, ms) {
  const label = durationLabel(ms, { live: true });
  if (original(node) !== label) ui(node, label);
}

function renderChatStatus(view) {
  const status = byId('chat-state');
  const snapshot = view.verified ? view.snapshot : null;
  const phase = view.readError ? 'unavailable' : snapshot?.status || 'starting';
  const label = !view.verified && !view.readError ? '读取聊天状态' : chatLabels[phase] || chatLabels.unavailable;
  const detail = snapshot?.message;
  const active = phase === 'busy';
  const live = byId('chat-live');
  // The same summary and animated wave stay mounted from submit through
  // routing, delivery and native progress. Only native work has steps or a clock.
  const preview = (phase === 'ready' || (phase === 'starting' && view.pendingPrompt?.launch)) && view.pendingPrompt;
  const isNativeRich = Boolean(view.rich && activeChatStyle(view.session) !== 'classic');
  if (view === activeChat) renderDirectRouteInput();
  const richRendered = Boolean(isNativeRich && Array.isArray(snapshot?.richTurns));
  const harness = view.session?.harness;
  const supportsRichStream = harness === 'codex' || harness === 'claude';
  activeTurnInterruptible = Boolean(view.rich && supportsRichStream && mode === 'chat' && active);
  syncPrimaryComposerAction();
  if (view.rich) {
    ensureCodexChatModules();
    if (active && supportsRichStream) void followRichStream(view);
    else if (view.richStream) {
      view.richStream.abort();
      view.richStream = null;
    }
    const checkRequests = mode === 'chat' && (phase === 'approval' || (harness === 'claude' && active));
    void codexRequests.inspect(view.session, checkRequests);
  }
  live.hidden = isNativeRich || (!active && !preview);
  live.toggleAttribute('data-preview', Boolean(preview));
  live.inert = Boolean(preview);
  if (preview && !isNativeRich) {
    const caption = byId('chat-live-label');
    const text = preview.creating ? '正在新建任务…' : processLabel();
    if (original(caption) !== text) ui(caption, text);
  }
  const hasRichClock = isNativeRich && (active || Boolean(view.pendingPrompt) || Boolean(view.followUps?.length));
  if (active || hasRichClock) {
    if (active && !isNativeRich) updateProcess(view);
    const turn = snapshot?.trace?.at(-1);
    const since = (turn?.status === 'inProgress' && turn.startedAt) || view.pendingPrompt?.startedAt || view.followUps?.[0]?.startedAt || view.since || Date.now();
    if (!view.clock || since !== view.since) {
      view.since = since;
      const time = live.querySelector('time');
      const tick = () => {
        const ms = Math.max(0, Date.now() - view.since);
        if (!isNativeRich) updateElapsed(time, ms);
        const richElapsed = chatHistory.querySelector('.cx-live-elapsed');
        if (richElapsed) {
          const baseMs = Number(richElapsed.dataset.liveSince) || view.since;
          const elapsedMs = Math.max(0, Date.now() - baseMs);
          const secs = Math.max(1, Math.floor(elapsedMs / 1000));
          const mins = Math.floor(secs / 60);
          const rem = secs % 60;
          richElapsed.textContent = richElapsed.dataset.liveFmt === 'zh'
            ? (mins ? `${mins}分钟 ${rem}秒` : `${secs}秒`)
            : (mins ? `${mins}m ${rem}s` : `${secs}s`);
        }
      };
      tick();
      view.clock ??= setInterval(tick, 1000);
    }
  } else {
    clearInterval(view.clock);
    view.clock = view.since = null;
    if (phase === 'ready') {
      live.open = false;
      activityView.reset(live);
      ui(byId('live-count'), '');
      view.summary = '';
      view.latestProgress = view.processUpdates = view.processSteps = view.processPrompt = null;
    }
  }
  const card = !view.rich && phase === 'approval' && harness === 'codex' && conversation.approval;
  // Both new launches and targeted replies can be blocked before the chat
  // snapshot reports a prompt. Only show it for the actual draft recipient.
  const setupGate = selected?.harness === 'codex' && ['blocked', 'waiting'].includes(selected.state) &&
    sameRecipient(selected, routeDraftSession) && !draftToolChanged();
  showApproval(!card && !view.rich && (phase === 'approval' || setupGate));
  if (card && !byId('chat-approval')) {
    const slot = element('div', 'approval-slot');
    slot.id = 'chat-approval';
    chatScroll.append(slot);
    card(slot, view.session, () => focusNativeTerminal(view.session), refreshChat);
  } else if (!card) byId('chat-approval')?.remove();
  const text = phase === 'approval' ? '等待确认 · 请在上方原生提示中选择' :
    detail && detail !== label ? label + ' · ' + detail : label;
  byId('chat-check-terminal').hidden = Boolean(card || preview) || !view.verified || !['starting', 'approval', 'unavailable'].includes(phase);
  ui(byId('chat-check-terminal'), phase === 'approval' ? '展开终端 ↗' : '查看终端 ↗');
  status.hidden = Boolean(card || preview?.launch) || active || (phase === 'ready' && !detail);
  status.dataset.state = phase;
  if (original(status) !== text) ui(status, text);
  const error = byId('chat-error');
  if (original(error) !== view.readError) ui(error, view.readError);
  error.hidden = !view.readError;
}

document.addEventListener('conversation-settings', () => {
  if (activeChat && activeChat.relay !== conversation.relay) renderChat(activeChat);
  else if (activeChat) renderChatStatus(activeChat);
  conversation.sessionMessage?.(activeChat);
  renderSessions(true);
  syncSubtasks();
});

function syncSubtasks() {
  conversation.subtasks?.update(sessions, selected?.id || inbox.selectedId() ||
    (!composingNew && !followsTask() && inbox.context()), mode === 'terminal' && Boolean(selected));
}

const directoryLocation = byId('directory-location');
let chosenPath = '';
const folderName = path => path?.split('/').filter(Boolean).at(-1) || '/';

function setWorkingDirectory(path) {
  const changed = workingDirectory !== path;
  workingDirectory = path;
  if (composingNew && changed) renderModelTrigger();
  byId('cwd-display').textContent = folderName(path);
  chooseDirectory.title = path;
  ui(chooseDirectory, '工作区 ' + path + '，点击更换', 'aria-label');
  syncAgComposerContext();
}

function showDirectoryStatus(text, error = false) {
  const status = byId('directory-status');
  ui(status, text);
  status.hidden = !text;
  status.dataset.tone = error ? 'error' : '';
}

function directoryTarget() {
  const input = directoryLocation.value;
  return chosenPath || (conversation.folders ? conversation.folders.folderPath(input, directoryBase) : input);
}

function renderDirectoryControls() {
  const loading = Boolean(directoryRequest);
  const path = directoryTarget();
  directoryLocation.parentElement.querySelector('bdi').textContent = directoryLocation.value;
  directoryList.inert = loading;
  directoryList.setAttribute('aria-busy', String(loading));
  directoryLocation.readOnly = loading;
  directoryUp.disabled = loading || !directoryView?.parent;
  directoryHome.disabled = loading;
  directoryHidden.disabled = loading;
  directoryConfirm.disabled = loading || !path;
  ui(directoryConfirm, '选择 ' + path, 'title');
  const label = byId('directory-selection');
  label.textContent = path ? folderName(path) : '';
  label.title = path;
  for (const row of directoryList.querySelectorAll('.directory-row')) {
    row.setAttribute('aria-pressed', String(row.dataset.path === chosenPath));
  }
}

function folderRow(entry) {
  const item = element('li');
  const button = element('button', 'directory-row');
  button.type = 'button';
  button.dataset.path = entry.path;
  button.title = entry.path;
  button.append(icon('folder'), element('span', 'directory-name', entry.name), icon('check'));
  const enter = () => void browseDirectory(entry.path);
  button.addEventListener('click', () => {
    chosenPath = entry.path;
    showDirectoryStatus('');
    renderDirectoryControls();
  });
  button.addEventListener('dblclick', enter);
  button.addEventListener('keydown', event => {
    if (event.key === 'ArrowRight') enter();
    else if (event.key === 'ArrowLeft') directoryUp.click();
    else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      const next = event.key === 'ArrowDown' ? item.nextElementSibling : item.previousElementSibling;
      if (!next && event.key === 'ArrowUp') directoryLocation.focus();
      else next?.firstElementChild.focus();
    } else return;
    event.preventDefault();
  });
  const arrow = element('button', 'directory-enter');
  arrow.type = 'button';
  ui(arrow, '进入 ' + entry.name, 'title');
  ui(arrow, original(arrow, 'title'), 'aria-label');
  arrow.append(icon('down'));
  arrow.addEventListener('click', enter);
  item.append(button, arrow);
  return item;
}

async function browseDirectory(path, { confirm = false, preserve = false } = {}) {
  stopLookup();
  const focusList = directoryList.contains(document.activeElement);
  directoryRequest?.abort();
  const controller = directoryRequest = new AbortController();
  renderDirectoryControls();
  showDirectoryStatus('');
  try {
    const view = await request('/api/directories', {
      method: 'POST', signal: controller.signal,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ path, showHidden: directoryHidden.checked }),
    });
    if (directoryRequest !== controller || !directoryDialog.open) return;
    if (confirm) {
      const nextPath = view.path;
      const shouldSwitch = directorySwitchSession;
      directorySwitchSession = false;
      directoryDialog.close();
      if (shouldSwitch && !composingNew) {
        const harness = selected?.harness && selected.harness !== 'shell' ? selected.harness : 'antigravity';
        showCreate(harness);
        if (composingNew) setWorkingDirectory(nextPath);
      } else {
        setWorkingDirectory(nextPath);
      }
      inlineDraft.field().focus({ preventScroll: true });
      return;
    }
    directoryBase = view.path;
    directoryView = view;
    directoryLocation.value = directoryLocation.title = view.path;
    directoryLocation.parentElement.querySelector('bdi').title = view.path;
    directoryLocation.setSelectionRange(view.path.length, view.path.length);
    directoryLocation.scrollLeft = directoryLocation.scrollWidth;
    if (!preserve || !view.entries.some(item => item.path === chosenPath)) chosenPath = '';
    directoryList.replaceChildren(...view.entries.map(folderRow));
    if (!preserve) directoryList.scrollTop = 0;
    if (!view.entries.length) directoryList.append(ui(element('li', 'directory-empty'), '没有可见的子文件夹'));
  } catch (error) {
    if (directoryRequest === controller && directoryDialog.open) showDirectoryStatus(error.message, true);
  } finally {
    if (directoryRequest === controller) {
      directoryRequest = null;
      renderDirectoryControls();
      if (focusList && directoryDialog.open) (directoryList.querySelector('button') || directoryConfirm).focus();
    }
  }
}

let directorySwitchSession = false;

function openDirectoryPicker({ startPath = workingDirectory, switchToNewSession = false } = {}) {
  directorySwitchSession = switchToNewSession;
  directoryView = null;
  const basePath = startPath || workingDirectory || defaultCwd || '~';
  directoryBase = basePath;
  ui(directoryLocation, conversation.folders ? '路径或文件夹名称 · Tab 补全' : '粘贴路径，回车打开', 'placeholder');
  chosenPath = '';
  directoryList.replaceChildren();
  directoryLocation.value = basePath;
  directoryLocation.title = basePath;
  directoryDialog.showModal();
  void browseDirectory(basePath);
}

chooseDirectory.addEventListener('click', () => openDirectoryPicker({ startPath: workingDirectory, switchToNewSession: false }));

  const agFolderMenu = byId('ag-folder-menu');
  const agFolderList = byId('ag-folder-list');
  const agFolderSearch = byId('ag-folder-search');
  const agFolderSearchWrap = byId('ag-folder-search-wrap');
  const agFolderBrowse = byId('ag-folder-browse');
  const agFolderBtn = byId('ag-ctx-folder-btn');

  function collectAgWorkspaces() {
    const seen = new Map();
    const pushPath = (raw, rank = 0) => {
      const clean = (raw || '').trim().replace(/[\\/]+$/, '');
      if (!clean) return;
      const existing = seen.get(clean);
      if (existing) {
        existing.count += 1;
        existing.rank = Math.max(existing.rank, rank);
        return;
      }
      const name = clean.split(/[\\/]/).filter(Boolean).at(-1) || clean;
      seen.set(clean, { path: clean, name, count: 1, rank });
    };
    const currentRaw = composingNew ? (workingDirectory || defaultCwd) : (selected?.cwd || workingDirectory || defaultCwd);
    const current = (currentRaw || '').trim().replace(/[\\/]+$/, '');
    pushPath(current, 3);
    pushPath(workingDirectory, 2);
    pushPath(defaultCwd, 1);
    for (const s of sessions || []) {
      if (s?.cwd) pushPath(s.cwd, s.archived ? 0 : 1);
    }
    return {
      current,
      items: [...seen.values()].sort((a, b) => (b.rank - a.rank) || (b.count - a.count) || a.name.localeCompare(b.name)),
    };
  }

  function applyAgWorkspaceChoice(targetPath) {
    if (agFolderMenu?.matches?.(':popover-open')) agFolderMenu.hidePopover();
    const clean = (targetPath || '').trim();
    if (!clean) return;
    if (composingNew) {
      setWorkingDirectory(clean);
    } else {
      const current = (selected?.cwd || '').replace(/[\\/]+$/, '');
      if (clean.replace(/[\\/]+$/, '') === current) return;
      const harness = selected?.harness && selected.harness !== 'shell' ? selected.harness : 'antigravity';
      showCreate(harness);
      if (composingNew) setWorkingDirectory(clean);
    }
    inlineDraft.field().focus({ preventScroll: true });
  }

  function renderAgFolderMenu(query = '') {
    if (!agFolderList) return;
    const { current, items } = collectAgWorkspaces();
    const q = query.trim().toLowerCase();
    if (agFolderSearchWrap) agFolderSearchWrap.hidden = items.length <= 4;
    const filtered = q
      ? items.filter(it => it.name.toLowerCase().includes(q) || it.path.toLowerCase().includes(q))
      : items;
    agFolderList.replaceChildren();
    if (!filtered.length) {
      const empty = document.createElement('div');
      empty.className = 'ag-project-empty';
      empty.textContent = '没有匹配的工作区';
      agFolderList.append(empty);
      return;
    }
    for (const item of filtered) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'ag-project-item';
      btn.setAttribute('role', 'menuitemradio');
      const isCurrent = item.path === current;
      btn.setAttribute('aria-checked', String(isCurrent));
      if (isCurrent) btn.dataset.selected = 'true';
      btn.title = item.path;
      const folderSvg = '<svg class="ag-project-icon" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z"/></svg>';
      const checkSvg = isCurrent
        ? '<svg class="ag-project-check" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 6 9 17l-5-5"/></svg>'
        : '';
      const nameSpan = document.createElement('span');
      nameSpan.className = 'ag-project-name';
      nameSpan.textContent = item.name;
      const pathSpan = document.createElement('span');
      pathSpan.className = 'ag-project-path';
      pathSpan.textContent = item.path.replace(/^\/Users\/[^/]+/, '~');
      const textWrap = document.createElement('span');
      textWrap.className = 'ag-project-meta';
      textWrap.append(nameSpan, pathSpan);
      btn.insertAdjacentHTML('beforeend', folderSvg);
      btn.append(textWrap);
      if (checkSvg) btn.insertAdjacentHTML('beforeend', checkSvg);
      btn.addEventListener('click', () => applyAgWorkspaceChoice(item.path));
      agFolderList.append(btn);
    }
  }

  function positionAgFolderMenu() {
    if (!agFolderMenu || !agFolderBtn) return;
    const rect = agFolderBtn.getBoundingClientRect();
    const menuW = Math.min(272, window.innerWidth - 20);
    const left = Math.max(10, Math.min(rect.left, window.innerWidth - menuW - 10));
    agFolderMenu.style.left = `${Math.round(left)}px`;
    const menuH = agFolderMenu.offsetHeight || 220;
    const aboveTop = rect.top - menuH - 6;
    const top = aboveTop >= 12 ? aboveTop : Math.min(window.innerHeight - menuH - 12, rect.bottom + 6);
    agFolderMenu.style.top = `${Math.round(Math.max(12, top))}px`;
  }

  agFolderBtn?.addEventListener('click', () => {
    if (creating || routeBusy || directoryDialog.open) return;
    if (!agFolderMenu || typeof agFolderMenu.showPopover !== 'function') {
      openDirectoryPicker({
        startPath: (composingNew ? workingDirectory : selected?.cwd || workingDirectory) || defaultCwd,
        switchToNewSession: !composingNew,
      });
      return;
    }
    if (agFolderMenu.matches(':popover-open')) {
      agFolderMenu.hidePopover();
      return;
    }
    if (agFolderSearch) agFolderSearch.value = '';
    renderAgFolderMenu('');
    agFolderMenu.showPopover();
    positionAgFolderMenu();
    requestAnimationFrame(positionAgFolderMenu);
    if (agFolderSearchWrap && !agFolderSearchWrap.hidden) agFolderSearch?.focus({ preventScroll: true });
  });

  agFolderMenu?.addEventListener('toggle', () => {
    const open = agFolderMenu.matches(':popover-open');
    agFolderBtn?.setAttribute('aria-expanded', String(open));
    if (open) positionAgFolderMenu();
  });

  agFolderSearch?.addEventListener('input', () => {
    renderAgFolderMenu(agFolderSearch.value);
    positionAgFolderMenu();
  });

  agFolderBrowse?.addEventListener('click', () => {
    if (agFolderMenu?.matches?.(':popover-open')) agFolderMenu.hidePopover();
    openDirectoryPicker({
      startPath: (composingNew ? workingDirectory : selected?.cwd || workingDirectory) || defaultCwd,
      switchToNewSession: !composingNew,
    });
  });
function searchFolders(refresh = false) {
  stopLookup();
  chosenPath = '';
  directoryList.replaceChildren();
  const input = directoryLocation.value;
  directoryLocation.title = input;
  showDirectoryStatus('');
  renderDirectoryControls();
  const search = conversation.folders;
  if (!search) {
    directoryView = null;
    renderDirectoryControls();
    return;
  }
  const { parent, query } = search.splitFolder(input, directoryBase);
  function render(view) {
    directoryView = view;
    const matches = search.matchFolders(view.entries, query);
    directoryList.replaceChildren(...matches.map(folderRow));
    if (!matches.length) directoryList.append(ui(element('li', 'directory-empty'), query ? '没有匹配的文件夹' : '没有可见的子文件夹'));
    directoryList.scrollTop = 0;
    renderDirectoryControls();
  }
  if (!refresh && parent === directoryView?.path) return render(directoryView);
  directoryView = null;
  renderDirectoryControls();
  lookupTimer = setTimeout(async () => {
    const controller = lookupRequest = new AbortController();
    try {
      const view = await request('/api/directories', {
        method: 'POST', signal: controller.signal, headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ path: parent, showHidden: directoryHidden.checked }),
      });
      if (lookupRequest === controller && directoryDialog.open && conversation.folders === search) render(view);
    } catch (error) {
      if (lookupRequest === controller && directoryDialog.open) showDirectoryStatus(error.message, true);
    } finally {
      if (lookupRequest === controller) lookupRequest = null;
    }
  }, 130);
}
directoryLocation.addEventListener('input', event => {
  if (!event.isComposing) searchFolders();
  else stopLookup();
});
directoryLocation.addEventListener('compositionend', () => searchFolders());
directoryLocation.addEventListener('keydown', event => {
  if (event.isComposing || event.keyCode === 229 || directoryRequest || event.metaKey || event.altKey || event.ctrlKey) return;
  const first = directoryList.querySelector('.directory-row');
  if (conversation.folders && first) {
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      first.focus();
      return;
    }
    if (event.key === 'Tab' && !event.shiftKey && directoryLocation.value !== directoryView?.path &&
        !directoryLocation.value.endsWith('/')) {
      event.preventDefault();
      directoryLocation.value = first.dataset.path + '/';
      searchFolders();
      return;
    }
  }
  if (event.key !== 'Enter' || !directoryLocation.value) return;
  event.preventDefault();
  void browseDirectory(directoryTarget());
});
directoryUp.addEventListener('click', () => void browseDirectory(directoryView.parent));
directoryHome.addEventListener('click', () => void browseDirectory('~'));
directoryHidden.addEventListener('change', () => {
  if (conversation.folders && directoryLocation.value !== directoryView?.path) searchFolders(true);
  else if (directoryView) void browseDirectory(directoryView.path, { preserve: true });
});
byId('directory-cancel').addEventListener('click', () => directoryDialog.close());
directoryConfirm.addEventListener('click', () => {
  if (!directoryRequest) void browseDirectory(directoryTarget(), { confirm: true });
});
directoryDialog.addEventListener('close', () => {
  directorySwitchSession = false;
  stopLookup();
  directoryRequest?.abort();
  directoryRequest = null;
});

function canSuggestTitle(session) {
  return !session.temporary && !session.archived && session.harness !== 'shell';
}

function showRename(session, { headerTrigger, category, saveChild } = {}) {
  if (renameTarget) return;
  const { id, title, createdAt, revision } = session;
  renameTarget = { id, headerTrigger, category, saveChild, model: inbox.categoryModel(),
    source: category ? { category } : { id, title, createdAt, revision } };
  renameGenerate.hidden = Boolean(saveChild || !canSuggestTitle(session));
  renameUndo.hidden = true;
  renderRenameAction();
  ui(byId('rename-heading'), category ? '重命名分类' : '重命名会话');
  ui(renameDialog.querySelector('label'), category ? '分类名称' : '会话标题');
  const note = byId('rename-note');
  note.hidden = !category;
  if (category) ui(note, '将更新此分类下的 ' + sessions.filter(s => s.category === category).length + ' 个会话，保留原有会话标题。');
  renameTitle.value = session.title;
  clearRenameError();
  renameDialog.showModal();
  ++viewRevision;
  renameTitle.select();
  if (headerTrigger === activeGenerate) void suggestName();
}

activeGenerate.addEventListener('click', () => {
  sessionMenu.open = false;
  if (selected && canSuggestTitle(selected)) showRename(selected, { headerTrigger: activeGenerate });
});
byId('menu-generate-title').addEventListener('click', () => {
  sessionMenu.open = false;
  activeGenerate.click();
});
byId('menu-session-brief').addEventListener('click', () => {
  sessionMenu.open = false;
  sessionBrief.open(sessionMenu.querySelector('summary'));
});
byId('menu-directory').addEventListener('click', () => {
  sessionMenu.open = false;
  const dir = byId('active-title').closest('.session-identity')?.querySelector('.task-directory');
  if (!dir) return;
  const panel = byId('session-path');
  if (panel?.showPopover) {
    dir.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    if (!popoverOpen(panel)) panel.showPopover();
  } else {
    dir.click();
  }
});
activeRename.addEventListener('click', () => {
  sessionMenu.open = false;
  if (selected) showRename(selected, { headerTrigger: sessionMenu.querySelector('summary') });
});
byId('active-archive').addEventListener('click', () => {
  sessionMenu.open = false;
  if (selected) toggleArchive(selected);
});
document.addEventListener('pointerdown', event => {
  if (!sessionMenu.contains(event.target)) sessionMenu.open = false;
});
sessionMenu.addEventListener('keydown', event => {
  if (event.key === 'Escape') {
    sessionMenu.open = false;
    sessionMenu.querySelector('summary').focus();
  }
});
function renderRenameAction() {
  const { category, generating, model } = renameTarget;
  renameGenerate.disabled = Boolean(generating || savingTitle);
  renameSave.disabled = Boolean(generating || savingTitle);
  renameGenerate.setAttribute('aria-busy', String(Boolean(generating)));
  ui(renameGenerate.querySelector('span'), generating ? '生成中…' : category ? '智能生成分类名' : '智能生成标题');
  if (!model) ui(renameGenerate, '请在会话分类设置中选择分类模型。', 'title');
  else {
    const hint = category ? '仅使用组内会话标题' : '优先使用最近 4 轮问答，缺少记录时使用已保存的标题和任务摘要';
    ui(renameGenerate, model.name + ' · ' + hint, 'title', model.name + ' · ' + translateLabel(hint));
  }
}

function clearRenameError() {
  renameTitle.removeAttribute('aria-invalid');
  renameError.hidden = true;
  ui(renameError, '');
}

renameGenerate.addEventListener('click', suggestName);
async function suggestName() {
  const target = renameTarget;
  if (!target || target.generating || savingTitle || renameGenerate.hidden) return;
  clearRenameError();
  const controller = new AbortController();
  const before = renameTitle.value;
  target.generating = controller;
  renderRenameAction();
  try {
    if (!target.model) throw new Error('请在会话分类设置中选择分类模型。');
    const { provider, model } = target.model;
    const { title } = await request('/api/title-suggestion', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: controller.signal,
      body: JSON.stringify({ ...target.source, provider, model }),
    }, 23000);
    if (controller.signal.aborted || !renameDialog.open || target !== renameTarget || before !== renameTitle.value) return;
    if (!title || typeof title !== 'string') throw new Error('生成失败，请重试或手动命名。');
    if (title === before) throw new Error('建议与当前名称相同。');
    target.beforeSuggestion = before;
    renameUndo.hidden = false;
    renameTitle.value = title;
    renameTitle.focus();
    renameTitle.select();
  } catch (error) {
    if (controller.signal.aborted || target !== renameTarget || !renameDialog.open) return;
    ui(renameError, error.name === 'Error' ? error.message : '生成失败，请重试或手动命名。');
    renameError.hidden = false;
  } finally {
    if (target.generating === controller && target === renameTarget) {
      target.generating = null;
      renderRenameAction();
    }
  }
}

renameUndo.addEventListener('click', () => {
  renameTitle.value = renameTarget.beforeSuggestion;
  renameTitle.dispatchEvent(new Event('input'));
  renameTitle.focus();
  renameTitle.select();
});

renameTitle.addEventListener('input', () => {
  renameTarget.generating?.abort();
  renameTarget.generating = null;
  renameUndo.hidden = true;
  renderRenameAction();
  clearRenameError();
});
renameCancel.addEventListener('click', () => renameDialog.close());
renameDialog.addEventListener('cancel', event => {
  if (savingTitle) event.preventDefault();
});
renameDialog.addEventListener('close', () => {
  const target = renameTarget;
  target?.generating?.abort();
  renameTarget = null;
  if (!target || target.saveChild) return;
  // The dialog closes synchronously, but its close event is queued. Respect
  // a newer focus choice (including the next keyboard action) in between.
  const focused = document.activeElement;
  if (focused && focused !== document.body && focused !== document.documentElement &&
      !renameDialog.contains(focused) && !sessionMenu.contains(focused)) return;
  if (target.category) {
    const folder = [...list.querySelectorAll('[data-folder]')].find(el => el.dataset.folder === 'category:' + target.category);
    (folder?.querySelector('summary') || inlineDraft.field()).focus({ preventScroll: true });
    return;
  }
  const row = findSessionRow(target.id);
  const folder = row?.closest('details');
  const trigger = target.headerTrigger ??
    (folder?.open ? row.parentElement.querySelector('.session-rename') : folder?.querySelector('summary'));
  (trigger ?? inlineDraft.field()).focus({ preventScroll: true });
});
byId('rename-form').addEventListener('submit', async event => {
  event.preventDefault();
  if (savingTitle || !renameTarget || renameTarget.generating) return;
  const { id, category } = renameTarget;
  const title = renameTitle.value.trim();
  const limit = category ? 24 : 80;
  if (!title || Array.from(title).length > limit) {
    renameTitle.setAttribute('aria-invalid', 'true');
    const field = category ? '分类名' : '会话标题';
    ui(renameError, title ? field + '最多 ' + limit + ' 个字符。' : '请输入' + field + '。');
    renameError.hidden = false;
    renameTitle.focus();
    return;
  }
  savingTitle = true;
  renderRenameAction();
  renameUndo.disabled = true;
  renameTitle.readOnly = true;
  renameCancel.disabled = true;
  ui(renameSave, '保存中…');
  renameError.hidden = true;
  ui(renameError, '');
  try {
    if (renameTarget.saveChild) {
      await renameTarget.saveChild(title);
      renameDialog.close();
      return;
    }
    if (category) {
      if (category === title) return renameDialog.close();
      const result = await request('/api/categories', {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ previous: category, name: title }),
      });
      const changed = new Set(result.ids);
      ++listRequest;
      sessions = sessions.map(s => changed.has(s.id) ? { ...s, category: result.category } : s);
      if (changed.has(selected?.id)) selected = sessions.find(s => s.id === selected.id);
      if (composingCategory === category) setNewCategory(result.category);
      renameTarget.category = result.category;
      folderStates.set('category:' + result.category, folderStates.get('category:' + category) ?? true);
      inbox.update(sessions);
      renderSessions();
      renameDialog.close();
      return;
    }
    const { session } = await request('/api/sessions/' + encodeURIComponent(id), {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title }),
    });
    if (session?.id !== id || typeof session.title !== 'string') throw new Error('服务未确认标题更新。');
    ++listRequest;
    sessions = sessions.map(item => item.id === id ? { ...item, title: session.title } : item);
    if (selected?.id === id) {
      selected = { ...selected, title: session.title };
      renderSessionHeader();
    }
    inbox.update(sessions);
    renderSessions();
    renameDialog.close();
  } catch (error) {
    ui(renameError, error.message);
    renameError.hidden = false;
    renameTitle.focus();
  } finally {
    savingTitle = false;
    renameUndo.disabled = false;
    if (renameTarget) renderRenameAction();
    renameTitle.readOnly = false;
    renameCancel.disabled = false;
    ui(renameSave, '保存');
  }
});

async function toggleArchive(target, undo = false) {
  const { id, title } = target;
  const archived = !target.archived;
  if (pendingArchives.has(id)) return;
  pendingArchives.add(id);
  legacyHistory.sync();
  ++viewRevision;
  const notice = element('div', 'archive-notice');
  const label = ui(element('span', ''), archived ? '正在归档…' : '正在恢复…');
  notice.append(label);
  archiveNotices.querySelector('[data-session-id="' + id + '"]')?.remove();
  notice.dataset.sessionId = id;
  archiveNotices.append(notice);
  let timeout = 6000;
  const trigger = findSessionRow(id)?.parentElement.querySelector('.session-archive');
  if (trigger) trigger.disabled = true;
  try {
    const { session } = await request('/api/sessions/' + encodeURIComponent(id) + '/archive', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ archived }),
    }, 45000);
    if (session?.id !== id || session.archived !== archived) throw new Error('服务未确认归档状态。');
    ++listRequest;
    sessions = sessions.map(item => item.id === id ? { ...item, archived, archiveScope: session.archiveScope } : item);
    if (archived && selected?.id === id) {
      if (selected.temporary) leaveTemporary();
      else clearSessionSelection();
    } else inbox.update(sessions);
    renderRouteTarget();
    renderDraftActions();
    ui(label, (archived ? '已归档' : '已恢复') + ' · ' + title);
    ui(label, original(label), 'title');
    if (!undo) {
      const action = ui(element('button', ''), '撤销');
      action.type = 'button';
      action.addEventListener('click', () => toggleArchive(session, true));
      notice.append(action);
    }
  } catch (error) {
    notice.classList.add('failed');
    ui(label, error.message);
    timeout = 10000;
    void refreshSessions();
  } finally {
    pendingArchives.delete(id);
    legacyHistory.sync();
    renderSessions(true);
    setTimeout(() => notice.remove(), timeout);
  }
}

function leaveTemporary() {
  if (followsTask()) showLatestTask();
  else clearSessionSelection();
}

function toggleTemporary() {
  if (!composingNew || routeBusy || creating || (!composingTemporary && !renderTemporary)) return;
  if (switchTemporaryDraft(!composingTemporary) === false) return;
  composingTemporary = !composingTemporary;
  byId('new-category').hidden = composingTemporary || !composingCategory;
  const title = byId('session-title');
  [title.value, otherTitle] = [otherTitle, title.value];
  byId('hub-return').hidden = !composingTemporary;
  renderDirectRouteInput();
  syncTerminalComposerState();
  syncCodexUiClass();
  renderRouteControls();
}

function setNewView(open) {
  clearLaunchPreview();
  setComposerFolded(false);
  composingNew = open;
  composingTemporary = false;
  if (!open) setNewCategory('');
  otherTitle = '';
  routeHandoff.toggleAttribute('data-new-draft', open && Boolean(routeDraftSession));
  workspace.toggleAttribute('data-new', open);
  for (const id of ['new-heading', 'choose-directory', 'new-intro']) byId(id).hidden = !open;
  if (open) {
    byId('hub-heading').hidden = true;
    byId('hub-home').setAttribute('aria-current', 'false');
    byId('empty').hidden = true;
    endWait();
    showRouteFeedback('');
  }
  renderDirectRouteInput();
  syncTerminalComposerState();
  syncCodexUiClass();
  renderRouteControls();
}

function setNewCategory(category) {
  composingCategory = category;
  const label = byId('new-category');
  label.hidden = composingTemporary || !category;
  label.title = label.textContent = category;
}

// Keep the launch choice on this draft. Nothing is written to a running
// session or to the tool's preferences while browsing.
function launchModelState() {
  const choice = initialModel || launchDefaults;
  return choice && { ...choice, model: choice.id, effort: choice.effort ?? choice.defaultEffort,
    fast: choice.fast ?? choice.defaultFast };
}

function clearLaunchModelError() {
  // A new choice can resolve a stale catalog, never an uncertain delivery.
  if (!routeFeedback.dataset.delivery && ['这个工具的模型列表已变化，请重新选择。', 'Antigravity 模型不可用，请重新选择。']
    .includes(original(routeFeedbackText))) showRouteFeedback('');
}

function setLaunchPreference(view, setting) {
  const choice = initialModel || launchDefaults;
  if (!choice || !modelPickerOwns(view) || view.read) return;
  initialModel = { ...choice, ...setting };
  clearLaunchModelError();
  Object.assign(view, setting, { model: choice.id });
  if (view.page !== 'home') return closeModelPicker();
  renderModelTrigger();
  renderModelPicker(view);
}

function syncLaunchCatalog(view, catalog, data) {
  if (data.refreshing) return;
  launchDefaults = catalog.get(data.defaultModel) || null;
  const refreshed = catalog.get(initialModel?.id);
  if (view.harness === 'antigravity' && initialModel) {
    initialModel = refreshed || { ...initialModel, variants: null, efforts: [] };
  } else if (refreshed) initialModel = { ...initialModel, ...refreshed };
  const state = launchModelState();
  view.effort = state?.effort;
  view.fast = state?.fast;
  renderModelTrigger();
}

// Only the new-session form previews a launch model.
function syncLaunchTarget() {
  const harness = composingNew ? createHarness : '';
  const cwd = workingDirectory;
  if (!harness && !launchTarget) return;
  if (launchTarget?.harness === harness && launchTarget.cwd === cwd) return;
  launchRead?.abort();
  launchDefaults = initialModel = null;
  launchTarget = harness ? { harness, cwd } : null;
  if (modelPickerView?.kind === 'launch') closeModelPicker(false);
  if (!launchTarget) return;
  if (composingNew) clearLaunchModelError();
  if (!cwd || !['claude', 'codex'].includes(harness)) return;
  // Show the workspace default without pinning it or borrowing a live thread's settings.
  const controller = launchRead = new AbortController();
  request('/api/' + harness + '/models?cwd=' + encodeURIComponent(cwd), {
    signal: controller.signal, headers: { 'X-SuperA-Local': '1' },
  }, 10000).then(data => {
    if (controller.signal.aborted || initialModel) return;
    launchDefaults = normalizeCatalog(harness, data).get(data.defaultModel) || null;
    renderModelTrigger();
  }).catch(() => {}); // The default launch and a manual retry remain available.
}

function openLaunchPicker(trigger, page = 'home') {
  const { harness, cwd } = launchTarget;
  if (creating || routeBusy || modelPickerView || modelAction || !readableCatalogs.has(harness)) return;
  launchRead?.abort();
  const state = launchModelState();
  const view = {
    kind: 'launch', harness, directory: harness, cwd, target: launchTarget, trigger,
    model: initialModel?.id || '', effort: state?.effort, fast: state?.fast,
    page, filter: 'all', entries: [], origin: '', catalogs: new Map(), models: [],
  };
  showModelPicker(view);
  // The two shortcuts use the capabilities we already have. Check them
  // again at launch, without delaying every click on a preference.
  if (page === 'home') void readModelCatalog(view);
  else quickModels.querySelector('[aria-current="true"]')?.focus({ preventScroll: true });
}

function newSessionOptions() {
  const options = { cwd: workingDirectory };
  if (initialModel) {
    options[createHarness === 'antigravity' ? 'antigravityModel' : 'initialModel'] = initialModel.id;
    if (initialModel.effort !== undefined) options.initialEffort = initialModel.effort;
    if (initialModel.fast !== undefined) options.initialFast = initialModel.fast;
  }
  const title = byId('session-title').value.trim();
  if (title) options.title = title;
  if (composingTemporary) options.temporary = true;
  else if (composingCategory) options.category = composingCategory;
  return options;
}

function showCreate(harness, category = '') {
  personalModel?.close();
  if (routeBusy || creating) return;
  if (composingTemporary) toggleTemporary();
  if (composingTemporary || (!composingNew && switchTemporaryDraft(false) === false)) return;
  setNewCategory(category);
  endWait();
  handoffUI.reset();
  if (!composingNew) {
    switchComposerDraft('new');
    if (selected && !selected.temporary) temporaryReturn = selected;
    const context = (selected?.temporary ? temporaryReturn : selected) || sessions.find(s => s.id === inbox.selectedId());
    const preferred = [harness, newSessionHarness, context?.harness, 'codex']
      .map(id => tools.get(id)).find(tool => tool?.available) || [...tools.values()].find(tool => tool.available);
    setWorkingDirectory(context?.cwd || defaultCwd);
    createHarness = preferred?.id || '';
    byId('session-title').value = '';
    ++viewRevision;
    closeModelPicker(false);
    stopChat();
    stopTerminal();
    selected = null;
    sessionBrief.sync();
    void refreshActiveModel();
    byId('active-workspace').hidden = true;
    inbox.setActive(false, false);
    setNewView(true);
    renderSessions(true);
  }
  setDrawer(false);
  if (createHarness === 'shell') chooseDirectory.focus({ preventScroll: true });
  else inlineDraft.field().focus({ preventScroll: true });
}

byId('session-title').addEventListener('keydown', event => {
  if (event.key === 'Enter' && !event.isComposing) {
    if (createHarness === 'shell') chooseDirectory.focus();
    else inlineDraft.field().focus();
  }
});
byId('launch').addEventListener('click', () => {
  if (!composingNew || creating || routeBusy || directoryDialog.open) return;
  void launchSession({ harness: createHarness, ...newSessionOptions() });
});

async function launchSession(body) {
  const revision = viewRevision;
  creating = true;
  renderRouteControls();
  try {
    const { session } = await request('/api/sessions', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    }, body.antigravityModel ? 42000 : undefined);
    ++listRequest;
    sessions = [session, ...sessions.filter(item => item.id !== session.id)];
    if (revision === viewRevision) openSession(session, null, { created: true, terminal: true });
    void refreshSessions();
  } catch (error) {
    if (revision === viewRevision) showRouteFeedback(error.message, 'error');
  } finally {
    creating = false;
    renderRouteControls();
  }
}

byId('chat-check-terminal').addEventListener('click', () => {
  if (selected) focusNativeTerminal(selected);
});
function selectTab(name, focusInput) {
  if (!selected || modes.get(name).hidden) return;
  tabs.remember(selected, name);
  switchMode(name, focusInput);
}
for (const [name, tab] of modes) {
  let pointerActivated = false;
  tab.addEventListener('pointerdown', event => {
    if (!event.isPrimary || event.button !== 0 || event.metaKey || event.ctrlKey || event.altKey) return;
    pointerActivated = true;
    selectTab(name, true);
  });
  tab.addEventListener('click', () => {
    if (pointerActivated) {
      pointerActivated = false;
      return;
    }
    selectTab(name, true);
  });
}
byId('mode-tabs').addEventListener('keydown', event => {
  if (!selected || !['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
  const order = [...modes.keys()].filter(name => !modes.get(name).hidden);
  const current = order.findIndex(name => modes.get(name) === event.target);
  if (current < 0) return;
  event.preventDefault();
  const step = event.key === 'ArrowRight' ? 1 : -1;
  const next = event.key === 'Home' ? order[0]
    : event.key === 'End' ? order.at(-1)
    : order[(current + step + order.length) % order.length];
  selectTab(next, false);
  modes.get(next).focus();
});
for (const type of ['pointerdown', 'keydown', 'paste', 'wheel']) {
  document.addEventListener(type, noteRoutePrefillActivity, { capture: true, passive: true });
}
routeInput.addEventListener('input', () => {
  ++routeEditorRevision;
  trackPinnedDraft();
  if (!routeBusy && !waitBox.hidden) endWait();
  if (!routeBusy && !routeTargetResult && routeFeedback.dataset.tone === 'ok') showRouteFeedback('');
  noteRoutePrefillActivity();
  renderRouteControls();
});
function onDraft(type, listener) {
  routeInput.addEventListener(type, listener);
  routeImageList.addEventListener(type, event => {
    if (event.target === routeImageList) listener(event);
  });
}
onDraft('paste', pasteRouteImages);
routeFold.addEventListener('click', () => {
  setComposerFolded(!routeForm.hidden);
  (routeForm.hidden ? routeFold : inlineDraft.field()).focus({ preventScroll: true });
});
routeInput.addEventListener('draft-context', () => {
  if (!byId('hub-reply').hidden) setComposerFolded(false);
});
routeResize.addEventListener('pointerdown', event => {
  if (event.button !== 0 || !event.isPrimary || routeResizeDrag) return;
  event.preventDefault();
  routeResize.focus({ preventScroll: true });
  routeResize.setPointerCapture(event.pointerId);
  routeResizeDrag = {
    pointerId: event.pointerId, startY: event.clientY, height: inlineDraft.field().offsetHeight,
    previous: preferredRouteHeight, moved: false,
  };
  routeResize.classList.add('resizing');
});
routeResize.addEventListener('pointermove', event => {
  const drag = routeResizeDrag;
  if (event.pointerId !== drag?.pointerId) return;
  const delta = drag.startY - event.clientY;
  if (!delta && !drag.moved) return;
  drag.moved = true;
  setRouteHeight(drag.height + delta);
});
for (const event of ['pointerup', 'pointercancel', 'lostpointercapture']) {
  routeResize.addEventListener(event, endRouteResize);
}
routeResize.addEventListener('dblclick', () => {
  setRouteHeight(null);
  saveRouteHeight();
});
routeResize.addEventListener('keydown', event => {
  const bounds = routeResizeBounds();
  let height;
  switch (event.key) {
    case 'ArrowUp': height = inlineDraft.field().offsetHeight + 20; break;
    case 'ArrowDown': height = inlineDraft.field().offsetHeight - 20; break;
    case 'Home': height = bounds.minimum; break;
    case 'End': height = bounds.maximum; break;
    case 'Enter': height = null; break;
    default: return;
  }
  event.preventDefault();
  setRouteHeight(height, bounds);
  saveRouteHeight();
});
const routeResizeObserver = new ResizeObserver(() => requestAnimationFrame(refreshRouteResize));
for (const element of [byId('handoff-preview'), routePanel.parentElement, sessionBar, routeAssist, routeToolbar, routeFeedback, routeImageList, routeImageStatus]) {
  routeResizeObserver.observe(element);
}
refreshRouteResize();
onDraft('compositionstart', () => {
  ++routeEditorRevision;
  noteRoutePrefillActivity();
  routeComposing = true;
  renderRouteControls();
});
onDraft('compositionend', () => {
  routeComposing = false;
  if (routeImageRemovals.size) {
    removeRouteImages([...routeImageRemovals]);
    routeImageRemovals.clear();
  }
  renderRouteControls();
});
onDraft('keydown', event => {
  if (event.key !== 'Enter' || event.shiftKey || event.isComposing || routeComposing || event.keyCode === 229) return;
  event.preventDefault();
  routeForm.requestSubmit();
});
routeResume.addEventListener('click', () => void planRoute(true));
routeDismiss.addEventListener('click', dismissRouteDraft);
onDraft('keydown', event => {
  if (event.key !== 'Escape' || event.isComposing) return;
  if (replyQuoteState && !routeDraftSession && !handoffUI.pending) {
    event.preventDefault();
    clearReplyQuote();
    return;
  }
  if (!routeDraftSession || routeDraftFillUnknown || handoffUI.pending || routeDismiss.disabled) return;
  event.preventDefault();
  dismissRouteDraft();
});
routeForm.addEventListener('submit', event => {
  event.preventDefault();
  void planRoute(Boolean(routeDraftSession));
});
routeTarget.addEventListener('click', () => {
  if (!routeTargetResult) return;
  const { plan, result, text, imageCount } = routeTargetResult;
  const session = sessions.find(item => item.id === result.session.id) ?? result.session;
  if (sessionIsArchived(session)) return;
  showRouteResult({ ...result, session }, text, plan, null, imageCount);
  if (selected?.id !== session.id) openRouteTarget(session);
});
routeCopy.addEventListener('click', async () => {
  const text = routeDraftNativeInput || routeOriginal.textContent;
  try {
    await navigator.clipboard.writeText(text);
    if ((routeDraftNativeInput || routeOriginal.textContent) === text) {
      ui(byId('route-copy-status'), routeDraftNativeInput ? '图片路径已复制' : '原文已复制');
    }
  } catch {
    if ((routeDraftNativeInput || routeOriginal.textContent) === text) {
      ui(byId('route-copy-status'), routeDraftNativeInput ? '无法自动复制图片路径。' : '无法自动复制，可选中下方原文复制。');
    }
  }
});
routeOpenTerminal.addEventListener('click', () => {
  if (!routeDraftSession || draftToolChanged()) return;
  const session = sessions.find(item => item.id === routeDraftSession.id) ?? routeDraftSession;
  if (sessionIsArchived(session)) return;
  if (session.state === 'finished') {
    ui(byId('route-copy-status'), '目标会话已退出，仍可复制原文。');
    return;
  }
  if (selected?.id !== session.id) openRouteTarget(session);
  focusNativeTerminal(session);
});
byId('route-direct').addEventListener('click', () => {
  if (selected && selected.state !== 'finished') focusNativeTerminal(selected);
});

function focusNativeTerminal(session) {
  switchMode('terminal', false);
  if (!attachment || attachment.error || attachment.ws.readyState >= WebSocket.CLOSING) {
    stopTerminal({ dispose: true });
    attachTerminal(session);
  }
  if (canUseTerminal(attachment)) attachment.terminal.focus();
  else if (attachment) surface.focus({ preventScroll: true });
}

routeFill.addEventListener('click', () => {
  renderDraftActions();
  if (routeFill.hidden || routeFill.disabled) return;
  const offer = pasteTarget();
  if (!offer) return;
  releaseRoutePrefill();
  beginRoutePrefill(offer.plan, offer.result, routeOriginal.textContent, routeDraftImages,
    routePrefillActivity, routeEditorRevision);
});
byId('reconnect').addEventListener('click', () => {
  if (detailTerminal) {
    const session = detailTerminal;
    stopTerminal({ dispose: true });
    showDetailTerminal(session, true);
  } else if (selected && handoffUI.pending?.setup) {
    stopTerminal({ dispose: true });
    attachTerminal(selected);
  } else if (selected) {
    stopTerminal({ dispose: true });
    openSession(selected, null, { terminal: mode === 'terminal' });
  }
});
activeModelToggle.addEventListener('keydown', event => {
  if (event.key === 'ArrowDown') {
    event.preventDefault();
    activeModelToggle.click();
  }
});
for (const [button, page] of [[modelEffort, 'effort'], [modelFast, 'speed']]) {
  button.addEventListener('click', () => {
    if (launchTarget) return openLaunchPicker(button, page);
    const kind = modelPickerKind();
    if (modelAction || modelPickerView || button.hidden) return;
    if (kind === 'managed' || (kind === 'native' && selected.harness === 'antigravity' && page === 'effort')) {
      openModelPicker(kind, selected.harness, page);
    }
  });
}
activeModelToggle.addEventListener('click', () => {
  if (launchTarget) return openLaunchPicker(activeModelToggle);
  if (modelAction || modelPickerView) return;
  const kind = modelPickerKind();
  if (kind) openModelPicker(kind);
});
for (const tab of modelTabs) tab.addEventListener('click', () => {
  const view = modelPickerView;
  if (!view || view.tab === tab.dataset.modelTab) return;
  view.tab = tab.dataset.modelTab;
  modelPickerOptions.scrollTop = 0;
  renderModelPicker(view);
});
modelPickerSearch.addEventListener('input', () => {
  if (!modelPickerView) return;
  modelPickerOptions.scrollTop = 0;
  renderModelPickerRows(modelPickerView, false);
  placeModelPicker();
});
modelPickerRefresh.addEventListener('click', () => {
  if (!modelPickerView || modelPickerView.read || modelAction) return;
  modelPickerView.catalogs.clear();
  modelPickerView.origin = '';
  void readModelCatalog(modelPickerView);
});
modelPickerEffort.addEventListener('change', () => {
  const view = modelPickerView;
  const choice = view && modelPickerChoice(view);
  if (!choice) return;
  view.chosenEffort = choice.efforts.includes(modelPickerEffort.value) ? modelPickerEffort.value : null;
  renderModelPickerActions(view, choice, false);
});
modelPickerApply.addEventListener('click', () => {
  const view = modelPickerView;
  if (!view || modelPickerApply.disabled || !view.choice) return;
  void applySessionModel(view, {
    model: view.choice, ...(view.chosenEffort && { effort: view.chosenEffort }),
  }, modelPickerApply);
});
modelPickerDefault.addEventListener('click', () => {
  const view = modelPickerView;
  if (view && !modelPickerDefault.disabled && view.defaultModel) {
    void applySessionModel(view, { useDefault: true }, modelPickerDefault);
  }
});
modelPickerNativeOpen.addEventListener('click', () => {
  if (modelPickerView) void openNativeModelPicker(modelPickerView);
});
byId('model-picker-close').addEventListener('click', () => closeModelPicker());
modelPicker.addEventListener('cancel', event => {
  event.preventDefault();
  closeModelPicker();
});
modelPicker.addEventListener('click', event => {
  if (event.target !== modelPicker) return;
  const rect = modelPicker.getBoundingClientRect();
  if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) {
    closeModelPicker();
  }
});
window.addEventListener('resize', placeModelPicker);
window.visualViewport?.addEventListener('resize', placeModelPicker);
byId('open-settings').addEventListener('click', () => settingsDialog.showModal());

// The VPN access password is set here and stored only on this Mac.
const accessPasswordInput = byId('access-password-input');
const accessPasswordState = byId('access-password-state');
const accessPasswordClear = byId('access-password-clear');
const accessPasswordSave = byId('access-password-save');
const accessPasswordHeaders = { 'X-SuperA-Local': '1', 'Content-Type': 'application/json' };
async function loadAccessPassword() {
  try {
    const { configured } = await request('/api/access-password', { headers: accessPasswordHeaders });
    ui(accessPasswordState, configured ? '已设置' : '未设置');
    accessPasswordClear.hidden = !configured;
  } catch {
    ui(accessPasswordState, '无法读取');
  }
}
async function changeAccessPassword(clear) {
  if (accessPasswordSave.disabled) return;
  const password = accessPasswordInput.value;
  if (!clear && (password.length < 8 || password.length > 128)) {
    ui(accessPasswordState, '密码需要 8 到 128 个字符');
    accessPasswordInput.focus();
    return;
  }
  accessPasswordSave.disabled = accessPasswordClear.disabled = accessPasswordInput.disabled = true;
  try {
    const { configured } = await request('/api/access-password', { method: 'POST', headers: accessPasswordHeaders,
      body: JSON.stringify(clear ? { action: 'clear' } : { password }) });
    accessPasswordInput.value = '';
    ui(accessPasswordState, configured ? '已设置' : '未设置');
    accessPasswordClear.hidden = !configured;
  } catch (error) {
    ui(accessPasswordState, error.message || (clear ? '清除失败' : '保存失败'));
  } finally {
    accessPasswordSave.disabled = accessPasswordClear.disabled = accessPasswordInput.disabled = false;
  }
}
accessPasswordSave.addEventListener('click', () => changeAccessPassword(false));
accessPasswordClear.addEventListener('click', () => changeAccessPassword(true));
accessPasswordInput.addEventListener('keydown', event => {
  if (event.key !== 'Enter' || event.isComposing) return;
  event.preventDefault();
  if (!event.repeat) void changeAccessPassword(false);
});
settingsDialog.addEventListener('close', () => { accessPasswordInput.value = ''; });
settingsDialog.addEventListener('toggle', () => { if (settingsDialog.open) void loadAccessPassword(); });
function saveAppearance(family, pair) {
  themes.set(family, pair);
  try { localStorage.setItem(appearanceThemeKey + '.' + family, JSON.stringify(pair)); } catch { /* In-memory only. */ }
  applyAppearanceTheme();
}
readAppearanceThemes();
applyAppearanceTheme();
for (const choice of themeControls) choice.addEventListener('change', () => {
  if (!choice.checked) return;
  const family = choice.closest('[data-family]')?.dataset.family || 'classic';
  const pair = themes.get(family);
  saveAppearance(family, selectTheme(family, pair, choice.value));
});
themeToggle.addEventListener('click', () => {
  saveAppearance(activeFamily, selectTheme(activeFamily, themes.get(activeFamily)));
});
window.addEventListener('storage', event => {
  if (event.key === null || event.key === appearanceThemeKey || event.key.startsWith(appearanceThemeKey + '.')) {
    readAppearanceThemes();
    applyAppearanceTheme();
  }
});
reducedMotion.addEventListener('change', () => {
  if (attachment) attachment.terminal.options.cursorBlink = !reducedMotion.matches;
  for (const pooled of terminalPool.values()) pooled.terminal.options.cursorBlink = !reducedMotion.matches;
  if (reducedMotion.matches) cancelSwitchMotion();
});
archiveToggle.checked = showArchives;
archiveToggle.addEventListener('change', () => {
  showArchives = archiveToggle.checked;
  if (showArchives) folderStates.set('archived', true);
  try { localStorage.setItem(archiveVisibilityKey, String(showArchives)); } catch { /* Keep the in-memory preference. */ }
  setSessionFilter('');
});
newSession.addEventListener('click', () => showCreate());
window.addEventListener('pagehide', () => {
  startup.stop();
  stopChat();
  stopTerminal({ dispose: true });
  clearTerminalPool();
});
window.addEventListener('pageshow', event => {
  if (!event.persisted) return;
  if (!selected) return inbox.restorePanel();
  if (mode !== 'terminal') startChat();
  else if (!attachment) setConnection('closed');
});
// ---- 移动端工作区：抽屉、搜索、提醒、终端查找、输入历史 ----

const workspace = document.querySelector('.workspace');
const compactQuery = matchMedia(compactWorkspaceQuery);
const drawerToggle = byId('drawer-open');
const drawerClose = byId('drawer-close');
const rail = byId('session-rail');
const notificationButton = byId('enable-notifications');
const notificationNote = byId('notification-setting');
const notificationKey = 'supera.notify-done';

let railCollapsed = false;
function setDrawer(open) {
  drawerOpen = Boolean(open) && compactQuery.matches;
  workspace.dataset.drawerOpen = String(drawerOpen);
  const expanded = compactQuery.matches ? drawerOpen : !railCollapsed;
  workspace.dataset.collapsed = String(!compactQuery.matches && railCollapsed);
  drawerToggle.setAttribute('aria-expanded', String(expanded));
  rail.inert = !expanded;
  if (drawerOpen) {
    const target = sessionSearch ? byId('drawer-search') : rail.querySelector('details[open] button.session-row') || drawerClose;
    target.focus({ preventScroll: true });
  }
}

function syncDrawerMode() {
  setDrawer(false);
}

function toggleRail(open) {
  if (!compactQuery.matches) railCollapsed = !open;
  setDrawer(open);
  if (!open) drawerToggle.focus({ preventScroll: true });
  else if (!compactQuery.matches) drawerClose.focus({ preventScroll: true });
}

drawerToggle.addEventListener('click', () => toggleRail(true));
drawerClose.addEventListener('click', () => toggleRail(false));
byId('drawer-backdrop').addEventListener('click', () => setDrawer(false));
compactQuery.addEventListener('change', syncDrawerMode);
syncDrawerMode();

document.addEventListener('pointerdown', event => {
  if (!compactQuery.matches || event.button !== 0) return;
  if (!drawerOpen && event.clientX > 28) return;
  drawerSwipe = { x: event.clientX, y: event.clientY, open: drawerOpen, onRail: rail.contains(event.target) };
}, { passive: true });
document.addEventListener('pointerup', event => {
  const swipe = drawerSwipe;
  drawerSwipe = null;
  if (!swipe || !compactQuery.matches) return;
  const action = drawerAction(swipe.open, event.clientX - swipe.x, event.clientY - swipe.y);
  if (action === 'open') setDrawer(true);
  else if (action === 'close' && swipe.onRail) setDrawer(false);
}, { passive: true });
document.addEventListener('keydown', event => {
  if (event.key === 'Escape' && drawerOpen) {
    setDrawer(false);
    drawerToggle.focus({ preventScroll: true });
  }
});

const railView = byId('rail-view');
const railChoices = byId('rail-choices');
bindPopover(railView, railChoices, 'rail');
function setSessionFilter(value) {
  sessionFilter = value;
  for (const option of railChoices.querySelectorAll('[data-filter]')) {
    const active = option.dataset.filter === value;
    option.setAttribute('aria-checked', String(active));
    if (active) ui(railView.querySelector('span'), original(option.querySelector('span')));
  }
  if (value === 'archive') folderStates.set('archived', true);
  renderSessions();
}
railChoices.addEventListener('click', event => {
  const option = event.target.closest('button');
  if (!option) return;
  railChoices.hidePopover();
  if (option.hasAttribute('data-filter')) {
    setSessionFilter(option.dataset.filter);
    railView.focus({ preventScroll: true });
  }
});
const drawerSearch = byId('drawer-search');
byId('list-search').addEventListener('click', () => {
  drawerSearch.hidden = !drawerSearch.hidden;
  byId('list-search').setAttribute('aria-expanded', String(!drawerSearch.hidden));
  if (!drawerSearch.hidden) drawerSearch.focus();
  else {
    sessionSearch = drawerSearch.value = '';
    renderSessions();
  }
});
byId('drawer-search').addEventListener('input', event => {
  sessionSearch = event.target.value.trim();
  renderSessions(true);
});
function noteSessionActivity() {
  const waiting = sessions.filter(session => !session.archived && ['blocked', 'waiting', 'failed'].includes(session.state));
  const badge = byId('session-alerts');
  ui(badge, waiting.length ? waiting.length + ' 待处理' : '');
  badge.hidden = waiting.length === 0;
  const dot = byId('mobile-alerts');
  dot.textContent = waiting.length ? String(waiting.length) : '';
  dot.hidden = waiting.length === 0;
  badge.title = waiting.map(session => session.temporary ? translateLabel('临时会话') : session.title).join('，');
  conversation.attention?.();
  notificationWatcher?.observe(sessions);
}

let wantsNotifications = false;
try { wantsNotifications = localStorage.getItem(notificationKey) === 'on'; } catch { /* Current tab only. */ }
const setNotifications = lifecycle({
  load: () => import('./extensions/notifications.mjs'),
  context: {
    request, currentSessions: () => sessions,
    subscribe(watcher) { notificationWatcher = watcher; },
  },
  error() {
    wantsNotifications = false;
    ui(notificationButton, '重试');
    ui(notificationNote, '通知组件未能启动，请重试。');
  },
});

function renderNotificationSetting() {
  if (document.documentElement.dataset.superaMac === 'true') {
    const state = document.documentElement.dataset.macNotifications;
    void setNotifications(state === 'on');
    notificationButton.disabled = !state || state === 'requesting';
    ui(notificationButton, state === 'blocked' ? '打开系统设置' : state === 'on' ? '关闭提醒'
      : state === 'failed' ? '重试' : '启用');
    ui(notificationNote, state === 'blocked' ? '请在「系统设置 → 通知 → SuperA」中允许通知。'
      : state === 'failed' ? '暂时无法开启通知，请重试或检查系统设置。'
      : state === 'requesting' ? '请在系统提示中允许通知。'
      : '切到其他 App 或最小化窗口后，任务完成或需要你确认时会提醒你。');
    return;
  }
  const supported = typeof Notification === 'function';
  const permission = supported ? Notification.permission : 'unsupported';
  const enabled = supported && permission === 'granted' && wantsNotifications;
  void setNotifications(enabled);
  ui(notificationButton, !supported ? '不支持' : enabled ? '关闭' : permission === 'denied' ? '被浏览器拒绝' : '启用');
  notificationButton.disabled = !supported || permission === 'denied';
  ui(notificationNote, !supported ? '这个浏览器不支持通知。'
    : permission === 'denied' ? '浏览器已拒绝通知权限，需要在站点设置里重新允许。'
    : enabled ? '页面在后台时，任务完成或等待输入会提醒你。关闭页面后停止。'
    : '开启后，会话完成或需要你输入时提醒你。');
}

notificationButton.addEventListener('click', async () => {
  if (document.documentElement.dataset.superaMac === 'true') return;
  if (typeof Notification !== 'function') return;
  if (wantsNotifications && Notification.permission === 'granted') {
    wantsNotifications = false;
  } else {
    let permission = Notification.permission;
    if (permission === 'default') {
      try { permission = await Notification.requestPermission(); } catch { permission = 'denied'; }
    }
    wantsNotifications = permission === 'granted';
  }
  try { localStorage.setItem(notificationKey, wantsNotifications ? 'on' : 'off'); } catch { /* Current tab only. */ }
  renderNotificationSetting();
});
document.addEventListener('supera:notifications', renderNotificationSetting);
window.addEventListener('storage', event => {
  if (document.documentElement.dataset.superaMac !== 'true' && (event.key === notificationKey || event.key === null)) {
    wantsNotifications = event.newValue === 'on';
    renderNotificationSetting();
  }
});
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) {
    renderNotificationSetting();
    if (!creating && !pendingReads) void refreshSessions();
  }
});
renderNotificationSetting();

// 终端查找
const terminalSearch = byId('terminal-search');
const terminalQuery = byId('terminal-query');
const terminalSearchStatus = byId('terminal-search-status');

function setTerminalSearch(open) {
  terminalSearch.hidden = !open;
  byId('terminal-find').setAttribute('aria-expanded', String(open));
  if (open) {
    terminalQuery.focus({ preventScroll: true });
    terminalQuery.select();
  } else if (attachment) {
    terminalQuery.value = '';
    ui(terminalSearchStatus, '');
    if (mode === 'terminal') attachment.terminal.focus();
  }
}

function findTerminal(direction) {
  const view = attachment;
  const query = terminalQuery.value;
  if (!view?.search || !query) {
    ui(terminalSearchStatus, query ? '此会话不支持查找' : '');
    return;
  }
  const options = { caseSensitive: false, incremental: false };
  try {
    if (direction === 'prev') view.search.findPrevious(query, options);
    else view.search.findNext(query, options);
  } catch (error) {
    ui(terminalSearchStatus, '查找失败：' + error.message);
  }
}
byId('terminal-find').addEventListener('click', () => setTerminalSearch(terminalSearch.hidden));
byId('terminal-find-close').addEventListener('click', () => setTerminalSearch(false));
byId('terminal-find-next').addEventListener('click', () => findTerminal('next'));
byId('terminal-find-prev').addEventListener('click', () => findTerminal('prev'));
terminalQuery.addEventListener('input', () => findTerminal('next'));
terminalQuery.addEventListener('keydown', event => {
  if (event.key === 'Enter') {
    event.preventDefault();
    findTerminal(event.shiftKey ? 'prev' : 'next');
  } else if (event.key === 'Escape') {
    event.preventDefault();
    setTerminalSearch(false);
  }
});

// 聊天回到底部
function syncChatJump() {
  if (mode !== 'chat' || !activeChat) return;
  const end = atChatEnd(chatScroll, 40);
  const jump = byId('chat-jump');
  if (jump.hidden !== end) jump.hidden = end;
  if (codexScrollBottom) {
    const showFloating = Boolean(activeChat.rich && activeChatStyle(activeChat.session) !== 'classic' && !end);
    if (codexScrollBottom.hidden === showFloating) codexScrollBottom.hidden = !showFloating;
  }
  const marks = byId('turn-nav').children;
  if (marks.length < 2) return;
  const prompts = activeChat.promptRows;
  let low = 0;
  let high = prompts.length - 1;
  if (end) low = high;
  const edge = chatScroll.getBoundingClientRect().top + 48;
  while (low < high) {
    const mid = Math.ceil((low + high) / 2);
    if (prompts[mid].getBoundingClientRect().top <= edge) low = mid;
    else high = mid - 1;
  }
  if (activeChat.activeMark === marks[low]) return;
  activeChat.activeMark?.removeAttribute('aria-current');
  activeChat.activeMark = marks[low];
  activeChat.activeMark.setAttribute('aria-current', 'true');
}

new ResizeObserver(() => {
  if (mode === 'chat' && activeChat?.follow) chatScroll.scrollTop = chatScroll.scrollHeight;
  syncChatJump();
}).observe(chatScroll);
let chatFrame = 0;
chatScroll.addEventListener('scroll', () => {
  if (mode !== 'chat' || !activeChat) return;
  const end = atChatEnd(chatScroll, 40);
  if (end || performance.now() >= chatProgrammaticScrollUntil) activeChat.follow = end;
  if (!chatFrame) chatFrame = requestAnimationFrame(() => {
    chatFrame = 0;
    syncChatJump();
  });
}, { passive: true });
byId('chat-jump').addEventListener('click', () => {
  const view = activeChat;
  jumpToLatest(chatScroll, reducedMotion.matches, () => {
    // A stream can append another block before the next scroll event.
    if (view && view === activeChat) view.follow = true;
  });
});

// 相册选图
byId('route-image-pick').addEventListener('click', () => byId('route-image-file').click());
byId('route-image-file').addEventListener('change', event => {
  const files = Array.from(event.target.files || []);
  event.target.value = '';
  if (files.length) addImages(files);
});

// 输入历史：↑ 取上一条，↓ 回草稿
function historyEligible(direction) {
  if (routeComposing) return false;
  const { selectionStart, selectionEnd, value } = routeInput;
  if (direction === 'up') return selectionStart === 0 && selectionEnd === 0;
  return selectionStart === value.length && selectionEnd === value.length;
}
routeInput.addEventListener('keydown', event => {
  if (isTemporary() || event.isComposing || event.keyCode === 229 || event.altKey || event.metaKey || event.ctrlKey) return;
  if (event.key === 'Tab' && !event.shiftKey && acceptPromptHint()) {
    event.preventDefault();
    return;
  }
  if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return;
  const direction = event.key === 'ArrowUp' ? 'up' : 'down';
  const scope = sessionKey(selected) || 'inbox';
  if (routeHistoryCursor?.scope !== scope) routeHistoryCursor = null;
  if (!routeHistoryCursor && !historyEligible(direction)) return;
  const entries = routeInputHistory.get(scope);
  const step = stepInputHistory(routeHistoryCursor, entries, event.key, routeInput.value);
  if (!step) return;
  event.preventDefault();
  routeHistoryCursor = step.cursor && { ...step.cursor, scope };
  routeInput.value = step.text;
  trackPinnedDraft();
  ++routeEditorRevision;
  renderRouteControls();
  routeInput.setSelectionRange(step.text.length, step.text.length);
});
routeInput.addEventListener('input', () => { routeHistoryCursor = null; renderPromptHint(); });
routePromptHint?.addEventListener('click', () => { acceptPromptHint(); });

// 键盘弹出时压缩工作区高度
function syncVisualViewport() {
  if (!compactQuery.matches) {
    document.documentElement.style.removeProperty('--visual-height');
    return;
  }
  const frame = visualFrame(visualViewport, true);
  if (frame) document.documentElement.style.setProperty('--visual-height', frame.height + 'px');
  else document.documentElement.style.removeProperty('--visual-height');
}
visualViewport?.addEventListener('resize', syncVisualViewport);
visualViewport?.addEventListener('scroll', syncVisualViewport);
compactQuery.addEventListener('change', syncVisualViewport);
syncVisualViewport();
if (compactQuery.matches) routeInput.rows = 1;

function canChangeWorkspace() {
  return !routeBusy && !routeComposing && !routeDraftSession && !routePrefill && !creating &&
    !draftScope && !isTemporary() && !inlineApproval && !handoffUI.pending &&
    !routeInput.value && !routeImages.length && !inbox.detailBusy();
}

const syncExtensions = mountExtensions(byId('extensions-settings'), {
  historyArtifacts: legacyHistory.onArtifacts,
  inspectDelivery({ id, revision, createdAt }) {
    const find = () => sessions.find(s => s.id === id && s.revision === revision && s.createdAt === createdAt &&
      !s.archived && s.state !== 'finished');
    if (!find()) return;
    return () => {
      const session = find();
      if (!session) return;
      if (!session.temporary && !selected && !composingNew && !followsTask()) inbox.inspect(id);
      else if (!sameRecipient(session, selected)) openRouteTarget(session);
      else if (session.chat) switchMode('chat', false);
      else focusNativeTerminal(session);
    };
  },
  referenceRows: () => inbox.references(),
  currentEditor() {
    if (routeBusy || routeComposing || routeDraftSession || routePrefill || creating || composingNew || draftScope ||
        handoffUI.pending || routeImages.length || (selected && mode === 'terminal')) return null;
    const target = editorRecipient() || selected;
    if (!target || !ordinaryTask(target) || !availableTarget(target)) return null;
    if (selected && !sameRecipient(target, selected)) return null;
    return JSON.stringify([draftKeyFor(target), draftKeyFor(selected), draftKeyFor(editorRecipient()),
      routeEditorRevision, viewRevision]);
  },
  temporaryHost: {
    install(render) {
      renderTemporary = render;
      if (!render && composingTemporary) toggleTemporary();
      else render?.(composingTemporary, routeBusy || creating);
    },
    toggle: toggleTemporary,
  },
  categoryHost: { sessions: () => sessions.filter(s => !s.temporary), model: () => inbox.categoryModel(), refresh: refreshSessions },
  messageHost: {
    current: () => mode === 'chat' && selected && ordinaryTask(selected) && activeChat?.verified &&
      sameRecipient(selected, activeChat.session) && availableTarget(selected)
      ? { session: selected, snapshot: activeChat.snapshot, rendered: activeChat.messages, checked: activeChat.checked } : null,
    choices: () => sessions.filter(ordinaryTask).map(s => ({ ...s, threadId: chatSnapshots.get(s)?.threadId })),
    refresh: refreshSessions,
  },
  request, activeSession: detail => detail && inbox.pairedId() ? inbox.detailSession() :
    selected || sessions.find(item => item.id === inbox.selectedId()),
  replyQuoteHost: {
    set: (quote, sessionId) => setReplyQuote(quote, sessionId),
    clear: () => clearReplyQuote(),
  },
  markdown,
  attentionHost: {
    sessions: () => sessions,
    label: session => toolLabel(session.harness),
    canApprove: () => Boolean(conversation.approval),
    open(session, terminal) {
      const live = sessions.find(s => sameRecipient(s, session));
      if (!live || live.archived || live.updatedAt !== session.updatedAt || live.state !== session.state ||
          !['blocked', 'waiting', 'failed'].includes(live.state) || !canChangeWorkspace()) return false;
      inbox.unpair();
      openRouteTarget(live, { terminal });
      return sameRecipient(selected, live);
    },
  },
  worktreeHost: {
    sessions: () => sessions,
    open(session) {
      if (!canChangeWorkspace() || composingNew || !availableTarget(session) || session.temporary) return false;
      inbox.unpair();
      openRouteTarget(session);
      return sameRecipient(session, selected);
    },
    create(cwd) {
      if (!canChangeWorkspace() || composingNew || !cwd) return false;
      const from = selected || inbox.detailSession();
      const assistant = [newSessionHarness, from?.harness, 'codex', ...tools.keys()]
        .find(id => id && id !== 'shell' && tools.get(id)?.available);
      showCreate(assistant);
      if (!composingNew || composingTemporary) return false;
      setWorkingDirectory(cwd);
      return true;
    },
  },
  runPreviewHost: {
    current() {
      const view = attachment, owner = detailTerminal || selected;
      return canUseTerminal(view) && !inlineApproval && !owner.temporary && !owner.archived &&
        !owner.revision && view.createdAt && view.createdAt === owner.createdAt ? view.terminal : null;
    },
  },
  pairedHost: {
    makeTerminal, terminalTheme, fitGrid,
    mode: () => composingNew ? 'off' : selected ? (ordinaryTask(selected) ? 'main' : 'off') : followsTask() ? 'off' : 'feed',
    choices: () => selected && ordinaryTask(selected) ? sessions.filter(s => s.id !== selected.id && ordinaryTask(s)) : [],
    label: session => toolLabel(session.harness),
    open(session) {
      if (composingNew || !ordinaryTask(session) || !availableTarget(session) ||
          (selected ? !ordinaryTask(selected) || selected.id === session.id : followsTask())) return false;
      setDrawer(false);
      inbox.pair(session);
      return true;
    },
    close() { inbox.unpair(); },
  },
  subtaskHost: {
    chatMessageBody, messageActions, activityView, sessionAge, makeTerminal, terminalTheme, fitGrid,
    rename(task, save) { showRename(task, { saveChild: save }); },
    open(id) { setDrawer(false); inbox.showSubtasks(id); },
    close() { inbox.hideSubtasks(); },
    focus() {
      if (composingNew || (selected && mode === 'terminal')) return null;
      return selected?.id || inbox.selectedId() || (!followsTask() && inbox.context());
    },
    refresh() { if (!document.hidden && !creating) void refreshSessions(); },
  },
  imageInput: { available: () => !routeBusy && canAddImages(), add: addImages },
  draftState: {
    detailKey: () => inbox.draftKey(),
    temporary: () => Boolean(draftScope),
    recipient: () => draftScope ? parkedDrafts.get('')?.reply || parkedDrafts.get('')?.pin : editorRecipient(),
    targets: () => sessions.filter(ordinaryTask),
    swap: (text, recipient) => swapEditorDraft(text, [], recipient),
    separate: () => Boolean(editorRecipient() || routeImages.length || routeFeedback.dataset.delivery || selected),
    blocked: () => draftScope || routeBusy || creating || routeComposing || routeDraftSession || handoffUI.pending || composingNew,
    entries() {
      const entries = inbox.unsentDrafts();
      if (draftScope) {
        const normal = parkedDrafts.get('');
        if (normal) {
          const text = textWithoutImages(normal.text, normal.images.length);
          if (text.trim()) entries.unshift(['main', text, normal.reply || normal.pin]);
        }
        return entries;
      }
      const submitting = routeBusy && (submittedRevision === routeEditorRevision || routeImages.length || handoffUI.pending);
      if (!submitting && !creating && !routePrefill?.sent && !routeInput.readOnly) {
        const text = textWithoutImages(routeInput.value, routeImages.length);
        if (text.trim()) entries.unshift(['main', text, editorRecipient() ||
          (composingNew || handoffUI.pending || routeDraftSession ? { stale: true } : null)]);
      }
      return entries;
    },
  },
});
function openTrainingChat(session, summary) {
  if (sessionIsArchived(session) || routeBusy || creating || routeComposing || composingNew ||
      composingTemporary || handoffUI.pending || routeDraftSession || routeInput.value ||
      routeImages.length || inbox.replyTarget() || routePrefill) return false;
  personalModel.close();
  openSession(session, null, {terminal:false});
  if (selected?.id !== session.id || routeInput.value || routeImages.length) return false;
  // Explicit report links should reveal the card even with a long chat history.
  if (activeChat && trainingTag(session)) {
    chatPositions.delete(session.id);
    activeChat.follow=false;
    chatScroll.scrollTop=0;
  }
  return !summary || swapEditorDraft(summary, [], draftRecipient(session));
}
if (startupLocal) trainingStream = sessionTraining({ request, active:()=>selected, draft(summary) {
  if (routeInput.value || routeImages.length || routeBusy || creating || routeComposing ||
      routeDraftSession || routePrefill || handoffUI.pending || inbox.replyTarget()) return false;
  return swapEditorDraft(summary,[],draftRecipient(selected));
}});
if (startupLocal) personalModel = installPersonalModel({ request, sessions: () => sessions,
  chats: trainingChats({
    request, sessions: () => sessions,
    harness: () => [newSessionHarness, 'codex', 'claude'].find(id =>
      ['codex', 'claude'].includes(id) && tools.get(id)?.available),
    choices: () => ['codex','claude'].filter(id=>tools.get(id)?.available),
    async models(harness) {
      const data=await request('/api/'+harness+'/models?cwd='+encodeURIComponent(defaultCwd),
        {headers:{'X-SuperA-Local':'1'}});
      return [...normalizeCatalog(harness,data).values()];
    },
    register(session) {
      ++listRequest;
      sessions = [session, ...sessions.filter(item => item.id !== session.id)];
      renderSessions();
      void refreshSessions();
    },
    open: openTrainingChat,
  }),
  closeDrawer: () => setDrawer(false), onClose: renderRouteControls });
if (startupLocal) {
  subscription = installSubscription(request);
  installSkyDive(request);
}
// Finish the original launch, without planning again or sending terminal keys.
// The server only accepts this route once, against the same empty Codex thread.
async function sendStartupDraft(session, pending, threadId) {
  const text = routeOriginal.textContent;
  const images = routeDraftImages;
  if (!threadId || document.hidden || cannotSubmitDraft() || composingNew ||
      pending.editorRevision !== routeEditorRevision || routeDraftFillUnknown || draftToolChanged() ||
      !sameRecipient(selected, session) || !sameRecipient(routeDraftSession, session) ||
      !sameEditorDraft(text, images) || !sameRecipient(routeDraftRecipient, editorRecipient()) ||
      conversation.deliveryReview?.blocked(text, session, images)) return;
  submittedRevision = routeEditorRevision;
  routeBusy = true;
  renderRouteControls();
  try {
    const plan = { action: 'continue', sessionId: session.id, routeId: pending.routeId, startupThreadId: threadId };
    await dispatchRoute(plan, text, viewRevision, images, routePrefillActivity, routeEditorRevision,
      false, routeDraftRecipient);
  } finally {
    showProgress('');
    routeBusy = false;
    renderRouteControls();
  }
}

const startup = monitorCodex({
  request,
  indicate(phase, open) {
    const slot = byId('startupCheck');
    slot.replaceChildren();
    if (!phase) {
      if (routeDraftSession) renderDraftActions();
      return;
    }
    const hint = document.createElement(open ? 'button' : 'span');
    if (open) {
      hint.type = 'button';
      hint.addEventListener('click', open);
    }
    ui(hint, open ? '打开 Codex 完成设置 ↗' : '正在准备 Codex…');
    slot.append(hint);
  },
  waitingForSetup() {
    if (!['blocked', 'waiting'].includes(selected?.state)) return false;
    void refreshSessions();
    return true;
  },
  active({ session, opened, pending, view }) {
    if (opened) {
      if (!sameRecipient(selected, session) || !availableTarget(session)) return false;
      // The first send belongs to this opening of the session, across tab
      // changes. Leaving and reopening the same session invalidates it.
      if (pending) return view === sessionOpenRevision && sameRecipient(routeDraftSession, session);
      return mode === 'terminal' && view === attachment;
    }
    return !selected && !routeBusy && !composingNew && !routeDraftSession &&
      (!newSessionHarness || newSessionHarness === 'codex') && defaultCwd === session.cwd;
  },
  show(session, pending, manual) {
    if (settingsDialog.open || creating || (composingNew && !pending) || document.hidden) return;
    if (pending) {
      if (!sameRecipient(routeDraftSession, session) || !availableTarget(session)) return;
      openSession(session, null, { terminal: pending.terminal, flight: pending.flight, created: true });
      return sameRecipient(selected, session) ? sessionOpenRevision : undefined;
    }
    if (selected || routeBusy || routeDraftSession || routeComposing ||
        (!manual && (routeInput.value || routeImages.length || document.querySelector('dialog[open], .hub-manual[open]'))) ||
        (newSessionHarness && newSessionHarness !== 'codex') || defaultCwd !== session.cwd || sessions.length) return;
    sessions = [session];
    openSession(session, null, { terminal: true });
    if (sameRecipient(selected, session) && mode === 'terminal') {
      if (manual) focusSessionInput(true);
      return attachment;
    }
  },
  done({ pending, session }, result) {
    if (routeBusy || routeComposing || document.querySelector('dialog[open]') ||
        result.messages?.length || result.timeline?.length || result.trace?.length) return;
    if (pending) {
      if (pending.routeId) void sendStartupDraft(session, pending, result.threadId);
    } else if (!routeDraftSession && sessions.length === 1 && sameRecipient(sessions[0], session)) {
      sessions = [];
      clearSessionSelection();
      void refreshSessions();
    }
  },
});
resizablePanels(workspace);
const inbox = createInbox({
  openRoutePicker,
  hasDraft: () => routeBusy || routeComposing || routeInput.value.trim() || routeImages.length,
  request, element, chatMessageBody, messageActions, activityView, markdown, renderDraft: renderDraftActions,
  renderSelection: renderSessions, showDetailTerminal, routeRequest,
  submitted: session => notificationWatcher?.sent(session),
  home() {
    setComposerFolded(false);
    setDrawer(false);
    if (followsTask()) showLatestTask();
    else if (selected || composingNew) clearSessionSelection();
    else inbox.inspect(inbox.context());
    setSessionFilter('');
    if (!compactQuery.matches) inlineDraft.field().focus({ preventScroll: true });
  },
  open(id, terminal = false) {
    const target = sessions.find(s => s.id === id && !s.archived);
    if (!target) return;
    openSession(target);
    if (terminal) focusNativeTerminal(target);
  },
});
conversationMode.addEventListener('change', () => {
  try { localStorage.setItem('supera.view', conversationMode.value); } catch { /* Keep for this tab. */ }
  setDrawer(false);
  if (followsTask()) showLatestTask();
  else clearSessionSelection();
});
inbox.setActive(true, !followsTask());
void refreshSessions();
setInterval(() => {
  if (!document.hidden && !creating && !pendingReads) void refreshSessions();
}, 7500);
