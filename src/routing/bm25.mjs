import { bypassWorkspaceShortcut } from './continuation.mjs';

// Score only metadata from the already scoped set. Never index the terminal,
// model output, local paths or previous workspaces here.
const words = new Intl.Segmenter('zh', { granularity: 'word' });
const noise = new Set(('什么 怎么 如何 哪里 哪个 哪些 多久 多少 还是 这个 那个 之前 现在 一下 可以 继续 帮我 有没有 为啥 上次 ' +
  '刚才 目前 已经 需要 还有 接着 具体 了解 看看 请问 一直 一般 相关 能不能 一点').split(' '));

function terms(text) {
  const result = [];
  for (const [unit] of text.normalize('NFKC').toLowerCase().matchAll(/\p{Script=Han}+|[a-z0-9][a-z0-9_-]*/gu)) {
    if (/^[a-z0-9]/.test(unit)) {
      if (unit.length > 1) result.push(unit);
    } else {
      for (const { segment } of words.segment(unit)) {
        if (segment.length >= 2 && !noise.has(segment)) result.push(segment);
      }
    }
  }
  return result;
}

const normalize = value => (value || '').normalize('NFKC').trim().toLowerCase().replace(/\s+/gu, ' ');

// Recompute document frequencies for this directory and eligible set. Only
// query terms need postings. Repetitions add TF, never extra coverage.
export function rankTopics(text, sessions, now = Date.now()) {
  const query = new Set(terms(text.slice(0, 512)));
  if (!query.size || !sessions.length) return { candidates: [] };
  const frequency = new Map();
  let total = 0;
  const rows = sessions.map(session => {
    const fields = [(session.category || '').slice(0, 24), (session.title || '').slice(0, 180), (session.summary || '').slice(-520)];
    const topic = fields.slice(1).flatMap(terms);
    const tokens = terms(fields[0]).concat(topic);
    const matched = new Map();
    for (const word of tokens) {
      if (query.has(word)) matched.set(word, (matched.get(word) || 0) + 1);
    }
    for (const word of matched.keys()) frequency.set(word, (frequency.get(word) || 0) + 1);
    total += tokens.length;
    return { session, matched, topic, length: tokens.length, score: 0 };
  });
  const average = total / rows.length || 1;
  for (const row of rows) {
    const norm = 1.2 * (.25 + .75 * row.length / average);
    for (const [word, tf] of row.matched) {
      const count = frequency.get(word);
      const idf = Math.log1p((rows.length - count + .5) / (count + .5));
      row.score += idf * tf * 2.2 / (tf + norm);
    }
  }
  const hits = rows.filter(row => row.score > 0).sort((a, b) => b.score - a.score);
  const [top, second] = hits;
  const candidates = hits.map(row => row.session);
  if (!top) return { candidates };
  const coverage = top.matched.size / query.size;
  const result = { candidates, score: top.score, coverage };
  const age = now - top.session.updatedAt;
  // Even a high score for “自动填入” must not swallow “Excel 里怎么自动填入”.
  if (text.length > 160 || bypassWorkspaceShortcut(text) || !Number.isFinite(age) || age < 0 || age > 14 * 86400_000 ||
      top.score < 3 || top.score < (second?.score || 0) * 2 || top.matched.size < 2 || coverage < .6 ||
      // A folder helps recall, but even a unique multi-word folder is not a task.
      !top.topic.some(word => frequency.get(word) === 1) ||
      [...query].some(word => /[a-z]/.test(word) && !top.matched.has(word)) ||
      /新(?:仓库|工程|会话)|另一个|先放|还有个|但是|而是|先不|先别|不说|不管|另外/u.test(text.normalize('NFKC'))) return result;
  const title = normalize(top.session.title);
  if (!title || sessions.some(s => s !== top.session && normalize(s.title) === title)) return result;
  return { ...result, winner: top.session.id };
}
