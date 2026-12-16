import { constants } from 'node:fs';
import { lstat, open } from 'node:fs/promises';
import { homedir } from 'node:os';
import { isAbsolute, join } from 'node:path';

const MAX_REGISTRY_BYTES = 16 * 1024;
const MAX_TRANSCRIPT_BYTES = 1024 * 1024;
const MAX_PI_SCREEN_TAIL = 8 * 1024;
const SESSION_ID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const MODEL_ID = /^[\da-z][\da-z_.:/+-]{0,127}(?:\[1m\])?$/i;
const UNKNOWN_MODELS = new Set(['no-model', 'none', 'synthetic', 'unknown']);
const CLAUDE_PICKER_KEYS = new Set(['meta+p', 'alt+p', 'opt+p', 'option+p']);
const CLAUDE_PROMPT_FOOTER = /^(?:(?:⏵⏵?|⏸) (?:bypass permissions on|accept edits on|plan mode on|auto mode on) \(shift\+tab to cycle\)|⏸ manual mode on|\? for shortcuts)(?=$| · | {2,})/u;

// Pi 0.73 leaves 2 spaces before the model when clipping its right-hand footer.
const PI_FOOTER = /^ *(?:(?:[↑↓RW]\d+(?:\.\d+)?[kM]?|\$\d+\.\d{3}(?: \(sub\))?) )*(?:\d+(?:\.\d+)?%|\?)\/\d+(?:\.\d+)?[kM]?(?: \(auto\))? {3,}(?:\([\w.-]+\) )?([\w.:/+-]+)(?: • (?:thinking off|minimal|low|medium|high|xhigh))? *$/u;

function modelId(value) {
  return typeof value === 'string' && MODEL_ID.test(value) && !value.endsWith('...') &&
    !UNKNOWN_MODELS.has(value.toLowerCase()) ? value : null;
}

function owned(info) {
  return typeof process.getuid !== 'function' || info.uid === process.getuid();
}

async function localDirectory(path) {
  const info = await lstat(path);
  return info.isDirectory() && owned(info);
}

export async function readBounded(path, limit, tail = false) {
  const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const info = await file.stat();
    if (!info.isFile() || !owned(info) || (!tail && info.size > limit)) return null;
    const size = Math.min(info.size, limit);
    const start = tail ? info.size - size : 0;
    const buffer = Buffer.alloc(size);
    let offset = 0;
    while (offset < size) {
      const { bytesRead } = await file.read(buffer, offset, size - offset, start + offset);
      if (!bytesRead) return null;
      offset += bytesRead;
    }
    const text = buffer.toString('utf8');
    // The first line of a tail window may be a partial record.
    const newline = start ? text.indexOf('\n') : -1;
    if (start && newline < 0) return null;
    return text.slice(newline + 1);
  } finally {
    await file.close();
  }
}

// A cached slug is a launch candidate, never proof of a subscription.
// Do not expose descriptions, instructions or any other cache metadata.
// The CLI and its offline cache use different names for the same model fields.
// Only expose selectable settings, never pass through arbitrary catalog metadata.
export function codexCapabilities(entry) {
  const levels = entry.supportedReasoningEfforts ?? entry.supported_reasoning_levels;
  const tiers = entry.serviceTiers ?? entry.service_tiers;
  const efforts = Array.isArray(levels)
    ? [...new Set(levels.map(level => level?.reasoningEffort ?? level?.effort)
      .filter(value => typeof value === 'string' && /^[a-z][a-z0-9_-]{0,31}$/.test(value)))]
    : [];
  const preferred = entry.defaultReasoningEffort ?? entry.default_reasoning_level;
  return {
    ...(efforts.length && { efforts }),
    ...(efforts.includes(preferred) && { defaultEffort: preferred }),
    ...(Array.isArray(tiers) && tiers.some(tier => tier?.id === 'priority') && { supportsFast: true }),
  };
}

