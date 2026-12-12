import { createHmac, randomBytes } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { identifyThread } from './chat.mjs';

const secret = randomBytes(32);
const records = new Map();
const lifetime = 120_000;

function reject(message, status = 409) {
  throw Object.assign(new Error(message), { status });
}

async function idle(rpc) {
  const { thread, view, hasActiveSubagent } = await identifyThread(rpc);
  if (!thread || view.status !== 'ready' || hasActiveSubagent) reject('请等当前任务和子任务结束后再修改权限。');
  return thread.id;
}

// Bind each short-lived choice to what the user actually inspected. A handoff,
// a different loaded thread or a native permission change invalidates the menu.
function describe(socket, revision, state, issued) {
  const { thread, approvalPolicy, approvalsReviewer, sandbox, activePermissionProfile, cwd } = state;
  const scope = sandbox?.type;
  if (!['readOnly', 'workspaceWrite', 'dangerFullAccess'].includes(scope) ||
      !['user', 'auto_review', 'guardian_subagent'].includes(approvalsReviewer) || !approvalPolicy) {
    reject('当前 Codex 权限配置请在终端中管理。');
  }
  const key = JSON.stringify([socket, revision, thread.id, cwd]);
  const record = records.get(key);
  const hash = createHmac('sha256', secret)
    .update(JSON.stringify([key, record?.version, thread.updatedAt, issued, approvalPolicy, approvalsReviewer, sandbox, activePermissionProfile]))
    .digest('base64url');
  const mode = scope === 'dangerFullAccess' ? (approvalPolicy === 'never' ? 'full' : 'custom')
    : approvalPolicy !== 'on-request' ? 'custom' : approvalsReviewer === 'user' ? 'manual' : 'auto';
  const restore = record?.sandbox || {
    type: 'workspaceWrite', writableRoots: [], networkAccess: false, excludeTmpdirEnvVar: false, excludeSlashTmp: false,
  };
  return { key, restore, view: { mode, scope, restricted: scope === 'dangerFullAccess' ? restore.type : scope, token: issued + '.' + hash } };
}

export async function sessionPermissions({ rpc, socket, body, verify, checkSignal }) {
  const { action, mode, revision, token, confirmFull } = body;
  if (!['inspect', 'set'].includes(action) || typeof revision !== 'string' ||
      (action === 'set' && (!['manual', 'auto', 'full'].includes(mode) || typeof token !== 'string' ||
        (mode === 'full' ? confirmFull !== true : confirmFull != null)))) reject('权限选项或确认无效。', 400);
  const threadId = await idle(rpc);
  if (action === 'set' && !(await verify())) reject('会话已变化，请重新查看。');
  async function read() {
    let state;
    try {
      state = await rpc.request('thread/resume', { threadId, excludeTurns: true });
    } catch (error) {
      if (error.reason === 'unmaterialized') reject('发送第一条消息后，即可在这里调整权限。');
      throw error;
    }
    if (state.thread?.id !== threadId) reject('会话已变化，请重新查看。');
    return state;
  }
  const state = await read();
  const issued = action === 'inspect' ? Date.now() : Number(token.split('.')[0]);
  const { key, restore, view } = describe(socket, revision, state, issued);
  if (action === 'inspect') return view;
  if (view.token !== token || Date.now() - issued > lifetime || issued > Date.now()) reject('权限已变化或菜单已过期，请重新查看。');
  if (view.mode === mode) return view;

  const full = mode === 'full';
  const leavingFull = view.scope === 'dangerFullAccess';
  // Omit sandboxPolicy on ordinary reviewer changes, preserving native restrictions.
  const sandboxPolicy = full ? { type: 'dangerFullAccess' } : leavingFull ? restore : undefined;
  const record = records.get(key);
  const profile = !full && leavingFull && record?.profile;
  if (await idle(rpc) !== threadId) reject('会话已变化，请重新查看。');
  checkSignal();
  await rpc.request('thread/settings/update', {
    threadId, approvalPolicy: full ? 'never' : 'on-request', approvalsReviewer: mode === 'auto' ? 'auto_review' : 'user',
    ...(profile ? { permissions: profile } : sandboxPolicy && { sandboxPolicy }),
  });
  // Reset prior menu tokens even if the user later returns to the same mode.
  // Persist no grants. Keep only the restricted profile to restore on exit.
  const prior = leavingFull ? record : { sandbox: state.sandbox, profile: state.activePermissionProfile?.id };
  records.delete(key);
  records.set(key, { ...(full && prior), version: randomBytes(12).toString('hex') });
  if (records.size > 128) records.delete(records.keys().next().value);
  const after = await read();
  const applied = describe(socket, revision, after, Date.now()).view;
  if (applied.mode !== mode || (profile && after.activePermissionProfile?.id !== profile) ||
      !isDeepStrictEqual(after.sandbox, sandboxPolicy || state.sandbox)) {
    reject('Codex 返回的权限与选择不符，请重新查看。');
  }
  return applied;
}
