import { excerpt } from '../sessions/conversation-excerpts.mjs';

// A bounded local retrieval index. No additional disk reads or model calls.
// Interrogatives, tool/platform names and boilerplate strings are common even
// across unrelated tasks. Strip them from both sides before creating n-grams.
const omit = /多长时间|几分钟|好不好|注意事项|注意哪些|有哪些|哪些|具体|步骤|操作|准备|接下来|最新|版本|连接|失败|出错|报错|方式|方法|细节|用途|用法|时间|注意|一般|流程|如何|能否|给出|多久|几点|在哪|有啥|接着|东西|这个|那个|那份|那段|那杯|那次|刚说|上面|前面|最近|之前|刚才|上次|昨天|刚刚|继续|还是|现在|麻烦|需要|可以|能不能|是不是|还有|一下|看看|帮我|怎么样|怎么|什么|哪里|多少|有没有|为什么|任务|讨论|话题|问题|项目|工作区|工作|软件|模型|应用|界面|设计|优化|开发|测试|运行|功能|设置|分析|文件|代码|配置|安装|信息|内容|结果|方案|回答|总结|进度|解决|推荐|实现|处理|是否|相关|修改|的|了|吗|呢|吧|啊/gu;
const common = new Set((
  'github codex claude gemini antigravity agy deepseek trae code terminal shell chat session project work workspace task help ' +
  'previous about what when then that have from into with review build update continue this these how will could would ' +
  'before earlier last time back please where more again test install setup change file tests readme ' +
  'api cli sdk app bug web git sql http https key permission error version example config server client ' +
  'can use why long best does should explain take the you your there ready which did still was for are and now '
).trim().split(' '));

// Chinese n-grams and whole identifiers. A long contiguous match carries
// more information than a set of short fragments in different sentences.
function terms(text) {
  const out = new Set();
  const clean = text.normalize('NFKC').toLowerCase().replace(omit, ' ');
  for (const token of clean.match(/[\p{Script=Han}]{2,}|[a-z][a-z0-9._-]{2,}/gu) || []) {
    if (/^[a-z]/.test(token)) {
      const id = token.replace(/[._-]+$/, '');
      if (id.length >= 3 && !common.has(id)) out.add(id);
    } else {
      for (let n = 2; n <= 4; n++) {
        for (let i = 0; i <= token.length - n; i++) out.add(token.slice(i, i + n));
      }
    }
  }
  return out;
}

// A bare positive classification can confuse "write another ..." with
// continuing the current task. Only challenge self-contained requests for
// a new deliverable. Short answers and edits can depend entirely on context.
const request = /^(?:我(?:想|要|打算|希望)|(?:请|麻烦)?你?(?:帮我|给我)|请|(?:please |can you |could you |i (?:want|need) (?:to )?)?(?=(?:write|create|draft|design|make|build)\b))/iu;
const deliverable = /(?:再|另)?(?:写|做|出|建|生成|准备|起草|设计|制作|创建)一?(?:篇|个|份|套|段|封|张|支|本)|\b(?:write|create|draft|design|make|build) (?:a|an|another|new)\b/iu;
const refersBack = /这[次个些份段套里轮版]|刚才|刚刚|上述|上面|上轮|前面|基于此|在此基础|接着|继续|\b(?:this|these|it|above|our|that|those|previous)\b/iu;

export function unrelatedDeliverable(text, current) {
  if (current.mentionsReply || text.length > 512) return false;
  const line = text.normalize('NFKC').trim();
  if (line.length < 16 || refersBack.test(line) || !request.test(line) || !deliverable.test(line)) return false;
  // Shared boilerplate like "帮我写一个" is not a shared topic.
  const subject = value => value.replace(request, '').replace(deliverable, ' ');
  const prior = [current.title, current.summary, ...(current.turns || []).flatMap(turn => [turn.text, turn.reply])];
  const existing = terms(prior.filter(Boolean).map(subject).join(' '));
  if (!existing.size) return false;
  const query = terms(subject(line));
  return query.size >= 4 && ![...query].some(term => existing.has(term));
}

