import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { normalizeLocalImagePath, readLocalImage } from '../src/native/local-image.mjs';
import { terminalImagePath } from '../public/terminal-links.mjs';

const TINY_PNG = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
  0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
]);

test('normalizeLocalImagePath validates absolute local image paths and file URLs', () => {
  assert.deepEqual(normalizeLocalImagePath('/tmp/demo.png'), { path: '/tmp/demo.png', type: 'image/png' });
  assert.deepEqual(normalizeLocalImagePath('file:///tmp/my%20shot.WEBP'), { path: '/tmp/my shot.WEBP', type: 'image/webp' });
  assert.equal(normalizeLocalImagePath('relative/demo.png'), null);
  assert.equal(normalizeLocalImagePath('/tmp/secret.txt'), null);
  assert.equal(normalizeLocalImagePath('/tmp/vector.svg'), null);
  assert.equal(normalizeLocalImagePath('https://example.com/a.png'), null);
  assert.equal(normalizeLocalImagePath('file://evil.host/tmp/a.png'), null);
});

test('readLocalImage reads verified images inside allowed roots and rejects spoofed or blocked paths', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'supera-local-img-'));
  t.after(() => rm(dir, { recursive: true, force: true }));

  const valid = join(dir, 'ok.png');
  await writeFile(valid, TINY_PNG);
  const loaded = await readLocalImage(valid, { allowedRoots: [dir] });
  assert.equal(loaded?.type, 'image/png');
  assert.equal(loaded?.name, 'ok.png');
  assert.deepEqual(loaded?.bytes, TINY_PNG);

  const spoofed = join(dir, 'fake.png');
  await writeFile(spoofed, 'not actually a png file');
  assert.equal(await readLocalImage(spoofed, { allowedRoots: [dir] }), null);

  const blockedDir = join(dir, '.ssh');
  await mkdir(blockedDir);
  const blocked = join(blockedDir, 'key.png');
  await writeFile(blocked, TINY_PNG);
  assert.equal(await readLocalImage(blocked, { allowedRoots: [dir] }), null);

  assert.equal(await readLocalImage('/etc/hosts', { allowedRoots: [dir] }), null);
});

test('terminalImagePath recognizes absolute local image paths without matching web URLs', () => {
  assert.equal(terminalImagePath('/tmp/supera-composer-mockup.png'), '/tmp/supera-composer-mockup.png');
  assert.equal(terminalImagePath('file:///tmp/shot.jpg'), '/tmp/shot.jpg');
  assert.equal(terminalImagePath('https://example.com/shot.png'), null);
  assert.equal(terminalImagePath('/tmp/notes.md'), null);
  assert.equal(terminalImagePath('shot.png'), null);
});
