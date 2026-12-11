import { randomUUID } from 'node:crypto';

const PLAN_LIFETIME_MS = 10 * 60_000;
const MAX_PLANS = 256;
const MAX_SESSIONS = 24;

function routeError(status, message) {
  return Object.assign(new Error(message), { status });
}

function routeSummary(text, max) {
  return Array.from(text.replace(/\s+/g, ' ').trim()).slice(0, max).join('');
}

export function createRouteControl({ router, harnesses, inventory, launch, deliver, remember, readProject }) {
  const jobs = new Map();
  const allowedHarnesses = harnesses.filter(item => item.executable && item.id !== 'shell');

  function expirePlans() {
    const now = Date.now();
    for (const [id, job] of jobs) {
      if (job.expiresAt <= now && !job.inProgress) jobs.delete(id);
    }
  }

  async function plan({ text, currentSessionId, defaultHarness }) {
    if (typeof text !== 'string' || !text.trim() || text.length > 60_000) {
      throw routeError(400, '请输入要归线的消息，最多 60,000 个字符。');
    }
    if (allowedHarnesses.length === 0) throw routeError(409, '没有可用的 Codex、Claude Code 或 Pi。');
    expirePlans();
    if (jobs.size >= MAX_PLANS) throw routeError(503, '待处理的归线过多，请等待已有发送完成。');
    const id = randomUUID();
    jobs.set(id, { inProgress: true });
    try {
      const eligible = (await inventory({ currentSessionId, includeRecaps: true })).filter(session =>
        session.state !== 'finished' && allowedHarnesses.some(harness => harness.id === session.harness));
      const foreground = eligible.find(session => session.id === currentSessionId);
      const sessions = [foreground, ...eligible.slice().reverse().filter(session => session.id !== foreground?.id)]
        .filter(Boolean).slice(0, MAX_SESSIONS);
      const harnessIds = allowedHarnesses.map(harness => harness.id);
      const preferred = harnessIds.includes(defaultHarness) ? defaultHarness : (foreground?.harness || harnessIds[0]);
      const project = await readProject?.(foreground?.cwd);
      const decision = await router.decide({
        text,
        currentSessionId: foreground?.id,
        defaultHarness: preferred,
        harnesses: harnessIds,
        sessions,
        ...(project && { project }),
      });
      jobs.set(id, { text, decision, preferred, cwd: foreground?.cwd, expiresAt: Date.now() + PLAN_LIFETIME_MS });
      return { routeId: id, ...decision };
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
      return { create: true, harness: chosen, title: routeSummary(job.text, 24) };
    }
    throw routeError(400, '请选择候选会话或新建会话。');
  }

  async function dispatch(body) {
    expirePlans();
    const job = jobs.get(body.routeId);
    if (!job?.decision) throw routeError(404, '这条归线已过期，请用保留的原文重新归线。');
    const target = pick(job, body);
    const key = JSON.stringify(target);
    if (job.result) {
      if (job.target !== key) throw routeError(409, '这条消息已有投递目标。');
      return job.result;
    }
    job.target = key;
    job.inProgress = true;
    job.result = (async () => {
      const session = target.create
        ? await launch(
          { harness: target.harness, title: target.title, cwd: job.cwd, category: target.category },
          { automaticTitle: true },
        )
        : (await inventory()).find(item => item.id === target.sessionId && item.state !== 'finished');
      if (!session) throw routeError(409, '目标会话已经结束，请重新归线。');

      // A newly started native harness may show authorization or startup dialogs.
      // Hold the exact draft until the user sees that terminal's prompt.
      const result = target.create
        ? { delivery: 'draft', message: '会话已新建。原文已保留，终端就绪后可以继续。' }
        : await deliver(session, job.text);
      if (result.delivery === 'sent' && result.queued !== true) {
        const savedSummary = [session.summary?.slice(-110), routeSummary(job.text, 130)].filter(Boolean).join(' · ');
        await remember(session.id, savedSummary).catch(() => {});
      }
      const { summary, recap, ...publicSession } = session;
      return { session: publicSession, ...result };
    })().finally(() => { job.inProgress = false; });
    return job.result;
  }

  return { plan, dispatch };
}
