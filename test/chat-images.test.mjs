import test from 'node:test';
import assert from 'node:assert/strict';
import { appendFile, mkdir, mkdtemp, open, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createChatImages, userImages } from '../src/native/chat-images.mjs';
import { readClaudeHistory } from '../src/native/claude-hook.mjs';
import { imagePlan } from '../src/native/image-submit.mjs';

const data = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4z8DwHwAFAAH/iZk9HQAAAABJRU5ErkJggg==';
const type = 'image/png';
const image = { type, data };
const bytes = Buffer.from(data, 'base64');
const t1 = { address: 't1', created_ms: 1, pid: 2, labels: { 'supera.harness': 'claude' } };
const line = entry => JSON.stringify({ sessionId: 'test', ...entry }) + '\n';

test('inline images are bound to the prompt, exclude remote links, tools and arbitrary local paths', async () => {
  const previews = createChatImages({});
  const m = { id: 'message', role: 'user', text: 'Hello' };
  const parts = [{ type: 'image', url: 'data:image/png;base64,' + data },
    { type: 'image', url: 'https://not-an-image.invalid/' }, { type: 'localImage', path: '/private/picture.png' },
    { type: 'image', source: { media_type: type, data }, thought: true }];
  const snapshot = { threadId: 'test', messages: [userImages(m, parts, true), userImages({ ...m, role: 'assistant' }, parts)] };
  const view = previews.history(t1, snapshot);
  assert.equal(view.messages[1].images, undefined);
  const [key, ...rest] = view.messages[0].images;
  assert.deepEqual(rest, [null, null]);
  assert.ok(!JSON.stringify(view).includes(data));
  assert.deepEqual(await previews.read(t1, snapshot, key), { bytes, type });
  assert.equal(await previews.read({ ...t1, address: 't2' }, snapshot, key), undefined);
  assert.equal(await previews.read(t1, { ...snapshot, messages: [] }, key), undefined);
  assert.equal(await previews.read(t1, snapshot, 'x'.repeat(64)), undefined);
});

test('Claude image-only turns and queued follow-ups survive incremental reads without caching payloads', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'supera-user-image-'));
  const path = join(dir, 'log');
  const prompt = [{ type: 'image', source: { type: 'base64', media_type: type, data } }];
  await writeFile(path, line({ type: 'user', uuid: 'one', message: { role: 'user', content: prompt } }));
  const file = await open(path);
  t.after(async () => { await file.close(); await rm(dir, { recursive: true }); });
  const read = async flag => ({ threadId: 'test', ...await readClaudeHistory(file, await file.stat(), 'test', () => '', flag) });
  const previews = createChatImages({});
  const first = previews.history(t1, await read(false)).timeline[0].messages[0];
  assert.equal(first.text, '[图片 ×1]');
  await appendFile(path, line({ type: 'attachment', uuid: 'two', attachment: {
    type: 'queued_command', commandMode: 'prompt', humanTurn: true, origin: { kind: 'human' }, prompt,
  } }));
  const history = await read(false);
  const [one, two] = previews.history(t1, history).timeline[0].messages;
  assert.deepEqual(first.images, one.images);
  assert.notEqual(one.images[0], two.images[0]);
  assert.equal(await previews.read(t1, history, one.images[0]), undefined);
  assert.deepEqual(await previews.read(t1, await read(true), two.images[0]), { type, bytes });
});

test('file references only resolve after the exact message was staged for this terminal', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'supera-staged-'));
  t.after(() => rm(dir, { recursive: true }));
  const previews = createChatImages({ XDG_RUNTIME_DIR: dir });
  const folder = join(dir, 'clipboard-images');
  await mkdir(folder);
  const path = join(folder, 'original.png');
  await writeFile(path, bytes);
  const text = imagePlan('claude', [path], 'look').nativeInput;
  const snapshot = { threadId: 'test', messages: [{ id: 'm', role: 'user', text }] };
  assert.equal(previews.history(t1, snapshot).messages[0].images, undefined);
  previews.remember(t1, text, [path], [image]);
  const result = previews.history(t1, snapshot).messages[0];
  assert.equal(result.text, 'look');
  assert.deepEqual(await previews.read(t1, snapshot, result.images[0]), { type, bytes });
  assert.equal(previews.history({ ...t1, pid: 3 }, snapshot).messages[0].images, undefined);
  await writeFile(path, Buffer.concat([bytes, bytes]));
  assert.equal(await previews.read(t1, snapshot, result.images[0]), undefined);
});

test('concurrent thumbnails share the native read but subsequent visits recheck it', async () => {
  const previews = createChatImages({});
  const parts = Array(2).fill({ type: 'image', mimeType: type, data });
  const prompt = userImages({ id: 'q', role: 'user', text: '' }, parts, true);
  const view = { threadId: 'test', messages: [prompt] };
  const keys = previews.history(t1, view).messages[0].images;
  let calls = 0;
  const read = async () => ++calls === 1 ? view : {};
  assert.deepEqual(await Promise.all(keys.map(key => previews.load(t1, key, read))), [{ type, bytes }, { type, bytes }]);
  assert.equal(await previews.load(t1, keys[0], read), undefined);
  assert.equal(calls, 2);
});
