import { randomUUID } from 'node:crypto';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { matchesImagePrompt } from './image-submit.mjs';
import { readBounded } from './native-model.mjs';
import { isClaudeProcess } from './native-submit.mjs';

const tickets = new Map();
const changed = '会话已变化，请重新查看。';
const modes = new Map([
  ['manual mode on', 'manual'], ['auto mode on', 'auto'], ['accept edits on', 'acceptEdits'],
  ['plan mode on', 'plan'], ['bypass permissions on', 'bypassPermissions'],
]);

function reject(message, status = 409) {
  throw Object.assign(new Error(message), { status });
}

// A remapped Shift+Tab could submit text or trigger an unrelated action.
async function standardBinding(dir = process.env.CLAUDE_CONFIG_DIR || join(homedir(), '.claude')) {
  try {
    const config = JSON.parse(await readBounded(join(dir, 'keybindings.json'), 16384));
    return Array.isArray(config?.bindings) && config.bindings.every(group =>
      group?.bindings && typeof group.bindings === 'object' && !Array.isArray(group.bindings) &&
      Object.entries(group.bindings).every(([key, action]) =>
        !/^(?:shift\+tab|tab\+shift|backtab)(?:\s|$)/i.test(key.trim()) && action !== 'chat:cycleMode'));
  } catch (error) {
    return error.code === 'ENOENT';
  }
}

function identity(t) {
  return JSON.stringify([t.address, t.created_ms, t.pid, t.cwd, t.link?.info.stamp, t.turn, t.rows, t.cols]);
}

function modeAtPrompt(t, screen) {
  // Require the same complete, empty Claude editor used before an image paste.
  if (!matchesImagePrompt(t, screen)) return null;
  const footer = screen.text.trimEnd().split('\n').at(-1).trim();
  const label = /^(?:⏵⏵?|⏸) (.+?)(?= \(| · |  |$)/u.exec(footer)?.[1];
  return modes.get(label) || 'unknown';
}

// Claude exposes a cycle key, not a stable list of destinations. Never try
// multiple keys to reach a guessed mode, even if the receipt is delayed.
export async function claudePermissions(terminal, body, { read, request, signal, submitting, configDir }) {
  const id = terminal.address;
  const cycle = body?.action === 'cycle';
  if (body?.action !== 'inspect' && !(cycle && body.confirmCycle === true && typeof body.token === 'string')) {
    reject('无效的权限操作。', 400);
  }
  const check = t => {
    signal.throwIfAborted();
    if (t.state !== 'live' || t.labels?.['supera.harness'] !== 'claude' ||
        (t.link?.info.stamp || '') !== (body.revision ?? '') || identity(t) !== identity(terminal)) reject(changed);
    return t.status?.app === 'claude-code' && ['idle', 'done'].includes(t.status.state) &&
      Number.isSafeInteger(t.pid) && t.pid > 0 && t.foreground?.pid === t.pid && isClaudeProcess(t);
  };
  const screen = () => request('terminal.read', { terminal: id, lines: 0 }, 1000);
  const unavailable = { mode: 'unknown', unavailable: true };
  if (!check(terminal) || submitting.has(id)) {
    if (cycle) reject(changed);
    return terminal.status?.state === 'working' ? { busy: true } : unavailable;
  }
  if (cycle) submitting.add(id);
  try {
    const standard = await standardBinding(configDir);
    const mode = modeAtPrompt(terminal, await screen());
    const current = await read();
    if (!check(current) || terminal.status_ms !== current.status_ms) reject(changed);
    if (!cycle) {
      if (!standard || !mode) return { ...unavailable, mode: mode || 'unknown' };
      const token = randomUUID();
      if (tickets.size >= 128) tickets.delete(tickets.keys().next().value);
      tickets.set(token, { target: identity(current), stamp: current.status_ms, mode, expires: Date.now() + 60000 });
      return { mode, token };
    }
    const ticket = tickets.get(body.token);
    tickets.delete(body.token);
    if (!standard || !mode || !ticket || ticket.expires <= Date.now() || ticket.target !== identity(current) ||
        ticket.stamp !== current.status_ms || ticket.mode !== mode) reject(changed);
    if (modeAtPrompt(current, await screen()) !== mode) reject(changed);
    const latest = await read();
    if (!check(latest) || latest.status_ms !== current.status_ms) reject(changed);
    // Invalidate other open menus before a write with a possibly lost receipt.
    for (const [token, entry] of tickets) {
      if (entry.target === ticket.target || entry.expires <= Date.now()) tickets.delete(token);
    }
    await request('terminal.keys', { terminal: id, keys: ['shift+tab'] }, 2000);
    for (const wait of [50, 100, 180, 300, 450]) {
      await delay(wait, undefined, { signal });
      const next = modeAtPrompt(current, await screen());
      if (!check(await read())) break;
      if (next && next !== 'unknown' && next !== mode) return { mode: next };
    }
    return { ...unavailable, unconfirmed: true };
  } finally {
    if (cycle) submitting.delete(id);
  }
}
