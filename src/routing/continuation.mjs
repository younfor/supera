// Only short follow-ups supported by local evidence can skip the general router.
// A local scorer never generates a title, selects a harness or creates a task.
const same = /^(?:请?(?:继续(?:说|讲|做|写|处理|下去)?|接着[说讲做写])(?:一下|吧)?|再(?:详细|具体|短|简短)一?点|展开(?:说说?|讲讲?)|改成[中英]文|go on|continue)[。.!！\s]*$/iu;
const reference = /刚才|上次|之前|前面|刚刚|刚说|那(?:个|次|份|趟|篇|杯|段|件|首|套)|上面|接着|接回|回到|继续|再把|\b(?:earlier|previous|last time|back to)\b/iu;
const reset = /\b(?:vs|versus|different|stop|without)\b|不想|暂时不|算了|取消|暂缓|放弃|不聊|跳过|而是|先不|先别|先停|新(?:建|开|任务|话题|项目|的)|另(?:一|外|开)|换(?:个|成|到|下|一个|一下)|切到|不(?:要|是|用|再|聊|谈|说|管|提)|别[再用聊谈说管提]|无关|忽略|忘掉|放下|改成|改用|同时|对比|比较(?!好|合适|方便)|顺便|以及|分别|\b(?:new|instead|ignore|forget|unrelated|another|not|compare|switch to)\b/iu;
// A topic mentioned in a closing clause isn't the destination. Compound
// requests require the general router even when one half matches exactly.
const pivot = /搁置|暂放|结束(?:了|吧|[,，。])|到这[里儿]?|到此|告一段落|无需|已(?:经)?解决|先这样|回头再|待会|再聊|除了|以外|之外|并且|还有一|改聊|换个|再问|[。！？!?；;]\s*[\p{L}\p{N}]|\b(?:done with|finished|also|besides|but|and then)\b/iu;
const closing = /暂停|先放(?:一?放|着|到|一边)|放一放|搁一搁|翻篇|更想|顺带|然后|先.{1,36}再|(?:说|聊|查|写|做|看|改|跑|测)完了(?:吧|[，,。！!；;]|$)|\b(?:pause|set aside|put aside|move on|never mind|next topic)\b/iu;
const secondRequest = /,\s*(?:请|给我|帮我|麻烦|再(?:去|查|看|帮|找)|查一?下|看看|(?:book|check|find|please|help)\b)/iu;
const sensitive = /删|清空|覆盖|移除|重置|付款|转账|下单|预订|订(?:机|车|船|酒店|高铁)?票|购买|发布|推送|授权|批准|卸载|部署|合并|提交|发给|发到|发送|转发|外发|上传|群发|\b(?:delete|remove|reset|push|deploy|approve|publish|replace|merge|commit|upload|send|share|forward|email|pay|purchase|buy)\b/iu;

// A mention alone grants neither a topic switch nor a workspace shortcut.
// The general router can clarify rather than acting on a dismissed subject.
export function bypassWorkspaceShortcut(text) {
  const message = text.normalize('NFKC');
  return /[\r\n]/.test(message) || reset.test(message) || pivot.test(message) ||
    closing.test(message) || secondRequest.test(message) || sensitive.test(message);
}

// A shared product name or feature can appear in several task titles. Accept
// only a literal full title surrounded by a small follow-up vocabulary. Never
// discard a qualifier, a second topic, or an arbitrary trailing instruction.
const titlePrefix = /^(?:(?:请)?(?:继续|接着|回到|接回)|(?:刚才|上次|之前)(?:说)?的?) *$|^(?:back to|(?:please )?continue|how is|what about) $/u;
const titleSuffix = /^(?:的)?(?:现在)?(?:进度|进展|怎么样|进展如何|进展怎样|好了没|好了吗|怎么[改做]|几[月点天](?:好|合适)?|呢|再(?:详细|具体|简短|短|浓|淡|快|慢)一?点)$/u;
function namesTitle(text, title) {
  const normalize = value => value.normalize('NFKC').trim().toLowerCase().replace(/\s+/gu, ' ');
  const message = normalize(text);
  const name = normalize(title);
  const index = message.indexOf(name);
  if (index < 0 || name.length < 4 || /[与和及、,，]|\band\b/u.test(name)) return false;
  const before = message.slice(0, index);
  const after = message.slice(index + name.length).trim().replace(/[?!.。]+$/u, '');
  if (!before && !after && !message.endsWith('?')) return false;
  return (!before || titlePrefix.test(before)) && (!after || titleSuffix.test(after));
}

const generic = /(?:任务|话题|项目|对话|工作|问题|文件|名字|什么|哪个|那个|上次|之前|刚才|推荐|分析|如何|帮我|一下|功能|内容|测试|修复|设置|优化|实现|设计|使用|安装|继续|代码|修改|方案|提到|名字|叫什|我们|一下|时候|时间|这个|模型|应用|界面|确定|计划|可以|还是|怎么|需要|信息|相关|处理|检查)/gu;

