import { agyAdapter, describeRoute, gatewayRejected, launchArgs, needsGateway, pickerRoute, quotaNotice, resumeModel, routeKey, gatewayKey } from './src/native/agy-routing.mjs';
import { findResumeId } from './src/native/resume-history.mjs';
import { createHash, randomUUID } from 'node:crypto';
import { execFile, spawn } from 'node:child_process';
import { constants } from 'node:fs';
import { access, lstat, mkdir, mkdtemp, open, readdir, readFile, realpath, rm, stat, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { homedir } from 'node:os';
import { basename, delimiter, dirname, isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { promisify } from 'node:util';
import { WebSocket, WebSocketServer } from 'ws';
import { nativeNotes } from './src/native/relay-notes.mjs';
import { workspaceExtensions } from './src/workspace/workspace-extensions.mjs';
import { extensionRequest } from './src/workspace/extension-access.mjs';
import { createHandoff } from './src/sessions/handoff.mjs';
import { createResume, interrupted, projectResumes, resumeLabels } from './src/sessions/resume.mjs';
import { nativeHandoff } from './src/native/handoff-native.mjs';
import { HerdrClient } from './src/native/herdr.mjs';
import { terminalListReader } from './src/native/terminal-list.mjs';
import { claudeMarker, hookArgs, hookFile, readClaudeChat, readClaudeHistory, readLegacyClaudeHistory, watchClaudeChat } from './src/native/claude-hook.mjs';
import { createClaudeApprovalBridge } from './src/native/claude-approval-bridge.mjs';
import { codexInteractiveRequest } from './src/native/codex-requests.mjs';
import { createChatImages } from './src/native/chat-images.mjs';
import { readLocalImage } from './src/native/local-image.mjs';
import { chatSocket, createChat } from './src/native/chat.mjs';
import { runClaudeSideAsk, runCodexSideAsk } from './src/native/side-ask.mjs';
import { createAgyInputReceipt, createTerminalHistory, hasTerminalHistory, historyArgs } from './src/native/terminal-history.mjs';
import { readPrivateCodexSocket } from './src/native/codex-rpc.mjs';
import { claudeDefaultLabel, claudeDirectory, codexDiscovery } from './src/native/model-directory.mjs';
import { trainingControl } from './src/workspace/training.mjs';
import { readPersonalModel } from './src/workspace/personal-model.mjs';
import { accessPassword } from './src/workspace/access-password.mjs';
import { subscriptionReader } from './src/native/subscription.mjs';
import { agyCatalog, agyForeground, agyIdleDraft, agyImageCaptionAllowed, agyMessage, agyReadyState, agyRedrawing, agyTrustChoice, agyTrustDraft, canSubmitAgy, chooseAgyModel, matchesAgyPrompt, readAgyModel } from './src/native/antigravity.mjs';
import { imageCaptionAllowed, imagePlan, isPiProcess, matchesImagePrompt, submitNativeInput } from './src/native/image-submit.mjs';
import { categoryLabel } from './src/routing/router.mjs';
import { createRouteProfiles } from './src/routing/route-profiles.mjs';
import { createRouteControl, validInitialModel } from './src/routing/route-control.mjs';
import { hasNativeModelPrompt, readClaudeModel, readClaudeRegistration, readPiModel, usesNativeModelShortcut } from './src/native/native-model.mjs';
import { chooseClaudeModel, claudeLaunchModel, claudeModelDisplay, claudePickerReceipt, readClaudeChoices } from './src/native/claude-picker.mjs';
import { filterPiPicker, readPiChoices } from './src/native/pi-picker.mjs';
import { isClaudeProcess, claudeMessage, canPrefillClaude, canSubmitClaude, hasEmptyClaudePrompt, readClaudePrefillPrompt } from './src/native/native-submit.mjs';
import { extractPromptHint } from './src/native/prompt-hint.mjs';
import { createProjectReader } from './src/workspace/project-context.mjs';
import { claudeRecap, createSessionTitles, MANUAL_CATEGORY, MANUAL_TITLE } from './src/sessions/session-titles.mjs';
import { createSessionSummaries } from './src/sessions/session-summary.mjs';
import { checkTemporaryCreation, checkTemporaryReference, isTemporary, TEMPORARY, TEMPORARY_TITLE } from './src/sessions/temporary.mjs';

const root = fileURLToPath(new URL('.', import.meta.url));
const loopback = '127.0.0.1';
const ownerLabels = { 'supera.owner': 'native' };
const archiveLabel = 'supera.archive';
const archiveHomeLabel = 'supera.archiveCodexHome';
const nativeArchive = /^(codex|pending):([\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12})$/i;
const ROUTE_RECAP_TIMEOUT_MS = 650;
const MAX_ROUTE_RECAPS = 4;
const IMAGE_DISPATCH_LIMIT = 14 * 1024 * 1024;
const NATIVE_IMAGE_RETENTION_MS = 7 * 24 * 60 * 60 * 1000;
const NATIVE_IMAGE_STORAGE_LIMIT = 128 * 1024 * 1024;
const IMAGE_EXTENSION = new Map([['image/png', 'png'], ['image/jpeg', 'jpg'], ['image/webp', 'webp']]);
const thisUser = process.getuid();
const execute = promisify(execFile);
const assets = new Map([
  ['/extensions.css', ['public/extensions.css', 'text/css; charset=utf-8']],
  ['/extensions.mjs', ['public/extensions.mjs', 'text/javascript; charset=utf-8']],
  ['/herdr.png', ['public/herdr.png', 'image/png']],
  ['/extensions/first-use.mjs', ['public/extensions/first-use.mjs', 'text/javascript; charset=utf-8']],
  ['/extensions/folders.mjs', ['public/extensions/folders.mjs', 'text/javascript; charset=utf-8']],
  ['/extensions/turn-links.mjs', ['public/extensions/turn-links.mjs', 'text/javascript; charset=utf-8']],
  ['/extensions/new-reply.mjs', ['public/extensions/new-reply.mjs', 'text/javascript; charset=utf-8']],
  ['/extensions/delivery-review.mjs', ['public/extensions/delivery-review.mjs', 'text/javascript; charset=utf-8']],
  ['/extensions/route-flight.mjs', ['public/extensions/route-flight.mjs', 'text/javascript; charset=utf-8']],
  ['/extensions/desktop.mjs', ['public/extensions/desktop.mjs', 'text/javascript; charset=utf-8']],
  ['/extensions/suggestions.mjs', ['public/extensions/suggestions.mjs', 'text/javascript; charset=utf-8']],
  ['/extensions/temporary.mjs', ['public/extensions/temporary.mjs', 'text/javascript; charset=utf-8']],
  ['/extensions/temporary.css', ['public/extensions/temporary.css', 'text/css; charset=utf-8']],
  ['/extensions/worktrees.mjs', ['public/extensions/worktrees.mjs', 'text/javascript; charset=utf-8']],
  ['/extensions/worktrees.css', ['public/extensions/worktrees.css', 'text/css; charset=utf-8']],
  ['/extensions/project-files.mjs', ['public/extensions/project-files.mjs', 'text/javascript; charset=utf-8']],
  ['/extensions/project-files.css', ['public/extensions/project-files.css', 'text/css; charset=utf-8']],
  ['/extensions/category-review.mjs', ['public/extensions/category-review.mjs', 'text/javascript; charset=utf-8']],
  ['/extensions/category-review.css', ['public/extensions/category-review.css', 'text/css; charset=utf-8']],
  ['/extensions/related.mjs', ['public/extensions/related.mjs', 'text/javascript; charset=utf-8']],
  ['/extensions/related.css', ['public/extensions/related.css', 'text/css; charset=utf-8']],
  ['/extensions/shared-context.mjs', ['public/extensions/shared-context.mjs', 'text/javascript; charset=utf-8']],
  ['/extensions/shared-context.css', ['public/extensions/shared-context.css', 'text/css; charset=utf-8']],
  ['/extensions/context-excerpt.mjs', ['public/extensions/context-excerpt.mjs', 'text/javascript; charset=utf-8']],
  ['/extensions/reference-drag.mjs', ['public/extensions/reference-drag.mjs', 'text/javascript; charset=utf-8']],
  ['/extensions/child-terminal.mjs', ['public/extensions/child-terminal.mjs', 'text/javascript; charset=utf-8']],
  ['/extensions/paired.mjs', ['public/extensions/paired.mjs', 'text/javascript; charset=utf-8']],
  ['/extensions/paired.css', ['public/extensions/paired.css', 'text/css; charset=utf-8']],
  ['/extensions/session-message.mjs', ['public/extensions/session-message.mjs', 'text/javascript; charset=utf-8']],
  ['/extensions/session-message.css', ['public/extensions/session-message.css', 'text/css; charset=utf-8']],
  ['/extensions/subtasks.mjs', ['public/extensions/subtasks.mjs', 'text/javascript; charset=utf-8']],
  ['/extensions/subtask-lifecycle.mjs', ['public/extensions/subtask-lifecycle.mjs', 'text/javascript; charset=utf-8']],
  ['/extensions/subtask-lifecycle.css', ['public/extensions/subtask-lifecycle.css', 'text/css; charset=utf-8']],
  ['/extensions/run-preview.mjs', ['public/extensions/run-preview.mjs', 'text/javascript; charset=utf-8']],
  ['/extensions/run-preview.css', ['public/extensions/run-preview.css', 'text/css; charset=utf-8']],
  ['/extensions/dev-address.mjs', ['public/extensions/dev-address.mjs', 'text/javascript; charset=utf-8']],
  ['/extensions/deliverables.mjs', ['public/extensions/deliverables.mjs', 'text/javascript; charset=utf-8']],
  ['/extensions/deliverables.css', ['public/extensions/deliverables.css', 'text/css; charset=utf-8']],
  ['/extensions/devices.mjs', ['public/extensions/devices.mjs', 'text/javascript; charset=utf-8']],
  ['/extensions/extension-filter.css', ['public/extensions/extension-filter.css', 'text/css; charset=utf-8']],
  ['/extensions/extension-filter.mjs', ['public/extensions/extension-filter.mjs', 'text/javascript; charset=utf-8']],
  ['/extensions/extension-timing.mjs', ['public/extensions/extension-timing.mjs', 'text/javascript; charset=utf-8']],
  ['/extensions/extension-timing.css', ['public/extensions/extension-timing.css', 'text/css; charset=utf-8']],
  ['/extensions/session-window.mjs', ['public/extensions/session-window.mjs', 'text/javascript; charset=utf-8']],
  ['/extensions/shortcuts.mjs', ['public/extensions/shortcuts.mjs', 'text/javascript; charset=utf-8']],
  ['/extensions/shortcuts.css', ['public/extensions/shortcuts.css', 'text/css; charset=utf-8']],
  ['/extensions/devices.css', ['public/extensions/devices.css', 'text/css; charset=utf-8']],
  ['/extensions/handoff-scope.mjs', ['public/extensions/handoff-scope.mjs', 'text/javascript; charset=utf-8']],
  ['/extensions/handoff-scope.css', ['public/extensions/handoff-scope.css', 'text/css; charset=utf-8']],
  ['/extensions/attention.mjs', ['public/extensions/attention.mjs', 'text/javascript; charset=utf-8']],
  ['/extensions/attention.css', ['public/extensions/attention.css', 'text/css; charset=utf-8']],
  ['/extensions/phone-approvals.mjs', ['public/extensions/phone-approvals.mjs', 'text/javascript; charset=utf-8']],
  ['/extensions/phone-approvals.css', ['public/extensions/phone-approvals.css', 'text/css; charset=utf-8']],
  ['/extensions/relay.mjs', ['public/extensions/relay.mjs', 'text/javascript; charset=utf-8']],
  ['/extensions/relay.css', ['public/extensions/relay.css', 'text/css; charset=utf-8']],
  ['/extensions/permissions.mjs', ['public/extensions/permissions.mjs', 'text/javascript; charset=utf-8']],
  ['/extensions/permissions.css', ['public/extensions/permissions.css', 'text/css; charset=utf-8']],
  ['/extensions/approvals.mjs', ['public/extensions/approvals.mjs', 'text/javascript; charset=utf-8']],
  ['/extensions/directory.mjs', ['public/extensions/directory.mjs', 'text/javascript; charset=utf-8']],
  ['/extensions/notifications.mjs', ['public/extensions/notifications.mjs', 'text/javascript; charset=utf-8']],
  ['/extensions/drafts.mjs', ['public/extensions/drafts.mjs', 'text/javascript; charset=utf-8']],
  ['/extensions/images.mjs', ['public/extensions/images.mjs', 'text/javascript; charset=utf-8']],
  ['/extensions/images.css', ['public/extensions/images.css', 'text/css; charset=utf-8']],
  ['/extensions/code.mjs', ['public/extensions/code.mjs', 'text/javascript; charset=utf-8']],
  ['/extensions/quote.mjs', ['public/extensions/quote.mjs', 'text/javascript; charset=utf-8']],
  ['/extensions/text-import.mjs', ['public/extensions/text-import.mjs', 'text/javascript; charset=utf-8']],
  ['/extensions/text-import.css', ['public/extensions/text-import.css', 'text/css; charset=utf-8']],
  ['/handoff-ui.mjs', ['public/handoff-ui.mjs', 'text/javascript; charset=utf-8']],
  ['/handoff.css', ['public/handoff.css', 'text/css; charset=utf-8']],
  ['/', ['public/index.html', 'text/html; charset=utf-8']],
  ['/supera-mark.png', ['public/supera-mark.png', 'image/png']],
  ['/markdown.mjs', ['public/markdown.mjs', 'text/javascript; charset=utf-8']],
  ['/codex-diff.mjs', ['public/codex-diff.mjs', 'text/javascript; charset=utf-8']],
  ['/codex-highlight.mjs', ['public/codex-highlight.mjs', 'text/javascript; charset=utf-8']],
  ['/codex-flow.mjs', ['public/codex-flow.mjs', 'text/javascript; charset=utf-8']],
  ['/codex-thread.mjs', ['public/codex-thread.mjs', 'text/javascript; charset=utf-8']],
  ['/codex-requests.mjs', ['public/codex-requests.mjs', 'text/javascript; charset=utf-8']],
  ['/codex-thread.css', ['public/codex-thread.css', 'text/css; charset=utf-8']],
  ['/legacy-history.mjs', ['public/legacy-history.mjs', 'text/javascript; charset=utf-8']],
  ['/vendor/marked.mjs', [fileURLToPath(import.meta.resolve('marked')), 'text/javascript; charset=utf-8']],
  ['/activity-view.mjs', ['public/activity-view.mjs', 'text/javascript; charset=utf-8']],
  ['/chat-usage.mjs', ['public/chat-usage.mjs', 'text/javascript; charset=utf-8']],
  ['/session-brief.mjs', ['public/session-brief.mjs', 'text/javascript; charset=utf-8']],
  ['/controls.mjs', ['public/controls.mjs', 'text/javascript; charset=utf-8']],
  ['/choice-folders.mjs', ['public/choice-folders.mjs', 'text/javascript; charset=utf-8']],
  ['/inbox.mjs', ['public/inbox.mjs', 'text/javascript; charset=utf-8']],
  ['/inbox.css', ['public/inbox.css', 'text/css; charset=utf-8']],
  ['/app.mjs', ['public/app.mjs', 'text/javascript; charset=utf-8']],
  ['/antigravity-prompt.mjs', ['public/antigravity-prompt.mjs', 'text/javascript; charset=utf-8']],
  ['/comparison.mjs', ['public/comparison.mjs', 'text/javascript; charset=utf-8']],
  ['/rsi.mjs', ['public/rsi.mjs', 'text/javascript; charset=utf-8']],
  ['/training.mjs', ['public/training.mjs', 'text/javascript; charset=utf-8']],
  ['/personal-model.mjs', ['public/personal-model.mjs', 'text/javascript; charset=utf-8']],
  ['/personal-model.css', ['public/personal-model.css', 'text/css; charset=utf-8']],
  ['/subscription.mjs', ['public/subscription.mjs', 'text/javascript; charset=utf-8']],
  ['/skydive.mjs', ['public/skydive.mjs', 'text/javascript; charset=utf-8']],
  ['/terminal-links.mjs', ['public/terminal-links.mjs', 'text/javascript; charset=utf-8']],
  ['/terminal-ime.mjs', ['public/terminal-ime.mjs', 'text/javascript; charset=utf-8']],
  ['/terminal-touch.mjs', ['public/terminal-touch.mjs', 'text/javascript; charset=utf-8']],
  ['/codex-startup.mjs', ['public/codex-startup.mjs', 'text/javascript; charset=utf-8']],
  ['/i18n.mjs', ['public/i18n.mjs', 'text/javascript; charset=utf-8']],
  ['/english.mjs', ['public/english.mjs', 'text/javascript; charset=utf-8']],
  ['/workspace.mjs', ['public/workspace.mjs', 'text/javascript; charset=utf-8']],
  ['/image-composer.mjs', ['public/image-composer.mjs', 'text/javascript; charset=utf-8']],
  ['/manifest.webmanifest', ['public/manifest.webmanifest', 'application/manifest+json; charset=utf-8']],
  ...[180, 192, 512].map(size => ['/icon-' + size + '.png', ['public/icon-' + size + '.png', 'image/png']]),
  ['/styles.css', ['public/styles.css', 'text/css; charset=utf-8']],
  ['/vendor/xterm.js', [fileURLToPath(import.meta.resolve('@xterm/xterm')), 'text/javascript; charset=utf-8']],
  ['/vendor/xterm.css', [fileURLToPath(import.meta.resolve('@xterm/xterm/css/xterm.css')), 'text/css; charset=utf-8']],
  ['/vendor/addon-fit.js', [fileURLToPath(import.meta.resolve('@xterm/addon-fit')), 'text/javascript; charset=utf-8']],
  ['/vendor/addon-search.js', [fileURLToPath(import.meta.resolve('@xterm/addon-search')), 'text/javascript; charset=utf-8']],
]);

class RequestError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function notSent(status, message) {
  return Object.assign(new RequestError(status, message), { delivery: 'not_sent' });
}

async function privateDirectory(path) {
  await mkdir(path, { recursive: true, mode: 0o700 });
  const info = await lstat(path);
  if (!info.isDirectory() || info.uid !== thisUser || (info.mode & 0o077) !== 0) {
    throw new Error('SuperA 的状态目录必须由当前用户独占。请检查 ' + path);
  }
}

function createNativeImageFiles(runtime) {
  const directory = join(runtime, 'clipboard-images');
  let previousWrite = Promise.resolve();
  return images => {
    const write = previousWrite.then(async () => {
      await privateDirectory(directory);
      const expiresBefore = Date.now() - NATIVE_IMAGE_RETENTION_MS;
      let used = 0;
      for (const name of await readdir(directory)) {
        if (!/^[0-9a-f-]{36}\.(?:png|jpg|webp)$/.test(name)) continue;
        const path = join(directory, name);
        const info = await lstat(path).catch(error => {
          if (error.code !== 'ENOENT') throw error;
          return null;
        });
        if (!info?.isFile() || info.uid !== thisUser) continue;
        if (info.mtimeMs < expiresBefore) await rm(path, { force: true });
        else used += info.size;
      }
      if (used + images.reduce((sum, image) => sum + Buffer.byteLength(image.data, 'base64'), 0) > NATIVE_IMAGE_STORAGE_LIMIT) {
        throw new RequestError(507, '本地图片缓存已满。原文和图片已保留。');
      }
      const files = [];
      try {
        for (const image of images) {
          const path = join(directory, randomUUID() + '.' + IMAGE_EXTENSION.get(image.type));
          const file = await open(path, 'wx', 0o600);
          files.push(path);
          try { await file.writeFile(image.data, 'base64'); } finally { await file.close(); }
        }
        return files;
      } catch (error) {
        await Promise.allSettled(files.map(path => rm(path, { force: true })));
        throw error;
      }
    });
    previousWrite = write.catch(() => {});
    return write;
  };
}

export async function coreEnvironment(home, environment = process.env) {
  return (await coreSetup(home, environment)).env;
}

async function coreSetup(home, environment = process.env) {
  home = resolve(home);
  await privateDirectory(home);
  const configHome = join(home, 'config');
  const configDir = join(configHome, 'herdr-core');
  const stateHome = join(home, 'state');
  const suffix = createHash('sha256').update(await realpath(home)).digest('hex').slice(0, 12);
  const runtime = join('/tmp', 'supera-' + thisUser + '-' + suffix);
  for (const path of [configHome, configDir, stateHome, runtime]) await privateDirectory(path);
  const notes = await nativeNotes(join(configDir, 'config.toml'));
  const env = {
    ...environment,
    HC_SESSION: 'supera',
    XDG_CONFIG_HOME: configHome,
    XDG_STATE_HOME: stateHome,
    XDG_RUNTIME_DIR: runtime,
  };
  delete env.HC_SOCKET;
  delete env.HC_TERMINAL_ID;
  delete env.SUPERA_ROUTE_API_KEY;
  delete env.DEEPSEEK_API_KEY;
  return { env, notes };
}

async function findExecutable(name, path) {
  const candidates = isAbsolute(name) ? [name] : path.split(delimiter).filter(isAbsolute).map(dir => join(dir, name));
  for (const candidate of candidates) {
    try {
      await access(candidate, constants.X_OK);
      if ((await stat(candidate)).isFile()) return candidate;
    } catch { /* Try the next executable on PATH. */ }
  }
  return null;
}

async function supportsCodexChat(executable) {
  if (!executable) return false;
  try {
    const { stdout } = await execute(executable, ['app-server', '--help'], { timeout: 4000, maxBuffer: 128 * 1024 });
    return stdout.includes('unix://PATH');
  } catch {
    return false;
  }
}

function archiveState(terminal) {
  const value = terminal.labels?.[archiveLabel];
  if (value === 'workspace') return { scope: value };
  const match = nativeArchive.exec(value || '');
  return match ? { scope: match[1], threadId: match[2] } : null;
}

// Inventory eligibility is metadata only. Even an empty or malformed hook
// label must stay on the ordinary hook path, never fall back to history.
function legacyHistoryEligible(terminal) {
  const labels = terminal.labels;
  return process.env.SUPERA_CLAUDE_HOOKS !== '0' && owned(terminal) && labels['supera.harness'] === 'claude' &&
    !Object.hasOwn(labels, 'supera.claude') && !labels['supera.chat'] && !labels['supera.parent'] &&
    !labels[archiveLabel] && !labels[TEMPORARY] && terminal.parent == null && !terminal.link && !terminal.revision &&
    typeof terminal.address === 'string' && /^t[0-9a-z]+$/.test(terminal.address) &&
    terminal.state === 'live' && !['finished', 'exited', 'stopped'].includes(terminal.status?.state) &&
    (!terminal.status?.app || terminal.status.app === 'claude-code') &&
    Number.isSafeInteger(terminal.created_ms) && terminal.created_ms > 0 &&
    typeof terminal.cwd === 'string' && isAbsolute(terminal.cwd) && !terminal.cwd.includes('\0') &&
    Number.isSafeInteger(terminal.pid) && terminal.pid > 0 && terminal.foreground?.pid === terminal.pid &&
    isClaudeProcess(terminal);
}

function sessionView(terminal) {
  const labels = terminal.labels || {};
  const archive = archiveState(terminal);
  const temporary = isTemporary(terminal);
  const category = !temporary && (labels[MANUAL_CATEGORY] || labels['supera.category']);
  return {
    id: terminal.address,
    ...(terminal.link && { revision: terminal.link.info.stamp }),
    title: labels[MANUAL_TITLE] || labels['supera.title'] || terminal.name,
    ...(labels[MANUAL_TITLE] && labels['supera.title']?.startsWith('RSI · #') &&
      { trainingTitle: labels['supera.title'] }),
    harness: labels['supera.harness'],
    cwd: terminal.cwd,
    createdAt: terminal.created_ms,
    updatedAt: terminal.status_ms ?? terminal.created_ms,
    state: terminal.state === 'finished' ? 'finished' : (terminal.status?.state || 'live'),
    ...(interrupted(terminal) && { resumable: true }),
    archived: Boolean(archive),
    chat: terminal.state !== 'finished' && Boolean(labels['supera.harness'] === 'codex'
      ? chatSocket('', labels) : hookFile('', labels) || hasTerminalHistory(labels)),
    ...(legacyHistoryEligible(terminal) && { legacyHistory: true }),
    ...(temporary && { temporary }),
    ...(category && { category }),
    ...(category && labels[MANUAL_CATEGORY] && labels['supera.harness'] !== 'shell' && { categoryLocked: true }),
    ...(archive ? { archiveScope: archive.scope } : {}),
  };
}

function codexArchiveHome(path, threadId) {
  if (typeof path !== 'string' || !isAbsolute(path) || path.includes('\0') || resolve(path) !== path) return '';
  const sessions = path.match(/^(.*)\/sessions\/\d{4}\/\d{2}\/\d{2}\/rollout-[^/]+\.jsonl$/);
  return sessions && basename(path).toLowerCase().endsWith('-' + threadId.toLowerCase() + '.jsonl') ? sessions[1] : '';
}

async function restoreFromCodexHome(executable, home, runtime, restore) {
  if (!executable || !home || !isAbsolute(home) || home.includes('\0')) {
    throw new RequestError(409, '原 Codex 连接不可用。请先恢复原工具环境，再取消归档。');
  }
  const directoryInfo = await stat(home).catch(() => null);
  if (!directoryInfo?.isDirectory() || directoryInfo.uid !== thisUser) {
    throw new RequestError(409, '找不到原 Codex 会话目录。归档记录已保留。');
  }
  const directory = await mkdtemp(join(runtime, 'archive-'));
  let child;
  let stopped;
  try {
    const socket = join(directory, 'codex.sock');
    const env = { ...process.env, CODEX_HOME: home };
    delete env.SUPERA_ROUTE_API_KEY;
    delete env.DEEPSEEK_API_KEY;
    child = spawn(executable, ['app-server', '--listen', 'unix://' + socket], { cwd: home, env, stdio: 'ignore', shell: false });
    let exited = false;
    stopped = new Promise(resolve => {
      const onExit = () => { exited = true; resolve(); };
      child.once('error', onExit);
      child.once('exit', onExit);
    });
    const deadline = Date.now() + 5000;
    while (!await readPrivateCodexSocket(socket)) {
      if (exited || Date.now() >= deadline) throw new RequestError(502, '无法启动 Codex 归档恢复服务。');
      await delay(50);
    }
    await restore(socket);
  } finally {
    if (child && stopped) {
      child.kill('SIGTERM');
      const timer = setTimeout(() => child.kill('SIGKILL'), 1500);
      try { await stopped; } finally { clearTimeout(timer); }
    }
    await rm(directory, { recursive: true, force: true });
  }
}

function owned(terminal) {
  return terminal?.labels?.['supera.owner'] === ownerLabels['supera.owner'];
}

function sameDestination(terminal, session) {
  return isTemporary(terminal) === Boolean(session.temporary) && terminal.created_ms === session.createdAt && terminal.cwd === session.cwd &&
    terminal.labels?.['supera.harness'] === session.harness && terminal.link?.info.stamp === session.revision;
}

function nativeModelShortcut(terminal) {
  const foreground = terminal.foreground;
  if (terminal.state !== 'live' || !foreground || !Number.isInteger(terminal.pid) || foreground.pid !== terminal.pid) return null;
  const harness = terminal.labels['supera.harness'];
  const status = terminal.status;
  // A newly opened Claude prompt may have no status until the first turn.
  if (harness === 'claude' && isClaudeProcess(terminal) &&
      (!status || (status.app === 'claude-code' && ['idle', 'done'].includes(status.state)))) return 'alt+p';
  if (harness === 'pi' && ['pi', 'node', 'node.exe'].includes(foreground.name) &&
      (!status || ['idle', 'done'].includes(status.state))) return 'ctrl+l';
  if (harness === 'antigravity' && agyForeground(terminal) && (agyReadyState(status?.state) || ['working', 'error'].includes(status?.state))) return 'agy-model';
  return null;
}

function claudeRecapCandidate(terminal) {
  return !terminal.link && owned(terminal) && terminal.state === 'live' && terminal.labels['supera.harness'] === 'claude' &&
    terminal.status?.app === 'claude-code' &&
    (terminal.status.state === 'done' || (terminal.status.state === 'idle' && terminal.turn > 0));
}

export async function readClaudeRoutingRecaps(terminals, currentSessionId, request) {
  const candidates = terminals.filter(claudeRecapCandidate);
  candidates.sort((a, b) => Number(b.address === currentSessionId) - Number(a.address === currentSessionId) ||
    (b.status_ms ?? b.created_ms ?? 0) - (a.status_ms ?? a.created_ms ?? 0));
  const recaps = await Promise.all(candidates.slice(0, MAX_ROUTE_RECAPS).map(async terminal => {
    const screen = await request('terminal.read', { terminal: terminal.address, lines: 0 }, ROUTE_RECAP_TIMEOUT_MS)
      .catch(() => null);
    return [terminal.address, claudeRecap(screen)];
  }));
  return new Map(recaps.filter(([, recap]) => recap));
}

function defaultSessionTitle(label, directory) {
  return label + ' · ' + (basename(directory) || directory);
}

function cleanSessionTitle(value) {
  if (typeof value !== 'string') throw new RequestError(400, '会话名称无效。');
  const title = value.replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/g, ' ').trim();
  if (Array.from(title).length > 80) throw new RequestError(400, '会话名称最多 80 个字符。');
  return title;
}

function errorMessage(error) {
  return String(error?.message || '终端服务不可用。').slice(0, 400);
}

function sendJson(response, status, body) {
  response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  response.end(JSON.stringify(body));
}

// The native read and access checks still run every time. A tab that already
// holds this exact result can skip transferring and parsing the history again.
function sendHistory(request, response, snapshot, observe) {
  const json = Buffer.from(JSON.stringify(snapshot));
  const tag = '"' + createHash('sha256').update(json).digest('base64url') + '"';
  response.setHeader('ETag', tag);
  observe?.(snapshot, tag);
  if (request.headers['if-none-match'] === tag) {
    response.writeHead(304);
    response.end();
    return;
  }
  response.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': json.length });
  response.end(json);
}

async function readJson(request, maxBytes = 8192) {
  if (request.headers['content-type']?.split(';', 1)[0] !== 'application/json') {
    throw new RequestError(415, '请求必须使用 JSON。');
  }
  const pieces = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > maxBytes) throw new RequestError(413, '请求过长。');
    pieces.push(chunk);
  }
  try {
    const value = JSON.parse(Buffer.concat(pieces).toString('utf8'));
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error();
    return value;
  } catch {
    throw new RequestError(400, '请求格式无效。');
  }
}

