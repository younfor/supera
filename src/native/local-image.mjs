import { constants } from 'node:fs';
import { open, realpath } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { basename, extname, isAbsolute, sep } from 'node:path';
import { matchesImageType } from './image-format.mjs';

const MAX_LOCAL_IMAGE_BYTES = 15 * 1024 * 1024;
const MAX_PATH_CHARS = 2048;
const MIME_BY_EXT = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
};
const BLOCKED_SEGMENTS = new Set(['.ssh', '.gnupg', '.aws', '.kube', '.claude', '.codex']);

function matchesLocalImageMagic(type, bytes) {
  if (type === 'image/gif') {
    const header = bytes.toString('latin1', 0, 6);
    return header === 'GIF87a' || header === 'GIF89a';
  }
  return matchesImageType(type, bytes);
}

export function normalizeLocalImagePath(raw) {
  if (typeof raw !== 'string') return null;
  let value = raw.trim();
  if (!value || value.length > MAX_PATH_CHARS || /[\u0000-\u001f\u007f]/.test(value)) return null;
  if (/^file:\/\//i.test(value)) {
    try {
      const url = new URL(value);
      if (url.hostname && url.hostname !== 'localhost') return null;
      value = decodeURIComponent(url.pathname);
    } catch { return null; }
  }
  if (!isAbsolute(value) || value.includes('\0')) return null;
  const ext = extname(value).toLowerCase();
  if (!MIME_BY_EXT[ext]) return null;
  return { path: value, type: MIME_BY_EXT[ext] };
}

function withinRoot(target, root) {
  if (!root) return false;
  const prefix = root.endsWith(sep) ? root : root + sep;
  return target.startsWith(prefix);
}

function hasBlockedSegment(filePath) {
  return filePath.split(sep).some(segment => BLOCKED_SEGMENTS.has(segment));
}

export async function readLocalImage(rawPath, { allowedRoots } = {}) {
  const parsed = normalizeLocalImagePath(rawPath);
  if (!parsed) return null;
  let target;
  try { target = await realpath(parsed.path); } catch { return null; }
  if (hasBlockedSegment(target)) return null;

  const candidateRoots = allowedRoots || ['/tmp', tmpdir(), homedir()];
  const roots = [];
  for (const root of candidateRoots) {
    if (!root) continue;
    try { roots.push(await realpath(root)); } catch {}
  }
  if (!roots.some(root => withinRoot(target, root))) return null;

  let handle;
  try {
    handle = await open(target, constants.O_RDONLY | constants.O_NONBLOCK);
    const info = await handle.stat();
    if (!info.isFile() || info.size < 8 || info.size > MAX_LOCAL_IMAGE_BYTES) return null;
    const bytes = Buffer.alloc(info.size);
    let offset = 0;
    while (offset < info.size) {
      const { bytesRead } = await handle.read(bytes, offset, info.size - offset, offset);
      if (!bytesRead) break;
      offset += bytesRead;
    }
    if (offset !== info.size) return null;
    if (!matchesLocalImageMagic(parsed.type, bytes)) return null;
    return { type: parsed.type, bytes, name: basename(target) };
  } catch {
    return null;
  } finally {
    await handle?.close().catch(() => {});
  }
}
