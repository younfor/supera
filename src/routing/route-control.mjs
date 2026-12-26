import { MAX_ROUTE_IMAGES, MAX_IMAGE_BYTES, MAX_ROUTE_IMAGE_BYTES, matchesImageType } from '../native/image-format.mjs';
import { acknowledges, asksAboutSameGoal, bypassWorkspaceShortcut, continuation, imageDetail, offlineFollowup } from './continuation.mjs';
import { rankTopics } from './bm25.mjs';
import { unrelatedDeliverable, withRecentReplies } from './recent-routes.mjs';
import { categoryLabel } from './router.mjs';
import { checkTemporaryCreation, checkTemporaryReference, routeVisible, TEMPORARY_TITLE } from '../sessions/temporary.mjs';
import { createHash, randomUUID } from 'node:crypto';

const PLAN_LIFETIME_MS = 10 * 60_000;
const IMAGE_CONTEXT_MS = 3 * 60_000;
const MAX_PLANS = 256;
const MAX_SESSIONS = 24;

export function validInitialModel(harness, value, effort, fast) {
  if (effort !== undefined && (harness !== 'codex' || typeof effort !== 'string' || !/^[a-z][a-z0-9_-]{0,31}$/.test(effort))) return false;
  if (fast !== undefined && (harness !== 'codex' || typeof fast !== 'boolean')) return false;
  return ['claude', 'codex', 'pi'].includes(harness) && typeof value === 'string' &&
    /^[a-z0-9][a-z0-9._/:+-]{0,199}(?:\[1m\])?$/i.test(value);
}

// A model selected alongside a new-task tool is a conditional launch
// preference. It cannot change the route, the workspace or a running session.
function newTaskOptions(harness, choice) {
  const { id, effort, fast } = choice || {};
  if (harness === 'antigravity' && typeof id === 'string' && id && id.length <= 120 &&
      effort === undefined && fast === undefined) return { antigravityModel: id };
  if (!validInitialModel(harness, id, effort, fast)) throw routeError(400, '这个工具的模型列表已变化，请重新选择。');
  return { initialModel: id, ...(effort !== undefined && { initialEffort: effort }),
    ...(fast !== undefined && { initialFast: fast }) };
}

function routeError(status, message) {
  return Object.assign(new Error(message), { status });
}

function routeSummary(text, max) {
  return Array.from(text.replace(/\s+/g, ' ').trim()).slice(0, max).join('');
}

function routeImages(value, count) {
  const attachments = value === undefined && count === 0 ? [] : value;
  if (!Array.isArray(attachments) || attachments.length !== count) {
    throw routeError(400, '图片数量与归线消息不一致。');
  }
  if (!count) return { images: [], key: '' };
  const hash = createHash('sha256');
  let totalBytes = 0;
  const images = attachments.map(image => {
    const { type, data } = image ?? {};
    if (typeof data !== 'string' || typeof type !== 'string') throw routeError(400, '图片格式无效。');
    if (data.length > 4 * Math.ceil(MAX_IMAGE_BYTES / 3)) throw routeError(413, '单张图片不能超过 5 MB。');
    const bytes = Buffer.from(data, 'base64');
    if (bytes.length > MAX_IMAGE_BYTES) throw routeError(413, '单张图片不能超过 5 MB。');
    if (bytes.toString('base64') !== data || !matchesImageType(type, bytes)) {
      throw routeError(400, '图片格式无效，请使用 PNG、JPEG 或 WebP。');
    }
    totalBytes += bytes.length;
    if (totalBytes > MAX_ROUTE_IMAGE_BYTES) throw routeError(413, '图片总大小不能超过 10 MB。');
    hash.update(type).update('\0').update(data).update('\0');
    return { type, data };
  });
  return { images, key: hash.digest('hex') };
}