async function resolveWorkingDirectory(path) {
  if (typeof path !== 'string' || !isAbsolute(path) || path.includes('\0')) {
    throw new RequestError(400, '请填写绝对工作目录。');
  }
  try {
    const directory = await realpath(path);
    if ((await stat(directory)).isDirectory()) return directory;
  } catch { /* Never silently substitute a different workspace. */ }
  throw new RequestError(400, '工作目录不存在或无法访问，请重新选择。');
}

async function listDirectories({ path, showHidden = false }) {
  if (path === '~' || (typeof path === 'string' && path.startsWith('~/'))) path = join(homedir(), path.slice(2));
  if (typeof path !== 'string' || !isAbsolute(path) || path.includes('\0')) {
    throw new RequestError(400, '请选择有效的绝对目录。');
  }
  if (typeof showHidden !== 'boolean') throw new RequestError(400, '隐藏文件夹选项无效。');

  let directory;
  let children;
  try {
    directory = await realpath(path);
    children = await readdir(directory, { withFileTypes: true });
  } catch (error) {
    if (error.code === 'ENOENT' || error.code === 'ENOTDIR') throw new RequestError(404, '找不到该文件夹。');
    if (error.code === 'EACCES' || error.code === 'EPERM') throw new RequestError(403, '没有权限读取该文件夹。');
    throw new RequestError(400, '无法读取该文件夹。');
  }

  const entries = await Promise.all(children.filter(entry => showHidden || !entry.name.startsWith('.')).map(async entry => {
    const childPath = join(directory, entry.name);
    if (entry.isDirectory()) return { name: entry.name, path: childPath };
    if (entry.isSymbolicLink() && (await stat(childPath).catch(() => null))?.isDirectory()) {
      return { name: entry.name, path: childPath };
    }
    return null;
  }));
  const parent = dirname(directory);
  return {
    path: directory,
    parent: parent === directory ? null : parent,
    home: homedir(),
    entries: entries.filter(Boolean).sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' })),
  };
}

function grid(cols, rows) {
  if (!Number.isInteger(cols) || cols < 2 || cols > 500 || !Number.isInteger(rows) || rows < 2 || rows > 300) {
    throw new RequestError(400, '终端尺寸无效。');
  }
  return { cols, rows };
}

export function relayTerminal(ws, client, terminal, size, prefill, resolveTarget) {
  return pipeTerminal(ws, client, terminal, size, prefill, async read => {
    const result = resolveTarget ? await resolveTarget(read) : await read('terminal.get', { terminal });
    if (!owned(result) || result.state === 'finished' || archiveState(result)) throw new Error('会话不可连接。');
    return { address: result.address || terminal };
  });
}

