import { access, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

// Only built-in modules. State belongs to this private SuperA workspace,
// and disabled tools cannot be invoked by a tab with stale preferences.
const catalog = {
  temporary: null,
  'codex-http': null,
  'shared-context': null,
  worktrees: async (terminal, body, signal, session) => {
    const { reviewWorktrees } = await import('./worktrees.mjs');
    return reviewWorktrees(terminal, body, signal, session);
  },
  'project-files': async (terminal, body, signal, session) => {
    const { projectFiles } = await import('./project-files.mjs');
    return projectFiles(terminal, body, signal, session);
  },
  changes: async (terminal, body, signal) => {
    const { reviewChanges } = await import('./workspace-changes.mjs');
    return reviewChanges(terminal, body, signal);
  },
};

// Preserve the original marker polarity for existing readers: an absent
// .enabled file can also mean the user explicitly switched the feature off.
const legacyOptIn = new Set(['temporary', 'codex-http', 'shared-context', 'worktrees', 'project-files', 'changes']);

function reject(message, status) {
  throw Object.assign(new Error(message), { status });
}

export async function workspaceExtensions(home, defaults = {}, optIn = {}) {
  const modules = new Map();
  for (const [id, run] of Object.entries({ ...catalog, ...optIn, ...defaults })) {
    const defaultOn = Object.hasOwn(defaults, id) || (!legacyOptIn.has(id) && !Object.hasOwn(optIn, id));
    const path = join(home, 'extension-' + id + (defaultOn ? '.disabled' : '.enabled'));
    const changed = await access(path).then(() => true, error => {
      if (error.code !== 'ENOENT') throw error;
      return false;
    });
    modules.set(id, { enabled: changed !== defaultOn, defaultOn, path, run, active: new Set(), saving: false });
  }

  function lookup(id) {
    const plugin = modules.get(id);
    if (!plugin) reject('没有这个扩展。', 404);
    return plugin;
  }

  return {
    preferences: () => Object.fromEntries([...modules].map(([id, p]) => [id, p.enabled])),
    async configure(id, enabled) {
      const p = lookup(id);
      if (typeof enabled !== 'boolean') reject('请选择是否开启扩展。', 400);
      if (p.saving) reject('正在保存设置。', 409);
      p.saving = true;
      try {
        if (enabled !== p.defaultOn) await writeFile(p.path, '', { mode: 0o600, flag: 'a' });
        else await rm(p.path, { force: true });
        p.enabled = enabled;
        if (!enabled) for (const controller of p.active) controller.abort();
      } finally { p.saving = false; }
    },
    async invoke(id, session, body, signal) {
      const p = lookup(id);
      if (typeof p.run !== 'function') reject('没有这个扩展操作。', 404);
      if (!p.enabled || p.saving) reject('请先在设置中开启此扩展。', 403);
      if (p.active.size >= 4) reject('正在读取工作区，请稍后刷新。', 429);
      const controller = new AbortController();
      p.active.add(controller);
      const cancellation = AbortSignal.any([signal, controller.signal]);
      try {
        const terminal = await session();
        cancellation.throwIfAborted();
        const result = await p.run(terminal, body, cancellation, session);
        cancellation.throwIfAborted();
        return result;
      } finally { p.active.delete(controller); }
    },
  };
}
