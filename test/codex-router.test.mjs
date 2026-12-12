import assert from 'node:assert/strict';
import { mkdtemp, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { classifyWithCodex } from '../codex-router.mjs';

async function cli(t, script) {
  const folder = await mkdtemp(join(tmpdir(), 'supera-test-cli-'));
  t.after(() => rm(folder, { recursive: true, force: true }));
  const executable = join(folder, 'fixture.cjs');
  await writeFile(executable, '#!/usr/bin/env node\n' + script, { mode: 0o700 });
  return executable;
}

test('the classifier keeps message text on stdin, disables tools and cleans its temporary directory', async t => {
  const executable = await cli(t, `
    const fs = require('node:fs');
    const args = process.argv.slice(2);
    const input = JSON.parse(fs.readFileSync(0, 'utf8'));
    if (!args.includes('--ephemeral') || !args.includes('--ignore-user-config') ||
        !args.includes('read-only') || !args.includes('shell_tool') || args.join(' ').includes(input.text)) process.exit(2);
    console.log(JSON.stringify({ cwd: process.cwd(), text: input.text, prompt: fs.readFileSync('route.txt', 'utf8') }));
  `);
  const data = { text: 'some private text' };
  const result = await classifyWithCodex({ executable, data, prompt: 'classify', model: 'sample', signal: AbortSignal.timeout(5000) });
  assert.equal(result.text, data.text);
  assert.match(result.prompt, /^classify/);
  await assert.rejects(stat(result.cwd), { code: 'ENOENT' });
});

test('slow and oversized CLI responses fail closed', async t => {
  for (const [script, timeout] of [['setInterval(() => {}, 1000)', 250], ['console.log("x".repeat(160000))', 5000]]) {
    const executable = await cli(t, script);
    const request = { executable, data: {}, prompt: 'test', model: 'test', signal: AbortSignal.timeout(timeout) };
    await assert.rejects(classifyWithCodex(request), /GPT routing unavailable|timed out/);
  }
});
