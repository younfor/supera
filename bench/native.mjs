import assert from 'node:assert/strict';
import { measure, nativeFixture, samples } from './native-fixture.mjs';

await nativeFixture(async ({ request, cwd, client, shared, warmupMs }) => {
  for (let n = 0; n < 3; n++) await request('sessions', { harness: 'shell', cwd });
  const list = async connection => assert.equal((await connection.request('terminal.list', { all: true })).terminals.length, 3);
  const fresh = await measure(async () => {
    const one = client();
    try { await one.connect(); await list(one); } finally { one.close(); }
  });
  const reused = await measure(() => list(shared));
  const http = await measure(async () => assert.equal((await request('sessions')).sessions.length, 3));
  console.log({ samples, unit: 'ms', warmupMs, fresh, reused, http });
});
