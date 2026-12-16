import { createHmac, randomBytes } from 'node:crypto';
import { categoryLabel } from '../routing/router.mjs';
import { categoryHint, MANUAL_TITLE } from './session-titles.mjs';
import { isTemporary } from './temporary.mjs';

// Bind each proposed move to the exact inputs we classified. No workspace
// records, model prompts or pending jobs are persisted for a preview.
const key = randomBytes(32);
function reject(message, status = 409) {
  throw Object.assign(new Error(message), { status });
}

export function selectedCategoryModel(routes, { provider, model }) {
  const main = routes.current();
  const router = provider === main.provider ? main.configured && routes.router : routes.alternatives.get(provider);
  if (!router?.configured || !model || router.model !== model) reject('分类模型已变化，请重新选择。');
  return router;
}

export async function reviewCategory(terminal, body, signal, { routes, read, write, defaultTitle, categoryRevision }) {
  signal.throwIfAborted();
  const { action, provider, model } = body;
  const router = selectedCategoryModel(routes, body);

  function inspect(t) {
    const labels = t.labels;
    if (t.state !== 'live' || labels?.['supera.owner'] !== 'native' || labels['supera.parent'] ||
        labels['supera.archive'] || t.link || isTemporary(t)) reject('会话状态已变化，请重新预览。');
    const title = labels[MANUAL_TITLE] || labels['supera.title'] || t.name;
    const previous = labels['supera.category'] || '';
    const context = categoryHint(t, defaultTitle);
    if (body.title !== title || body.previous !== previous || !context) return null;
    const stamp = JSON.stringify([t.address, t.created_ms, t.cwd, t.turn, labels['supera.harness'],
      labels[MANUAL_TITLE], labels['supera.categorySource'], title, previous, context, provider, model, categoryRevision]);
    return { stamp, context };
  }
  const source = inspect(terminal);
  if (action === 'preview' && !source) return { skipped: true };
  if (!source) reject('会话已变化，请重新预览。');
  function sign(category, expires) {
    return createHmac('sha256', key).update(JSON.stringify([source.stamp, category, expires])).digest('hex');
  }

  if (action === 'preview') {
    if (!Array.isArray(body.categories) || body.categories.length > 24) reject('分类列表无效。', 400);
    let result;
    try {
      result = await router.classifyMessage(source.context, body.categories, signal);
    } catch {
      signal.throwIfAborted();
    }
    signal.throwIfAborted();
    if (result === null || result === body.previous) return { unchanged: true };
    const category = categoryLabel(result);
    if (!category || ['默认工作区', '已归档'].includes(category)) reject('未获得有效分类，请重试。', 502);
    if (inspect(await read())?.stamp !== source.stamp) return { skipped: true };
    const expires = Date.now() + 30 * 60_000;
    return { category, expires, proof: sign(category, expires) };
  }

  if (action !== 'apply') reject('请选择预览或应用。', 400);
  const { category, expires, proof } = body;
  if (!category || categoryLabel(category) !== category || !Number.isSafeInteger(expires) || expires <= Date.now() ||
      proof !== sign(category, expires)) reject('分类建议已失效，请重新预览。');
  signal.throwIfAborted();
  await write(terminal.address, { 'supera.category': category, 'supera.categorySource': 'selected' });
  return { applied: true };
}
