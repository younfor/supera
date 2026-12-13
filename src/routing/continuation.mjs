// Only short follow-ups supported by local evidence can skip the general router.
// A local scorer never generates a title, selects a harness or creates a task.
const same = /^(?:请?(?:继续(?:说|讲|做|写|处理|下去)?|接着[说讲做写])(?:一下|吧)?|再(?:详细|具体|短|简短)一?点|展开(?:说说?|讲讲?)|改成[中英]文|go on|continue)[。.!！\s]*$/iu;
const reference = /刚才|上次|之前|前面|刚刚|刚说|那(?:个|次|份|趟|篇|杯|段|件|首|套)|上面|接着|接回|回到|继续|再把|\b(?:earlier|previous|last time|back to)\b/iu;
const reset = /\b(?:vs|versus|different|stop|without)\b|不想|暂时不|算了|取消|暂缓|放弃|不聊|跳过|而是|先不|先别|先停|新(?:建|开|任务|话题|项目|的)|另(?:一|外|开)|换(?:个|成|到|下)|不(?:要|是|用|再|聊|谈|说|管|提)|别[再用聊谈说管提]|无关|忽略|忘掉|放下|改成|同时|对比|比较(?!好|合适|方便)|顺便|以及|分别|\b(?:new|instead|ignore|forget|unrelated|another|not|compare)\b/iu;
// A topic mentioned in a closing clause isn't the destination. Compound
// requests require the general router even when one half matches exactly.
const pivot = /搁置|暂放|结束(?:了|吧|[，。])|到这[里儿]?|到此|告一段落|无需|已(?:经)?解决|先这样|回头再|待会|再聊|除了|以外|之外|并且|还有一|改聊|换个|再问|[。！？!?；;]\s*[\p{L}\p{N}]|\b(?:done with|finished|also|besides|but|and then)\b/iu;
const generic = /(?:任务|话题|项目|对话|工作|问题|文件|名字|什么|哪个|那个|上次|之前|刚才|推荐|分析|如何|帮我|一下|功能|内容|测试|修复|设置|优化|实现|设计|使用|安装|继续|代码|修改|方案|提到|名字|叫什|我们|一下|时候|时间|这个|模型|应用|界面|确定|计划|可以|还是|怎么|需要|信息|相关|处理|检查)/gu;

// A tool name or generic workspace title is not evidence of a topic.
const genericWords = new Set(['codex', 'claude', 'code', 'gemini', 'trae', 'deepseek', 'shell', 'terminal',
  'project', 'work', 'workspace', 'task', 'session', 'conversation', 'discussion', 'continue', 'previous', 'earlier', 'last', 'time', 'back']);

function evidence(title, input, words) {
  const phrases = new Set();
  let longest = 0;
  // An edited title can contain the very same reference as the question.
  // “刚刚那份” indicates a follow-up, but does not identify its subject.
  const topic = title.normalize('NFKC').toLowerCase().split(reference).join(' ').replace(generic, ' ');
  for (const word of topic.match(/[\p{Script=Han}]{2,}|[a-z][a-z0-9._-]{3,}/gu) || []) {
    if (/^[a-z]/.test(word)) {
      if (!genericWords.has(word) && words.has(word)) return 2;
      continue;
    }
    for (let i = 0; i + 1 < word.length;) {
      let n = 0;
      while (i + n < word.length && input.includes(word.slice(i, i + n + 1))) n++;
      if (n >= 2) {
        phrases.add(word.slice(i, i + n));
        longest = Math.max(longest, n);
        i += n;
      } else i++;
    }
  }
  return longest >= 3 || phrases.size >= 2 ? 2 : phrases.size;
}

export function localScorer(infer) {
  return async (text, sessions, signal, onLocal) => {
    const criteria = Object.fromEntries(sessions.map((s, i) => [String.fromCharCode(97 + i), (s.category || '未分类') + ' · ' + s.title]));
    criteria.new = '其他话题、独立新任务或不确定';
    const route = { type: 'choice', instructions: '用户的问题在追问哪个已有任务？只有话题明确一致时选择对应的任务，否则选其他。', criteria };
    const deadline = AbortSignal.timeout(450);
    try {
      const answer = await infer(text, route, signal ? AbortSignal.any([signal, deadline]) : deadline, onLocal);
      const key = answer?.choice;
      const score = answer?.probabilities?.[key];
      if (answer?.type !== 'choice' || !/^[a-h]$/.test(key) || !Number.isFinite(score) ||
          score < .90 || score > 1 || !Number.isFinite(answer.confidence) || answer.confidence < .8 || answer.confidence > 1) return;
      return sessions[key.charCodeAt(0) - 97]?.id;
    } catch {
      signal?.throwIfAborted();
      // A stopped, slow or incompatible scorer falls through to normal routing.
    }
  };
}

export async function continuation({ text, sessions, foreground, defaultHarness, score, signal, onLocal, retrieval }) {
  // Folder assignment is asynchronous. An explicit request to keep going
  // should not need an extra model call while the folder is being chosen.
  const compatible = s => Boolean(s?.id && (!defaultHarness || defaultHarness === s.harness));
  if (same.test(text.trim()) && compatible(foreground)) return { id: foreground.id, source: 'context' };
  // When retrieval is enabled, title evidence must agree with its winner.
  // Without one, skip the title scan and leave the decision to the router.
  if (retrieval && (!retrieval.winner || retrieval.conflict)) return;
  if (text.length > 160 || reset.test(text) || pivot.test(text) || /[\r\n]/.test(text)) return;
  const explicit = reference.test(text);
  const question = /(?:怎么样|进度|多少|几点|哪里|多久|好了没|再来|还要|能否|接下来|如何|怎么|了吗|[呢吗]\s*$|[?？])|\b(?:how|when|what|where|again)\b/iu.test(text);
  if (!explicit && !(retrieval && question)) return;
  // No implicit fast path for destructive or administrative requests.
  if (retrieval && /删|清空|覆盖|移除|重置|付款|发布|推送|授权|卸载|\b(?:delete|remove|reset|push|deploy|approve|publish|replace)\b/iu.test(text)) return;
  const input = text.normalize('NFKC').toLowerCase();
  const words = new Set(input.split(/[^a-z0-9._-]/));
  let candidate;
  for (const s of sessions) {
    const strength = evidence(s.title || '', input, words);
    if (!strength) continue;
    if (candidate || !compatible(s)) return;
    candidate = { s, strength };
  }
  const s = candidate?.s || sessions.find(item => item.id === retrieval?.winner);
  if (!compatible(s) || (retrieval && retrieval.winner !== s.id)) return;
  // A folder may be assigned asynchronously. Only an explicit, independently
  // verified topic can jump to a session which has no folder yet.
  if (!s.category && !(explicit && retrieval?.named)) return;
  if (retrieval && /[与和及、]|\band\b/iu.test(input)) {
    const parts = input.split(/[与和及、]|\band\b/iu);
    const known = (s.title || '') + ' ' + (s.summary || '');
    if (parts.some(part => !evidence(known, part, new Set(part.split(/[^a-z0-9._-]/))))) return;
  }
  if (explicit && candidate?.strength === 2) return { id: s.id, source: 'title' };
  if (retrieval?.strong || (explicit && retrieval?.named)) return { id: s.id, source: 'retrieval' };
  const shortlist = retrieval ? retrieval.ordered.slice(0, 8) : sessions;
  if (!score || shortlist.length > 8) return;
  if (await score(text, shortlist, signal, onLocal) === s.id) return { id: s.id, source: 'jev' };
}