function identity(terminal) {
  const token = terminal.labels?.['supera.chat'] || terminal.labels?.['supera.claude'];
  if (!token || !terminal.address || terminal.link) return;
  return [terminal.address, terminal.created_ms, terminal.cwd, token, terminal.turn].join('\0');
}

// Describe the last public answer without forwarding any of its words.
// Keep these hints separate from the multi-turn search index.
function answerOutcome(text) {
  if (/未能|失败|报错|阻塞|冲突未解决|\b(?:failed|blocked|error)\b/iu.test(text)) return 'blocked';
  if (/(?:已(?:经)?(?:全部)?|全部)(?:合入|合并)|(?:合入|合并)(?:完成|成功)|\b(?:was|were|successfully) merged\b/iu.test(text)) return 'merged';
  if (/(?:已(?:经)?(?:完成)?(?:修改|更新|修复|实现|改好)|改好了|修好了)|\b(?:fixed|implemented|updated)\b/iu.test(text)) return 'updated';
  if (/(?:测试|验收|回归|检查)(?:已|全部|均|都)*通过|\btests? passed\b/iu.test(text)) return 'verified';
  if (/建议|方案|可以考虑|\b(?:recommend|propose)\b/iu.test(text)) return 'proposal';
}

function snippets(snapshot) {
  const turns = snapshot.timeline?.slice(-3).filter(t => t.status === 'completed');
  const messages = turns?.flatMap(t => t.messages.slice(-5)) ?? snapshot.messages?.slice(-10) ?? [];
  const questions = [], answers = [];
  for (const message of messages) {
    if (typeof message.text !== 'string') continue;
    if (message.role === 'user') questions.push(message.text.slice(0, 180));
    if (message.role === 'assistant') {
      // Extract only the opening and closing of public replies. Exclude tool
      // logs, reasoning, links and code blocks. Never forward these to a model.
      const text = message.text.slice(0, 1800).replace(/\x60{3}[\s\S]*?(?:\x60{3}|$)|https?:\/\/\S+|\x60[^\x60]*\x60/g, ' ');
      answers.push(text.slice(0, 160) + ' ' + text.slice(-80));
    }
  }
  const latest = snapshot.timeline?.at(-1);
  const last = (!latest || latest.status === 'completed' && latest.messages.length) &&
    messages.at(-1)?.role === 'assistant' && answers.at(-1);
  const reply = last ? { terms: terms(last), outcome: answerOutcome(last),
    question: /[?？]\s*$/u.test(last), completedAt: latest?.completedAt } : undefined;
  return { questions: terms(questions.slice(-3).join(' ')), answers: terms(answers.slice(-3).join(' ')), reply };
}

const lifetime = 30 * 60_000;

function routingExcerpt(text, max) {
  if (typeof text !== 'string') return '';
  const prose = text.slice(0, 16000)
    .replace(/(?:\x60{3,}|~{3,})[\s\S]*?(?:\x60{3,}|~{3,}|$)/g, ' ')
    .replace(/\x60[^\x60\n]*(?:\x60|$)/gm, ' ');
  return Array.from(excerpt(prose, max + 1)).slice(0, max).join('');
}

// One decision only. Never write reply excerpts to the receipt cache or the
// cross-session search index. The history adapter verifies the native thread.
export function withRecentReplies(context, snapshot, now = Date.now()) {
  if (!snapshot?.threadId || !['ready', 'busy'].includes(snapshot.status) || !Array.isArray(snapshot.timeline)) return context;
  const turns = [];
  for (const turn of snapshot.timeline.slice(-3)) {
    if (!['completed', 'inProgress'].includes(turn.status) || !Array.isArray(turn.messages)) continue;
    const at = turn.startedAt || turn.completedAt;
    if (!Number.isFinite(at) || at > now || now - at >= lifetime) continue;
    let pair;
    for (const message of turn.messages) {
      if (message.role !== 'user' && message.role !== 'assistant') continue;
      const clean = message.referenced ? '' : routingExcerpt(message.text, message.role === 'user' ? 80 : 240);
      if (message.role === 'user') {
        pair = clean ? { text: clean } : null;
        if (pair) turns.push(pair);
      } else if (pair && clean) pair.reply = clean;
    }
  }
  if (!turns.length) return context;
  // A confirmed input (including a queued follow-up) may be newer than
  // native history. Never pair an older answer with that new question.
  const sent = context?.turns || [];
  const last = sent.findLastIndex(t => turns.some(pair => pair.text === t.text));
  if (sent.length && last < 0) return context;
  return { ...context, turns: [...turns, ...sent.slice(last + 1)].slice(-3) };
}

