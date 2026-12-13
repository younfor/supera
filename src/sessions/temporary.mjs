// Keep the scope on the native terminal, not in a browser or a preference.
// Switching the feature off only prevents creating more temporary sessions.
export const TEMPORARY = 'supera.temporary';
export const TEMPORARY_TITLE = '临时会话';
export const isTemporary = terminal => terminal?.labels?.[TEMPORARY] === '1';

function reject(status, message) {
  throw Object.assign(new Error(message), { status });
}

export function checkTemporaryCreation(temporary, enabled, createOnly = true) {
  if (typeof temporary !== 'boolean' || (temporary && !createOnly)) {
    reject(400, '请从新会话开启临时对话。');
  }
  if (temporary && !enabled?.()) reject(403, '请先在设置中开启临时对话。');
}

export function checkTemporaryReference(temporary, reference) {
  if (temporary && reference !== undefined) reject(409, '引用已失效，原文未发送。');
}

// Check before cwd, project matching, retrieval and classification. An old
// tab must not accidentally reroute a temporary follow-up as a new task.
export function routeVisible(session, currentSessionId, currentOnly) {
  if (!session.temporary) return true;
  if (session.id !== currentSessionId) return false;
  if (!currentOnly) reject(409, '临时对话只能直接发送，请重新选择会话。');
  return true;
}
