import { createHash, createHmac, randomBytes } from 'node:crypto';
import { constants } from 'node:fs';
import { open, realpath } from 'node:fs/promises';
import { homedir } from 'node:os';
import { basename, join } from 'node:path';
import { MAX_IMAGE_BYTES, MAX_ROUTE_IMAGES, matchesImageType } from './image-format.mjs';

// Never serialize media into the transcript, index, handoff or model inputs.
// Cached histories keep just the fingerprints. On a separate image request
// the native reader can supply the bytes from that exact conversation again.
const sources = new WeakMap();
const types = { png: 'image/png', jpg: 'image/jpeg', webp: 'image/webp' };

function inline(part, read) {
  const url = part.url ?? part.image_url?.url;
  const prefix = typeof url === 'string' && /^data:(image\/(?:png|jpeg|webp));base64,/.exec(url);
  const type = prefix ? prefix[1] : part.source?.media_type ?? part.mimeType;
  const data = prefix ? url.slice(prefix[0].length) : part.source?.data ?? part.data;
  if (!Object.values(types).includes(type) || typeof data !== 'string' || !data ||
      data.length > 4 * Math.ceil(MAX_IMAGE_BYTES / 3)) return null;
  const key = createHash('sha256').update(data).digest('hex');
  return { type, key, ...(read && { data }) };
}

export function userImages(message, parts, read = false) {
  if (message.role !== 'user' || !Array.isArray(parts)) return message;
  const images = parts.filter(p => p && !p.thought && ['image', 'Image', 'localImage', 'input_image'].includes(p.type));
  if (!images.length) return message;
  if (!message.text.trim()) message.text = '[图片 ×' + images.length + ']';
  sources.set(message, images.slice(0, MAX_ROUTE_IMAGES).map(p => inline(p, read)));
  return message;
}

export function uploadedImages(message, media) {
  if (Array.isArray(media) && media.length) {
    sources.set(message, media.slice(0, MAX_ROUTE_IMAGES).map(item =>
      typeof item?.uri === 'string' && item.uri.length < 4096 ? { uri: item.uri, type: item.mime_type } : null));
  }
  return message;
}

function upload(root, thread, item) {
  if (!item || !/^[a-f0-9-]{36}$/i.test(thread)) return null;
  const name = basename(item.uri);
  const match = /^uploaded_media_(?:\d+_)?\d+\.(png|jpg|webp)$/.exec(name);
  if (!match || types[match[1]] !== item.type) return null;
  const path = join(root, 'brain', thread, '.user_uploaded', name);
  return item.uri === path ? { root, path, type: item.type, key: name } : null;
}

async function fileBytes({ root, path }) {
  // Reject aliases even when the symlink points to another owned chat.
  if (await realpath(path) !== join(await realpath(root), path.slice(root.length))) return;
  const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const info = await file.stat();
    if (!info.isFile() || info.nlink !== 1 || info.uid !== process.getuid() ||
        info.size < 1 || info.size > MAX_IMAGE_BYTES) return;
    const data = Buffer.alloc(info.size);
    if ((await file.read(data)).bytesRead === info.size) return data;
  } finally {
    await file.close();
  }
}

function identity(t) {
  return [t.address, t.created_ms, t.pid, t.labels['supera.harness'], t.link?.info.stamp];
}

export function createChatImages(env) {
  const secret = randomBytes(32);
  const root = join(env.HOME || homedir(), '.gemini', 'antigravity-cli');
  const staged = new Map();
  const reading = new Map();
  const digest = value => createHmac('sha256', secret).update(JSON.stringify(value)).digest('hex');

  // Claude and Pi also accept plain file references. Do not open paths
  // from a message. Only exact prompts we staged for this terminal qualify.
  function remember(terminal, text, files, images) {
    const key = digest([...identity(terminal), text.trim()]);
    if (staged.size >= 256) staged.delete(staged.keys().next().value);
    staged.set(key, files.map((path, i) => ({
      root: env.XDG_RUNTIME_DIR, path, type: images[i].type, key: basename(path),
      hash: createHash('sha256').update(images[i].data, 'base64').digest('hex'),
    })));
  }

  function project(terminal, snapshot, target) {
    const thread = snapshot.threadId;
    if (!thread) return {};
    const id = identity(terminal);
    const harness = terminal.labels['supera.harness'];
    let found;
    function message(m) {
      if (m.role !== 'user') return m;
      let list = sources.get(m);
      let text = m.text;
      if (harness === 'antigravity') list = list?.map(item => upload(root, thread, item));
      if ((harness === 'pi' || harness === 'claude') && text.includes('/clipboard-images/')) {
        const files = staged.get(digest([...id, text.trim()]));
        if (files) {
          list = files;
          text = text.trim().split((harness === 'claude' ? '@' : '') + files[0].path)[0].trimEnd();
        }
      }
      if (!list) return m;
      const images = list.map((item, index) => {
        if (!item) return null;
        const token = digest([...id, thread, m.id, index, item.type, item.key]);
        if (token === target) found = item;
        return token;
      });
      return { ...m, text: text || '[图片 ×' + images.length + ']', images };
    }
    const view = { ...snapshot };
    if (snapshot.messages) view.messages = snapshot.messages.map(message);
    if (snapshot.timeline) view.timeline = snapshot.timeline.map(t => ({ ...t, messages: t.messages.map(message) }));
    if (snapshot.richTurns) view.richTurns = snapshot.richTurns.map(t => ({ ...t, userMessages: (t.userMessages || []).map(message) }));
    return { view, found };
  }

  return {
    remember,
    // A caption and attachment count can recur. Only compare files from
    // this thread's validated upload directory, in their original order.
    async matchesUploads(thread, message, images) {
      const items = sources.get(message);
      if (!items?.length || items.length !== images.length) return false;
      for (const [i, item] of items.entries()) {
        const ref = upload(root, thread, item);
        if (!ref || ref.type !== images[i].type) return false;
        const bytes = await fileBytes(ref).catch(() => null);
        if (!bytes?.equals(Buffer.from(images[i].data, 'base64'))) return false;
      }
      return true;
    },
    // Several thumbnails can enter the viewport together. Share only an
    // in-flight native read, never reuse a previous thread's image bytes.
    async load(terminal, token, readHistory) {
      const key = digest(identity(terminal));
      let pending = reading.get(key);
      if (!pending) {
        pending = readHistory(terminal, { readImage: true }).finally(() => reading.delete(key));
        reading.set(key, pending);
      }
      return this.read(terminal, await pending, token);
    },
    history: (terminal, snapshot) => project(terminal, snapshot).view ?? snapshot,
    async read(terminal, snapshot, token) {
      const { found } = project(terminal, snapshot, token);
      if (!found) return;
      const bytes = found.path ? await fileBytes(found).catch(() => null) : Buffer.from(found.data || '', 'base64');
      if (!bytes?.length || bytes.length > MAX_IMAGE_BYTES || !matchesImageType(found.type, bytes)) return;
      if (found.hash && createHash('sha256').update(bytes).digest('hex') !== found.hash) return;
      return { type: found.type, bytes };
    },
  };
}
