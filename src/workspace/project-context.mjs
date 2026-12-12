import { constants } from 'node:fs';
import { lstat, open, realpath } from 'node:fs/promises';
import { homedir } from 'node:os';
import { basename, dirname, isAbsolute, join } from 'node:path';

const CACHE_MS = 60_000;
const MAX_DIRS = 16;
const MAX_CACHE_ENTRIES = 128;
const MAX_MANIFEST_BYTES = 24 * 1024;
const MAX_README_BYTES = 4096;
const README_FILES = ['README.md', 'README', 'README.rst', 'readme.md'];

async function readMetadata(path, maxBytes, prefixOnly = false) {
  let file;
  try {
    file = await open(path, constants.O_RDONLY | constants.O_NONBLOCK | constants.O_NOFOLLOW);
    const info = await file.stat();
    if (!info.isFile() || (info.size > maxBytes && !prefixOnly)) return '';
    const buffer = Buffer.alloc(Math.min(info.size, maxBytes));
    const { bytesRead } = await file.read(buffer, 0, buffer.length, 0);
    return buffer.subarray(0, bytesRead).toString('utf8');
  } catch {
    return '';
  } finally {
    await file?.close().catch(() => {});
  }
}

function metadataText(value, maxChars) {
  if (typeof value !== 'string') return '';
  const cleaned = value
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/\b[a-z][a-z\d+.-]*:\/\/[^\s<>`"']+/gi, '')
    .replace(/\b[\w.-]+@(?:[\w-]+\.)+[\w-]+(?::[^\s<>`"']+)?/g, '')
    .replace(/(?<![\p{L}\p{N}._/])(?:~?\/|[a-z]:[\\/])[^\s<>`"'，。]+/giu, '')
    .replace(/<[^>]*>/g, '')
    .replace(/[\p{C}\p{Z}\s]+/gu, ' ')
    .replace(/[`*]/g, '')
    .trim();
  return Array.from(cleaned).slice(0, maxChars).join('').trimEnd();
}

function projectName(value) {
  const unscoped = typeof value === 'string' ? value.replace(/^@[\w.-]+\//, '') : '';
  const name = metadataText(unscoped, 60);
  return /^[\p{L}\p{N}][\p{L}\p{N} _.+()&-]*$/u.test(name) ? name : '';
}

function projectPurpose(value) {
  const purpose = metadataText(value, 220);
  return /(?:\b(?:api[_-]?key|password|secret|token)\s*[:=]|\b(?:sk-|ghp_|github_pat_)[a-z0-9_-]{12,})/i.test(purpose) ? '' : purpose;
}

async function readPackage(directory) {
  try {
    const data = JSON.parse(await readMetadata(join(directory, 'package.json'), MAX_MANIFEST_BYTES));
    return { name: projectName(data?.name), purpose: projectPurpose(data?.description) };
  } catch {
    return null;
  }
}

async function readTomlProject(directory, filename, sections) {
  const text = await readMetadata(join(directory, filename), MAX_MANIFEST_BYTES);
  let inSection = false;
  let name = '';
  let purpose = '';
  for (const line of text.split(/\r?\n/)) {
    const section = line.match(/^\s*\[([^\]]+)\]\s*(?:#.*)?$/u);
    if (section) {
      if (inSection && name) return { name, purpose };
      inSection = sections.includes(section[1]);
      continue;
    }
    if (!inSection) continue;
    const field = line.match(/^\s*(name|description)\s*=\s*(?:"([^"\\]*)"|'([^']*)')\s*(?:#.*)?$/u);
    if (field?.[1] === 'name') name = projectName(field[2] ?? field[3]);
    if (field?.[1] === 'description') purpose = projectPurpose(field[2] ?? field[3]);
  }
  return { name, purpose };
}

async function readReadme(directory) {
  for (const filename of README_FILES) {
    const text = await readMetadata(join(directory, filename), MAX_README_BYTES, true);
    if (!text) continue;
    const lead = text
      .replace(/^\uFEFF?---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/u, '')
      .replace(/<!--[\s\S]*?-->/g, '')
      .replace(/^ {0,3}(?:```|~~~)[\s\S]*?(?:^ {0,3}(?:```|~~~)[^\r\n]*$|(?![\s\S]))/gm, '');
    const heading = lead.match(/^#\s+([^\r\n]+)$/m) || lead.match(/^([^\r\n]+)\r?\n=+\s*$/m);
    const name = projectName(heading?.[1]);
    const body = heading ? lead.slice(heading.index + heading[0].length) : lead;
    const introduction = body.split(/^ {0,3}#{2,6}[ \t]/m, 1)[0];
    for (const paragraph of introduction.split(/\r?\n[ \t]*\r?\n/u)) {
      if (/^\s*(?:[#>$]|[-*+]\s|[a-z_\d]+\s*=)/iu.test(paragraph)) continue;
      const purpose = projectPurpose(paragraph);
      if (Array.from(purpose.matchAll(/\p{L}/gu)).length >= 12) return { name, purpose };
    }
    if (name) return { name };
  }
  return null;
}

async function inspectProject(cwd) {
  const start = await realpath(cwd).catch(() => '');
  if (!start || !(await lstat(start).catch(() => null))?.isDirectory()) return undefined;
  const directories = [];
  let gitRoot;
  for (let directory = start; directories.length < MAX_DIRS && directory !== homedir(); directory = dirname(directory)) {
    if (directory === dirname(directory)) break;
    directories.push(directory);
    const git = await lstat(join(directory, '.git')).catch(() => null);
    if (git?.isDirectory() || git?.isFile()) {
      gitRoot = directory;
      break;
    }
  }

  const repository = projectName(basename(gitRoot ?? ''));
  for (const directory of directories) {
    const manifest = await readPackage(directory) || {};
    const project = manifest.name ? manifest : await readTomlProject(directory, 'Cargo.toml', ['package']);
    const identified = project.name ? project : await readTomlProject(directory, 'pyproject.toml', ['project', 'tool.poetry']);
    if (!identified.name) continue;
    const readme = await readReadme(directory);
    const headingName = readme?.name?.split(' ')[0];
    const name = headingName?.toLowerCase() === identified.name.toLowerCase() ? headingName : identified.name;
    const purpose = identified.purpose || readme?.purpose;
    return { name, ...(purpose && { purpose }), ...(repository && { repository }) };
  }
  if (gitRoot) {
    for (const directory of directories) {
      const readme = await readReadme(directory);
      if (!readme) continue;
      const name = readme.name || projectName(basename(directory));
      if (name) return { name, ...(readme.purpose && { purpose: readme.purpose }), ...(repository && { repository }) };
    }
  }
  return undefined;
}

export function createProjectReader({ now = Date.now } = {}) {
  const cache = new Map();
  return async function readProject(cwd) {
    if (typeof cwd !== 'string' || !isAbsolute(cwd)) return undefined;
    const cached = cache.get(cwd);
    const timestamp = now();
    if (cached && timestamp < cached.expires) return cached.project;
    cache.delete(cwd);
    if (cache.size >= MAX_CACHE_ENTRIES) cache.delete(cache.keys().next().value);
    const project = inspectProject(cwd);
    cache.set(cwd, { expires: timestamp + CACHE_MS, project });
    return project;
  };
}