// Each entry point must authorize its own target before streaming bytes.
function pipeTerminal(ws, client, terminal, size, prefill, authorize) {
  const REPLAY_QUIET_MS = 28;
  const REPLAY_MAX_MS = 180;
  const REPLAY_MAX_BYTES = 512 * 1024;
  let stream;
  let closed = false;
  let outstanding = 0;
  let inputRevision = 0;
  let hydrating = true;
  let replayChunks = [];
  let replayBytes = 0;
  let pendingReplayCredit = 0;
  let replayQuietTimer = null;
  let replayMaxTimer = null;
  function clearReplayTimers() {
    if (replayQuietTimer) { clearTimeout(replayQuietTimer); replayQuietTimer = null; }
    if (replayMaxTimer) { clearTimeout(replayMaxTimer); replayMaxTimer = null; }
  }
  function creditReplay(bytes) {
    if (!bytes) return;
    if (stream && typeof stream.credit === 'function') {
      stream.credit(bytes);
    } else {
      pendingReplayCredit += bytes;
    }
  }
  function flushReplay() {
    if (!hydrating) return;
    hydrating = false;
    clearReplayTimers();
    const chunks = replayChunks;
    const total = replayBytes;
    replayChunks = [];
    replayBytes = 0;
    if (closed || ws.readyState !== WebSocket.OPEN) return;
    if (total > 0) {
      const merged = chunks.length === 1 ? chunks[0] : Buffer.concat(chunks, total);
      ws.send(merged, { binary: true });
    }
    event('status', { status: 'hydrated' });
  }
  function cleanup() {
    if (closed) return;
    closed = true;
    hydrating = false;
    clearReplayTimers();
    replayChunks = [];
    replayBytes = 0;
    pendingReplayCredit = 0;
    try { stream?.close(); } catch { /* Disconnecting also detaches the stream. */ }
    client.close();
  }
  function event(type, fields) {
    if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type, ...fields }));
  }
  function fail(error) {
    if (closed) return;
    event('error', { error: errorMessage(error) });
    cleanup();
    ws.close(1011, 'Terminal connection failed');
  }
  ws.on('close', cleanup);
  ws.on('error', cleanup);
  ws.on('message', (payload, binary) => {
    if (!stream || closed || ws.readyState !== WebSocket.OPEN) return;
    try {
      if (binary) {
        if (hydrating) flushReplay();
        inputRevision++;
        stream.send(payload);
        return;
      }
      const message = JSON.parse(payload.toString('utf8'));
      if (message.type === 'credit' && Number.isInteger(message.bytes) && message.bytes > 0 && message.bytes <= outstanding) {
        outstanding -= message.bytes;
        stream.credit(message.bytes);
      } else if (message.type === 'resize') {
        const { cols, rows } = grid(message.cols, message.rows);
        stream.resize(cols, rows);
      } else if (message.type === 'focus') {
        stream.focus();
      } else if (prefill && message.type === 'route-prefill' && typeof message.routeId === 'string' &&
          /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(message.routeId)) {
        const attached = stream;
        const revision = inputRevision;
        const deadline = Date.now() + 4200;
        const ready = () => !closed && stream === attached && ws.readyState === WebSocket.OPEN &&
          inputRevision === revision && Date.now() < deadline;
        const write = bytes => {
          if (!ready()) return false;
          attached.send(bytes);
          return true;
        };
        const routeId = message.routeId;
        void prefill({ routeId, sessionId: terminal }, ready, write)
          .then(result => event('route-prefill', { routeId, ...result }))
          .catch(() => event('route-prefill', { routeId, status: 'draft', message: '归线已过期或目标会话已变化。原文已保留。' }));
      }
    } catch (error) {
      fail(error);
    }
  });
  void (async () => {
    await client.connect();
    const { address, verify } = await authorize(client.request.bind(client));
    const attachment = await client.attach(address, {
      ...size, verify,
      onData(data) {
        if (closed || ws.readyState !== WebSocket.OPEN) return;
        const chunk = Buffer.isBuffer(data) ? data : Buffer.from(data);
        if (hydrating) {
          replayChunks.push(chunk);
          replayBytes += chunk.length;
          // Credit herdr-core locally during the initial history replay burst
          // so the entire scrollback drains in milliseconds instead of waiting
          // for 10+ client round-trips over mobile/VPN links.
          creditReplay(chunk.length);
          if (replayBytes >= REPLAY_MAX_BYTES) {
            flushReplay();
            return;
          }
          if (replayQuietTimer) clearTimeout(replayQuietTimer);
          replayQuietTimer = setTimeout(flushReplay, REPLAY_QUIET_MS);
          return;
        }
        outstanding += chunk.length;
        ws.send(chunk, { binary: true });
      },
      onClose(details) {
        if (closed) return;
        if (hydrating) flushReplay();
        if (details?.reason === 'disconnected') {
          fail(new Error('终端连接已中断。可以重新连接。'));
          return;
        }
        event('status', { status: 'closed' });
        cleanup();
        ws.close(1000, 'Terminal stream closed');
      },
    });
    if (closed) {
      attachment.close();
      return;
    }
    stream = attachment;
    if (pendingReplayCredit > 0) {
      const bytes = pendingReplayCredit;
      pendingReplayCredit = 0;
      if (typeof stream.credit === 'function') stream.credit(bytes);
    }
    event('status', { status: 'attached', replayCoalesced: true });
    if (hydrating) {
      if (!replayMaxTimer) replayMaxTimer = setTimeout(flushReplay, REPLAY_MAX_MS);
      if (!replayQuietTimer) replayQuietTimer = setTimeout(flushReplay, REPLAY_QUIET_MS);
    }
  })().catch(fail);
}

export async function prefillNativeClaude(id, text, request, ready, write, nativeSubmitting, isArchiving = () => false) {
  const draft = message => ({ status: 'draft', message });
  const unknown = { status: 'unknown', message: '尚未确认填入，请先查看终端。原文已保留。' };
  if (!ready() || nativeSubmitting.has(id)) return draft('终端正在处理其他输入。原文已保留。');
  nativeSubmitting.add(id);
  let writing = false;
  try {
    const target = { terminal: id };
    const get = () => request('terminal.get', target, 1000);
    const read = timeout => request('terminal.read', { ...target, lines: 0 }, timeout);
    const valid = terminal => owned(terminal) && !archiveState(terminal) && !isArchiving(id) && canPrefillClaude(terminal, text);
    let terminal = await get();
    let confirmed;
    for (let attempt = 0; attempt < 3 && ready(); attempt++) {
      if (!valid(terminal)) return draft('终端状态已变化。原文已保留。');
      const screen = await read(1000);
      const now = await get();
      if (!valid(now) || now.pid !== terminal.pid || now.foreground.pid !== terminal.foreground.pid ||
          now.turn !== terminal.turn || now.status_ms !== terminal.status_ms || now.cwd !== terminal.cwd || !ready()) {
        return draft('终端状态已变化。原文已保留。');
      }
      // Showing the routed-draft controls can resize the terminal before the browser has finished laying them out.
      if (now.cols !== terminal.cols || now.rows !== terminal.rows) {
        terminal = now;
        continue;
      }
      if (readClaudePrefillPrompt(terminal, screen) !== '') {
        return draft('终端已有草稿或输入框暂不可确认。原文已保留。');
      }
      if (readClaudePrefillPrompt(now, await read(1000)) !== '') {
        return draft('终端输入已变化。原文已保留。');
      }
      confirmed = now;
      break;
    }
    if (!confirmed || !ready() || isArchiving(id)) return draft('终端连接或状态已变化。原文已保留。');
    const bytes = Buffer.from('\x1b[200~' + text + '\x1b[201~', 'utf8');
    writing = true;
    if (!write(bytes)) return draft('终端连接已变化。原文已保留。');

    const deadline = Date.now() + 900;
    while (ready() && Date.now() < deadline) {
      const prompt = readClaudePrefillPrompt(confirmed, await read(350));
      if (prompt === text && ready()) return { status: 'filled' };
      await delay(40);
    }
    return unknown;
  } catch {
    return writing ? unknown : draft('暂时无法确认终端输入框。原文已保留。');
  } finally {
    nativeSubmitting.delete(id);
  }
}

export async function deliverNative(terminal, text, query, nativeSubmitting, options = {}) {
  const { files, newClient, created = false } = options;
  const id = terminal.address;
  const harness = terminal.labels?.['supera.harness'];
  const state = terminal.status?.state;
  if (state === 'blocked' && owned(terminal) && agyForeground(terminal) &&
      (files ? agyImageCaptionAllowed(text) : agyMessage(text))) {
    const screen = await query('terminal.read', { terminal: id, lines: 0 }, 1000).catch(() => null);
    if (agyTrustChoice(screen)) return agyTrustDraft();
  }
  const available = t => owned(t) && !archiveState(t) && (!options.available || options.available(t));
  // A working Claude can accept keystrokes even when core's terminal.send
  // times out waiting for quiet. Choose the transport before writing.
  const claudeText = harness === 'claude' && newClient && (created || state === 'done' || state === 'working');
  // Core cannot guard terminal.send on 'done'. Verify the framed paste and
  // wait for a new turn on that path, and for multiline text in either state.
  const agyWorking = harness === 'antigravity' && !created && state === 'working';
  const agyText = !files && (agyWorking || (harness === 'antigravity' && newClient && agyReadyState(state) &&
    (state === 'done' || (typeof text === 'string' && text.includes('\n')))));
  const nativeText = !files && newClient && ['pi', 'trae'].includes(harness);
  if (!files && !claudeText && !agyText && !nativeText) return deliverText(terminal, text, query, nativeSubmitting, available);
  if (!owned(terminal)) return { delivery: 'draft', message: '目标终端状态已变化。原文已保留。' };
  const plan = files ? imagePlan(harness, files, text) : { steps: [{ paste: text, echo: text, textOnly: !!nativeText }] };
  if (!plan) return { delivery: 'draft', message: '图片已保留，请在原生终端粘贴。' };
  const draft = message => ({ delivery: 'draft', ...(files && { nativeInput: plan.nativeInput }), message });
  if (agyText) {
    if (!agyMessage(text)) return draft('请在终端中发送命令或特殊字符。');
  } else if (files && harness === 'antigravity') {
    if (!agyImageCaptionAllowed(text)) return draft('请在终端中发送命令或特殊字符。');
  } else if ((files || nativeText) ? !imageCaptionAllowed(text) || (!files && !text.trim()) : !claudeMessage(text)) {
    return draft('请在终端中发送多行消息或命令。');
  }
  if (state === 'blocked') return draft('目标终端在等待确认。原文已保留。');
  if (nativeSubmitting.has(id)) return draft('目标终端已有消息正在提交。原文已保留。');
  if (agyWorking && (!agyForeground(terminal) || !available(terminal))) {
    return draft('目标终端状态已变化。原文已保留。');
  }
  // Only an attached stream can verify the busy editor between pastes.
  if (agyWorking && !newClient) return agyIdleDraft();
  let result;
  if (!newClient && files && harness === 'claude' && state === 'working' && !created) {
    // A request-only caller cannot attach. Never use this as a retry.
    result = await deliverText(terminal, plan.nativeInput, query, nativeSubmitting, available);
  } else {
    nativeSubmitting.add(id);
    try {
      result = await submitNativeInput(terminal, plan, {
        newClient, available, created, claudeHook: options.claudeHook, agyHistory: options.agyHistory,
        agyInputReceipt: options.agyInputReceipt, matchUploads: options.matchUploads,
      });
    } finally {
      nativeSubmitting.delete(id);
    }
  }
  return files && result.delivery === 'draft' ? { ...result, nativeInput: plan.nativeInput } : result;
}

async function deliverText(terminal, text, query, nativeSubmitting, available = () => true) {
  const id = terminal.address;
  const draft = (message = '原文待在终端提交。') => ({ delivery: 'draft', message });
  const blocked = draft('目标终端在等待确认。原文已保留。');
  const changed = draft('目标终端状态已变化。原文已保留。');
  const state = terminal.status?.state;
  if (state === 'blocked') return blocked;
  // Core can guard submission in idle and working. A done Claude prompt can be filled through its attached stream.
  if (owned(terminal) && canPrefillClaude(terminal, text)) {
    return { ...draft('Claude 已完成上一轮，可以填入原文后按回车发送。'), autoFill: true };
  }
  const agy = terminal.labels?.['supera.harness'] === 'antigravity';
  if (agy && !agyMessage(text)) return draft('请在终端中发送命令或特殊字符。');
  const canSubmit = t => agy ? canSubmitAgy(t, text) : canSubmitClaude(t, text);
  if (!owned(terminal) || !canSubmit(terminal)) return draft();
  const sameTarget = current => owned(current) && !archiveState(current) && canSubmit(current) &&
    current.address === id && current.status.state === state && current.cwd === terminal.cwd &&
    current.created_ms === terminal.created_ms && current.pid === terminal.pid &&
    current.foreground.pid === terminal.foreground.pid && current.turn === terminal.turn &&
    current.status_ms === terminal.status_ms && available(current);
  const verify = current => sameTarget(current) && current.cols === terminal.cols && current.rows === terminal.rows;
  if (nativeSubmitting.has(id)) return draft('目标终端已有消息正在提交。原文已保留。');
  nativeSubmitting.add(id);
  try {
    try {
      const read = () => query('terminal.read', { terminal: id, lines: 0 }, 2000);
      let screen = await read();
      // A thumbnail or progress indicator can resize an already open terminal.
      // Retry an incomplete or resized repaint before writing any bytes.
      for (let attempt = 0; agy && agyRedrawing(screen, terminal) && attempt < 8; attempt++) {
        await delay(100);
        const resized = await query('terminal.get', { terminal: id }, 1000);
        if (!sameTarget(resized)) return changed;
        terminal = resized;
        screen = await read();
      }
      if (agy && agyTrustChoice(screen)) return agyTrustDraft();
      if (agy ? !matchesAgyPrompt(terminal, screen) : !hasEmptyClaudePrompt(terminal, screen)) {
        return draft(agy ? '未确认 Antigravity 输入框为空。原文已保留。' : '未确认 Claude 输入框为空。原文已保留。');
      }
      const current = await query('terminal.get', { terminal: id }, 2000);
      if (owned(current) && current.status?.state === 'blocked') return blocked;
      if (!verify(current)) return changed;
    } catch {
      return draft('暂时无法检查目标终端。原文已保留。');
    }
    let receipt;
    try {
      // Core rechecks the exact state and serializes input with human keystrokes. Keep
      // this request bounded in case core is waiting for a human draft.
      receipt = await query('terminal.send', { terminal: id, text, if: state, force: false, wait: false }, 9000);
    } catch (error) {
      if (error.kind === 'blocked') return blocked;
      if (['status_mismatch', 'cancelled', 'finished', 'unavailable', 'not_found'].includes(error.kind)) return changed;
      throw new RequestError(502, agy ? 'Antigravity 未确认投递结果。请先查看目标终端，原文已保留。'
        : 'Claude 未确认投递结果。请先查看目标终端，原文已保留。');
    }
    if (state === 'working') {
      if (receipt?.status !== state) throw new RequestError(502, 'Claude 未确认投递结果。请先查看目标终端，原文已保留。');
      // The old turn can still be running when the new text reaches the terminal.
      return { delivery: 'sent', queued: true, message: '等待 Claude 处理。' };
    }
    if (receipt?.started !== true) {
      if (agy) throw new RequestError(502, 'Antigravity 未确认投递结果。请先查看目标终端，原文已保留。');
      throw new RequestError(502, '已提交到 Claude 终端，但尚未确认开始处理。请先查看目标终端。');
    }
    return { delivery: 'sent' };
  } finally {
    nativeSubmitting.delete(id);
  }
}

