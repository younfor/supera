import { execFile } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { serve } from './serve.mjs';

if (process.platform !== 'darwin') throw new Error('Run the WebKit benchmark on a Mac.');
const run = promisify(execFile);
const dir = await mkdtemp(join(tmpdir(), 'supera-bench-'));
try {
  const binary = join(dir, 'SuperA-Bench');
  const arch = process.arch === 'arm64' ? 'arm64' : 'x86_64';
  await run('xcrun', ['swiftc', '-O', '-parse-as-library', '-target', arch + '-apple-macosx14.0',
    fileURLToPath(new URL('./WebKit.swift', import.meta.url)), '-o', binary]);
  const { url, close } = await serve();
  try {
    for (let i = 0; i < 3; i++) {
      const { stdout } = await run(binary, [url], { timeout: 65000 });
      const result = JSON.parse(stdout);
      console.log(result);
      if (result.error) throw new Error(result.error);
    }
  } finally { await close(); }
} finally { await rm(dir, { recursive: true, force: true }); }
