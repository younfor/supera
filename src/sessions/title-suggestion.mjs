import { categoryLabel } from '../routing/router.mjs';
import { selectedCategoryModel } from './category-review.mjs';
import { exchanges, excerpt } from './conversation-excerpts.mjs';
import { MANUAL_CATEGORY, MANUAL_TITLE, titleHint } from './session-titles.mjs';
import { isTemporary } from './temporary.mjs';

function reject(message, status = 409) {
  throw Object.assign(new Error(message), { status });
}

const categoryOf = t => t.labels[MANUAL_CATEGORY] || t.labels['supera.category'];

function savedHint(terminal, defaultTitle, titleOnly) {
  return titleHint(terminal, defaultTitle, titleOnly)
    .split('\n').map(line => excerpt(line, 220)).filter(Boolean).join('\n');
}

// Bound the history before filtering. A sensitive or empty turn should
// never cause older messages outside the requested window to be sent.
function recentTurns(snapshot) {
  if (!snapshot?.threadId || snapshot.status === 'unavailable' || !Array.isArray(snapshot.messages)) return [];
  const messages = snapshot.messages;
  let start = messages.length, count = 0;
  while (start && count < 4) {
    if (messages[--start].role === 'user') count++;
  }
  return exchanges(messages.slice(start)).map(({ question, reply }) => ({ question, reply }));
}

// Keep each sibling on its own line. Only use the visible group's saved
// titles, never the messages of other sessions.
function folderContext(terminals, category, defaultTitle) {
  const names = new Set();
  for (const t of terminals) {
    if (t.state === 'finished' || categoryOf(t) !== category) continue;
    const title = savedHint(t, defaultTitle, true);
    if (title) names.add(Array.from(title).slice(0, 44).join(''));
    if (names.size === 8) break;
  }
  return [...names].join('\n');
}

// Preview has no write capability. A separate, explicit Save uses the
// existing manual rename endpoint, including its collision checks.
export async function suggestRename(body, signal, { routes, list, defaultTitle, readHistory }) {
  signal.throwIfAborted();
  const { category, id, createdAt, revision, title: original } = body;
  const folder = category !== undefined;
  if (folder ? id !== undefined || !categoryLabel(category) : !id || !Number.isFinite(createdAt)) {
    reject('请选择会话或分类。', 400);
  }
  selectedCategoryModel(routes, body);
  const all = await list();
  signal.throwIfAborted();
  const eligible = all.filter(t => t.labels?.['supera.owner'] === 'native' &&
    !t.labels['supera.parent'] && !t.labels['supera.archive'] && !isTemporary(t));
  let context, turns;
  if (folder) {
    context = folderContext(eligible, category, defaultTitle);
  } else {
    const target = eligible.find(t => t.address === id);
    if (!target || target.created_ms !== createdAt || target.link?.info.stamp !== revision ||
        (target.labels[MANUAL_TITLE] || target.labels['supera.title'] || target.name) !== original) {
      reject('会话已变化，请重新预览。');
    }
    if (target.state === 'live' && target.labels['supera.harness'] !== 'shell' && readHistory) {
      turns = recentTurns(await readHistory(target, signal));
      signal.throwIfAborted();
    }
    if (!turns?.length) context = savedHint(target, defaultTitle);
  }
  if (!context && !turns?.length) reject('暂无线索，请手动命名。');
  const model = selectedCategoryModel(routes, body);
  let title;
  try {
    title = await model.suggestTitle(context, { category: folder, signal, turns });
  } catch {
    // Do not expose upstream errors or fall back to another provider.
  }
  signal.throwIfAborted();
  if (title === null) reject('暂无线索，请手动命名。');
  if (!title || (folder && ['默认工作区', '已归档', '已退出'].includes(title))) {
    reject('生成失败，请重试或手动命名。', 502);
  }
  if (folder) {
    const key = title.normalize('NFKC').toLowerCase();
    if (all.some(t => categoryOf(t) !== category && categoryOf(t)?.normalize('NFKC').toLowerCase() === key)) {
      reject('已有同名分类，请换一个名字。');
    }
  }
  return { title };
}
