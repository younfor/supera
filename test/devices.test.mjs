import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PassThrough } from 'node:stream';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { choices, share } from '../devices/share.mjs';
import { startLan } from '../mac/lan.mjs';

const address = '192.168.14.9';
function card(ip = address) {
  return [{ address: ip, family: 'IPv4', internal: false, cidr: ip + '/24' }];
}
const interfaces = () => ({ en0: card() });

function terminal() {
  const input = new PassThrough();
  const output = new PassThrough();
  input.isTTY = output.isTTY = true;
  let text = '';
  output.on('data', chunk => { text += chunk; });
  return {
    input, output, text: () => text,
    async waitFor(phrase) {
      while (!text.includes(phrase)) await once(output, 'data');
    },
  };
}

test('pairing choices skip public, VPN, bridge, invalid subnet and loopback addresses', () => {
  const rows = choices({
    ...interfaces(), eth0: card('10.0.1.3'), wlp2s0: card('172.30.0.2'), docker0: card(), utun4: card(),
    en1: card('127.0.0.1'), br0: card(), en2: card('1.1.1.1'), en3: [{ ...card()[0], cidr: null }],
  });
  assert.deepEqual(rows.map(row => row.name), ['en0', 'eth0', 'wlp2s0']);
});

test('help, list, invalid options and noninteractive execution never start a service', async () => {
  let runs = 0;
  for (const [args, tty, code] of [
    [['--help'], false, 0], [['--list'], false, 0], [['--link'], false, 1], [[], false, 1],
    [['--interface', 'utun0'], true, 1], [['--yes'], true, 1], [['--origin', 'http://127.0.0.1:1'], true, 1],
  ]) {
    const term = terminal();
    term.output.isTTY = tty;
    assert.equal(await share({ ...term, args, interfaces, create: () => runs++ }), code);
    assert.ok(!term.text().includes('#pair='));
  }
  assert.equal(runs, 0);
});

test('a named adapter still requires explicit approval and respects cancellation', { timeout: 2000 }, async () => {
  for (const response of ['', 'n', 'no', 'y', null]) {
    const term = terminal();
    let runs = 0;
    const done = share({ ...term, args: ['--interface', 'en0'], interfaces, create: () => runs++ });
    await term.waitFor('输入 yes');
    assert.match(term.text(), /明文 HTTP/);
    if (response == null) term.input.end();
    else term.input.write(response + '\n');
    assert.equal(await done, 0);
    assert.equal(runs, 0);
  }
});

test('loopback exchange removes the invitation and Enter revokes both services', { timeout: 5000 }, async t => {
  const term = terminal();
  const app = createServer((_, res) => res.end('private workspace'));
  app.listen(0, '127.0.0.1');
  await once(app, 'listening');
  const origin = 'http://127.0.0.1:' + app.address().port;
  let session, closed = false;
  t.after(async () => {
    term.input.end();
    await session?.close();
    app.closeAllConnections();
    app.close();
  });
  const done = share({
    ...term, args: ['--link'], interval: 20,
    interfaces: () => ({ eth0: card('10.0.1.3'), ...interfaces() }),
    create: async () => ({ url: origin, close() { closed = true; app.close(); } }),
    async listen(options) {
      assert.deepEqual(options, { origin, address });
      session = await startLan({ origin, address: '127.0.0.1' }, host => ip => host === ip && ip === '127.0.0.1');
      return session;
    },
  });
  await term.waitFor('选择网卡');
  term.input.write('2\n');
  await term.waitFor('输入 yes');
  term.input.write('yes\n');
  await term.waitFor('#pair=');
  const url = new URL(session.url);
  const exchange = await fetch(url.origin + '/_pair', {
    method: 'POST', headers: { Origin: url.origin }, body: url.hash.slice(6),
  });
  assert.equal(exchange.status, 204);
  await term.waitFor('已连接一台设备');
  assert.ok(!term.text().split('\x1b[2J').at(-1).includes('#pair='));
  const res = await fetch(url.origin, { headers: { Cookie: exchange.headers.get('set-cookie').split(';')[0] } });
  assert.equal(await res.text(), 'private workspace');
  term.input.write('\n');
  assert.equal(await done, 0);
  assert.ok(closed);
  assert.equal(session.paired(), false);
  await assert.rejects(fetch(url.origin));
});

test('address change, signal, expiry and exceptions revoke without logging credentials', { timeout: 4000 }, async () => {
  for (const cause of ['network', 'signal', 'expiry', 'error']) {
    const term = terminal();
    const controller = new AbortController();
    const calls = [];
    const secret = 'test-secret-never-printed';
    let changed = false;
    const done = share({
      ...term, signal: controller.signal, interval: 10,
      interfaces: () => changed ? {} : interfaces(),
      create: async () => ({ url: 'http://127.0.0.1:4567', close: () => calls.push('app') }),
      listen: async () => ({
        url: secret, expiresAt: Date.now() + (cause === 'expiry' ? 15 : 60_000),
        paired: () => false, close: () => calls.push('session'),
      }),
      render(url) {
        if (cause === 'error') throw new Error(url);
        return 'QR_PLACEHOLDER';
      },
    });
    await term.waitFor('输入 yes');
    term.input.write('yes\n');
    if (cause !== 'error') await term.waitFor('QR_PLACEHOLDER');
    if (cause === 'network') changed = true;
    if (cause === 'signal') controller.abort();
    assert.equal(await done, cause === 'error' ? 1 : 0);
    assert.deepEqual(calls, ['session', 'app']);
    assert.ok(!term.text().includes(secret));
  }
});
