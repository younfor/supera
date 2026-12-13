import { createHmac, randomBytes } from 'node:crypto';
import { retrieveRecent } from '../routing/recent-routes.mjs';
import { categoryLabel } from '../routing/router.mjs';
import { MANUAL_CATEGORY, MANUAL_TITLE } from './session-titles.mjs';
import { isTemporary } from './temporary.mjs';

const key = randomBytes(32);
const invalid = '会话或分类已变化，请重新预览。';

function reject(message = invalid, status = 409) {
  throw Object.assign(new Error(message), { status });
}

// Native labels only. Never open a transcript, inspect terminal output or
// use an agent to find or group related tasks.
function inspect(terminal, unavailable) {
  const labels = terminal?.labels;
  const harness = labels?.['supera.harness'];
  if (terminal?.state !== 'live' || labels?.['supera.owner'] !== 'native' ||
      !harness || harness === 'shell' || labels['supera.parent'] || labels['supera.archive'] ||
      terminal.link || isTemporary(terminal) || !terminal.cwd || !Number.isFinite(terminal.created_ms) ||
      typeof terminal.address !== 'string' || !/^t[0-9a-z]+$/u.test(terminal.address) || unavailable(terminal.address)) return;
  const title = labels[MANUAL_TITLE] || labels['supera.title'] || terminal.name;
  if (typeof title !== 'string' || !title) return;
  const category = labels[MANUAL_CATEGORY] || labels['supera.category'] || '';
  const stamp = [terminal.address, terminal.created_ms, terminal.cwd, terminal.turn, harness,
    title, category, labels[MANUAL_TITLE], labels[MANUAL_CATEGORY], labels['supera.categorySource']];
  return {
    id: terminal.address, cwd: terminal.cwd, harness, title, category, stamp,
    locked: Boolean(labels[MANUAL_CATEGORY]),
    match: !labels[MANUAL_TITLE] && labels['supera.titleSource'] === 'default' ? '' : title,
    updatedAt: terminal.status_ms ?? terminal.created_ms,
  };
}

export async function reviewRelated(anchor, body, signal, { list, read, write, categoryRevision, unavailable }) {
  signal.throwIfAborted();
  const from = inspect(anchor, unavailable);
  if (!from?.category || categoryLabel(from.category) !== from.category ||
      ['默认工作区', '已归档'].includes(from.category)) reject();
  function candidate(terminal) {
    const item = inspect(terminal, unavailable);
    if (item && item.cwd === from.cwd && item.id !== from.id && !item.locked &&
        item.category !== from.category) return item;
  }
  function proof(item, expires) {
    return createHmac('sha256', key)
      .update(JSON.stringify([categoryRevision, from.stamp, item.stamp, expires])).digest('hex');
  }
  if (body?.action === 'preview') {
    if (body.createdAt !== anchor.created_ms || body.cwd !== from.cwd || body.harness !== from.harness ||
        body.title !== from.title || body.category !== from.category) reject();
    const terminals = await list();
    signal.throwIfAborted();
    const current = inspect(terminals.find(t => t.address === from.id), unavailable);
    if (!current || JSON.stringify(current.stamp) !== JSON.stringify(from.stamp)) reject();
    const items = new Map();
    for (const terminal of terminals) {
      const item = candidate(terminal);
      if (item) items.set(item.id, item);
    }
    // Reuse the local title ranking. Even the top result starts unchecked.
    const ranked = retrieveRecent(from.match, [...items.values()].map(({ id, match, updatedAt }) =>
      ({ id, title: match, updatedAt })));
    const expires = Date.now() + 15 * 60_000;
    return { rows: ranked.ordered.map(({ id }, index) => {
      const item = items.get(id);
      return {
        id, title: item.title, harness: item.harness, category: item.category,
        suggested: index < ranked.candidates, expires, proof: proof(item, expires),
      };
    }) };
  }
  if (body?.action !== 'apply' || typeof body.id !== 'string' || !/^t[0-9a-z]+$/u.test(body.id) || body.id === from.id ||
      !Number.isSafeInteger(body.expires) || typeof body.proof !== 'string' ||
      Object.keys(body).some(name => !['action', 'id', 'expires', 'proof'].includes(name))) {
    reject('请先预览要移动的会话。', 400);
  }
  // The caller re-reads the anchor under the same lock as a category rename.
  // Each move is bound to both sessions. The client cannot pick a new label.
  const item = candidate(await read(body.id));
  signal.throwIfAborted();
  if (!item || item.id !== body.id || unavailable(from.id) || body.expires <= Date.now() ||
      body.proof !== proof(item, body.expires)) reject();
  await write(item.id, { 'supera.category': from.category, 'supera.categorySource': 'selected' });
  return { applied: true };
}