function turnKey({ id, createdAt, cwd, harness, revision }) {
  return JSON.stringify([id, createdAt, cwd, harness, revision]);
}

export function createRecentIndex(now = Date.now) {
  // Unlike the native keyword index, composer receipts survive a turn change.
  // Keep only short excerpts of confirmed user sends, not the native transcript.
  const sent = new Map();
  const rows = new Map();
  let eviction;
  function clear() {
    clearTimeout(eviction);
    eviction = undefined;
    rows.clear();
    sent.clear();
  }
  function expire() {
    const at = now();
    for (const [id, row] of rows) if (row.until <= at) rows.delete(id);
    let next = rows.values().next().value?.until ?? Infinity;
    for (const [id, row] of sent) {
      row.turns = row.turns.filter(turn => turn.until > at);
      if (!row.turns.length) sent.delete(id);
      else next = Math.min(next, row.turns[0].until);
    }
    eviction = Number.isFinite(next) ? setTimeout(expire, Math.max(1, next - at)) : undefined;
    eviction?.unref();
  }
  function observe(terminal, snapshot, tag) {
    const key = identity(terminal);
    if (!key || snapshot.status !== 'ready') return;
    const old = rows.get(terminal.address);
    if (old?.key === key && old.tag === tag) return;
    rows.delete(terminal.address);
    rows.set(terminal.address, { key, tag, until: now() + lifetime, ...snippets(snapshot) });
    if (rows.size > 64) rows.delete(rows.keys().next().value);
    if (!eviction) expire();
  }
  function lookup(terminal) {
    const row = rows.get(terminal.address);
    return row && row.until > now() && row.key === identity(terminal) ? row : null;
  }
  function record(session, text, image) {
    if (session.temporary) return;
    const key = turnKey(session);
    const old = sent.get(session.id);
    const turns = old?.key === key ? old.turns.slice(-2) : [];
    turns.push({ text: routingExcerpt(text, 80), ...(image && { image: true }), until: now() + lifetime });
    sent.delete(session.id);
    sent.set(session.id, { key, turns });
    if (sent.size > 64) sent.delete(sent.keys().next().value);
    if (!eviction) expire();
  }
  function context(session, terminal, text = '') {
    if (session.temporary) return;
    const row = sent.get(session.id);
    const turns = row?.key === turnKey(session) ? row.turns.filter(t => t.until > now()) : [];
    const current = terminal && terminal.address === session.id && terminal.created_ms === session.createdAt &&
      (!terminal.cwd || terminal.cwd === session.cwd) && !session.revision &&
      (!terminal.labels?.['supera.harness'] || terminal.labels['supera.harness'] === session.harness);
    const reply = current && lookup(terminal)?.reply;
    const recent = reply && (!reply.completedAt || reply.completedAt + lifetime > now());
    const overlap = recent && [...terms(text.slice(0, 512))].some(term => term.length >= 3 && reply.terms.has(term));
    return {
      ...(turns.length && { turns: turns.map(({ until, ...turn }) => turn) }),
      ...(recent && reply.question && { awaitingReply: true }),
      ...(recent && reply.outcome && { lastOutcome: reply.outcome }),
      ...(overlap && { mentionsReply: true }),
    };
  }
  return { observe, lookup, record, context, clear };
}