export async function readCodexChoices(dir = process.env.CODEX_HOME || join(homedir(), '.codex')) {
  if (!isAbsolute(dir)) return [];
  try {
    const { models } = JSON.parse(await readBounded(join(dir, 'models_cache.json'), 8 * 1024 * 1024));
    const choices = new Map();
    for (const item of models) {
      const id = modelId(item?.slug);
      if (item?.visibility !== 'list' || !id || /(?:^|\/)sk-|:\/\//i.test(id) || choices.has(id)) continue;
      choices.set(id, { id, label: id, ...codexCapabilities(item) });
      if (choices.size >= 200) break;
    }
    return [...choices.values()];
  } catch {
    return [];
  }
}

export async function readClaudeRegistration(pid, cwd, claudeHome = process.env.CLAUDE_CONFIG_DIR || join(homedir(), '.claude')) {
  if (!Number.isSafeInteger(pid) || pid <= 0 || typeof cwd !== 'string' || !isAbsolute(cwd) || cwd.includes('\0')) return null;
  if (typeof claudeHome !== 'string' || !isAbsolute(claudeHome)) return null;
  try {
    const sessions = join(claudeHome, 'sessions');
    if (!await localDirectory(sessions)) return null;
    const current = JSON.parse(await readBounded(join(sessions, `${pid}.json`), MAX_REGISTRY_BYTES));
    if (current?.pid !== pid || current.cwd !== cwd || typeof current.sessionId !== 'string' || !SESSION_ID.test(current.sessionId)) return null;
    return current.sessionId;
  } catch {
    return null;
  }
}

export async function readClaudeSession(pid, cwd, { claudeHome, history } = {}) {
  const id = await readClaudeRegistration(pid, cwd, claudeHome);
  return id && readClaudeTranscript(id, cwd, { claudeHome, history });
}

export async function readClaudeTranscript(id, cwd, { claudeHome = process.env.CLAUDE_CONFIG_DIR || join(homedir(), '.claude'), history } = {}) {
  if (typeof id !== 'string' || !SESSION_ID.test(id) || typeof cwd !== 'string' || !isAbsolute(cwd) || cwd.includes('\0') ||
      typeof claudeHome !== 'string' || !isAbsolute(claudeHome)) return null;
  try {
    const projects = join(claudeHome, 'projects');
    const project = join(projects, cwd.replace(/[^a-zA-Z0-9-]/g, '-'));
    if (!await localDirectory(projects) || !await localDirectory(project)) return null;
    const path = join(project, id + '.jsonl');
    if (history) {
      const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
      try {
        const info = await file.stat();
        if (!info.isFile() || !owned(info)) return null;
        return { id, ...await history(file, info, id, modelId) };
      } finally {
        await file.close();
      }
    }
    const view = await readBounded(path, MAX_TRANSCRIPT_BYTES, true);
    if (!view) return null;
    const entries = [];
    for (const line of view.trimEnd().split('\n')) {
      let entry;
      try { entry = JSON.parse(line); } catch { continue; }
      if (entry?.sessionId === id && !entry.isSidechain) entries.push(entry);
    }
    return { id, entries };
  } catch {
    // Some versions or configurations don't expose a current registry or transcript.
    return null;
  }
}

export async function readClaudeModel(pid, cwd, options) {
  const session = await readClaudeSession(pid, cwd, options);
  if (session?.timeline) return session.model;
  for (const entry of session?.entries.reverse() || []) {
    if (entry.type !== 'assistant') continue;
    const model = modelId(entry.message?.model);
    if (model) return model;
  }
  return null;
}

function screenTail(snapshot) {
  if (snapshot?.complete !== true || snapshot.how !== 'screen' || typeof snapshot.text !== 'string') return [];
  const tail = snapshot.text.slice(-MAX_PI_SCREEN_TAIL);
  return tail.trimEnd().split(/\r?\n/).slice(tail.length < snapshot.text.length ? 1 : 0).slice(-8);
}

export function readPiModel(snapshot) {
  const models = new Set(screenTail(snapshot).map(line => PI_FOOTER.exec(line)?.[1]).filter(Boolean));
  return models.size === 1 ? modelId(models.values().next().value) : null;
}

export function hasNativeModelPrompt(harness, cols, snapshot) {
  if (!Number.isInteger(cols) || cols < 2) return false;
  const lines = screenTail(snapshot).map(line => line.trimEnd());
  // Claude wraps its effort indicator onto a second footer row in narrow terminals.
  if (harness === 'claude' && /^[◐◑◒◓●○◔◕] [\w-]+ · \/effort$/u.test(lines.at(-1)?.trim())) lines.pop();
  const footer = harness === 'pi' ? lines.findIndex(line => PI_FOOTER.test(line)) : lines.length - 1;
  if (harness === 'claude' && !CLAUDE_PROMPT_FOOTER.test(lines[footer]?.trim() ?? '')) return false;
  if (harness !== 'claude' && harness !== 'pi') return false;
  const bottom = footer - (harness === 'pi' ? 2 : 1);
  if (bottom < 2) return false;
  const border = lines[bottom];
  if (!border || border.length !== cols || !/^─+$/u.test(border)) return false;
  const top = lines.slice(0, bottom - 1).lastIndexOf(border);
  if (top < 0) return false;
  return harness === 'pi' || /^\s*❯(?:\s|$)/u.test(lines[top + 1]);
}

export async function usesNativeModelShortcut(harness, { configDir } = {}) {
  const claude = harness === 'claude';
  if (!claude && harness !== 'pi') return false;
  const dir = configDir || (claude ? process.env.CLAUDE_CONFIG_DIR || join(homedir(), '.claude')
    : process.env.PI_CODING_AGENT_DIR || join(homedir(), '.pi', 'agent'));
  try {
    const text = await readBounded(join(dir, 'keybindings.json'), MAX_REGISTRY_BYTES);
    const config = JSON.parse(text);
    if (!config || typeof config !== 'object' || Array.isArray(config)) return false;
    if (claude) {
      return Array.isArray(config.bindings) && config.bindings.every(group => {
        if (!group?.bindings || typeof group.bindings !== 'object' || Array.isArray(group.bindings)) return false;
        return Object.entries(group.bindings).every(([key, action]) => {
          const [first, ...rest] = key.trim().toLowerCase().split(/\s+/);
          if (!CLAUDE_PICKER_KEYS.has(first)) return action !== 'chat:modelPicker';
          return rest.length === 0 && group.context === 'Chat' && action === 'chat:modelPicker';
        });
      });
    }
    return Object.entries(config).every(([action, value]) => {
      const keys = Array.isArray(value) ? value : [value];
      const usesPickerKey = keys.some(key => typeof key === 'string' && ['ctrl+l', 'control+l'].includes(key.trim().toLowerCase()));
      return ['app.model.select', 'selectModel'].includes(action) ? usesPickerKey : !usesPickerKey;
    });
  } catch (error) {
    return error.code === 'ENOENT';
  }
}
