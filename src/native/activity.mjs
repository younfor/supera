// Activity captions are sent to both views. Pick explicit display fields,
// never a serialized tool call, terminal output, patch, or raw shell line.
const kinds = new Map([
  ['commandExecution', 'command'], ['fileChange', 'edit'], ['webSearch', 'search'],
  ['mcpToolCall', 'tool'], ['dynamicToolCall', 'tool'], ['collabAgentToolCall', 'agent'],
  ['imageView', 'image'], ['imageGeneration', 'generate'],
]);
const secret = /(?:\b(?:bearer|authorization|password|passwd|api[_-]?key|access[_-]?token|token|secret|cookie)\s*[:=]|\bbearer\s+\S|(?:sk-|gh[pousr]_|github_pat_|xox[baprs]-)[a-z0-9_-]{8,}|[a-z0-9_-]{40,})/i;
function caption(value) {
  if (typeof value !== 'string' || value.length > 2048 || secret.test(value)) return '';
  const text = value.toWellFormed().replace(/[\p{C}\p{Z}]+/gu, ' ').trim();
  const chars = Array.from(text);
  return chars.length > 160 ? chars.slice(0, 159).join('') + '…' : text;
}

function filename(path) {
  if (typeof path !== 'string') return '';
  const name = path.split(/[\\/]/).filter(Boolean).at(-1);
  return name && name !== '.' && name !== '..' ? caption(name) : '';
}

// File records can be copied by name, so never truncate, normalize or
// display just the basename of a private credential path.
export function artifactName(path) {
  if (typeof path !== 'string' || path.length > 4096 ||
      /(?:^|[\\/])(?:\.env(?:\.|$)|\.ssh\b|\.npmrc\b|\.netrc\b|id_(?:rsa|ed25519)\b|credentials?\b)|\.(?:pem|key|p12|pfx|keystore)\b/iu.test(path)) return;
  const name = path.split(/[\\/]/).at(-1);
  if (!name || name.length > 255 || name === '.' || name === '..' || /\p{C}/u.test(name) || secret.test(name) ||
      name.trim() !== name) return;
  return name;
}

function page(value) {
  if (typeof value !== 'string' || value.length > 8192) return '';
  try {
    const url = new URL(value);
    if (!['https:', 'http:'].includes(url.protocol)) return '';
    const host = url.host.replace(/^www\./, '');
    const path = decodeURI(url.pathname).replace(/\/$/, '');
    return caption(host + path) || caption(host);
  } catch { return ''; }
}

function searchText(value) {
  if (typeof value !== 'string' || value.length > 2048) return '';
  return caption(value.replace(/https?:\/\/\S+/gi, url => page(url)));
}

// Only expose common executables and known operations. In particular, leave
// inline code, environment assignments, arbitrary arguments and headers out.
const programs = /^(git|npm|pnpm|yarn|bun|npx|node|deno|python[\d.]*|pip3?|uv|cargo|go|rustc|ruby|java|make|cmake|swift|xcodebuild|docker|bash|zsh|sh|curl|wget|rg|grep|sed|awk|cat|ls|pwd|find|head|tail|wc|du|df|which|date|echo|printf|jq|tsc|eslint|pytest|vitest|brew|gh)$/;
const operation = /^(?:--version|-v|--help|--test|--check|--stat|--short|--oneline|--no-pager|--cached|--staged|--name-only|status|log|diff|show|branch|rev-parse|ls-files|add|commit|fetch|push|install|ci|run|start|dev|test|build|lint|check|typecheck|format|list|init|exec|pr|view|version)$/;
function command(value) {
  if (typeof value !== 'string') return '';
  const head = value.slice(0, 400).trim().replace(/^(?:\/[\w./-]+\/)?(?:ba|z)?sh\s+-l?c\s+['"]?/, '');
  const [program, ...args] = head.split(/[;&|<>\n]/, 1)[0].trim().replace(/['"]$/, '').split(/\s+/);
  const name = filename(program);
  if (!programs.test(name)) return '';
  const parts = [name];
  for (const arg of args.slice(0, 3)) {
    if (!operation.test(arg)) break;
    parts.push(arg);
  }
  return parts.join(' ');
}

function preview(kind, detail) {
  return detail ? { kind, detail } : { kind };
}

function commandStep(item) {
  const actions = Array.isArray(item.commandActions) ? item.commandActions : [];
  const first = actions[0];
  if (first?.type === 'read') return preview('read', filename(first.name || first.path));
  if (first?.type === 'listFiles') return preview('list', filename(first.path));
  if (first?.type === 'search') return preview('grep', searchText(first.query) || filename(first.path));
  const names = actions.slice(0, 3).map(a => command(a?.command)).filter(Boolean);
  return preview('command', names.join(' · ') || command(item.command));
}

function webStep(item) {
  const action = item.action;
  const url = page(action?.url);
  if (action?.type === 'openPage' || action?.type === 'open_page') return preview('open', url);
  if (action?.type === 'findInPage' || action?.type === 'find_in_page') {
    return preview('find', caption([searchText(action.pattern), url].filter(Boolean).join(' · ')));
  }
  const queries = Array.isArray(action?.queries) ? action.queries.slice(0, 4) : [];
  const text = queries.map(searchText).filter(Boolean).join(' · ');
  return preview('search', caption(text) || searchText(action?.query || item.query));
}

export function codexActivity(item) {
  const kind = kinds.get(item?.type);
  if (!kind) return null;
  if (kind === 'command') return commandStep(item);
  if (kind === 'search') return webStep(item);
  if (kind === 'edit' && item.status === 'completed' && Array.isArray(item.changes)) {
    const names = item.changes.slice(0, 4).map(c => filename(c?.kind?.move_path || c?.path)).filter(Boolean);
    return preview(kind, caption(names.join('、') + (names.length && item.changes.length > 4 ? '…' : '')));
  }
  if (kind === 'image') return preview(kind, filename(item.path));
  if (kind === 'tool' || kind === 'agent') return preview(kind, caption(item.tool));
  return { kind };
}

export function claudeActivity(part) {
  const { name, input } = part;
  switch (name) {
    case 'Bash': return preview('command', command(input?.command));
    case 'Read': return preview('read', filename(input?.file_path));
    case 'Edit': case 'Write': case 'MultiEdit': return preview('edit', filename(input?.file_path));
    case 'WebSearch': return preview('search', searchText(input?.query));
    case 'WebFetch': return preview('open', page(input?.url));
    case 'Grep': case 'Glob': return preview('grep', searchText(input?.pattern));
    default: return preview('tool', caption(name));
  }
}