export function createRouteControl({ router, explicitTargetsOnly = false, sampleRetrieval, alternatives = new Map(), primaryProvider, harnesses, inventory, launch, deliver, remember, recordTurn, saveCategory, readProject, canReference, readReference, workspaceRouting, canCreateTemporary }) {
  const jobs = new Map();
  // Only retain the recipient identity of the last confirmed image, never
  // its bytes or caption. Follow-ups do not extend the original deadline.
  let lastImage;
  const allowedHarnesses = harnesses.filter(item => item.executable && item.id !== 'shell');

  function expirePlans() {
    const now = Date.now();
    for (const [id, job] of jobs) {
      if (job.expiresAt <= now && !job.inProgress) jobs.delete(id);
    }
  }

  function resolveRouter(provider) {
    if (provider !== undefined && !alternatives.has(provider)) throw routeError(400, '当前路由服务不可用。');
    return alternatives.get(provider) ?? router;
  }

  // Exercise the full decision validator with a synthetic topic switch.
  // No inventory access, persisted plan, terminal launch or message delivery.
  async function probe({ provider, mode = 'model' }, signal) {
    if (!['model', 'auto'].includes(mode)) throw routeError(400, '未知的测试方式。');
    signal?.throwIfAborted();
    const classifier = resolveRouter(provider);
    const start = performance.now();
    const elapsed = () => Math.round(performance.now() - start);
    const text = '刚才说的西湖日落，适合几点拍照？';
    const sessions = [
      { id: 't1', updatedAt: Date.now(), title: '西湖日落摄影', harness: 'codex', category: '旅行' },
      { id: 't2', updatedAt: Date.now(), title: '冰拿铁配比', harness: 'codex', category: '咖啡' },
    ];
    if (mode === 'auto') {
      // Exercise summary matching, leaving the title-only case for installations
      // that have turned off retrieval. These fixtures never touch real sessions.
      const examples = [{ ...sessions[0], title: '旅行摄影', summary: '西湖日落拍摄位置' }, sessions[1]];
      const retrieval = sampleRetrieval?.(text, examples);
      const result = await continuation({ text, sessions: retrieval ? examples : sessions,
        foreground: sessions[1], retrieval });
      if (result) return { matched: result.id === 't1', source: result.source, durationMs: elapsed(), message: '接回西湖日落' };
    }
    const decision = await classifier.decide({
      inbox: true, signal, harnesses: ['codex'], defaultHarness: 'codex',
      currentSessionId: 't2', text, sessions,
    });
    signal?.throwIfAborted();
    const matched = decision.action === 'continue' && decision.sessionId === 't1';
    return { matched, durationMs: elapsed(),
      message: matched ? '已从咖啡话题接回西湖日落' : decision.mode === 'manual' ? decision.reason : '模型未匹配到西湖日落' };
  }

  const liveAgent = s => !s.archived && s.state !== 'finished' && allowedHarnesses.some(h => h.id === s.harness);

  async function plan({ text, currentSessionId, currentRevision, currentCreatedAt, currentHarness, cwd, defaultHarness, newTaskModel, initialModel, initialEffort, initialFast, antigravityModel, createOnly = false, temporary = false, reference, title, category, categoryProvider, skipCategory = false, imageCount = 0, currentOnly = false, inbox = false, provider, replyContext, localOnly = false }, signal) {
    const start = Date.now();
    signal?.throwIfAborted();
    const classifier = resolveRouter(provider);
    const categoryModel = categoryProvider === undefined ? classifier
      : categoryProvider === primaryProvider ? router : resolveRouter(categoryProvider);
    if (typeof skipCategory !== 'boolean') throw routeError(400, '无效的分类设置。');
    if (typeof createOnly !== 'boolean' || (createOnly && (currentOnly || !inbox || currentSessionId))) {
      throw routeError(400, '请选择新会话或已有会话。');
    }
    checkTemporaryCreation(temporary, canCreateTemporary, createOnly);
    const selectedCategory = categoryLabel(category);
    if (category !== undefined && (!createOnly || temporary || !selectedCategory)) {
      throw routeError(400, '请选择已有分类。');
    }
    if (selectedCategory) skipCategory = true;
    if (createOnly && !allowedHarnesses.some(tool => tool.id === defaultHarness)) throw routeError(400, '所选工具不可用。');
    if ((initialModel !== undefined || initialEffort !== undefined || initialFast !== undefined) &&
        (!createOnly || !validInitialModel(defaultHarness, initialModel, initialEffort, initialFast))) {
      throw routeError(400, '这个工具的模型列表已变化，请重新选择。');
    }
    if (antigravityModel !== undefined && (!createOnly || defaultHarness !== 'antigravity' ||
        typeof antigravityModel !== 'string' || !antigravityModel || antigravityModel.length > 120)) {
      throw routeError(400, 'Antigravity 模型不可用，请重新选择。');
    }
    let preference;
    if (newTaskModel !== undefined) {
      if (!inbox || currentOnly || createOnly || !currentSessionId || cwd !== undefined ||
          !allowedHarnesses.some(tool => tool.id === defaultHarness)) {
        throw routeError(400, '请选择新会话或已有会话。');
      }
      preference = newTaskOptions(defaultHarness, newTaskModel);
    }
    if (title !== undefined && (typeof title !== 'string' || Array.from(title).length > 80)) throw routeError(400, '会话名称过长。');
    if (typeof inbox !== 'boolean' || typeof currentOnly !== 'boolean') throw routeError(400, '无效的会话选择。');
    if (!Number.isInteger(imageCount) || imageCount < 0 || imageCount > MAX_ROUTE_IMAGES) {
      throw routeError(400, '每条消息最多可发送 4 张图片。');
    }
    if (typeof text !== 'string' || text.length > 60_000 || (!text.trim() && !imageCount)) {
      throw routeError(400, '请输入要归线的消息，最多 60,000 个字符。');
    }
    if (allowedHarnesses.length === 0) throw routeError(409, '没有可用的编程助手，请检查终端工具的安装。');
    expirePlans();
    if (jobs.size >= MAX_PLANS) throw routeError(503, '待处理的归线过多，请等待已有发送完成。');
    const id = randomUUID();
    jobs.set(id, { inProgress: true });
    try {
      const typed = Boolean(text.trim());
      const canCategorize = Boolean(inbox && !temporary && !currentOnly && typed && !skipCategory && !localOnly && saveCategory && categoryModel.configured);
      // Explicit creation never needs an existing destination. Defer even
      // the folder list to the optional post-delivery categorization job.
      const source = createOnly ? { sessions: [] }
        : await inventory({ currentSessionId, ...(currentOnly && { currentOnly }), includeRecaps: !explicitTargetsOnly && typed && !currentOnly && !localOnly && classifier === router });
      signal?.throwIfAborted();
      const eligibleSession = session => routeVisible(session, currentSessionId, currentOnly) &&
        (!cwd || session.cwd === cwd) && liveAgent(session);
      let eligible = source.sessions.filter(eligibleSession);
      // Even a stale client must never use a draft to select a destination.
      // An empty inbox can still start its first task and reuse a warm Codex.
      if (explicitTargetsOnly && !currentOnly && !createOnly &&
          (!inbox || currentSessionId || cwd || eligible.length)) {
        throw routeError(409, '请选择新会话或已有会话。');
      }
      let foreground = eligible.find(session => session.id === currentSessionId);
      const temporaryTarget = temporary || Boolean(foreground?.temporary);
      if (preference && (temporaryTarget || !foreground?.cwd || foreground.cwd !== newTaskModel.cwd)) {
        throw routeError(409, '工作区已变化，请重新选择。');
      }
      checkTemporaryReference(temporaryTarget, reference);
      // A stale tab may be talking to a different workspace at the same
      // origin. Check the browser's binding before making a new snapshot or
      // asking any model. Older tabs cannot prove a native terminal's age.
      if (currentOnly || currentRevision !== undefined || currentCreatedAt !== undefined || currentHarness !== undefined) {
        if (!foreground || (foreground.temporary && foreground.cwd !== cwd) || foreground.createdAt !== currentCreatedAt ||
            (foreground.createdAt !== undefined && (currentRevision === undefined || currentHarness === undefined))) {
          throw routeError(409, '会话已变化，请重新选择。草稿已保留。');
        }
        if ((currentRevision !== undefined && currentRevision !== (foreground.revision || '')) ||
            (currentHarness !== undefined && currentHarness !== foreground.harness)) {
          throw routeError(409, '当前会话已切换工具，请检查后重新发送。');
        }
      }
      const recentImage = inbox && !createOnly && !currentOnly && !temporaryTarget && foreground && lastImage &&
        lastImage.id === foreground.id && lastImage.createdAt === foreground.createdAt &&
        lastImage.revision === foreground.revision && lastImage.harness === foreground.harness &&
        lastImage.cwd === foreground.cwd && Date.now() < lastImage.expiresAt;
      const timing = {};
      const automatic = inbox && typed && foreground && !temporaryTarget && !currentOnly && !createOnly;
      const twoStage = automatic && !localOnly && typeof classifier?.isFollowup === 'function';
      let decision, followup, otherTask = false, uncertain = false, failure;
      let routeSignal = signal;
      const constraint = automatic && !imageCount && asksAboutSameGoal(text);
      const hasGoal = context => context?.turns?.some(turn => turn.text && !acknowledges(turn.text)) ||
        context?.lastOutcome || context?.mentionsReply || context?.awaitingReply;
      if (twoStage) {
        // Decide continuity before even matching a directory. The first call
        // never sees candidates, a working directory, or a raw chat snapshot.
        if (!imageCount && acknowledges(text)) {
          followup = { id: foreground.id, source: 'context' };
        } else {
          const began = Date.now();
          // Include the bounded local read in the same budget as both calls.
          const deadline = AbortSignal.timeout(22_000);
          routeSignal = signal ? AbortSignal.any([signal, deadline]) : deadline;
          // A provider can be reconfigured while the settings page is open.
          // Consent is scoped to both its ID and exact model, never a fallback.
          let context = source.currentContext?.(foreground, text);
          if (source.readCurrent && !foreground.revision && classifier.configured &&
              replyContext?.provider && replyContext.provider === (provider ?? primaryProvider) &&
              replyContext.model && replyContext.model === classifier.model) {
            const snapshot = await source.readCurrent(foreground, routeSignal);
            routeSignal.throwIfAborted();
            if (replyContext.model === classifier.model) context = withRecentReplies(context, snapshot);
          }
          const current = {
            title: foreground.title,
            ...(context?.turns?.length && ['working', 'running'].includes(foreground.state) && { inProgress: true }),
            ...(context?.turns?.length ? { turns: context.turns } : { summary: foreground.summary?.slice(-240) }),
            ...(context?.awaitingReply && { awaitingReply: true }),
            ...(context?.lastOutcome && { lastOutcome: context.lastOutcome }),
            ...(context?.mentionsReply && { mentionsReply: true }),
            ...(recentImage && { recentImage: true }),
          };
          const same = classifier.configured ? await classifier.isFollowup({
            text, image: imageCount > 0, current, signal: routeSignal, pinModel: Boolean(replyContext),
          }) : 'unavailable';
          routeSignal.throwIfAborted();
          timing.continuityMs = Date.now() - began;
          timing.model = classifier.model;
          timing.provider = provider ?? primaryProvider;
          // Resolve a conflict here, before a negative verdict would remove
          // the only session that can supply the missing goal from retrieval.
          if (constraint && !hasGoal(context)) {
            uncertain = true;
          } else if (constraint && same === false) {
            followup = { id: foreground.id, source: 'context' };
          } else if (same === true) {
            if (!imageCount && unrelatedDeliverable(text, current)) otherTask = true;
            else followup = { id: foreground.id, source: 'continuity' };
          } else if (same === false) {
            otherTask = true;
          } else if ((same === 'missing' || same === 'unavailable') && !imageCount && (constraint || offlineFollowup(text, context))) {
            followup = { id: foreground.id, source: 'context' };
          } else {
            if (same === 'missing') failure = 'Magpie 找不到所选模型，请在智能路由中重新选择。原文已保留。';
            if (same === 'unavailable') failure = '路由模型暂不可用，原文已保留。';
            uncertain = true;
          }
        }
      } else if (recentImage && typed && imageDetail(text, eligible)) {
        followup = { id: foreground.id, source: 'context' };
      } else if (automatic && localOnly && !imageCount) {
        const context = source.currentContext?.(foreground, text);
        if (constraint && !hasGoal(context)) uncertain = true;
        else if (constraint || offlineFollowup(text, context)) followup = { id: foreground.id, source: 'context' };
      }
      const needsTarget = !uncertain && !followup;
      // Validate the original foreground first. An explicit project can then
      // remove it from consideration, including the classifier's context.
      let workspace, targetTask;
      if (needsTarget && inbox && !cwd && !createOnly && !currentOnly && !imageCount && typed &&
          eligible.length && workspaceRouting?.() && text.length <= 512 && !bypassWorkspaceShortcut(text)) {
        const { matchWorkspace, workspaceTarget } = await import('./workspace-match.mjs');
        signal?.throwIfAborted();
        workspace = matchWorkspace(text, eligible);
        if (workspace) {
          const paths = new Set(workspace.paths);
          eligible = eligible.filter(session => paths.has(session.cwd));
          if (!paths.has(foreground?.cwd)) foreground = undefined;
          if (paths.size === 1) cwd = workspace.paths[0];
          if (!otherTask) targetTask = workspaceTarget(text, workspace, eligible);
        }
      }
      const harnessIds = allowedHarnesses.map(harness => harness.id);
      const preferred = harnessIds.includes(defaultHarness) ? defaultHarness : (foreground?.harness || harnessIds[0]);
      if (otherTask) {
        // A negative answer is final. Neither local ranking nor the second
        // model call can send this message back to the excluded conversation.
        eligible = eligible.filter(session => session.id !== currentSessionId);
      }
      // With no destination to choose, avoid a round trip just to generate a
      // title. Explicit tool requests still go to the router for interpretation.
      const mentionsTool = /(?:codex|claude|antigravity|\bagy\b|trae|\bpi\b|克劳德|切换工具)/iu.test(text);
      const first = inbox && !createOnly && !currentOnly && !currentSessionId && !eligible.length &&
        (explicitTargetsOnly || classifier.configured === false || !mentionsTool);
      const ambiguous = workspace?.paths.length > 1;
      const byWorkspace = targetTask && (!defaultHarness || targetTask.harness === defaultHarness) && !mentionsTool;
      const canMatch = needsTarget && inbox && typed && !first && !createOnly && !currentOnly &&
        (!imageCount || otherTask) && !ambiguous && !byWorkspace;
      const retrieval = canMatch ? source.retrieve?.(text, eligible) : undefined;
      const magpie = (provider ?? primaryProvider)?.split(':')[0] === 'magpie';
      // Every selected router gets the same local shortlist. Preserve the
      // legacy local-only shortcuts when no router is selected.
      const hybrid = !localOnly && (otherTask || magpie || Boolean(retrieval && classifier?.configured));
      if (retrieval) timing.retrieved = retrieval.candidates;
      if (canMatch && !otherTask) {
        followup = await continuation({ hybrid, text, sessions: eligible, foreground, defaultHarness, retrieval, localOnly });
      }
      let topics;
      if (!followup && retrieval && (hybrid || localOnly)) {
        topics = rankTopics(text, eligible);
        timing.bm25 = true;
        timing.retrieved = topics.candidates.length;
        const target = topics.candidates[0];
        if (!otherTask && topics.winner && !mentionsTool &&
            (!defaultHarness || target.harness === defaultHarness)) {
          followup = { id: topics.winner, source: 'bm25' };
        }
      }
      if (uncertain) {
        decision = { mode: 'manual', action: 'clarify', reason: failure || '未能判断是否续聊，原文已保留。',
          candidates: [foreground, ...eligible.filter(s => s !== foreground)]
            .map(({ id, title, harness }) => ({ id, title, harness })) };
      } else if (ambiguous) {
        decision = { mode: 'manual', action: 'clarify', ambiguous: true, reason: '找到同名工作区，选择要继续的会话。',
          candidates: eligible.map(({ id, title, harness }) => ({ id, title, harness })) };
      } else if (byWorkspace) {
        decision = { mode: 'model', action: 'continue', match: 'topic', sessionId: targetTask.id, source: 'workspace',
          reason: eligible.length === 1 ? '项目名匹配唯一的工作区和会话。' : '项目名与一个会话的分类和标题都匹配。', candidates: [] };
      } else if (createOnly || first) {
        // The plus button always starts an independent thread, even for a short follow-up.
        decision = { mode: 'model', action: 'create', harness: preferred,
          ...(first && { source: 'first', reason: '没有可接续的会话，直接使用默认工具。' }),
          title: (createOnly && title?.trim()) || (temporary ? TEMPORARY_TITLE : routeSummary(text, 28)) || '图片消息', candidates: [] };
      } else if (currentOnly || followup || (!typed && foreground)) {
        const reason = {
          continuity: '根据当前对话判断为追问。',
          bm25: '分组、标题和摘要的关键词匹配明确。', context: '承接上次发送的任务。', title: '追问与唯一任务标题匹配。',
          retrieval: '近期内容与追问匹配，已在本机接回。',
        };
        decision = { mode: 'model', action: 'continue',
          match: followup?.source === 'bm25' && followup.id !== foreground?.id ? 'topic' : 'followup',
          sessionId: followup?.id || foreground.id,
          ...(followup && { source: followup.source }),
          reason: followup ? reason[followup.source] : currentOnly ? '按你的选择直接发到当前会话。' : '图片会发到当前会话。', candidates: [] };
      } else if (localOnly) {
        decision = { mode: 'manual', action: 'clarify',
          reason: '本机匹配未能确定目标，请选择会话',
          candidates: eligible.map(({ id, title, harness }) => ({ id, title, harness })) };
      } else {
        const ranked = retrieval?.ordered || eligible.slice().reverse().sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
        // Use just the new query for retrieval. Fill a sparse shortlist with
        // native keyword hits, falling back to recency only for paraphrases.
        const hits = topics?.candidates || [];
        const matches = otherTask && retrieval
          ? [...new Set([...hits, ...ranked.slice(0, retrieval.candidates)])] : hits;
        const shortlist = (hybrid || otherTask) && inbox ? (matches.length ? matches : ranked).slice(0, 2) : ranked;
        const active = otherTask ? undefined : foreground;
        const sessions = [active, ...shortlist.filter(session => session.id !== active?.id)]
          .filter(Boolean).slice(0, MAX_SESSIONS);
        // Cheap, unambiguous continuations never touch terminal scrollback.
        // Only enrich the final candidate set, alongside the project lookup.
        signal?.throwIfAborted();
        const separateCategory = skipCategory || categoryModel !== classifier;
        const [project, recaps] = await Promise.all([
          !magpie && !separateCategory && classifier === router && readProject?.(cwd || foreground?.cwd),
          !magpie && source.loadRecaps?.(new Set(sessions.map(s => s.id))),
        ]);
        signal?.throwIfAborted();
        routeSignal?.throwIfAborted();
        const modelStart = Date.now();
        decision = await classifier.decide({
          text: typed ? text : '看看这张图片',
          currentSessionId: active?.id,
          ...(otherTask && { otherTask: true }),
          defaultHarness: preferred,
          harnesses: harnessIds,
          ...(inbox && { inbox }),
          ...(separateCategory && { separateCategory: true }),
          ...(routeSignal && { signal: routeSignal }),
          // A same-name task outside the model's shortlist can still veto
          // an ambiguous switch. The full inventory stays local.
          ...(inbox && eligible.length > sessions.length && { workspace: eligible }),
          sessions: recaps?.size ? sessions.map(s => recaps.has(s.id) ? { ...s, recap: recaps.get(s.id) } : s) : sessions,
          ...(project && { project }),
        });
        if (classifier.configured !== false) {
          timing.modelMs = Date.now() - modelStart;
          timing.model = classifier.model;
          timing.provider = provider ?? primaryProvider;
        }
      }
      routeSignal?.throwIfAborted();
      // Direct sends never submit text to a classifier. The new-session action
      // bypasses destination matching but can still use the selected folder model.
      const separate = inbox && !currentOnly && (first || createOnly || skipCategory || categoryModel !== classifier);
      if (separate) {
        decision = { ...decision };
        if (selectedCategory) decision.category = selectedCategory;
        else delete decision.category;
      }
      let categorize;
      const greeting = first && /^(?:你好[呀啊]?|您好|嗨|哈[啰喽]|hello|hey|hi)[！。.!…\s]*$/iu.test(text.trim());
      if (separate && canCategorize && !greeting && !['context', 'continuity', 'bm25'].includes(followup?.source)) {
        const excerpt = routeSummary(text, 360);
        categorize = async () => {
          const candidates = createOnly ? (await inventory({ includeRecaps: false })).sessions.filter(eligibleSession) : eligible;
          const categories = [...new Set(candidates.map(s => s.category).filter(Boolean))].slice(0, MAX_SESSIONS);
          return categoryModel.classifyMessage(excerpt, categories);
        };
      }
      // Snapshot the destination, not the conversation text. A route can stay
      // pending while the user restarts a terminal or changes directories.
      const ids = new Set([decision.sessionId, ...(decision.candidates ?? []).map(s => s.id)]);
      const targets = new Map(eligible.filter(s => ids.has(s.id)).map(s => [s.id, {
        cwd: s.cwd, harness: s.harness, createdAt: s.createdAt, revision: s.revision,
      }]));
      const useStartup = inbox && !createOnly && !currentOnly && !temporaryTarget && !workspace && !currentSessionId &&
        decision.action === 'create' && decision.mode === 'model' && decision.harness === 'codex';
      const directory = cwd || foreground?.cwd;
      const launchOptions = preference ? (directory === newTaskModel.cwd ? preference : {}) : {
        ...(initialModel && { initialModel }), ...(initialEffort !== undefined && { initialEffort }),
        ...(initialFast !== undefined && { initialFast }), ...(antigravityModel && { antigravityModel }),
      };
      jobs.set(id, { text, imageCount, inbox, currentOnly, useStartup, decision, preferred, launchOptions,
        targets, workspace, scope: cwd, cwd: directory,
        temporary: temporaryTarget,
        categorize, skipCategory, named: createOnly && Boolean(title?.trim()), expiresAt: Date.now() + PLAN_LIFETIME_MS });
      return { routeId: id, ...decision, ...(workspace && { workspace: true }), ...(inbox && { durationMs: Date.now() - start }),
        ...(inbox && (followup || byWorkspace || timing.continuityMs !== undefined || timing.modelMs !== undefined) && { timing }) };
    } catch (error) {
      jobs.delete(id);
      throw error;
    }
  }

  function pick(job, { sessionId, create, harness }) {
    const { decision } = job;
    if (decision.action === 'continue') return { sessionId: decision.sessionId };
    if (decision.action === 'create') {
      return { create: true, harness: decision.harness, title: decision.title, category: decision.category };
    }
    if (sessionId && !create && decision.candidates.some(candidate => candidate.id === sessionId)) return { sessionId };
    if (create === true && !sessionId) {
      const chosen = allowedHarnesses.some(item => item.id === harness) ? harness : job.preferred;
      return { create: true, harness: chosen, title: routeSummary(job.text, 24) || '图片消息' };
    }
    throw routeError(400, '请选择候选会话或新建会话。');
  }

  async function dispatch(body) {
    expirePlans();
    const job = jobs.get(body.routeId);
    if (!job?.decision) throw routeError(404, '这条归线已过期，请用保留的原文重新归线。');
    const target = pick(job, body);
    checkTemporaryReference(job.temporary, body.reference);
    if (body.reference !== undefined && !(job.inbox && job.currentOnly && !target.create && canReference?.())) {
      throw routeError(409, '仅能向选定的会话发送引用。');
    }
    const referenceKey = body.reference === undefined ? '' : createHash('sha256').update(JSON.stringify(body.reference)).digest('hex');
    const key = JSON.stringify(target);
    const { images, key: imageKey } = routeImages(body.images, job.imageCount);
    const { startupThreadId } = body;
    let resume;
    if (job.result) {
      if (job.referenceKey !== referenceKey) throw routeError(409, '这条消息已使用其他引用投递。');
      if (job.target !== key) throw routeError(409, '这条消息已有投递目标。');
      if (job.imageKey !== imageKey) throw routeError(409, '这条消息已使用其他图片投递。请重新归线。');
      if (startupThreadId === undefined || startupThreadId === job.resumedThread) return job.result;
      if (job.inProgress || !job.pendingStartup || typeof startupThreadId !== 'string' || !startupThreadId.trim()) {
        throw routeError(409, '会话已变化，请重新选择。草稿已保留。');
      }
      // Consume the original unsent launch before any await. Repeated requests
      // share the final receipt, including when the first turn lost its reply.
      resume = job.pendingStartup;
      job.pendingStartup = null;
      job.resumedThread = startupThreadId;
    } else if (startupThreadId !== undefined) {
      throw routeError(409, '会话已变化，请重新选择。草稿已保留。');
    }
    job.target = key;
    job.referenceKey = referenceKey;
    job.imageKey = imageKey;
    job.inProgress = true;
    // Launch and destination checks never submit the turn. Once deliver is
    // called, only the adapter knows whether it reached the write boundary.
    let submitting = false;
    job.result = (async () => {
      if (target.create) checkTemporaryCreation(job.temporary, canCreateTemporary);
      const selected = job.currentOnly ? { currentSessionId: target.sessionId, currentOnly: true } : undefined;
      const current = target.create && !job.workspace ? [] : (await inventory(selected)).sessions;
      if (job.workspace) {
        const { matchWorkspace, workspaceTarget } = await import('./workspace-match.mjs');
        const candidates = current.filter(s => !s.temporary && liveAgent(s));
        const match = workspaceRouting() && matchWorkspace(job.text, candidates);
        const directory = target.create ? job.scope : job.targets.get(target.sessionId)?.cwd;
        if (!directory || !match?.paths?.includes(directory) || match.paths.length !== job.workspace.paths.length ||
            (job.decision.source === 'workspace' && workspaceTarget(job.text, match, candidates)?.id !== target.sessionId)) {
          throw routeError(409, '工作区已变化，请重新选择。');
        }
      }
      const session = target.create
        ? resume ?? await launch(
          { harness: target.harness, title: target.title, cwd: job.cwd, category: target.category,
            ...(target.harness === job.preferred && job.launchOptions), ...(job.temporary && { temporary: true }) },
          { automaticTitle: !job.named && !job.temporary, ...(job.useStartup && { useStartup: true }),
            ...(job.workspace && { verifyDirectory: true }), ...((job.categorize || job.skipCategory) && { separateCategory: true }) },
        )
        : current.find(item => item.id === target.sessionId && item.state !== 'finished');
      if (!session) throw routeError(409, '目标会话已经结束，请重新归线。');
      if (Boolean(session.temporary) !== job.temporary) throw routeError(409, '目标会话已变化，请重新发送。');

      if (!target.create) {
        const expected = job.targets.get(session.id);
        if (!expected || session.createdAt !== expected.createdAt) throw routeError(409, '目标会话已变化，请重新发送。');
        if (session.revision !== expected.revision || session.harness !== expected.harness) {
          throw routeError(409, '目标会话已切换工具，请重新发送。');
        }
        if (session.cwd !== expected.cwd) throw routeError(409, '会话的工作目录已变化，请重新发送。');
      } else if (job.scope && session.cwd !== job.scope) {
        throw routeError(409, '会话的工作目录已变化，请重新发送。');
      }
      let reference;
      if (referenceKey) {
        // Never pass the excerpt through planning, classification, summaries or terminal input.
        const { validateReference, matchesNativeReference } = await import('../../public/extensions/context-excerpt.mjs');
        const source = current.find(item => !item.temporary && item.id === body.reference?.source);
        reference = validateReference(body.reference, source, session, job.text);
        const stale = () => routeError(409, '引用已失效，原文未发送。');
        if (!reference || !canReference() || !readReference) throw stale();
        // Only a confirmed excerpt warrants a fresh read. Never trust a tab's
        // timestamp, clipped text or cached ownership after a thread switch.
        let snapshot;
        try { snapshot = await readReference(source); }
        catch { throw stale(); }
        if (!canReference() || !matchesNativeReference(body.reference, source, snapshot)) throw stale();
      }
      let result;
      // Only adapters that verify the live prompt may submit a first message.
      const managedStart = images.length > 0 || ['antigravity', 'claude'].includes(session.harness) ||
        (session.chat && ['pi', 'trae'].includes(session.harness)) ||
        (session.harness === 'codex' && session.chat && job.inbox && job.decision.action === 'create' && job.decision.mode === 'model');
      if (target.create && !managedStart) {
        // A newly started native harness may show an authorization or startup dialog.
        result = { delivery: 'draft', message: '会话已新建。原文已保留，终端就绪后可以继续。' };
      } else {
        submitting = true;
        if (reference) result = await deliver(session, job.text, images, { reference });
        else if (resume) result = await deliver(session, job.text, images, { startupThreadId });
        else if (target.create) result = await deliver(session, job.text, images, { created: true });
        else if (images.length) result = await deliver(session, job.text, images);
        else result = await deliver(session, job.text);
      }
      if (job.inbox && !job.temporary && result.delivery === 'sent') {
        recordTurn?.(session, job.text, images.length > 0);
        // A verified native queue entry is also a real send. Drafts, plans
        // and retries of a cached receipt must not create or renew a hint.
        if (images.length) {
          const { id, createdAt, revision, harness, cwd } = session;
          lastImage = { id, createdAt, revision, harness, cwd, expiresAt: Date.now() + IMAGE_CONTEXT_MS };
        } else if (lastImage?.id !== session.id || job.currentOnly) {
          lastImage = undefined;
        }
      }
      if (!job.temporary && result.delivery === 'sent' && result.queued !== true) {
        const textSummary = routeSummary(job.text, 130) || (job.imageCount ? '图片消息' : '');
        const savedSummary = [session.summary?.slice(-110), textSummary].filter(Boolean).join(' · ');
        const category = job.inbox && !session.category && job.decision.category;
        const saved = await remember(session.id, savedSummary, category || undefined).catch(() => null);
        if (saved) session.category = saved;
      }
      if (!resume && job.categorize && !session.category && (target.create || result.delivery === 'sent')) {
        // A slow or offline folder model must never delay or retry delivery.
        void Promise.resolve().then(job.categorize).then(category => {
          if (category) return saveCategory(session.id, category);
        }).catch(() => { /* Keep unclassified on failure. Never retry a sent turn. */ });
      }
      if (!resume && target.create && session.harness === 'codex' && session.chat &&
          result.delivery === 'draft' && result.waitingFor === 'codex-startup' && !result.fillUnknown) {
        job.pendingStartup = session;
      }
      const { summary, recap, ...publicSession } = session;
      return { session: publicSession, ...result };
    })().catch(error => {
      // Cache failures with the same target and attachment fingerprint too.
      // A lost receipt must never lead to another launch or send.
      const unsent = !submitting || error?.delivery === 'not_sent';
      const fallback = unsent ? '无法准备目标会话，请稍后再试。' : '未能确认发送结果，请先查看目标会话。';
      const detail = error?.status ? error.message : fallback;
      const failure = routeError(error?.status || 502, unsent ? '消息未发送。' + detail : detail);
      failure.delivery = unsent ? 'not_sent' : 'unknown';
      throw failure;
    }).finally(() => { job.inProgress = false; });
    return job.result;
  }

  async function prefill({ routeId, sessionId }, write) {
    expirePlans();
    const job = jobs.get(routeId);
    if (!job?.result) throw routeError(404, '找不到这条待填入的归线。');
    const result = await job.result;
    if (result.session.id !== sessionId || result.delivery !== 'draft' || result.autoFill !== true) {
      throw routeError(409, '此归线无法填入目标终端。');
    }
    const text = job.imageCount ? result.nativeInput : job.text;
    if (typeof text !== 'string' || !text.trim() || (job.imageCount && text === job.text)) {
      throw routeError(409, '归线原文或图片尚未准备好。');
    }
    if (job.prefill) return job.prefill;

    job.inProgress = true;
    job.prefill = Promise.resolve().then(() => write(result.session, text)).then(receipt => {
      if (!['filled', 'draft', 'unknown'].includes(receipt?.status)) throw new Error('Invalid prefill receipt');
      return { status: receipt.status, ...(typeof receipt.message === 'string' && { message: receipt.message }) };
    }).catch(() => ({
      status: 'unknown', message: '未确认原文是否填入，请先查看目标终端。',
    })).finally(() => { job.inProgress = false; });
    return job.prefill;
  }

  return { plan, dispatch, prefill, probe };
}
