export const apiVersion = 1;

// Browsing, completing and accepting a typed path all use the same base.
// Keep the text as entered; the server resolves symlinks, ~ and "..".
export function folderPath(input, base) {
  if (!input || input === '~' || input.startsWith('~/') || input.startsWith('/')) return input;
  return (base || '~').replace(/\/+$/, '') + '/' + input;
}

// Only rank children of the requested parent. Never walk the filesystem.
export function splitFolder(input, base) {
  if (input === '~') return { parent: '~', query: '' };
  const index = input.lastIndexOf('/');
  const prefix = input.slice(0, index + 1);
  const path = folderPath(prefix, base) || base || '~';
  return { parent: path.replace(/\/+$/, '') || '/', query: input.slice(index + 1) };
}

function normalized(text) {
  return text.normalize('NFKD').toLowerCase().replace(/\p{M}/gu, '');
}

export function matchFolders(entries, text) {
  const query = normalized(text);
  if (!query) return entries;
  const matches = [];
  for (const entry of entries) {
    const name = normalized(entry.name);
    const offset = name.indexOf(query);
    if (offset >= 0) {
      matches.push({ entry, score: name === query ? 0 : offset === 0 ? 1 : 2, gap: offset });
      continue;
    }
    let first = -1, last = -1;
    for (const char of query) {
      last = name.indexOf(char, last + 1);
      if (last < 0) break;
      if (first < 0) first = last;
    }
    if (last >= 0) matches.push({ entry, score: first === 0 ? 3 : 4, gap: last - first });
  }
  return matches.sort((a,b) => a.score - b.score || a.gap - b.gap ||
    a.entry.name.length - b.entry.name.length).map(m => m.entry);
}

export function activate({ register }) { register({ splitFolder, matchFolders, folderPath }); }