// A tool name or generic workspace title is not evidence of a topic.
const genericWords = new Set(['codex', 'claude', 'code', 'gemini', 'antigravity', 'agy', 'trae', 'deepseek', 'shell', 'terminal',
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

// A reply with an omitted subject often shares no searchable terms with
// the task. In local-only mode recognize complete utterances, not prefixes.
const acknowledgement = /^(?:好[吧的啊呀]?|嗯{1,2}[好啊]?|行[吧啊]?|可以[吧啊]?|明白了?|知道了|收到|就这样吧?|ok(?:ay)?|got it)$/iu;
const followupQuestion = /^(?:那(?:怎么|咋)[办做弄]|然后呢|接下来呢|(?:现在|搞得|做得|进展)?(?:怎么样|咋样)了?|好了?没|好了吗|还要多久|为什么|为啥|what next|how's it going)$/iu;
const delegation = /^(?:那就?|就)?(?:你|麻烦你)?(?:再|去|直接)?(?:让|叫|请)[他她]们?(?:去|再|来|直接)?(看|点|试|做|改|跑|查|处理|跟进|确认)(?:\1|一下|下|一遍)?(?:吧|啊|呀|就行)?$/u;

function repliesInPlace(text) {
  const message = text.normalize('NFKC').trim().replace(/[。.!?…]+$/u, '').trimEnd();
  if (acknowledgement.test(message) || followupQuestion.test(message)) return true;
  const parts = message.split(/\s*,\s*/u);
  const request = delegation.exec(parts.pop());
  if (!request || parts.length > 1) return false;
  if (!parts.length) return true;
  // A preceding explanation must describe the very same action. Don't
  // absorb an unrelated instruction just because the final clause is short.
  const action = parts[0].replace(/[了啊呀吧]+$/u, '');
  if (!action.endsWith(request[1])) return false;
  return /^(?:[\p{L} ]{1,12}(?:完了?|好了?|之后|以后))?(?:就|肯定|当然|应该|也|已经)*(?:可以|能|该)$/u.test(action.slice(0, -request[1].length));
}

export async function continuation({ text, sessions, foreground, defaultHarness, score, signal, onLocal, retrieval, localOnly = false, hybrid = false }) {
  // Folder assignment is asynchronous. An explicit request to keep going
  // should not need an extra model call while the folder is being chosen.
  const compatible = s => Boolean(s?.id && (!defaultHarness || defaultHarness === s.harness));
  if (same.test(text.trim()) && compatible(foreground)) return { id: foreground.id, source: 'context' };
  if (text.length > 160 || bypassWorkspaceShortcut(text)) return;
  // Only accept an entire acknowledgement. "好吧，换个话题" is not one.
  if (hybrid && compatible(foreground)) {
    const compact = text.normalize('NFKC').replace(/[\s,.。!?…]+/gu, '');
    if (acknowledgement.test(compact) || /^(?:嗯|好[的吧]?)?(?:接着弄|再试(?:一次)?)$/u.test(compact)) {
      return { id: foreground.id, source: 'context' };
    }
  }
  if (retrieval?.titleCandidate) {
    const task = sessions.find(s => s.id === retrieval.titleCandidate);
    if (compatible(task) && task.category && namesTitle(text, task.title)) return { id: task.id, source: 'title' };
  }
  // The hybrid profile ranks the full scoped set with BM25. A weaker
  // substring match must not override a failed coverage or ambiguity check.
  if (hybrid) return;
  const inPlace = localOnly && compatible(foreground) && !retrieval?.conflict &&
    (!retrieval?.winner || retrieval.winner === foreground.id) &&
    (!retrieval?.titleCandidate || retrieval.titleCandidate === foreground.id);
  if (inPlace && repliesInPlace(text)) return { id: foreground.id, source: 'context' };
  // Partial title evidence must agree with retrieval. Without a clear
  // winner, leave the decision to the router.
  if (retrieval && (!retrieval.winner || retrieval.conflict)) return;
  const explicit = reference.test(text);
  const question = /(?:怎么样|进度|多少|几点|哪里|多久|好了没|再来|还要|还有(?:什么|哪些|啥)(?:要|需要|没|待)|还剩|下一步|能否|接下来|如何|怎么|了吗|[呢吗]\s*$|[?？])|\b(?:how|when|what|where|again)\b/iu.test(text);
  // With weaker wording, require the same independent retrieval and local
  // model agreement as other partial matches. Never switch on a pronoun.
  const refersBack = inPlace && retrieval?.winner === foreground.id &&
    /^(?:那|所以|可是)?(?:你说的|[他她]们?|这件事|这个方案)/u.test(text.trim());
  if (!explicit && !(retrieval && question) && !refersBack) return;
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
  if (!s.category && !refersBack && !(explicit && retrieval?.named)) return;
  if (retrieval && /[与和及、]|\band\b/iu.test(input)) {
    const parts = input.split(/[与和及、]|\band\b/iu);
    const known = (s.title || '') + ' ' + (s.summary || '');
    if (parts.some(part => !evidence(known, part, new Set(part.split(/[^a-z0-9._-]/))))) return;
  }
  if (explicit && candidate?.strength === 2) return { id: s.id, source: 'title' };
  if ((retrieval?.strong && (question || explicit)) || (explicit && retrieval?.named)) return { id: s.id, source: 'retrieval' };
  const shortlist = retrieval ? retrieval.ordered.slice(0, 8) : sessions;
  if (!score || shortlist.length > 8) return;
  if (await score(text, shortlist, signal, onLocal) === s.id) return { id: s.id, source: 'jev' };
}
