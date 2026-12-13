// SUPERA_HC=/path/to/hc node bench/worktrees-native.mjs
// Real isolated core, two idle shells, one throwaway git init. No checkout
// or worktree creation, no external model, no input sent to either shell.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { groupSessions } from '../public/extensions/worktrees.mjs';
import { nativeFixture } from './native-fixture.mjs';

await nativeFixture(async ({ request, cwd, url }) => {
  const repo = join(cwd, 'Project');
  const sub = join(repo, 'src');
  await mkdir(sub, { recursive: true });
  execFileSync('git', ['init', '-q', '-b', 'main'], {
    cwd: repo, env: { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' },
  });
  const head = () => readFile(join(repo, '.git/HEAD'), 'utf8');
  const initial = await head();
  for (const path of [repo, sub]) await request('sessions', { harness: 'shell', cwd: path });
  const { sessions } = await request('sessions');
  const target = sessions.find(session => session.cwd === sub);
  const settings = 'settings/extensions/worktrees';
  const action = 'sessions/' + target.id + '/extensions/worktrees';
  const identity = { cwd: sub, harness: 'shell', createdAt: target.createdAt, revision: '' };
  async function local(path, body, status = 200) {
    const response = await fetch(url + '/api/' + path, {
      method: path === settings ? 'PATCH' : 'POST', redirect: 'error', signal: AbortSignal.timeout(7000),
      headers: { Origin: url, 'Content-Type': 'application/json', 'X-SuperA-Local': '1' },
      body: JSON.stringify(body),
    });
    assert.equal(response.status, status);
    return response.json();
  }
  await request(settings, { enabled: true }, { method: 'PATCH', status: 403 });
  await local(action, identity, 403);
  await local(settings, { enabled: true });
  await request(action, identity, { status: 403 });
  const start = performance.now();
  const { items } = await local(action, identity);
  const ms = Math.round(performance.now() - start);
  assert.equal(items.length, 1);
  assert.equal(items[0].branch, 'main');
  assert.equal(items[0].current, true);
  assert.equal(groupSessions(items, sessions).get(repo).length, 2);
  const choice = { ...identity, choice: items[0].choice };
  assert.deepEqual(await local(action, choice), { cwd: repo });
  await local(action, { ...choice, createdAt: target.createdAt + 1 }, 409);
  await local(settings, { enabled: false });
  await local(action, choice, 403);
  assert.equal(initial, await head());
  assert.deepEqual((await request('sessions')).sessions.map(s => s.id).sort(), sessions.map(s => s.id).sort());
  console.log('Worktrees · one Git branch, two idle shells, local-only reads, no new terminals. First list ' + ms + ' ms.');
});
