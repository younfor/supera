// A real private core, two idle PTYs, no login or model. This checks the
// identity path independently of the UI smoke's synthetic WebSocket fixture.
import assert from 'node:assert/strict';
import { nativeFixture } from './native-fixture.mjs';
import { recover, snapshot } from '../public/extensions/desks.mjs';

await nativeFixture(async ({ request, url, cwd }) => {
  for (const title of ['Main', 'Side']) await request('sessions', { harness: 'codex', title, cwd });
  const api = url + '/api/sessions?view=desks';
  assert.equal((await fetch(api)).status, 403);
  const inventory = async signal => {
    const response = await fetch(api, { signal, headers: { 'X-SuperA-Local': '1' } });
    assert.equal(response.status, 200);
    return response.json();
  };
  const { sessions } = await request('sessions');
  const ids = sessions.map(s => s.id).sort();
  const fresh = await inventory();
  assert.deepEqual(fresh.sessions.map(s => s.id).sort(), ids);
  for (const row of fresh.sessions) {
    assert.deepEqual(Object.keys(row).sort(), ['archived', 'chat', 'createdAt', 'cwd', 'harness', 'id', 'state']);
  }
  const [main, pair] = sessions;
  const active = { main, pair, mode: 'terminal', pairMode: 'terminal', collapsed: false,
    panels: { left: 240, right: 360, bottom: 0.4 } };
  const desk = await snapshot('Two panes', active);
  assert(!JSON.stringify(desk).includes(cwd));
  let opens = 0;
  const host = { sessions: () => sessions, paired: () => true, canRestore: () => true, restore(layout) {
    assert.deepEqual(layout, active);
    ++opens;
    return true;
  } };
  const restore = () => recover(desk, host, inventory, AbortSignal.timeout(4000));
  await restore();
  await request('sessions/' + pair.id + '/archive', { archived: true }, { method: 'PATCH' });
  await assert.rejects(restore(), /archived/);
  assert.equal(opens, 1);
  assert.deepEqual((await request('sessions')).sessions.map(s => s.id).sort(), ids);
  console.log('Snapshot checks passed · real terminal identity, local-only inventory, archived pair rejected, no new terminals');
}, { stubCodex: true });