export async function createSuperA({
  port = 4317,
  desktopProof,
  desktopWindow,
  defaultCwd = process.cwd(),
  home = process.env.SUPERA_HOME || join(process.env.XDG_STATE_HOME || join(homedir(), '.local', 'state'), 'supera'),
} = {}) {
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error('SUPERA_PORT 必须是有效的本地端口。');
  const path = process.env.PATH || '';
  const hc = await findExecutable(process.env.SUPERA_HC || 'hc', path);
  if (!hc) throw new Error('找不到 herdr-core 的 hc。请安装 hc 或设置 SUPERA_HC。');
  const localCwd = await realpath(defaultCwd);
  const { env, notes } = await coreSetup(home);
  // Start a separate empty assistant session only for a newly accepted scheduled job.
  const training = trainingControl(home, body => launch(body, { separateCategory: true }));
  const passwords = accessPassword(home);
  let passwordGrant = new AbortController();
  const writeCategory = (id, labels) => query('terminal.label', { terminal: id, labels }, 2000);
  async function categoryAction(terminal, body, read, review) {
    if (body?.action !== 'apply') return review(terminal);
    if (renamingCategory) throw new RequestError(409, '分类正在更新，请稍后重试。');
    renamingCategory = true;
    try {
      return await review(await read());
    } finally { renamingCategory = false; }
  }
  const extensions = await workspaceExtensions(home, {
    async 'category-review'(terminal, body, signal, read) {
      const { reviewCategory } = await import('./src/sessions/category-review.mjs');
      return categoryAction(terminal, body, read, current => reviewCategory(current, body, signal, {
        routes, read, defaultTitle, categoryRevision, write: writeCategory,
      }));
    },
    async subtasks(terminal, body, signal) {
      const { readSubtask } = await import('./src/native/native-subtasks.mjs');
      return withCore(request => readSubtask(request, terminal, body, signal));
    },
    async permissions(terminal, body, signal, read) {
      if (terminal.labels['supera.harness'] === 'claude') {
        const { claudePermissions } = await import('./src/native/claude-permissions.mjs');
        return withCore(request => claudePermissions(terminal, body, {
          read, request, signal, submitting: nativeSubmitting,
        }));
      }
      const socket = codexControl(terminal, body);
      return chat.sessionPermissions(socket, body, {
        signal: AbortSignal.any([signal, AbortSignal.timeout(7000)]),
        verify: async () => codexControl(await read(), body) === socket,
      });
    },
    async approvals(terminal, body, signal, read) {
      const { commandApproval } = await import('./src/native/command-approval.mjs');
      const socket = codexControl(terminal, body);
      return commandApproval(socket, body, {
        signal, verify: async () => codexControl(await read(), body) === socket,
      });
    },
    'codex-auto-review': null,
  }, {
    async 'session-message'(terminal, body, signal, read) {
      const { sessionMessage } = await import('./src/sessions/session-message.mjs');
      return sessionMessage(terminal, body, signal, {
        read, get: ownedSession, view: sessionView, unavailable: id => archiving.has(id) || handoff.busy(id),
        adapters, query, submitting: nativeSubmitting, deliverNative,
      });
    },
    async related(terminal, body, signal, read) {
      const { reviewRelated } = await import('./src/sessions/related.mjs');
      return categoryAction(terminal, body, read, current => reviewRelated(current, body, signal, {
        list: ownedTerminals, read: ownedSession, write: writeCategory, categoryRevision,
        unavailable: id => archiving.has(id) || handoff.busy(id),
      }));
    },
  });

  const extensionSettings = () => ({ ...extensions.preferences(), 'relay-notes': notes.enabled });
  let httpRevision = 0;
  async function checkHttpMode(directory) {
    const { checkCodexHttp } = await import('./src/native/codex-http.mjs');
    await checkCodexHttp(codexChat && harnesses.find(item => item.id === 'codex').executable, directory);
  }

  function codexControl(terminal, body) {
    const socket = terminal.labels['supera.harness'] === 'codex' && chatSocket(env.XDG_RUNTIME_DIR, terminal.labels);
    if (!socket || (terminal.link?.info.stamp || '') !== (body.revision ?? '')) {
      throw new RequestError(409, '会话已变化，请重新查看。');
    }
    return socket;
  }
  const harnessEnv = {
    XDG_CONFIG_HOME: process.env.XDG_CONFIG_HOME || join(homedir(), '.config'),
    XDG_STATE_HOME: process.env.XDG_STATE_HOME || join(homedir(), '.local', 'state'),
  };
  if (process.env.XDG_RUNTIME_DIR) harnessEnv.XDG_RUNTIME_DIR = process.env.XDG_RUNTIME_DIR;
  if (process.env.CODEX_HOME) harnessEnv.CODEX_HOME = process.env.CODEX_HOME;
  if (process.env.CLAUDE_CONFIG_DIR) harnessEnv.CLAUDE_CONFIG_DIR = process.env.CLAUDE_CONFIG_DIR;
  for (const key of ['PI_CODING_AGENT_DIR', 'PI_CODING_AGENT_SESSION_DIR', 'TRAE_HOME']) {
    if (process.env[key]) harnessEnv[key] = process.env[key];
  }
  // herdr-core launches from the daemon environment. Forward network
  // settings explicitly for new harnesses, never the router's credentials.
  for (const key of ['HTTP_PROXY', 'HTTPS_PROXY', 'ALL_PROXY', 'NO_PROXY']) {
    for (const name of [key, key.toLowerCase()]) {
      if (process.env[name]) harnessEnv[name] = process.env[name];
    }
  }
  const harnesses = await Promise.all([
    ['codex', 'Codex', process.env.SUPERA_CODEX || 'codex'],
    ['claude', 'Claude Code', 'claude'],
    ['pi', 'Pi', 'pi'],
    ['trae', 'TRAE CLI', process.env.SUPERA_TRAE || 'traecli'],
    ['antigravity', 'Antigravity CLI', await agyAdapter(process.env.HOME || homedir(), process.env.SUPERA_AGY)],
    ['shell', 'Shell', process.env.SHELL || '/bin/sh'],
  ].map(async ([id, label, name]) => ({ id, label, executable: await findExecutable(name, path) })));
  const chat = createChat();
  const claudeApprovals = createClaudeApprovalBridge(env.XDG_RUNTIME_DIR);
  await claudeApprovals.start().catch(() => {});
  const readTerminalHistory = createTerminalHistory({
    cachedModels: async () => (await agyModels({ cachedOnly: true })).models,
    readScreen: t => query('terminal.read', { terminal: t.address, lines: 0 }, 1000),
  });
  const agyInputReceipt = createAgyInputReceipt();
  const agy = harnesses.find(item => item.id === 'antigravity').executable;
  const agyModels = agyCatalog(agy, home, { cacheFile: join(home, 'state', 'antigravity-models.json') });
  const codex = harnesses.find(item => item.id === 'codex').executable;
  const discoverCodex = codexDiscovery(codex, home);
  const readSubscription = subscriptionReader({
    cwd: home,
    agy,
    codex,
    claude: harnesses.find(item => item.id === 'claude').executable,
  });
  // Resolve executables and endpoints on the server. The browser can only
  // select a named profile, never supply a shell command, key or URL.
  const installedDsh = await findExecutable(process.env.SUPERA_DSH || 'dsh', path) ||
    (!process.env.SUPERA_DSH && process.platform === 'darwin' &&
      await findExecutable('/Applications/DeepSeek Harness.app/Contents/Resources/runtime/cli/bin/dsh', path));
  const profiles = { ...process.env, SUPERA_DSH: installedDsh || process.env.SUPERA_DSH };
  const routes = createRouteProfiles({ environment: profiles, findExecutable: name => findExecutable(name, path) });
  const { router, alternatives } = routes;
  const [codexChat] = await Promise.all([
    supportsCodexChat(codex),
    routes.refresh(),
  ]);
  const readProject = router.canGenerateTitle ? createProjectReader() : undefined;
  const nativeSubmitting = new Set();
  const archiving = new Set();
  const stageImages = createNativeImageFiles(env.XDG_RUNTIME_DIR);
  const chatImages = createChatImages(env);

  const newClient = () => new HerdrClient({ executable: hc, env, cwd: localCwd });
  const terminalReads = terminalListReader(newClient);
  async function withCore(run) {
    const client = newClient();
    try {
      await client.connect();
      return await run(client.request.bind(client));
    } finally {
      client.close();
    }
  }
  function query(method, params, timeoutMs) {
    if (method === 'terminal.list') return terminalReads.list(params, timeoutMs);
    if (method === 'terminal.get') return terminalReads.get(params, timeoutMs);
    return withCore(request => request(method, params, timeoutMs));
  }
  // A macOS bundle replacement can strand a prewarmed daemon without a
  // holder. Coordinate one repair per generation, never replay an uncertain
  // launch, and never restart a service carrying live terminals.
  let generation = 0;
  let repairing;
  async function repairEmptyCore() {
    const status = await query('server.status', {}, 1500);
    if (status.live !== 0 || status.holder != null ||
        !Array.isArray(status.holders) || status.holders.length !== 0) return false;
    await execute(hc, ['server', 'restart'], { cwd: localCwd, env, timeout: 8000 });
    generation++;
    return true;
  }
  const canCreateTemporary = () => extensions.preferences().temporary;
  // Preview only configuration that can be used to start a separate terminal.
  // A live Codex catalog is scoped to its workspace. Never return its thread settings.
  async function launchCatalog(harness, directory, browse = false, preview = false) {
    if (harness === 'claude') return claudeDirectory(directory, process.env, { launch: !browse });
    if (harness === 'pi') return { models: await readPiChoices() };
    if (harness !== 'codex') return { models: [] };
    const terminals = browse ? await ownedTerminals().catch(() => []) : await ownedTerminals();
    const terminal = terminals.find(t => t.cwd === directory && !isTemporary(t) &&
      t.labels['supera.harness'] === 'codex' && availableModelSession(t) && chatSocket(env.XDG_RUNTIME_DIR, t.labels));
    if (terminal) {
      const socket = chatSocket(env.XDG_RUNTIME_DIR, terminal.labels);
      const data = await chat.listModels(socket, { signal: AbortSignal.timeout(5500), includeAccount: true }).catch(() => null);
      if (data?.models?.length) {
        const { models, provider, magpie, subscription } = data;
        const live = { models, provider, magpie, subscription };
        if (browse) return discoverCodex(directory, live, preview);
        // A running app-server can have per-launch -c overrides. Obtain defaults
        // independently and keep the live provider's model allowlist intact.
        const defaults = await discoverCodex(directory, null, preview);
        if (defaults.refreshing) return { ...live, refreshing: true };
        if (defaults.provider !== provider) return live;
        const choices = new Map(defaults.models.map(m => [m.id, m.defaultEffort]));
        return { ...live, defaultModel: defaults.defaultModel, defaultFast: defaults.defaultFast,
          models: models.map(m => m.efforts.includes(choices.get(m.id)) ? { ...m, defaultEffort: choices.get(m.id) } : m) };
      }
    }
    return discoverCodex(directory, null, preview);
  }

  async function launch({ harness, title, cwd, category, temporary = false, reference, antigravityModel, initialModel, initialEffort, initialFast },
    { automaticTitle = false, separateCategory = false, parent, verifyDirectory = false, startupToken, useStartup, resume } = {}) {
    checkTemporaryCreation(temporary, canCreateTemporary, !parent);
    checkTemporaryReference(temporary, reference);
    const choice = harnesses.find(item => item.id === harness);
    if (!choice?.executable) throw new RequestError(400, '找不到所选工具，请检查安装或选择其他工具。');
    let agyChoice;
    if (antigravityModel !== undefined) {
      agyChoice = harness === 'antigravity' && (await agyModels()).models.find(option => option.id === antigravityModel);
      const expected = resume?.source.labels[gatewayKey];
      if (!agyChoice || (expected && agyChoice.gateway !== expected)) {
        throw new RequestError(400, 'Antigravity 模型或原渠道不可用，请重新选择。');
      }
    }
    const directory = await resolveWorkingDirectory(cwd ?? localCwd);
    if (initialModel !== undefined || initialEffort !== undefined || initialFast !== undefined) {
      const choice = validInitialModel(harness, initialModel, initialEffort, initialFast) &&
        (await launchCatalog(harness, directory)).models.find(model => model.id === initialModel);
      if (!choice || (initialEffort !== undefined && !choice.efforts?.includes(initialEffort)) ||
          (initialFast !== undefined && !choice.supportsFast)) {
        throw new RequestError(400, '这个工具的模型列表已变化，请重新选择。');
      }
    }
    if (verifyDirectory && directory !== cwd) throw new RequestError(409, '工作区已变化，请重新选择。');
    const suppliedName = title == null ? undefined : cleanSessionTitle(title);
    const name = suppliedName || (temporary ? TEMPORARY_TITLE : defaultSessionTitle(choice.label, directory));
    if (Array.from(name).length > 80) throw new RequestError(400, '会话名称最多 80 个字符。');
    const labels = {
      ...ownerLabels,
      'supera.title': name,
      'supera.harness': choice.id,
      'supera.titleSource': suppliedName ? (automaticTitle ? 'generated' : 'provided') : 'default',
    };
    if (parent) labels['supera.parent'] = parent;
    if (resume) Object.assign(labels, resumeLabels(resume.source, resume.nativeId));
    if (temporary) labels[TEMPORARY] = '1';
    else {
      if (separateCategory) labels['supera.categorySource'] = 'selected';
      const folder = categoryLabel(category);
      if (folder) labels['supera.category'] = folder;
    }
    // Only internal launch options can reserve or adopt a terminal. Neither
    // the agent arguments nor the reservation contain the user's message.
    startupAttempted = true;
    if (useStartup && !temporary && !parent && choice.id === 'codex' && directory === localCwd) {
      const adopted = await adoptStartup(labels);
      if (adopted) return adopted;
    }
    if (choice.id === 'codex' && codexChat) labels['supera.chat'] = startupToken || randomUUID().replaceAll('-', '').slice(0, 20);
    if (choice.id === 'claude' && process.env.SUPERA_CLAUDE_HOOKS !== '0') labels['supera.claude'] = randomUUID();
    const socket = chatSocket(env.XDG_RUNTIME_DIR, labels);
    const hook = hookFile(env.XDG_RUNTIME_DIR, labels);
    const argv = socket ? [process.execPath, join(root, 'src/native/codex-native.mjs'), choice.executable, socket]
      : [choice.executable, ...(hook ? hookArgs(hook) : historyArgs(labels, directory, process.env,
        resume && choice.id === 'pi' ? resume.nativeId : undefined))];
    // Interactive agy accepts display names even when it ignores the corresponding catalog ID.
    if (agyChoice) {
      argv.push(...launchArgs(agyChoice));
      labels[routeKey] = agyChoice.id;
      if (agyChoice.gateway) labels[gatewayKey] = agyChoice.gateway;
    }
    if (choice.id === 'codex' && extensions.preferences()['codex-http']) {
      await checkHttpMode(directory);
      if (extensions.preferences()['codex-http']) argv.push('--openai-http');
    }
    if (socket && extensions.preferences()['codex-auto-review']) argv.push('--auto-review');
    if (resume) {
      if (socket || hook) argv.push('--resume', resume.nativeId);
      else if (choice.id === 'antigravity') argv.push('--conversation', resume.nativeId);
      else if (choice.id !== 'pi') throw new RequestError(409, '当前工具不支持核对恢复的会话。');
    }
    if (initialEffort !== undefined) argv.push('-c', 'model_reasoning_effort=' + JSON.stringify(initialEffort));
    if (initialFast !== undefined) argv.push('-c', initialFast ? 'service_tier="priority"' : 'service_tier="default"');
    if (initialModel) argv.push('--model', initialModel);
    const params = {
      argv,
      cwd: directory,
      name: 'supera-' + randomUUID().slice(0, 12),
      labels,
      env: harnessEnv,
      no_parent: true,
      no_notify: true,
      size: { cols: 100, rows: 30 },
    };
    let requested = false;
    const attempt = () => withCore(request => {
      checkTemporaryCreation(temporary, canCreateTemporary);
      requested = true;
      return request('terminal.run', params);
    });
    if (repairing) await repairing;
    const startedAt = generation;
    const result = await attempt().catch(async error => {
      if (!error.staleCore) throw error;
      if (generation === startedAt) {
        repairing ??= repairEmptyCore().catch(() => false).finally(() => { repairing = null; });
        if (!await repairing) throw error;
      }
      requested = false;
      return attempt();
    }).catch(error => {
      // An explicit RPC rejection is different from losing a successful
      // launch's receipt. In neither case have we submitted the user's input.
      if (!requested && error.status === 403) throw error;
      if (!requested) throw new RequestError(503, '暂时无法连接终端服务，请稍后再试。');
      if (error.staleCore) {
        throw new RequestError(503, '终端服务已更新。请待其他任务结束后重连终端服务，再试一次。');
      }
      if (error.kind === 'unavailable') {
        throw new RequestError(503, `暂时无法为 ${choice.label} 启动终端，请稍后再试。`);
      }
      if (error.kind) {
        throw new RequestError(502, `无法启动 ${choice.label}，请检查工具安装和工作目录。`);
      }
      throw new RequestError(502, `未能确认 ${choice.label} 会话是否已创建，请先查看会话列表。`);
    });
    return parent || startupToken || resume ? result : sessionView(result);
  }

  const handoffAvailable = Boolean(codexChat && process.env.SUPERA_CLAUDE_HOOKS !== '0' &&
    harnesses.find(choice => choice.id === 'claude').executable);
  const adapters = nativeHandoff({ runtime: env.XDG_RUNTIME_DIR, chat, get: physicalSession, query, submitting: nativeSubmitting });
  const handoff = await createHandoff({
    ...adapters, home, list: listPhysical, archiving, archived: archiveState, available: () => handoffAvailable,
    launch: (root, harness, parent) => launch({ harness, cwd: root.cwd, title: sessionView(root).title }, { parent }),
  });
  async function ownedTerminals(request = query) {
    return handoff.project(await listPhysical(request));
  }
  async function ownedSession(id, request = query) {
    return handoff.resolve(await physicalSession(id, request), next => physicalSession(next, request));
  }
  async function listPhysical(request = query) {
    const result = await request('terminal.list', { all: true, labels: ownerLabels });
    return projectResumes(result.terminals.filter(owned));
  }

  async function physicalSession(id, request = query) {
    const terminal = await request('terminal.get', { terminal: id }, 1000).catch(error => {
      if (error.kind === 'not_found') return null;
      throw error;
    });
    if (!owned(terminal)) throw new RequestError(404, '找不到会话。');
    return terminal;
  }

  const recovery = createResume({
    list: async () => (await query('terminal.list', { all: true, labels: ownerLabels })).terminals.filter(owned),
    get: async id => {
      const terminal = await physicalSession(id);
      if (handoff.linkOf(terminal)) throw new RequestError(409, '会话已变化，请重新查看。');
      return terminal;
    },
    unavailable: id => archiving.has(id) || renamingCategory || handoff.busy(id),
    readScreen: terminal => query('terminal.read', { terminal, lines: 0 }, 1000),
    discard: terminal => query('terminal.kill', { terminal }),
    label: (terminal, labels) => query('terminal.label', { terminal, labels }),
    launch: (source, nativeId) => launch({ harness: source.labels['supera.harness'], cwd: source.cwd, antigravityModel: resumeModel(source) },
      { verifyDirectory: true, resume: { source, nativeId } }),
    async probe(terminal) {
      const hook = hookFile(env.XDG_RUNTIME_DIR, terminal.labels);
      if (hook) return (await readClaudeChat(terminal, hook, { inbox: true })).threadId;
      const socket = chatSocket(env.XDG_RUNTIME_DIR, terminal.labels);
      if (socket) return (await chat.read(socket, { inbox: true })).threadId;
      const harness = terminal.labels['supera.harness'];
      if (harness === 'pi') {
        if (!isPiProcess(terminal)) return null;
        const screen = await query('terminal.read', { terminal: terminal.address, lines: 0 }, 1000).catch(() => null);
        if (!matchesImagePrompt(terminal, screen)) {
          const cols = terminal.cols;
          const rows = screen?.how === 'screen' && screen.complete === true && typeof screen.text === 'string'
            ? screen.text.trimEnd().split('\n').map(row => row.trimEnd()) : null;
          const rule = Number.isInteger(cols) && cols >= 20 && cols <= 1000 ? '─'.repeat(cols) : '';
          if (!rows || !rule || rows.length < 5 || rows.at(-3) !== rule ||
              rows.lastIndexOf(rule, rows.length - 5) < 0 || !/^(?:~|\/|[A-Za-z]:\\)/.test(rows.at(-2) || '')) {
            return null;
          }
        }
      }
      if (harness === 'pi' || harness === 'antigravity') {
        return (await readTerminalHistory(terminal, () => physicalSession(terminal.address), { inbox: true })).threadId;
      }
      return null;
    },
  });

  // One optional reservation per server lifetime. The CLI belongs to the
  // user even if this page goes away. Discard only the reservation, never
  // terminate or archive the actual session.
  let startupAttempted = false;
  let startup;
  const adoptedSessions = new WeakMap();
  function eligibleStartup(slot, t) {
    return slot === startup && owned(t) && t.labels['supera.chat'] === slot.token &&
      t.labels['supera.harness'] === 'codex' && !t.link && !handoff.busy(t.address) &&
      t.cwd === localCwd && !isTemporary(t) && availableModelSession(t) &&
      !t.labels['supera.lastDelivered'] && !t.labels[MANUAL_TITLE] && !t.labels[MANUAL_CATEGORY] &&
      !t.turn && !['working', 'done', 'error'].includes(t.status?.state) &&
      slot.httpRevision === httpRevision && slot.autoReview === extensions.preferences()['codex-auto-review'] &&
      (!slot.terminal ||
        (t.address === slot.terminal.address && t.created_ms === slot.terminal.created_ms && t.pid === slot.terminal.pid));
  }
  function startupIdentity(terminals) {
    if (terminals.length) startupAttempted = true;
    if (!startup) return null;
    const terminal = terminals.find(t => t.labels?.['supera.chat'] === startup.token);
    if (!terminal) return null; // May be a list taken before terminal.run.
    if (!eligibleStartup(startup, terminal)) {
      startup = null;
      return null;
    }
    return { id: terminal.address, createdAt: terminal.created_ms };
  }
  async function prepareStartup() {
    if (!codexChat || startup?.claimed) return null;
    if (!startup) {
      if (startupAttempted) return null;
      startupAttempted = true;
      const slot = startup = { token: randomUUID().replaceAll('-', '').slice(0, 20), httpRevision,
        autoReview: extensions.preferences()['codex-auto-review'] };
      slot.pending = (async () => {
        if ((await ownedTerminals()).length) return null;
        slot.terminal = await launch({ harness: 'codex' }, { startupToken: slot.token });
        return slot.terminal;
      })().finally(() => {
        if (startup === slot && !slot.terminal) startup = null;
      });
    }
    const slot = startup;
    const existing = slot.terminal && await ownedTerminals();
    if (existing && existing.length !== 1) return null;
    const terminal = existing ? existing[0] : await slot.pending;
    if (!eligibleStartup(slot, terminal)) return null;
    return sessionView(terminal);
  }
  async function adoptStartup(labels) {
    const slot = startup;
    if (!slot || slot.claimed) return null;
    slot.claimed = true;
    try {
      const initial = await slot.pending;
      if (!initial) return null;
      const read = () => ownedSession(initial.address).catch(error => {
        if (error.status !== 404) throw error;
        return null;
      });
      const live = await read();
      if (!eligibleStartup(slot, live)) return null;
      const socket = chatSocket(env.XDG_RUNTIME_DIR, initial.labels);
      const state = live.status?.state === 'blocked' ? { blocked: true } : await chat.inspectStartup(socket, localCwd);
      if (!state || (slot.threadId && state.threadId && state.threadId !== slot.threadId) || !eligibleStartup(slot, await read())) return null;
      const terminal = await query('terminal.label', { terminal: initial.address, labels });
      if (!eligibleStartup(slot, terminal)) return null;
      const session = sessionView(terminal);
      adoptedSessions.set(session, { ...state, socket, cwd: localCwd, pid: terminal.pid });
      return session;
    } finally {
      if (startup === slot) startup = null;
    }
  }
  function releaseStartup(terminal) {
    if (startup && terminal.labels?.['supera.chat'] === startup.token) {
      if (startup.claimed) throw notSent(409, '目标终端已有消息正在提交。原文已保留。');
      startup = null;
    }
  }

  function availableModelSession(terminal) {
    return terminal.state === 'live' && !archiveState(terminal) && !archiving.has(terminal.address);
  }

  let nextAgyPreview = 0;
  async function sessionModel(id, includeControls, local) {
    return withCore(async request => {
      const terminal = await ownedSession(id, request);
      if (!availableModelSession(terminal)) return { model: null };
      let model = null;
      let source = 'current';
      switch (terminal.labels['supera.harness']) {
        case 'codex': {
          const socket = chatSocket(env.XDG_RUNTIME_DIR, terminal.labels);
          const current = await chat.readModel(socket, { signal: AbortSignal.timeout(2200), includeEffort: true, includeControls });
          return current ? { ...current, source } : { model: null };
        }
        case 'claude': {
          const foreground = terminal.foreground;
          if (isClaudeProcess(terminal)) {
            const screen = await request('terminal.read', { terminal: terminal.address, lines: 0 }, 1000).catch(() => null);
            const current = claudePickerReceipt(screen, terminal.cols);
            // Model polling must never populate the chat cache for a hookless terminal.
            model = current || (hookFile('', terminal.labels) &&
              await readClaudeModel(foreground.pid, terminal.cwd, { history: readClaudeHistory }));
            if (!current) source = 'recent';
            if (model) {
              const gatewayName = routes.displayName(model);
              const display = claudeModelDisplay(model, await readClaudeChoices()) ||
                (gatewayName ? { id: model, label: gatewayName } : null);
              return { model, source, ...(display && { display }) };
            }
            if (local) {
              // Launch is a display hint, never a receipt or a new picker selection.
              const initial = claudeLaunchModel(terminal);
              if (initial) {
                const display = claudeModelDisplay(initial, await readClaudeChoices());
                return { model: null, launchLabel: display?.label ?? initial };
              }
              return { model: null, configuredLabel: await claudeDefaultLabel(terminal.cwd, env) };
            }
          }
          break;
        }
        case 'pi': {
          const screen = await request('terminal.read', { terminal: id, lines: 0 }, 1000).catch(() => null);
          model = readPiModel(screen);
          break;
        }
        case 'antigravity': {
          if (!agyForeground(terminal)) break;
          const screen = await request('terminal.read', { terminal: terminal.address, lines: 0 }, 1000).catch(() => null);
          const current = readAgyModel(screen) || pickerRoute(screen);
          const quota = quotaNotice(screen);
          const authError = terminal.status?.state === 'error' && gatewayRejected(screen);
          const models = current ? (await agyModels({ cachedOnly: true })).models : [];
          const display = current && describeRoute(current, models);
          // Cold starts never wait for a catalog command in the session poll.
          if (current && !models.length && Date.now() >= nextAgyPreview) {
            nextAgyPreview = Date.now() + 60000;
            void agyModels().catch(() => {});
          }
          if (current || quota) return { ...(current ? { ...current, source } : { model: null }), display, quota, ...(authError && { authError }) };
          break;
        }
      }
      return model ? { model, source } : { model: null };
    });
  }

  async function codexModelTarget(id) {
    const terminal = await ownedSession(id);
    const socket = terminal.labels['supera.harness'] === 'codex' ? chatSocket(env.XDG_RUNTIME_DIR, terminal.labels) : null;
    if (!socket || !availableModelSession(terminal)) throw new RequestError(409, '当前会话未连接到 Codex 模型选择器。');
    return { socket, cwd: terminal.cwd };
  }

  async function nativeCatalog(terminal, harness, browse = false) {
    if (terminal.labels['supera.harness'] !== harness || !availableModelSession(terminal)) {
      throw new RequestError(409, '请等原生终端回到输入界面后再切换模型。');
    }
    const catalog = harness === 'pi' ? { models: await readPiChoices() }
      : harness === 'antigravity' ? await agyModels({ browse })
      : browse ? await claudeDirectory(terminal.cwd) : { models: await readClaudeChoices() };
    const { models } = catalog;
    const revision = createHash('sha256').update(JSON.stringify([
      terminal.address, terminal.created_ms, terminal.pid, terminal.cwd, terminal.link?.info.stamp, models,
      harness === 'antigravity' ? [terminal.foreground?.cwd, terminal.labels['supera.nativeId']] : null,
    ])).digest('hex');
    return { ...catalog, revision };
  }

  async function openNativeModelPicker(id, choice = null) {
    if (nativeSubmitting.has(id)) throw new RequestError(409, '此终端有消息正在提交。');
    nativeSubmitting.add(id);
    let physicalLock;
    try {
      return await withCore(async request => {
        const terminal = await ownedSession(id, request);
        if (terminal.address !== id) {
          if (nativeSubmitting.has(terminal.address)) throw new RequestError(409, '此终端有消息正在提交。');
          physicalLock = terminal.address;
          nativeSubmitting.add(physicalLock);
        }
        const shortcut = nativeModelShortcut(terminal);
        if (!availableModelSession(terminal) || !shortcut) throw new RequestError(409, '请等原生终端回到输入界面后再切换模型。');
        let option, choices;
        if (choice) {
          const { models, revision } = await nativeCatalog(terminal, choice.harness);
          choices = models;
          option = models.find(item => item.id === choice.model);
          if (!option || revision !== choice.revision) throw new RequestError(409, '模型列表已变化，请重新打开。');
        }
        if (shortcut !== 'agy-model' && !await usesNativeModelShortcut(terminal.labels['supera.harness'])) {
          throw new RequestError(409, '无法确认当前快捷键，请在终端用 /model 打开模型选择器。');
        }
        const target = { terminal: terminal.address };
        const read = () => request('terminal.read', { ...target, lines: 0 }, 1000);
        if (shortcut === 'agy-model') {
          if (terminal.status?.state === 'error' && !matchesAgyPrompt(terminal, await read())) {
            throw new RequestError(409, '请先按 Esc 退出终端提示，并确认输入框为空。');
          }
          if (needsGateway(terminal, option, choices) || ((choice?.reload || choice?.prepareReload) && option?.gateway)) {
            const cwd = terminal.foreground.cwd || terminal.cwd;
            if (!choice.reload) return { needsReload: true, ...(choice.local && { cwd }) };
            if (!choice.local || id !== terminal.address || terminal.link || terminal.parent ||
                terminal.labels['supera.parent'] || isTemporary(terminal) || handoff.busy(id) ||
                (!agyReadyState(terminal.status?.state) && terminal.status?.state !== 'error') || choice.cwd !== cwd ||
                (await resolveWorkingDirectory(cwd)) !== cwd) {
              throw new RequestError(409, '请在本机空闲的独立会话里确认当前工作目录后重新加载。');
            }
            const nativeId = await findResumeId(terminal).catch(() => null);
            const liveId = await readTerminalHistory(terminal, () => physicalSession(id, request),
              { inbox: true }).then(snapshot => snapshot.threadId).catch(() => null);
            if (!nativeId || nativeId !== liveId || (await listPhysical(request)).some(t => t.address !== id &&
                t.state === 'live' && t.labels['supera.nativeId'] === nativeId)) {
              throw new RequestError(409, '无法独占恢复这条对话，已保留原会话。');
            }
            const original = await ownedSession(id, request);
            if (original.pid !== terminal.pid || original.created_ms !== terminal.created_ms ||
                !availableModelSession(original) || !agyForeground(original) ||
                (original.foreground.cwd || original.cwd) !== cwd || original.status.state !== terminal.status.state ||
                original.turn !== terminal.turn || original.labels['supera.nativeId'] !== terminal.labels['supera.nativeId'] ||
                !matchesAgyPrompt(original, await read())) {
              throw new RequestError(409, '终端有草稿或状态已变化，未退出会话。');
            }
            // Ask agy to close gracefully. Never force input or kill a process.
            await request('terminal.send', { ...target, text: '/exit', force: false, wait: false,
              ...(original.status.state === 'idle' && { if: 'idle' }) }, 9000).catch(error => {
              // The process may exit before the send receipt. Only a confirmed
              // finished terminal below can authorize recovery. Never resend.
              if (error.kind !== 'finished') throw error;
            });
            const deadline = Date.now() + 6000;
            while (Date.now() < deadline) {
              const now = await physicalSession(id, request);
              if (now.created_ms !== terminal.created_ms || now.cwd !== terminal.cwd) break;
              if (now.state === 'finished') {
                await request('terminal.label', { ...target, labels: {
                  'supera.nativeId': nativeId, [routeKey]: option.id, [gatewayKey]: option.gateway,
                  'supera.agyCwd': cwd, 'supera.agyReload': String(now.created_ms),
                } });
                const next = await recovery.resume(id, now.created_ms);
                const snapshot = await request('terminal.read', { terminal: next.address, lines: 0 }, 1000).catch(() => null);
                return { session: sessionView(next), confirmed: readAgyModel(snapshot)?.model === option.id };
              }
              if (now.pid !== original.pid || now.status?.state === 'working') break;
              await delay(150);
            }
            throw new RequestError(409, '未确认原进程退出，已停止切换。请检查终端。');
          }
          const outcome = await chooseAgyModel({
            terminal, option, read,
            send: params => request('terminal.send', { ...target, ...params }, 9000).catch(error => {
              if (error.kind === 'blocked') throw new RequestError(409, '终端已有草稿或正在等待确认，请先处理。');
              if (['status_mismatch', 'cancelled', 'finished', 'unavailable', 'not_found'].includes(error.kind)) {
                throw new RequestError(409, '终端状态已变化，请重试。');
              }
              throw error;
            }),
            keys: sequence => request('terminal.keys', { ...target, keys: sequence }, 3000),
          });
          if (outcome.status === 'switched') {
            const now = await ownedSession(id, request);
            if (now.pid !== terminal.pid || now.created_ms !== terminal.created_ms || now.address !== terminal.address) {
              throw new RequestError(409, '会话已变化，未保存模型。');
            }
            await request('terminal.label', { ...target, labels: { [routeKey]: option.id, [gatewayKey]: option.gateway || '' } });
            return { model: outcome.model, source: 'current' };
          }
          if (outcome.status === 'requested') return { requested: true };
          if (outcome.status === 'invalid') throw new RequestError(400, '模型 ID 无效，请重新打开模型列表。');
          if (outcome.status === 'unavailable') throw new RequestError(409, '请等 Antigravity 回到输入界面后再切换模型。');
          throw new RequestError(409, '未收到 Antigravity 的模型切换回执，请在终端确认。');
        }
        const screen = await read();
        if (!hasNativeModelPrompt(terminal.labels['supera.harness'], terminal.cols, screen) ||
            (shortcut === 'alt+p' && screen.text.trimEnd().split('\n').slice(-2).some(line => line.includes('esc to interrupt')))) {
          throw new RequestError(409, '原生输入界面暂不可识别。请回到输入界面后再试。');
        }
        async function keys(sequence) {
          const now = await ownedSession(id, request);
          if (!availableModelSession(now) || nativeModelShortcut(now) !== shortcut || now.pid !== terminal.pid ||
              now.address !== terminal.address || now.created_ms !== terminal.created_ms ||
              now.cwd !== terminal.cwd || now.turn !== terminal.turn || now.status_ms !== terminal.status_ms ||
              now.rows !== terminal.rows || now.cols !== terminal.cols) throw new RequestError(409, '终端状态已变化，请重试。');
          await request('terminal.keys', { ...target, keys: sequence }, 3000);
        }
        if (option && shortcut === 'alt+p') {
          const confirmed = await chooseClaudeModel({ option, cols: terminal.cols, read, keys });
          if (!confirmed) throw new RequestError(409, '未收到切换回执，请在终端确认。');
          return { model: option.id, source: 'current' };
        }
        await keys([shortcut]);
        if (option) return { requested: true, filtered: await filterPiPicker({ read, keys, option }) };
        return { requested: true };
      });
    } finally {
      if (physicalLock) nativeSubmitting.delete(physicalLock);
      nativeSubmitting.delete(id);
    }
  }

  let renamingCategory = false;
  let categoryRevision = 0;
  async function renameCategory(previous, value) {
    const name = categoryLabel(value);
    if (!name || ['默认工作区', '已归档', '已退出'].includes(name)) throw new RequestError(400, '请使用 1 到 24 个字的分类名，避免特殊符号和系统名称。');
    if (!categoryLabel(previous)) throw new RequestError(400, '请选择已有分类。');
    if (renamingCategory) throw new RequestError(409, '正在更新另一个分类，请稍后重试。');
    renamingCategory = true;
    try {
      return await withCore(async request => {
        const all = await ownedTerminals(request);
        const matches = all.filter(t => sessionView(t).category === previous);
        if (matches.some(t => recovery.busy(t.address))) throw new RequestError(409, '会话正在恢复，请稍后重试。');
        if (!matches.length) throw new RequestError(409, '分类已变化，请刷新列表后重试。');
        const key = text => text?.normalize('NFKC').toLowerCase();
        if (all.some(t => !matches.includes(t) && key(sessionView(t).category) === key(name))) {
          throw new RequestError(409, '已有同名分类，请换一个名字。');
        }
        const changed = [];
        try {
          for (const terminal of matches) {
            await request('terminal.label', { terminal: terminal.address, labels: { [MANUAL_CATEGORY]: name } });
            changed.push(terminal);
          }
        } catch {
          for (const t of changed) {
            await request('terminal.label', { terminal: t.address, labels: { [MANUAL_CATEGORY]: t.labels[MANUAL_CATEGORY] || '' } }).catch(() => {});
          }
          throw new RequestError(409, '分类未能完整更新，请检查列表后重试。');
        }
        categoryRevision++;
        return { category: name, ids: matches.map(t => t.address) };
      });
    } finally { renamingCategory = false; }
  }

  async function renameSession(id, value) {
    if (recovery.busy(id)) throw new RequestError(409, '会话正在恢复，请稍后重试。');
    const title = cleanSessionTitle(value);
    if (!title) throw new RequestError(400, '请输入会话名称。');
    return withCore(async request => {
      const target = { terminal: id };
      const labels = { [MANUAL_TITLE]: title };
      try {
        const terminal = await request('terminal.get', target);
        if (!owned(terminal) || terminal.labels['supera.parent']) throw new RequestError(404, '找不到会话。');
        await request('terminal.label', { ...target, labels });
        return sessionView({ ...terminal, labels: { ...terminal.labels, ...labels } });
      } catch (error) {
        if (error.kind === 'not_found') throw new RequestError(404, '找不到会话。');
        throw error;
      }
    });
  }

  async function setSessionArchive(id, archived) {
    if (typeof archived !== 'boolean') throw new RequestError(400, '请选择归档或恢复。');
    if (handoff.busy(id) || archiving.has(id) || recovery.busy(id)) throw new RequestError(409, '此会话正在更新归档状态。');
    archiving.add(id);
    try {
      return await withCore(async request => {
        const target = { terminal: id };
        let terminal = await request('terminal.get', target);
        if (!owned(terminal) || terminal.labels['supera.parent']) throw new RequestError(404, '找不到会话。');
        const current = archiveState(terminal);
        if (Boolean(current) === archived) return sessionView(terminal);
        const isCodex = !isTemporary(terminal) && !handoff.linkOf(terminal) && terminal.labels?.['supera.harness'] === 'codex';
        const socket = isCodex ? chatSocket(env.XDG_RUNTIME_DIR, terminal.labels) : null;
        let archiveHome = terminal.labels?.[archiveHomeLabel] || '';
        async function writeArchive(value, home = '') {
          terminal = await request('terminal.label', { ...target, labels: { [archiveLabel]: value, [archiveHomeLabel]: home } });
        }
        if (!archived) {
          if (current.threadId) {
            const restore = endpoint => chat.unarchive(endpoint, current.threadId);
            try {
              if (socket) await restore(socket);
              else throw Object.assign(new Error('无原生连接。'), { code: 'CODEX_SOCKET_UNAVAILABLE' });
            } catch (error) {
              if (error.code !== 'CODEX_SOCKET_UNAVAILABLE') throw error;
              const codex = harnesses.find(choice => choice.id === 'codex').executable;
              await restoreFromCodexHome(codex, archiveHome, env.XDG_RUNTIME_DIR, restore);
            }
          }
          await writeArchive('');
        } else if (!socket || terminal.state === 'finished') {
          await writeArchive('workspace');
        } else {
          let threadId;
          try {
            const synced = await chat.archive(socket, async (id, path) => {
              archiveHome = codexArchiveHome(path, id);
              if (!archiveHome) return false;
              threadId = id;
              // Save the exact identity first. The native request may succeed even if its reply is lost.
              await writeArchive('pending:' + id, archiveHome);
            });
            if (synced) await writeArchive('codex:' + threadId, archiveHome);
            else await writeArchive('workspace');
          } catch (error) {
            if (!threadId) throw error;
            throw new RequestError(502, 'Codex 原生归档尚未确认。请在「已归档」中核对或恢复。');
          }
        }
        return sessionView(terminal);
      });
    } catch (error) {
      if (error.kind === 'not_found') throw new RequestError(404, '找不到会话。');
      throw error;
    } finally {
      archiving.delete(id);
    }
  }

  const routing = createRouteControl({
    explicitTargetsOnly: true,
    canCreateTemporary,
    canReference: () => extensions.preferences()['shared-context'],
    async readReference(source) {
      const current = async () => {
        const terminal = await ownedSession(source.id);
        if (!owned(terminal) || terminal.state === 'finished' || terminal.link || handoff.busy(source.id) ||
            isTemporary(terminal) || !sameDestination(terminal, source) || archiveState(terminal) || archiving.has(source.id)) return;
        return terminal;
      };
      const terminal = await current();
      if (!terminal) return;
      const options = { inbox: true, detail: true };
      const hook = hookFile(env.XDG_RUNTIME_DIR, terminal.labels);
      const snapshot = hook
        ? await readClaudeChat(terminal, hook, options)
        : await chat.read(chatSocket(env.XDG_RUNTIME_DIR, terminal.labels), options);
      // Recheck the source after reading, before delivery checks the receiver.
      if (await current()) return snapshot;
    },
    router, alternatives, primaryProvider: routes.current().provider,
    harnesses,
    readProject: readProject && (cwd => readProject(cwd || localCwd)),
    async inventory({ currentSessionId, currentOnly } = {}) {
      const inventory = await ownedTerminals();
      const reserved = startupIdentity(inventory);
      const terminals = inventory.filter(terminal => {
        if (reserved?.id === terminal.address && !(currentOnly && currentSessionId === terminal.address)) return false;
        if (!archiveState(terminal) && !archiving.has(terminal.address)) return true;
        // Even a stale tab with only the last ID must not fall back to a
        // regular route while a temporary conversation is being archived.
        if (terminal.address === currentSessionId && isTemporary(terminal)) {
          throw new RequestError(409, '目标会话已归档或正在归档，请重新归线。');
        }
        return false;
      });
      const sessions = terminals.map(terminal => {
        const session = sessionView(terminal);
        if (session.temporary) return session;
        const titles = terminal.link ? [] : [terminal.status?.title, terminal.title].filter(title =>
          typeof title === 'string' && title && title !== session.title);
        const summary = [...new Set(titles.map(title => title.trim().slice(0, 120))),
          terminal.labels?.['supera.lastDelivered']].filter(Boolean).join(' · ');
        return { ...session, summary };
      });
      return { sessions };
    },
    launch,
    async deliver(session, text, images = [], { created = false, reference, startupThreadId } = {}) {
      let terminal = await ownedSession(session.id).catch(error => {
        if (error instanceof RequestError) throw notSent(error.status, error.message);
        throw notSent(503, '暂时无法读取目标会话，请稍后再试。');
      });
      if (created && !images.length && session.harness === 'antigravity' && agyMessage(text)) {
        // Core reports idle before the foreground process and the input frame are ready.
        // Stop on the first rendered prompt, even if it contains an unsent draft.
        const deadline = Date.now() + 6000;
        const pid = terminal.pid;
        while (terminal.state === 'live' && (!terminal.status?.state || terminal.status.state === 'idle') &&
            !terminal.turn && Date.now() < deadline) {
          if (terminal.status?.app && terminal.status.app !== 'antigravity') break;
          if (agyForeground(terminal)) {
            const screen = await query('terminal.read', { terminal: session.id, lines: 0 }, 1000).catch(() => null);
            if (!screen || readAgyModel(screen) || agyTrustChoice(screen)) break;
          }
          await delay(250);
          terminal = await ownedSession(session.id).catch(() => null);
          if (!terminal || terminal.pid !== pid || terminal.turn || !sameDestination(terminal, session) ||
              archiveState(terminal) || archiving.has(session.id)) {
            return { delivery: 'draft', message: '目标终端状态已变化。原文已保留。' };
          }
        }
        session.state = terminal.status?.state || terminal.state;
        session.updatedAt = terminal.status_ms ?? terminal.created_ms;
      }
      if (handoff.busy(session.id) || !sameDestination(terminal, session)) throw notSent(409, '会话或工作目录已变化，请检查后重新发送。');
      if (!owned(terminal) || terminal.state === 'finished') throw notSent(409, '目标会话已经结束，请重新归线。');
      if (archiveState(terminal) || archiving.has(session.id)) throw notSent(409, '目标会话已归档或正在归档，请重新归线。');
      const socket = session.harness === 'codex' && session.chat ? chatSocket(env.XDG_RUNTIME_DIR, terminal.labels) : null;
      if (reference && (!socket || !extensions.preferences()['shared-context'])) {
        throw notSent(409, '引用已失效，原文未发送。');
      }
      const adopted = adoptedSessions.get(session);
      if (startupThreadId && (!adopted || !socket || !availableModelSession(terminal) ||
          (adopted.threadId && startupThreadId !== adopted.threadId))) {
        throw notSent(409, '会话已变化，请重新选择。草稿已保留。');
      }
      if (adopted && (socket !== adopted.socket || terminal.pid !== adopted.pid || terminal.turn ||
          ['working', 'done', 'error'].includes(terminal.status?.state))) {
        throw notSent(409, '会话已变化，请重新选择。草稿已保留。');
      }
      if (!socket) {
        const native = {
          newClient, created,
          agyHistory: readTerminalHistory,
          agyInputReceipt,
          claudeHook: hookFile(env.XDG_RUNTIME_DIR, terminal.labels),
          // Raw core snapshots omit the projected handoff revision. Check
          // the pinned mapping and physical member before using that revision.
          available: current => !archiving.has(session.id) && !handoff.busy(session.id) &&
            (!terminal.link || handoff.isActive(terminal.link, current)) &&
            sameDestination(terminal.link ? { ...current, link: terminal.link } : current, session),
        };
        if (!images.length) return deliverNative(terminal, text, query, nativeSubmitting, native);
        if (session.harness === 'codex' || session.harness === 'shell') {
          return { delivery: 'draft', message: '图片已保留，请在原生终端粘贴。' };
        }
        let files;
        try {
          files = await stageImages(images);
          if (session.harness === 'claude' || session.harness === 'pi') {
            chatImages.remember(terminal, imagePlan(session.harness, files, text).nativeInput, files, images);
          }
        } catch (error) {
          if (created) return { delivery: 'draft', message: '会话已新建。暂时无法准备图片，图片和原文已保留。' };
          if (error instanceof RequestError) throw notSent(error.status, error.message);
          throw notSent(502, '暂时无法准备图片，原文和图片已保留。');
        }
        return deliverNative(terminal, text, query, nativeSubmitting, {
          ...native, files, matchUploads: (thread, message) => chatImages.matchesUploads(thread, message, images),
        });
      }
      const prepared = startup && terminal.labels['supera.chat'] === startup.token && startup;
      if (prepared) releaseStartup(terminal);
      // Only a known pre-write pause on a fresh launch can be continued.
      // Keep the process and socket identity server-side, tied to the route.
      const pause = (blocked, threadId = adopted?.threadId ?? prepared?.threadId) => {
        if (created) adoptedSessions.set(session, { socket, pid: terminal.pid, threadId });
        return { delivery: 'draft', ...(created && { waitingFor: 'codex-startup' }),
          ...(blocked ? { message: '目标终端在等待确认。原文已保留。' }
            : { starting: true, message: '目标 Codex 尚未启动完成，原文已保留。' }) };
      };
      if (['blocked', 'waiting'].includes(terminal.status?.state) || (!startupThreadId && adopted?.blocked)) return pause(true);
      // sendStartup verifies this exact native thread, cwd, idle state and
      // empty raw history again immediately before turn/start.
      let first = startupThreadId ? { threadId: startupThreadId, cwd: terminal.cwd } : adopted;
      try {
        if (!first && (created || prepared)) {
          first = await chat.inspectStartup(socket, terminal.cwd);
          const now = await ownedSession(session.id);
          if (!first || !sameDestination(now, session) || !availableModelSession(now) || handoff.busy(session.id) ||
              now.pid !== terminal.pid || now.labels['supera.chat'] !== terminal.labels['supera.chat'] || now.turn ||
              ['working', 'done', 'error'].includes(now.status?.state) ||
              (prepared?.threadId && first.threadId && prepared.threadId !== first.threadId) ||
              (reference && first.threadId !== reference.threadId)) {
            return { delivery: 'draft', message: '会话已变化，请重新选择。草稿已保留。' };
          }
          if (['blocked', 'waiting'].includes(now.status?.state)) return pause(true, first.threadId);
          first.cwd = terminal.cwd;
        }
        if (first?.starting) return pause(false);
        const { turnId, steered } = first
          ? await chat.sendStartup(socket, reference ? text + '\n\n' + reference.block : text, images, first)
          : reference ? await chat.sendReference(socket, text, images, reference)
          : await chat.sendCurrent(socket, text, images, true, terminal.labels['supera.nativeId']);
        return { delivery: 'sent', ...(turnId && { turnId }), ...(steered && { steered }) };
      } catch (error) {
        if (!error.turnRequestStarted && (created || prepared) && error.starting) return pause(false, first?.threadId);
        if (!error.turnRequestStarted && (error.status === 409 || error.code === 'CODEX_SOCKET_UNAVAILABLE')) {
          return { delivery: 'draft', message: error.status === 409 ? error.message : '目标 Codex 尚未启动完成，原文已保留。' };
        }
        if (!error.turnRequestStarted) throw notSent(502, '暂时无法连接 Codex，请检查目标会话。');
        throw new RequestError(502, 'Codex 未确认投递结果。请检查目标会话，原文已保留。');
      }
    },
    async saveCategory(terminal, suggestion) {
      const category = categoryLabel(suggestion);
      if (!category || renamingCategory || archiving.has(terminal)) return;
      const current = await query('terminal.get', { terminal });
      if (!owned(current) || isTemporary(current) || archiveState(current) || sessionView(current).category) return;
      await query('terminal.label', { terminal, labels: { 'supera.category': category } });
    },
    async remember(terminal, summary, suggestion) {
      const labels = { 'supera.lastDelivered': summary };
      const category = categoryLabel(suggestion);
      if (category) {
        const current = await query('terminal.get', { terminal });
        if (owned(current) && !archiveState(current) && !current.labels['supera.category']) labels['supera.category'] = category;
      }
      await query('terminal.label', { terminal, labels });
      return labels['supera.category'];
    },
  });

  function defaultTitle(terminal) {
    const harness = harnesses.find(choice => choice.id === terminal.labels?.['supera.harness']);
    return harness && typeof terminal.cwd === 'string' ? defaultSessionTitle(harness.label, terminal.cwd) : null;
  }
  const titles = createSessionTitles({
    router,
    query,
    owned: terminal => owned(terminal) && !isTemporary(terminal) && !archiveState(terminal) && !handoff.linkOf(terminal) && !terminal.labels['supera.parent'],
    listTerminals: async request => (await ownedTerminals(request)).filter(t => !t.link && !isTemporary(t)),
    readProject,
    defaultTitle,
    readTitleClues(terminal, options) {
      const socket = terminal.labels?.['supera.harness'] === 'codex' ? chatSocket(env.XDG_RUNTIME_DIR, terminal.labels) : null;
      if (socket) return chat.readTitleClues(socket, options);
    },
  });

  const attachedSessions = new WeakMap();
  const childSockets = new Set();
  let subtaskEvents;
  const sockets = new WebSocketServer({ noServer: true, maxPayload: 1024 * 1024, perMessageDeflate: false });
  function expectedOrigin(request) {
    const activePort = server.address()?.port;
    const host = request.headers.host;
    if (host !== loopback + ':' + activePort && host !== 'localhost:' + activePort) {
      throw new RequestError(403, 'SuperA 仅接受本机连接。');
    }
    return 'http://' + host;
  }
  async function sessionHistory(terminal, options = {}) {
    if (terminal.link) return handoff.history(terminal.link, await adapters.read(terminal), options.inbox);
    if (hasTerminalHistory(terminal.labels)) {
      return readTerminalHistory(terminal, async () => {
        const current = await ownedSession(terminal.address);
        if (!current.link && !archiveState(current) && !archiving.has(terminal.address)) return current;
      }, options);
    }
    const hook = hookFile(env.XDG_RUNTIME_DIR, terminal.labels);
    if (hook) return readClaudeChat(terminal, hook, options);
    const socket = sessionView(terminal).chat ? chatSocket(env.XDG_RUNTIME_DIR, terminal.labels) : null;
    return chat.read(socket, options);
  }

  async function conversationSource(id) {
    const terminal = await ownedSession(id);
    // ownedSession rejects a direct child address but may resolve a
    // legitimate handoff to its active CLI on behalf of the parent.
    if (handoff.busy(id) || archiving.has(id)) return;
    return { ...sessionView(terminal), terminal };
  }
  const summarizeSession = createSessionSummaries({
    routes, lookup: conversationSource,
    read: session => sessionHistory(session.terminal),
  });

  async function verifiedHistory(target, signal, options) {
    if (!sessionView(target).chat) return;
    async function current() {
      signal.throwIfAborted();
      const session = await conversationSource(target.address);
      signal.throwIfAborted();
      if (!session?.chat || session.archived || session.temporary || !sameDestination(target, session)) {
        throw new RequestError(409, '会话已变化，请重新预览。');
      }
      return session.terminal;
    }
    const terminal = await current();
    const snapshot = await sessionHistory(terminal, options).catch(() => null);
    await current();
    return snapshot;
  }

  async function handle(request, response) {
    const origin = expectedOrigin(request);
    const { pathname, searchParams } = new URL(origin + request.url);
    response.setHeader('Cache-Control', 'no-store');
    response.setHeader('X-Content-Type-Options', 'nosniff');
    response.setHeader('Content-Security-Policy',
      "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; manifest-src 'self'; " +
      "connect-src 'self' " + origin.replace('http:', 'ws:') + "; frame-ancestors 'none'; base-uri 'none'");
    if (request.method === 'GET' && pathname === '/_desktop/proof' &&
        typeof desktopProof === 'string' && /^[a-f0-9]{64}$/.test(desktopProof)) {
      return sendJson(response, 200, { proof: desktopProof });
    }
    if (request.method === 'GET' && assets.has(pathname)) {
      const [path, type] = assets.get(pathname);
      const content = await readFile(isAbsolute(path) ? path : join(root, path));
      response.writeHead(200, { 'Content-Type': type });
      response.end(content);
      return;
    }
    if (pathname === '/api/personal-model/control') {
      if (request.headers['x-supera-local'] !== '1' || (request.method !== 'GET' && request.headers.origin !== origin)) {
        throw new RequestError(403, '请从本机工作区操作。');
      }
      if (searchParams.size) throw new RequestError(400, '不接受查询参数。');
      if (request.method === 'GET') {
        const control = await training.read().catch(() => { throw new RequestError(422, '本机训练状态不可用。'); });
        return sendJson(response, 200, { control });
      }
      if (request.method !== 'POST') throw new RequestError(405, '不支持此操作。');
      const body = await readJson(request);
      const control = await training.apply(body).catch(() => {
        throw new RequestError(409, '未执行。请刷新并检查任务状态、训练策略和采纳条件。');
      });
      return sendJson(response, 200, { control });
    }
    if (request.method === 'GET' && pathname === '/api/personal-model') {
      if (request.headers['x-supera-local'] !== '1') throw new RequestError(403, '请从本机工作区操作。');
      if (searchParams.size) throw new RequestError(400, '不接受查询参数。');
      const summary = await readPersonalModel(home).catch(() => {
        throw new RequestError(422, '本机汇总不可用，请检查数据格式和文件权限。');
      });
      return sendJson(response, 200, { summary });
    }
    if (pathname === '/api/access-password') {
      // Only the loopback workspace may read or change the access password.
      if (request.headers['x-supera-local'] !== '1' ||
          (request.method !== 'GET' && request.headers.origin !== origin)) {
        throw new RequestError(403, '请从本机工作区操作。');
      }
      if (request.method === 'GET') {
        if (searchParams.size) throw new RequestError(400, '不接受查询参数。');
        return sendJson(response, 200, { configured: await passwords.configured() });
      }
      if (request.method === 'POST') {
        if (searchParams.size) throw new RequestError(400, '不接受查询参数。');
        let body;
        try { body = await readJson(request); } catch { throw new RequestError(400, '无效的请求。'); }
        if (body?.action === 'clear') {
          await passwords.clear();
        } else {
          try { await passwords.set(body?.password); }
          catch { throw new RequestError(400, '密码需要 8 到 128 个字符，且不含控制字符。'); }
        }
        passwordGrant.abort();
        passwordGrant = new AbortController();
        return sendJson(response, 200, { configured: body?.action !== 'clear' });
      }
      throw new RequestError(405, '不支持的请求方法。');
    }
    if (request.method === 'GET' && pathname === '/api/subscription') {
      if (request.headers['x-supera-local'] !== '1') throw new RequestError(403, '请从本机工作区操作。');
      const limits = await readSubscription(searchParams.get('refresh') === '1', searchParams.get('source'));
      return sendJson(response, 200, { ...limits, geminiAvailable: !!agy });
    }
    if (request.method === 'GET' && pathname === '/api/devices') {
      if (request.headers['x-supera-local'] !== '1') throw new RequestError(403, '请从本机工作区操作。');
      const { listDevices } = await import('./src/workspace/ssh-devices.mjs');
      try {
        const devices = (await listDevices(home)).map(({ alias, port }) => ({ alias, port }));
        return sendJson(response, 200, { devices });
      } catch {
        throw new RequestError(503, '无法读取本机设备列表。');
      }
    }
    if (request.method === 'GET' && pathname === '/api/skydive/status') {
      if (request.headers['x-supera-local'] !== '1') throw new RequestError(403, '请从本机工作区操作。');
      const { readSkyDiveStatus } = await import('./src/workspace/skydive.mjs');
      return sendJson(response, 200, await readSkyDiveStatus({ home: homedir() }));
    }
    if (request.method === 'POST' && pathname === '/api/skydive/action') {
      if (request.headers.origin !== origin || request.headers['x-supera-local'] !== '1') {
        throw new RequestError(403, '请从本机工作区操作。');
      }
      const body = await readJson(request, 16384);
      const { ALLOWED_ACTIONS, runSkyDiveAction } = await import('./src/workspace/skydive.mjs');
      if (!ALLOWED_ACTIONS.has(body?.action)) throw new RequestError(400, '不支持的 SkyDive 操作。');
      const result = await runSkyDiveAction(body.action, body, { home: homedir() });
      return sendJson(response, result.ok ? 200 : 503, result);
    }
    if (request.method === 'POST' && pathname === '/api/startup/codex') {
      if (request.headers.origin !== origin || request.headers['x-supera-local'] !== '1') {
        throw new RequestError(403, '请从本机工作区操作。');
      }
      if (Object.keys(await readJson(request, 256)).length) throw new RequestError(400, '仅能打开当前工作区。');
      return sendJson(response, 200, { session: await prepareStartup() });
    }
    if (request.method === 'GET' && pathname === '/api/sessions') {
      const view = searchParams.get('view');
      // Never fall back to the full inventory for an obsolete or unknown view.
      if (view !== null && view !== 'activity') throw new RequestError(400, '不支持的会话视图。');
      const activity = view === 'activity';
      const includeTasks = !activity && extensions.preferences().subtasks;
      const all = includeTasks ? (await query('terminal.list', { all: true })).terminals : null;
      const terminals = all ? handoff.project(projectResumes(all.filter(owned))) : await ownedTerminals();
      if (activity) {
        // An opted-in background observer needs no chat, paths, model
        // discovery, title generation or other foreground work.
        const sessions = terminals.filter(t => !archiveState(t)).map(terminal => {
          const { id, state, updatedAt, revision, temporary } = sessionView(terminal);
          return { id, state, updatedAt, revision, temporary };
        });
        return sendJson(response, 200, { sessions });
      }
      const sessions = terminals.map(sessionView);
      if (all) {
        const { collectSubtasks } = await import('./src/native/native-subtasks.mjs');
        const parents = sessions.map((s, i) => {
          const link = terminals[i].link;
          return link ? { ...s, current: link.members[link.active]?.id } : s;
        });
        const tasks = collectSubtasks(all, parents);
        for (const session of sessions) if (tasks.has(session.id)) session.subtasks = tasks.get(session.id);
      }
      const startupCodex = startupIdentity(terminals);
      sendJson(response, 200, {
        sessions, startupCodex,
        ...(codexChat && (!startupAttempted || (startup && !startup.claimed &&
          terminals.every(t => t.address === startupCodex?.id))) && { canPrepareCodex: true }),
        ...(desktopWindow && { desktopWindow: true }),
        handoffEnabled: handoff.enabled, handoffAvailable,
        extensions: extensionSettings(),
        harnesses: harnesses.map(({ id, label, executable }) => ({ id, label, available: Boolean(executable) })),
        defaultCwd: localCwd,
        router: routes.current(),
      });
      titles.observe(terminals.filter(t => !t.link && !isTemporary(t) && t.address !== startupCodex?.id), searchParams.get('active'));
      return;
    }
    if (desktopWindow && request.method === 'POST' && pathname === '/api/desktop/open') {
      if (request.headers.origin !== origin) throw new RequestError(403, '请从本机工作区打开。');
      const body = await readJson(request);
      if (!body || Array.isArray(body) || typeof body !== 'object' || Object.keys(body).length) {
        throw new RequestError(400, '仅能打开当前工作区。');
      }
      try {
        await desktopWindow.open('http://' + loopback + ':' + server.address().port);
      } catch { throw new RequestError(503, '无法打开客户端，请检查 SuperA 是否已安装。'); }
      return sendJson(response, 200, { opened: true });
    }
    const extension = extensionRequest(request.method, pathname);
    if (extension) {
      if (request.headers.origin !== origin) throw new RequestError(403, '请求必须来自 SuperA 页面。');
      if (extension.access === 'denied') throw new RequestError(404, '没有这个扩展操作。');
      if (extension.access === 'local' && request.headers['x-supera-local'] !== '1') {
        throw new RequestError(403, '请从本机工作区操作。');
      }
      if (extension.session) {
        const { session } = extension;
        const controller = new AbortController();
        response.once('close', () => controller.abort());
        const result = await extensions.invoke(extension.id, async () => {
          const terminal = await ownedSession(session);
          if (extension.id === 'permissions' && terminal.labels['supera.harness'] === 'claude' &&
              request.headers['x-supera-local'] !== '1') throw new RequestError(403, '请从本机工作区操作。');
          if (archiveState(terminal) || archiving.has(session) || handoff.busy(session) || terminal.state !== 'live') {
            throw new RequestError(409, '会话已归档或退出。');
          }
          return terminal;
        }, await readJson(request), controller.signal);
        return sendJson(response, 200, result);
      }
      const { enabled } = await readJson(request);
      if (extension.id === 'codex-http' && typeof enabled === 'boolean') {
        const revision = ++httpRevision;
        if (enabled) await checkHttpMode(localCwd);
        if (revision !== httpRevision) throw new RequestError(409, '设置已变化，请重试。');
      }
      if (extension.id === 'relay-notes') await notes.configure(enabled);
      else await extensions.configure(extension.id, enabled);
      if (!extensions.preferences().subtasks) {
        subtaskEvents?.close();
        for (const ws of childSockets) ws.close(4001, 'Extension disabled');
      }
      sendJson(response, 200, extensionSettings());
      return;
    }
    if (request.method === 'PATCH' && pathname === '/api/settings/handoff') {
      if (request.headers.origin !== origin) throw new RequestError(403, '请求必须来自 SuperA 页面。');
      await handoff.configure((await readJson(request)).enabled);
      sendJson(response, 200, { enabled: handoff.enabled });
      return;
    }
    const transfer = pathname.match(/^\/api\/sessions\/(t[0-9a-z]+)\/handoff$/);
    if (request.method === 'POST' && transfer) {
      if (request.headers.origin !== origin) throw new RequestError(403, '请求必须来自 SuperA 页面。');
      const body = await readJson(request, 256 * 1024);
      const id = transfer[1];
      const result = await handoff.run(id, body);
      if (result.sent) {
        // Old tabs must detach before their next keystroke can reach the
        // previous tool. The native processes themselves remain alive.
        for (const ws of sockets.clients) if (attachedSessions.get(ws) === id) ws.close(4001, 'Tool changed');
        const label = Array.from(body.text.replace(/\s+/g, ' ').trim()).slice(0, 130).join('');
        await query('terminal.label', { terminal: id, labels: { 'supera.lastDelivered': label } }).catch(() => {});
        const fresh = (await ownedTerminals().catch(() => [])).find(t => t.address === id);
        if (fresh) result.session = sessionView(fresh);
      }
      sendJson(response, 200, result);
      return;
    }
    const launchModels = pathname.match(/^\/api\/(claude|pi|codex)\/models$/);
    if (request.method === 'GET' && launchModels) {
      if (request.headers['x-supera-local'] !== '1') throw new RequestError(403, '请从本机工作区操作。');
      const harness = launchModels[1];
      const from = searchParams.get('from');
      if (!harnesses.some(item => item.id === harness && item.executable)) {
        throw new RequestError(400, '找不到所选工具，请检查安装或选择其他工具。');
      }
      if (searchParams.has('cwd')) {
        const directory = await resolveWorkingDirectory(searchParams.get('cwd'));
        const { discovered, ...catalog } = await launchCatalog(harness, directory, false, searchParams.has('preview'));
        return sendJson(response, 200, catalog);
      }
      const cwd = harness !== 'pi' && /^t[0-9a-z]+$/i.test(from) ? (await ownedSession(from)).cwd : localCwd;
      return sendJson(response, 200, await launchCatalog(harness, cwd, true, searchParams.has('preview')));
    }
    if (request.method === 'GET' && pathname === '/api/antigravity/models') {
      sendJson(response, 200, await agyModels({ browse: searchParams.has('from') || searchParams.has('preview') }));
      return;
    }
    if (request.method === 'POST' && pathname === '/api/sessions') {
      if (request.headers.origin !== origin) throw new RequestError(403, '请求必须来自 SuperA 页面。');
      const body = await readJson(request);
      const session = await launch(body, { separateCategory: Boolean(body.category) });
      sendJson(response, 201, { session });
      return;
    }
    if (request.method === 'POST' && pathname === '/api/title-suggestion') {
      if (request.headers.origin !== origin) throw new RequestError(403, '请求必须来自 SuperA 页面。');
      const controller = new AbortController();
      response.once('close', () => { if (!response.writableFinished) controller.abort(); });
      const body = await readJson(request, 8192);
      const { suggestRename } = await import('./src/sessions/title-suggestion.mjs');
      const suggestion = await suggestRename(body, controller.signal, {
        routes, list: ownedTerminals, defaultTitle, readHistory: verifiedHistory,
      });
      if (!response.destroyed) sendJson(response, 200, suggestion);
      return;
    }
    if (request.method === 'PATCH' && pathname === '/api/categories') {
      if (request.headers.origin !== origin) throw new RequestError(403, '请求必须来自 SuperA 页面。');
      const { previous, name } = await readJson(request);
      sendJson(response, 200, await renameCategory(previous, name));
      return;
    }
    const sessionRoute = pathname.match(/^\/api\/sessions\/(t[0-9a-z]+)$/i);
    if (request.method === 'PATCH' && sessionRoute) {
      if (request.headers.origin !== origin) throw new RequestError(403, '请求必须来自 SuperA 页面。');
      const { title } = await readJson(request);
      const session = await renameSession(sessionRoute[1], title);
      sendJson(response, 200, { session });
      return;
    }
    const archiveRoute = pathname.match(/^\/api\/sessions\/(t[0-9a-z]+)\/archive$/i);
    if (request.method === 'PATCH' && archiveRoute) {
      if (request.headers.origin !== origin) throw new RequestError(403, '请求必须来自 SuperA 页面。');
      const { archived } = await readJson(request);
      const session = await setSessionArchive(archiveRoute[1].toLowerCase(), archived);
      sendJson(response, 200, { session });
      return;
    }
    if (request.method === 'POST' && pathname === '/api/directories') {
      if (request.headers.origin !== origin) throw new RequestError(403, '请求必须来自 SuperA 页面。');
      const { path = localCwd, showHidden } = await readJson(request);
      sendJson(response, 200, await listDirectories({ path, showHidden }));
      return;
    }
    if (pathname === '/api/route/detect' && request.method === 'POST') {
      if (request.headers.origin !== origin) throw new RequestError(403, '请求必须来自 SuperA 页面。');
      return sendJson(response, 200, await routes.refresh());
    }
    if (request.method === 'POST' && ['/api/route/plan', '/api/route/dispatch'].includes(pathname)) {
      if (request.headers.origin !== origin) throw new RequestError(403, '请求必须来自 SuperA 页面。');
      const body = await readJson(request, pathname === '/api/route/dispatch' ? IMAGE_DISPATCH_LIMIT : 256 * 1024);
      if (pathname === '/api/route/dispatch') {
        sendJson(response, 200, await routing.dispatch(body));
        return;
      }
      // The UI can cancel classification, never an already submitted dispatch.
      const controller = new AbortController();
      response.once('close', () => {
        if (!response.writableFinished) controller.abort();
      });
      if (pathname === '/api/route/plan' && body.cwd !== undefined) {
        body.cwd = await resolveWorkingDirectory(body.cwd);
      }
      const result = await routing.plan(body, controller.signal);
      if (!response.destroyed) sendJson(response, 200, result);
      return;
    }
    const modelRoute = pathname.match(/^\/api\/sessions\/(t[0-9a-z]+)\/model$/i);
    if (request.method === 'GET' && modelRoute) {
      sendJson(response, 200, await sessionModel(modelRoute[1].toLowerCase(), searchParams.has('controls'),
        request.headers['x-supera-local'] === '1'));
      return;
    }
    if (request.method === 'PATCH' && modelRoute) {
      if (request.headers.origin !== origin) throw new RequestError(403, '请求必须来自 SuperA 页面。');
      const { model, effort, useDefault } = await readJson(request, 4096);
      if ((useDefault !== undefined && typeof useDefault !== 'boolean') ||
          (useDefault && (model !== undefined || effort !== undefined))) {
        throw new RequestError(400, '请选择模型和思考强度，或恢复默认模型。');
      }
      const { socket } = await codexModelTarget(modelRoute[1].toLowerCase());
      const result = await chat.setModel(socket, model, { effort, useDefault, signal: AbortSignal.timeout(7500) });
      sendJson(response, 200, { ...result, source: 'current' });
      return;
    }
    const nativeModels = pathname.match(/^\/api\/sessions\/(t[0-9a-z]+)\/(claude|pi|antigravity)-models$/i);
    if (request.method === 'GET' && nativeModels) {
      sendJson(response, 200, await nativeCatalog(await ownedSession(nativeModels[1].toLowerCase()), nativeModels[2].toLowerCase(), true));
      return;
    }
    if (request.method === 'PATCH' && nativeModels) {
      if (request.headers.origin !== origin) throw new RequestError(403, '请求必须来自 SuperA 页面。');
      const { model, revision, reload, cwd, prepareReload } = await readJson(request, 4096);
      sendJson(response, 200, await openNativeModelPicker(nativeModels[1].toLowerCase(), {
        model, revision, harness: nativeModels[2].toLowerCase(),
        reload: reload === true, prepareReload: prepareReload === true, cwd, local: request.headers['x-supera-local'] === '1',
      }));
      return;
    }
    const modelsRoute = pathname.match(/^\/api\/sessions\/(t[0-9a-z]+)\/models$/i);
    if (request.method === 'GET' && modelsRoute) {
      const id = modelsRoute[1].toLowerCase();
      const { socket, cwd } = await codexModelTarget(id);
      const live = await chat.listModels(socket, { signal: AbortSignal.timeout(5500), includePreferences: true });
      sendJson(response, 200, await discoverCodex(cwd, live, searchParams.has('preview')));
      return;
    }
    const preferenceRoute = pathname.match(/^\/api\/sessions\/(t[0-9a-z]+)\/preferences$/i);
    if (request.method === 'PATCH' && preferenceRoute) {
      if (request.headers.origin !== origin) throw new RequestError(403, '请求必须来自 SuperA 页面。');
      const { socket } = await codexModelTarget(preferenceRoute[1].toLowerCase());
      const { approval, fast } = await readJson(request, 2048);
      sendJson(response, 200, await chat.changePreference(socket, { approval, fast, signal: AbortSignal.timeout(7000) }));
      return;
    }
    const pickerRoute = pathname.match(/^\/api\/sessions\/(t[0-9a-z]+)\/model-picker$/i);
    if (request.method === 'POST' && pickerRoute) {
      if (request.headers.origin !== origin) throw new RequestError(403, '请求必须来自 SuperA 页面。');
      sendJson(response, 200, await openNativeModelPicker(pickerRoute[1].toLowerCase()));
      return;
    }
    const resumeRoute = pathname.match(/^\/api\/sessions\/(t[0-9a-z]+)\/resume$/);
    if (request.method === 'POST' && resumeRoute) {
      if (request.headers.origin !== origin || request.headers['x-supera-local'] !== '1') {
        throw new RequestError(403, '请从本机工作区操作。');
      }
      const body = await readJson(request, 256);
      if (!Number.isSafeInteger(body?.createdAt) || body.createdAt <= 0 || Object.keys(body).length !== 1) {
        throw new RequestError(400, '请求格式无效。');
      }
      const result = await recovery.resume(resumeRoute[1], body.createdAt);
      return sendJson(response, 200, { session: sessionView(result) });
    }
    const legacyRoute = pathname.match(/^\/api\/sessions\/(t[0-9a-z]+)\/legacy-history$/i);
    if (request.method === 'POST' && legacyRoute) {
      if (request.headers.origin !== origin || request.headers['x-supera-local'] !== '1') {
        throw new RequestError(403, '请从本机工作区操作。');
      }
      const body = await readJson(request, 256);
      const { createdAt } = body;
      if (Object.keys(body).length !== 1 || !Number.isSafeInteger(createdAt) || createdAt <= 0) {
        throw new RequestError(400, '请求格式无效。');
      }
      const id = legacyRoute[1].toLowerCase();
      const unavailable = () => archiving.has(id) || handoff.busy(id) || response.destroyed;
      const check = async () => {
        const terminal = await ownedSession(id);
        if (unavailable() || terminal.address !== id || terminal.created_ms !== createdAt || !legacyHistoryEligible(terminal)) {
          throw new RequestError(409, '会话已变化，请重新查看。');
        }
        return terminal;
      };
      const snapshot = await readLegacyClaudeHistory(await check(), check);
      if (!snapshot || unavailable()) throw new RequestError(409, '暂无可核实的历史对话。');
      // No ETag, chat observation, index update or thread handle.
      return sendJson(response, 200, { id, createdAt, readOnly: true, ...snapshot });
    }
    const summaryRoute = pathname.match(/^\/api\/sessions\/(t[0-9a-z]+)\/summary$/i);
    if (summaryRoute && request.method === 'POST') {
      if (request.headers.origin !== origin) throw new RequestError(403, '请求必须来自 SuperA 页面。');
      const controller = new AbortController();
      response.once('close', () => { if (!response.writableFinished) controller.abort(); });
      const summary = await summarizeSession(summaryRoute[1], await readJson(request), controller.signal);
      if (!response.destroyed) sendJson(response, 200, summary);
      return;
    }
    const imageRoute = pathname.match(/^\/api\/sessions\/(t[0-9a-z]+)\/chat\/images\/([0-9a-f]{64})$/);
    if (imageRoute && request.method === 'GET') {
      response.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
      if (request.headers['sec-fetch-site'] && request.headers['sec-fetch-site'] !== 'same-origin') {
        throw new RequestError(403, '请求必须来自 SuperA 页面。');
      }
      const terminal = await ownedSession(imageRoute[1]);
      if (!archiveState(terminal) && !archiving.has(imageRoute[1])) {
        const image = await chatImages.load(terminal, imageRoute[2], sessionHistory);
        if (image) {
          response.writeHead(200, { 'Content-Type': image.type, 'Content-Length': image.bytes.length });
          return response.end(image.bytes);
        }
      }
      return response.writeHead(404).end();
    }
    if (pathname === '/api/local-image' && request.method === 'GET') {
      response.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
      response.setHeader('X-Content-Type-Options', 'nosniff');
      response.setHeader('Content-Security-Policy', "default-src 'none'; img-src 'self'");
      const site = request.headers['sec-fetch-site'];
      if (site && site !== 'same-origin' && site !== 'none') {
        throw new RequestError(403, '请求必须来自 SuperA 页面。');
      }
      const image = await readLocalImage(searchParams.get('path'));
      if (!image) return response.writeHead(404).end();
      response.writeHead(200, {
        'Content-Type': image.type,
        'Content-Length': image.bytes.length,
        'Cache-Control': 'private, max-age=5',
      });
      return response.end(image.bytes);
    }
    const requestRoute = pathname.match(/^\/api\/sessions\/(t[0-9a-z]+)\/chat\/requests$/i);
    if (requestRoute && request.method === 'POST') {
      if (request.headers.origin !== origin) throw new RequestError(403, '请求必须来自 SuperA 页面。');
      const terminal = await ownedSession(requestRoute[1]);
      if (archiveState(terminal) || archiving.has(requestRoute[1])) throw new RequestError(409, '请先恢复已归档的会话。');
      const body = await readJson(request, 64 * 1024);
      const controller = new AbortController();
      request.once('close', () => controller.abort());
      const hook = hookFile(env.XDG_RUNTIME_DIR, terminal.labels);
      if (hook) {
        const marker = await claudeMarker(hook);
        if (!marker) return sendJson(response, 200, { request: null });
        if (body?.action === 'inspect') {
          return sendJson(response, 200, { request: claudeApprovals.inspect(marker.id) });
        }
        if (body?.action === 'decide' && typeof body.token === 'string') {
          const ok = claudeApprovals.decide(marker.id, body.token, body.decision);
          if (!ok) throw new RequestError(409, '该确认请求已过期或已在终端处理。');
          return sendJson(response, 200, { resolved: true });
        }
        throw new RequestError(400, '无效的确认操作。');
      }
      const socket = sessionView(terminal).chat ? chatSocket(env.XDG_RUNTIME_DIR, terminal.labels) : null;
      if (!socket) return sendJson(response, 200, { request: null });
      const result = await codexInteractiveRequest(socket, body, {
        signal: controller.signal,
        verify: async () => {
          const latest = await ownedSession(requestRoute[1]).catch(() => null);
          return Boolean(latest && chatSocket(env.XDG_RUNTIME_DIR, latest.labels) === socket);
        },
      });
      return sendJson(response, 200, result);
    }
    const interruptRoute = pathname.match(/^\/api\/sessions\/(t[0-9a-z]+)\/chat\/interrupt$/i);
    if (interruptRoute && request.method === 'POST') {
      if (request.headers.origin !== origin) throw new RequestError(403, '请求必须来自 SuperA 页面。');
      const terminal = await ownedSession(interruptRoute[1]);
      if (archiveState(terminal) || archiving.has(interruptRoute[1])) throw new RequestError(409, '请先恢复已归档的会话。');
      const hook = hookFile(env.XDG_RUNTIME_DIR, terminal.labels);
      if (hook) {
        await query('terminal.send', { terminal: terminal.address, text: '\x1b', force: true, wait: false }, 3000).catch(() => {});
        return sendJson(response, 200, { interrupted: true });
      }
      const socket = sessionView(terminal).chat ? chatSocket(env.XDG_RUNTIME_DIR, terminal.labels) : null;
      if (!socket) throw new RequestError(409, '当前会话不支持聊天中断。');
      return sendJson(response, 200, await chat.interrupt(socket));
    }
    const sideAskRoute = pathname.match(/^\/api\/sessions\/(t[0-9a-z]+)\/chat\/side-ask$/i);
    if (sideAskRoute && request.method === 'POST') {
      if (request.headers.origin !== origin) throw new RequestError(403, '请求必须来自 SuperA 页面。');
      const terminal = await ownedSession(sideAskRoute[1]);
      if (archiveState(terminal) || archiving.has(sideAskRoute[1])) throw new RequestError(409, '请先恢复已归档的会话。');
      const body = await readJson(request, 64 * 1024);
      const question = typeof body?.question === 'string' ? body.question.trim() : '';
      if (!question) throw new RequestError(400, '请输入旁问内容。');
      const quote = typeof body?.quote === 'string' ? body.quote : '';
      const history = Array.isArray(body?.history) ? body.history : [];
      const sideThreadId = typeof body?.sideThreadId === 'string' ? body.sideThreadId : null;
      const hook = hookFile(env.XDG_RUNTIME_DIR, terminal.labels);
      const socket = !hook && sessionView(terminal).chat ? chatSocket(env.XDG_RUNTIME_DIR, terminal.labels) : null;
      if (!hook && !socket) throw new RequestError(409, '仅 Claude 和 Codex 会话支持旁问。');
      let claudeSessionId = null;
      let claudeExecutable = null;
      if (hook) {
        claudeExecutable = harnesses.find(item => item.id === 'claude')?.executable || null;
        if (!claudeExecutable) throw new RequestError(409, '未找到可用的 Claude CLI，无法发起旁问。');
        claudeSessionId = await readClaudeRegistration(terminal.pid, terminal.cwd).catch(() => null);
        if (!claudeSessionId) {
          claudeSessionId = await readFile(hook, 'utf8').then(raw => JSON.parse(raw)?.id || null).catch(() => null);
        }
        if (!claudeSessionId) {
          claudeSessionId = (await readClaudeChat(terminal, hook, { inbox: true }).catch(() => null))?.threadId || null;
        }
        if (!claudeSessionId) throw new RequestError(409, '当前 Claude 会话尚未就绪，请先发送一条消息后再试旁问。');
      }
      const controller = new AbortController();
      response.once('close', () => controller.abort());
      response.writeHead(200, { 'Content-Type': 'application/x-ndjson; charset=utf-8' });
      response.flushHeaders();
      const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(120000)]);
      const publish = event => {
        if (!signal.aborted && !response.destroyed && !response.write(JSON.stringify(event) + '\n')) {
          controller.abort();
        }
      };
      try {
        if (hook) {
          await runClaudeSideAsk({
            executable: claudeExecutable,
            sessionId: claudeSessionId,
            cwd: terminal.cwd,
            quote,
            question,
            history,
            signal,
            onEvent: publish,
          });
        } else {
          await runCodexSideAsk({
            socket,
            quote,
            question,
            sideThreadId,
            history,
            signal,
            onEvent: publish,
          });
        }
      } catch (error) {
        if (!signal.aborted && !response.destroyed) {
          publish({ type: 'error', error: errorMessage(error) });
        }
      } finally {
        if (!response.destroyed) response.end();
      }
      return;
    }
    const chatRoute = pathname.match(/^\/api\/sessions\/(t[0-9a-z]+)\/chat$/i);
    if (chatRoute && ['GET', 'POST'].includes(request.method)) {
      if (request.method === 'POST' && request.headers.origin !== origin) {
        throw new RequestError(403, '请求必须来自 SuperA 页面。');
      }
      const terminal = await ownedSession(chatRoute[1]);
      if (request.method === 'POST' && handoff.busy(chatRoute[1])) throw new RequestError(409, '会话正在接续。');
      if (archiveState(terminal) || archiving.has(chatRoute[1])) throw new RequestError(409, '请先恢复已归档的会话。');
      const view = searchParams.get('view');
      function observe(snapshot) {
        if (snapshot.threadId && !handoff.linkOf(terminal)) {
          void recovery.remember(terminal, snapshot.threadId).catch(() => {});
        }
        if (startup && terminal.labels['supera.chat'] === startup.token) {
          if (snapshot.messages?.length || snapshot.timeline?.length || snapshot.trace?.length ||
              ['busy', 'approval'].includes(snapshot.status) || (startup.threadId && snapshot.threadId && startup.threadId !== snapshot.threadId)) {
            startup = null;
          } else if (snapshot.threadId) startup.threadId = snapshot.threadId;
        }
      }
      const historyOptions = { inbox: view === 'inbox' || view === 'detail', detail: view === 'detail', rich: view === 'rich' };
      if (request.method === 'GET') {
        const snapshot = await sessionHistory(terminal, historyOptions);
        if (view === 'usage') {
          // Terminal view needs counters only. Do not serialize chat history or collect images.
          return sendJson(response, 200, { usage: snapshot.usage, status: snapshot.status });
        }
        let withHint = snapshot;
        if (!historyOptions.inbox && snapshot?.status === 'ready' && terminal.state === 'live' && !terminal.link &&
            ['claude', 'codex', 'antigravity', 'trae'].includes(terminal.labels?.['supera.harness'])) {
          const screen = await query('terminal.read', { terminal: terminal.address, lines: 0 }, 500).catch(() => null);
          const promptHint = extractPromptHint(terminal, screen);
          if (promptHint) withHint = { ...snapshot, promptHint };
        }
        sendHistory(request, response, chatImages.history(terminal, withHint), terminal.link ? undefined : observe);
        return;
      }
      if (hasTerminalHistory(terminal.labels)) throw new RequestError(405, '此工具仅通过原生终端接收输入。');
      const claudeHook = hookFile(env.XDG_RUNTIME_DIR, terminal.labels);
      if (claudeHook) {
        if (view === 'rich-live') {
          const controller = new AbortController();
          response.once('close', () => controller.abort());
          response.writeHead(200, { 'Content-Type': 'application/x-ndjson; charset=utf-8' });
          response.flushHeaders();
          const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(180000)]);
          try {
            await watchClaudeChat(terminal, claudeHook, signal, event => {
              if (!signal.aborted && !response.write(JSON.stringify(event) + '\n')) controller.abort();
            });
          } finally {
            if (!response.destroyed) response.end();
          }
          return;
        }
        throw new RequestError(405, 'Claude Code 仅通过原生终端接收输入。');
      }
      const socket = sessionView(terminal).chat ? chatSocket(env.XDG_RUNTIME_DIR, terminal.labels) : null;
      if (view === 'live' || view === 'rich-live') {
        const { turnId } = await readJson(request, 1024).catch(() => ({}));
        const controller = new AbortController();
        response.once('close', () => controller.abort());
        response.writeHead(200, { 'Content-Type': 'application/x-ndjson; charset=utf-8' });
        response.flushHeaders();
        const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(180000)]);
        try {
          await chat.watchTurn(socket, turnId ?? (view === 'rich-live' ? 'active' : ''), signal, event => {
            if (!signal.aborted && !response.write(JSON.stringify(event) + '\n')) controller.abort();
          }, { rich: view === 'rich-live' });
        } finally {
          if (!response.destroyed) response.end();
        }
      } else {
        const { threadId, text } = await readJson(request, 256 * 1024);
        releaseStartup(terminal);
        sendJson(response, 200, await chat.send(socket, threadId, text));
      }
      return;
    }
    throw new RequestError(404, '页面或操作不存在。');
  }
  const server = createServer((request, response) => {
    void handle(request, response).catch(error => {
      if (!response.destroyed && !response.headersSent) {
        const body = { error: errorMessage(error) };
        if (error.delivery === 'not_sent' || error.delivery === 'unknown') body.delivery = error.delivery;
        sendJson(response, error.status || 502, body);
      }
    });
  });
  server.on('upgrade', (request, socket, head) => {
    try {
      const origin = expectedOrigin(request);
      const url = new URL(origin + request.url);
      if (request.headers.origin === origin && url.pathname === '/subtask-events' && extensions.preferences().subtasks) {
        sockets.handleUpgrade(request, socket, head, ws => {
          void import('./src/native/native-subtasks.mjs').then(({ watchSubtasks }) => {
            if (!extensions.preferences().subtasks || ws.readyState !== WebSocket.OPEN) return ws.close();
            subtaskEvents ??= watchSubtasks(hc, env);
            subtaskEvents.attach(ws);
          }).catch(() => ws.terminate());
        });
        return;
      }
      const terminal = url.searchParams.get('sessionId');
      const childTerminal = url.pathname === '/child-terminal' && extensions.preferences().subtasks;
      if (request.headers.origin !== origin || (!childTerminal && url.pathname !== '/terminal') || !/^t[0-9a-z]+$/i.test(terminal || '')) {
        throw new RequestError(403, '无效的终端连接。');
      }
      const size = grid(Number(url.searchParams.get('cols')), Number(url.searchParams.get('rows')));
      sockets.handleUpgrade(request, socket, head, ws => {
        const id = terminal.toLowerCase();
        attachedSessions.set(ws, id);
        const setup = url.searchParams.get('setup');
        const revision = url.searchParams.get('revision');
        if (childTerminal) {
          childSockets.add(ws);
          ws.once('close', () => childSockets.delete(ws));
          const child = url.searchParams.get('child');
          const created = Number(url.searchParams.get('created'));
          relayTerminal(ws, newClient(), id, size, null, async check => {
            const { verifySubtask } = await import('./src/native/native-subtasks.mjs');
            const parent = await ownedSession(id, check);
            const { terminals } = await check('terminal.list', { all: true });
            const task = verifySubtask(terminals, parent, { child, created });
            if (!extensions.preferences().subtasks || handoff.busy(id) || archiving.has(id) ||
                revision !== (parent.link?.info.stamp || '') || task.finished || task.archived ||
                parent.state !== 'live' || archiveState(parent)) throw new RequestError(409, '子任务不可连接。');
            // Keep authorization on the owning session. Only redirect the
            // actual attach after checking the child's immutable identity.
            return { ...parent, address: task.id };
          });
          return;
        }
        let attached;
        relayTerminal(ws, newClient(), id, size, (route, ready, write) =>
          routing.prefill(route, (session, text) => withCore(async check => {
            const live = await ownedSession(id, check);
            if (setup || handoff.busy(id) || live.address !== attached || !sameDestination(live, session)) {
              throw new RequestError(409, '会话已变化。');
            }
            return prefillNativeClaude(attached, text, check, ready, write, nativeSubmitting, () => archiving.has(id));
          })), async check => {
            const root = await physicalSession(id, check);
            const get = next => physicalSession(next, check);
            const live = setup ? await handoff.setup(root, setup, get) : await handoff.resolve(root, get);
            if (revision !== null && revision !== (handoff.linkOf(root)?.info.stamp || '')) {
              throw new RequestError(409, '工具已切换，正在更新会话。');
            }
            const createdAt = url.searchParams.get('createdAt');
            if (createdAt !== null && (createdAt !== String(live.created_ms) || isTemporary(live) ||
                handoff.busy(id) || archiveState(live) || archiving.has(id))) {
              throw new RequestError(409, '会话已变化。');
            }
            attached = live.address;
            return live;
          });
      });
    } catch {
      socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
    }
  });
  await new Promise((ready, failed) => {
    server.once('error', failed);
    server.listen(port, loopback, () => {
      server.off('error', failed);
      ready();
    });
  });
  const stopTrainingClock = training.watch();
  // A failed bind (including desktop port fallback) must not leave a worker behind.
  return {
    url: 'http://' + loopback + ':' + server.address().port,
    warmup: terminalReads.warmup,
    async accessVerifier() {
      const { signal } = passwordGrant;
      if (!await passwords.configured() || signal.aborted) return null;
      return { verify: passwords.verify, signal };
    },
    async close() {
      stopTrainingClock();
      desktopWindow?.close();
      await claudeApprovals.close().catch(() => {});
      terminalReads.close();
      titles.close();
      subtaskEvents?.close();
      for (const ws of sockets.clients) ws.terminate();
      sockets.close();
      await new Promise(done => server.close(done));
    },
  };
}

export async function startWorkspace() {
  try {
    const desktopWindow = process.platform === 'darwin' ? await (await import('./mac/workspace.mjs')).findDesktop() : null;
    const app = await createSuperA({ port: Number(process.env.SUPERA_PORT || 4317), desktopWindow });
    console.log('SuperA ' + app.url);
    for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => { void app.close(); });
  } catch (error) {
    console.error(errorMessage(error));
    process.exitCode = 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) await startWorkspace();
