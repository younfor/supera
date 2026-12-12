import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PassThrough } from 'node:stream';
import { once } from 'node:events';
import { lanChoices, runDesktop } from '../mac/desktop.mjs';

const local = { address: '192.168.44.9', family: 'IPv4', internal: false };
const interfaces = () => ({
  en4: [local, { ...local, address: '8.8.8.8' }],
  en0: [{ ...local, address: '10.1.1.1' }, { ...local, address: '::1', family: 'IPv6' }],
  en2: [{ ...local, address: '172.16.4.2', internal: true }],
  utun1: [{ ...local, address: '10.2.3.4' }],
});

test('Mac network picker skips loopback, VPN and non-private addresses', () => {
  assert.deepEqual(lanChoices(interfaces()), [
    { name: 'en0', address: '10.1.1.1' }, { name: 'en4', address: local.address },
  ]);
});

test('only explicit Mac input starts a share, pairing consumes the QR and quitting disconnects', async () => {
  const input = new PassThrough();
  const events = [];
  const calls = [];
  const origin = 'http://127.0.0.1:43180';
  let paired = false;
  const done = runDesktop({
    app: { url: origin, close: () => calls.push('exit') }, input, interfaces,
    emit(event) { events.push(event); input.emit('event', event); },
    async connect(options) {
      calls.push(options);
      return { url: 'http://' + local.address + ':8000/#pair=test', expiresAt: Date.now() + 10000,
        paired: () => paired, close: () => calls.push('revoke') };
    },
  });
  async function command(action, address) {
    const event = once(input, 'event');
    input.write(JSON.stringify({ action, address }) + '\n');
    return (await event)[0];
  }
  assert.deepEqual(events, [{ type: 'ready', url: origin }]);
  assert.equal((await command('list')).type, 'choices');
  assert.equal((await command('start', '10.2.3.4')).type, 'error');
  assert.deepEqual(calls, []);
  assert.match((await command('start', local.address)).url, /#pair=/);
  paired = true;
  const status = await command('list');
  assert.equal(status.type, 'paired');
  assert.ok(!('url' in status));
  assert.equal((await command('stop')).type, 'off');
  paired = false;
  await command('start', local.address);
  input.end();
  await done;
  const options = { origin, address: local.address };
  assert.deepEqual(calls, [options, 'revoke', options, 'revoke', 'exit']);
});
