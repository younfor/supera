// A private native core and a throwaway Git repository. No agent is launched.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { nativeFixture } from './native-fixture.mjs';

await nativeFixture(async ({ request, cwd }) => {
  const repo = join(cwd, 'supera');
  await mkdir(repo);
  const git = (...args) => execFileSync('git', ['-c', 'core.hooksPath=/dev/null', ...args], { cwd: repo, encoding: 'utf8' });
  const write = text => writeFile(join(repo, 'demo.txt'), text + '\n');
  git('init', '-q');
  await write('original');
  git('add', 'demo.txt');
  git('-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', 'commit', '-qm', 'base');
  await write('staged change');
  git('add', 'demo.txt');
  await write('working change');
  const { session } = await request('sessions', { harness: 'codex', title: 'Demo', cwd: repo });
  const { id, harness, createdAt, revision = '' } = session;
  const diff = (body = {}, status = 200) => request('sessions/' + id + '/extensions/changes',
    { harness, createdAt, cwd: session.cwd, revision, ...body }, { status });
  await diff({}, 403);
  await request('settings/extensions/changes', { enabled: true }, { method: 'PATCH' });
  const { files } = await diff();
  assert.equal(files.length, 2);
  const working = files.find(item => item.group === 'working');
  assert.match((await diff({ file: working.id })).patch, /working change/);
  await write('next change');
  assert.match((await diff({ resume: working.id })).preview.patch, /next change/);
  await diff({ createdAt: createdAt + 1 }, 409);
  await diff({ cwd }, 409);
  assert.equal(git('show', ':demo.txt'), 'staged change\n');
  console.log('Verified native preview, refresh, stale session and folder rejection, and unchanged index.');
}, { stubCodex: true });
