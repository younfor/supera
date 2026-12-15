// Transport permissions only. A paired browser still needs the workspace
// setting, an owned live session and the operation's own checks on the server.
const grants = new Map([
  ['codex-auto-review',  { setting: 'local' }],
  ['codex-http',         { setting: 'paired' }],
  ['workspace-routing',  { setting: 'paired' }],
  ['retrieval',          { setting: 'paired' }],
  ['temporary',          { setting: 'paired' }],
  ['shared-context',     { setting: 'paired' }],
  ['relay-notes',        { setting: 'paired' }],
  ['category-review',    { setting: 'paired', operation: 'paired' }],
  ['related',            { setting: 'paired', operation: 'paired' }],
  ['session-message',    { setting: 'paired', operation: 'paired' }],
  ['subtasks',           { setting: 'paired', operation: 'paired' }],
  ['permissions',        { setting: 'paired', operation: 'paired' }],
  ['approvals',          { setting: 'paired', operation: 'paired' }],
  ['changes',            { setting: 'paired', operation: 'paired' }],
  ['available-terminals', { setting: 'local' }],
  ['project-files',      { setting: 'local', operation: 'local' }],
  ['worktrees',          { setting: 'local', operation: 'local' }],
]);

// Reserve extension API paths, not static /extensions/*.mjs assets. Unknown
// methods, subpaths and future modules must never reach a paired upstream.
export function extensionRequest(method, pathname) {
  if (!pathname.startsWith('/api/') || !pathname.includes('/extensions')) return null;
  const setting = method === 'PATCH' && /^\/api\/settings\/extensions\/([a-z-]+)$/.exec(pathname);
  const operation = method === 'POST' && /^\/api\/sessions\/(t[0-9a-z]+)\/extensions\/([a-z-]+)$/.exec(pathname);
  const id = setting ? setting[1] : operation?.[2];
  const grant = grants.get(id);
  const access = setting ? grant?.setting : grant?.operation;
  if (access !== 'local' && access !== 'paired') return { access: 'denied' };
  return { id, session: operation?.[1], access };
}