// Require two non-overlapping clues in the same short excerpt, in the
// same order. A three-character substring produces two overlapping bigrams
// and must never be counted twice. Only use submitted summaries for this.
function pairedClues(text, row) {
  const words = row.matches.filter(m => m.field === 1 && m.term.length === 2);
  if (words.length < 2 || row.named) return false;
  const query = text.normalize('NFKC');
  const excerpts = row.session.summary.slice(-520).normalize('NFKC').split(' · ');
  const near = (input, first, next) => {
    const i = input.indexOf(first);
    const j = input.indexOf(next, i + 2);
    return i >= 0 && j > i && j - i <= 7;
  };
  return words.some(({term: a}, i) => words.slice(i + 1).some(({term: b}) =>
    near(query, a, b) && excerpts.some(part => near(part, a, b))));
}

// Document frequencies are computed within the eligible workspace only.
// Recency breaks ties, never deciding where to send an ambiguous follow-up.
export function retrieveRecent(text, sessions, lookup = () => null, now = Date.now()) {
  const query = terms(text.slice(0, 320));
  const ordered = sessions.slice().reverse().sort((a,b) => (b.updatedAt || 0) - (a.updatedAt || 0));
  // With no searchable terms every session ties at zero. Preserve the same
  // recency order and ambiguity checks without reading the recent index.
  if (!query.size) return { ordered, winner: undefined, strong: false, named: false, conflict: false, candidates: 0 };
  const frequency = new Map();
  const rows = ordered.map(session => {
    const memory = lookup(session);
    const title = terms((session.title || '').slice(0, 180));
    const summary = terms((session.summary || '').slice(-520));
    const fields = [title, summary, memory?.questions, memory?.answers];
    const matches = [];
    for (const term of query) {
      const field = fields.findIndex(tags => tags?.has(term));
      if (field < 0) continue;
      matches.push({ term, field });
      frequency.set(term, (frequency.get(term) || 0) + 1);
    }
    return { session, matches };
  });
  for (const row of rows) {
    row.score = 0;
    for (const { term, field } of row.matches) {
      const count = frequency.get(term);
      const weight = Math.log1p((rows.length + .5) / count) * Math.min(4, term.length - 1);
      row.score += weight * [1, .85, .8, .4][field];
      if (term.length >= 3) row.specific = true;
      // An answer may mention unrelated tasks. It may veto a shortcut or
      // promote candidates, but never justifies sending on its own.
      if (count === 1 && field < 3) {
        if (field === 0 && term.length >= 4) row.distinctTitle = true;
        if (term.length >= (field === 0 ? 3 : 4)) row.solid = true;
        if (term.length >= 3) row.named = true;
      }
    }
  }
  rows.sort((a, b) => b.score - a.score);
  const [top, second] = rows;
  // Adjacent n-grams are correlated. Many overlapping hits for a feature
  // must not drown out another project's short name elsewhere in the query.
  const conflict = Boolean(second?.score && (
    top.score < second.score * 2.5 ||
    rows.slice(1).some(row => row.specific || row.matches.length > 1 ||
      row.matches.some(m => frequency.get(m.term) === 1))
  ));
  const age = now - top?.session.updatedAt;
  const fresh = Number.isFinite(top?.session.updatedAt) && top.session.updatedAt > 0 &&
    age >= 0 && age <= 14 * 86400_000;
  const winner = !conflict && fresh && top.score && top.matches.some(m => m.field < 3)
    ? top.session.id : undefined;
  return {
    ordered: rows.map(row => row.session), winner,
    // Shared keywords remain ambiguous. Only a full, explicit mention can
    // use this separate signal, and only if the title itself distinguishes it.
    ...(fresh && top.distinctTitle && { titleCandidate: top.session.id }),
    strong: Boolean(winner && (top.solid || (!second?.score && text.length <= 160 && pairedClues(text, top)))),
    named: Boolean(winner && top.named), conflict,
    candidates: rows.filter(row => row.score > 0).length,
  };
}
