import { spawn } from 'node:child_process';

// One bounded, non-interactive probe. Requests are fixed by the caller on the
// server, never supplied by the browser. No terminal or thread is opened.
export async function readCodex(executable, cwd, env, requests, { strict = false, timeout = 4500 } = {}) {
  const child = spawn(executable, ['app-server', ...(strict ? ['--strict-config'] : []), '--stdio'], {
    cwd, env, stdio: ['pipe', 'pipe', 'ignore'], shell: false,
  });
  // A CLI launcher may delegate to a subprocess that keeps stdout open.
  const stopReading = () => child.stdout.destroy(new Error('Codex read failed'));
  const timer = setTimeout(stopReading, timeout);
  child.on('error', stopReading);
  child.stdin.on('error', stopReading);
  const send = message => child.stdin.write(JSON.stringify(message) + '\n');
  try {
    send({ id: 1, method: 'initialize', params: { clientInfo: { name: 'supera', version: '0.1.0' } } });
    let buffer = '', remaining = 2 * 1024 * 1024;
    const pending = new Map(requests.map((_, index) => [index + 2, index]));
    const results = [];
    let initialized = false;
    child.stdout.setEncoding('utf8');
    for await (const chunk of child.stdout) {
      remaining -= chunk.length;
      if (remaining < 0) throw new Error('Invalid Codex response');
      buffer += chunk;
      const lines = buffer.split('\n');
      buffer = lines.pop();
      for (const line of lines) {
        const { id, result, error } = JSON.parse(line);
        // An older CLI may support model/list but not account or config
        // metadata. Keep required requests strict, even in a mixed batch.
        if (error && !requests[pending.get(id)]?.optional) throw new Error('Invalid Codex response');
        if (!initialized && id === 1 && result) {
          initialized = true;
          send({ method: 'initialized' });
          requests.forEach(({ method, params }, index) => send({ id: index + 2, method, params }));
        } else if (initialized && pending.has(id)) {
          const index = pending.get(id);
          if (!result && !requests[index].optional) throw new Error('Missing Codex response');
          results[index] = error ? null : result;
          pending.delete(id);
          if (!pending.size) return results;
        }
      }
    }
    throw new Error('Invalid Codex response');
  } catch {
    // Never propagate protocol payloads or local diagnostics to clients.
    throw new Error('Codex read failed');
  } finally {
    clearTimeout(timer);
    child.stdin.end();
    child.kill();
    const force = setTimeout(() => child.kill('SIGKILL'), 1000).unref();
    child.once('close', () => clearTimeout(force));
  }
}
