// Node always runs on the Linux side (including WSL). This is the child of
// the native launcher. Its single stdout line is private to the parent.
import { randomBytes } from 'node:crypto';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

export async function runHost({ create, input, output, env = process.env, signal }) {
  const stop = Promise.withResolvers();
  const shutdown = () => stop.resolve();
  // The pipe is a lifetime signal only. A closed launcher must not leave a
  // listening server behind, even if the browser is in a different process.
  input.once('end', shutdown);
  input.once('close', shutdown);
  input.once('error', shutdown);
  output.once('error', shutdown);
  signal?.addEventListener('abort', shutdown, { once: true });
  input.resume();
  const options = {
    port: Number(env.SUPERA_PORT || 43180),
    defaultCwd: env.SUPERA_WORKDIR || homedir(),
    desktopProof: randomBytes(32).toString('hex'),
  };
  const app = await create(options).catch(error => {
    if (error.code !== 'EADDRINUSE' || options.port === 0) throw error;
    return create({ ...options, port: 0 });
  });
  try {
    if (!signal?.aborted && !input.destroyed && !input.readableEnded) {
      output.write(JSON.stringify({ url: app.url, proof: options.desktopProof }) + '\n');
      await stop.promise;
    }
  } finally {
    input.pause();
    await app.close();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const stop = new AbortController();
  // A long-lived HTTP response may delay server.close(). Exit the Linux
  // child before the launcher has to terminate its Windows WSL bridge.
  stop.signal.addEventListener('abort', () => setTimeout(() => process.exit(0), 4000).unref());
  process.stdin.once('end', () => stop.abort());
  process.stdin.once('close', () => stop.abort());
  process.once('SIGTERM', () => stop.abort());
  process.once('SIGINT', () => stop.abort());
  try {
    if (Number(process.versions.node.split('.')[0]) < 22) throw Error('SuperA requires Node.js 22 or later in Linux.');
    // Desktop sessions and non-interactive WSL launches may omit ~/.local/bin.
    process.env.PATH ||= '/usr/local/bin:/usr/bin:/bin';
    process.env.PATH += ':' + join(homedir(), '.local/bin');
    const { createSuperA } = await import('../server.mjs');
    await runHost({ create: createSuperA, input: process.stdin, output: process.stdout, signal: stop.signal });
    process.exit(0);
  } catch (error) {
    console.error(error.message);
    process.exit(1);
  }
}
