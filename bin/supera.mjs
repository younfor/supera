#!/usr/bin/env node
import { readFileSync } from 'node:fs';

const [command, ...args] = process.argv.slice(2);
if (command === '--version' || command === '-v') {
  console.log(JSON.parse(readFileSync(new URL('../package.json', import.meta.url))).version);
} else if (command === '--help' || command === '-h') {
  console.log('supera [--port 4317]   Start a local workspace in this directory (requires hc).\nsupera share           Pair a device on trusted Wi-Fi.\nsupera ssh --help      Manage remote workspaces over SSH.\nsupera --version');
} else if (command === 'ssh') {
  const { main } = await import('../devices/ssh.mjs');
  await main(args);
} else if (command === 'share') {
  const { main } = await import('../devices/share.mjs');
  await main(args);
} else if (!command || (command === '--port' && args.length === 1 && /^\d{1,5}$/.test(args[0]))) {
  if (command) process.env.SUPERA_PORT = args[0];
  const { startWorkspace } = await import('../server.mjs');
  await startWorkspace();
} else {
  console.error('Unknown arguments. See supera --help.');
  process.exitCode = 2;
}
