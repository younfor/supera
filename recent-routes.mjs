// A bounded local retrieval index. No additional disk reads or model calls.
const omit = /最近|之前|刚才|上次|上面|前面|昨天|刚刚|继续|还是|那个|这个|现在|麻烦|需要|可以|能不能|是不是|还有|一下|看看|帮我|怎么样|怎么|什么|哪里|多少|有没有|为什么|任务|讨论|话题|问题|项目|工作区|工作|软件|模型|应用|界面|设计|优化|开发|测试|运行|功能|设置|分析|文件|代码|配置|安装|信息|内容|结果|方案|回答|总结|进度|解决|推荐|实现|处理|是否|相关|修改|的|了|吗|呢|吧|啊/gu;
const common = new Set(('github codex claude gemini deepseek code terminal shell chat session project previous about what when then that have from into with review build update continue this these how will could would before earlier last time back please where more again test install setup change file tests readme workspace task help').split(' '));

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

function identity(terminal) {
  const token = terminal.labels?.['supera.chat'] || terminal.labels?.['supera.claude'];
  if (!token || !terminal.address || terminal.link) return;
  return [terminal.address, terminal.created_ms, terminal.cwd, token, terminal.turn].join('\0');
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
  return { questions: terms(questions.slice(-3).join(' ')), answers: terms(answers.slice(-3).join(' ')) };
}

export function createRecentIndex(now = Date.now) {
  const rows = new Map();
  let eviction;
  function clear() {
    clearTimeout(eviction);
    eviction = undefined;
    rows.clear();
  }
  function expire() {
    const at = now();
    for (const [id, row] of rows) if (row.until <= at) rows.delete(id);
    eviction = rows.size ? setTimeout(expire, Math.max(1, rows.values().next().value.until - at)) : undefined;
    eviction?.unref();
  }
  function observe(terminal, snapshot, tag) {
    const key = identity(terminal);
    if (!key || snapshot.status !== 'ready') return;
    const old = rows.get(terminal.address);
    if (old?.key === key && old.tag === tag) return;
    rows.delete(terminal.address);
    rows.set(terminal.address, { key, tag, until: now() + 30 * 60_000, ...snippets(snapshot) });
    if (rows.size > 64) rows.delete(rows.keys().next().value);
    if (!eviction) expire();
  }
  function lookup(terminal) {
    const row = rows.get(terminal.address);
    return row && row.until > now() && row.key === identity(terminal) ? row : null;
  }
  return { observe, lookup, clear };
}

// Document frequencies are computed within the eligible workspace only.
// Recency breaks ties, never deciding where to send an ambiguous follow-up.
export function retrieveRecent(text, sessions, lookup = () => null, now = Date.now()) {
  const query = terms(text.slice(0, 320));
  const frequency = new Map();
  const ordered = sessions.slice().reverse().sort((a,b) => (b.updatedAt || 0) - (a.updatedAt || 0));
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
      if (count === 1 && field < 3 && term.length >= (field === 0 ? 3 : 4)) row.solid = true;
    }
  }
  rows.sort((a, b) => b.score - a.score);
  const [top, second] = rows;
  const conflict = Boolean(second?.specific || (second?.score > 0 && top.score < second.score * 2.5));
  const fresh = top && (!top.session.updatedAt || now - top.session.updatedAt <= 14 * 86400_000);
  const winner = !conflict && fresh && top.score && top.matches.some(m => m.field < 3)
    ? top.session.id : undefined;
  return {
    ordered: rows.map(row => row.session), winner,
    strong: Boolean(winner && top.solid), conflict,
    candidates: rows.filter(row => row.score > 0).length,
  };
}
