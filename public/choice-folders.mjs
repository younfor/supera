// Use the same title comparison as the router. These labels are local hints,
// never recipient keys or part of a model request.
export function choiceFolders(targets) {
  const groups = new Map();
  const labels = new Map();
  for (const target of targets) {
    const title = (target.title || '').normalize('NFKC').toLowerCase().replace(/\s+/gu, ' ').trim();
    if (!groups.has(title)) groups.set(title, []);
    groups.get(title).push(target);
  }
  for (const group of groups.values()) {
    if (group.length < 2) continue;
    const counts = new Map();
    const paths = group.map(({ cwd }) => {
      const parts = (cwd || '').split('/').filter(Boolean);
      const suffixes = [];
      let suffix = '';
      for (const part of parts.reverse()) {
        suffix = suffix ? part + '/' + suffix : part;
        suffixes.push(suffix);
        counts.set(suffix, (counts.get(suffix) || 0) + 1);
      }
      // An absolute path can itself be the suffix of a longer path.
      const full = cwd ? '/' + suffix : '';
      counts.set(full, (counts.get(full) || 0) + 1);
      return [...suffixes, full];
    });
    group.forEach(({ id }, i) => {
      const unique = paths[i].find(path => path && counts.get(path) === 1);
      labels.set(id, unique || '#' + id);
    });
  }
  return labels;
}

// A project name can identify several checkouts even when their task titles
// differ. Compare distinct folders first, then disambiguate duplicate tasks.
export function workspaceFolders(targets) {
  const folders = [...new Set(targets.map(item => item.cwd).filter(Boolean))];
  const labels = choiceFolders(folders.map(cwd => ({ id: cwd, cwd })));
  const counts = new Map();
  const key = item => JSON.stringify([item.cwd, item.title?.normalize('NFKC').toLowerCase().trim()]);
  for (const item of targets) counts.set(key(item), (counts.get(key(item)) || 0) + 1);
  return new Map(targets.map(item => {
    const folder = labels.get(item.cwd) || item.cwd?.split('/').filter(Boolean).at(-1);
    const suffix = counts.get(key(item)) > 1 ? ' · #' + item.id : '';
    return [item.id, folder ? folder + suffix : '#' + item.id];
  }));
}
