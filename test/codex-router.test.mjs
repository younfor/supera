import assert from 'node:assert/strict';
import { mkdtemp, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { classifyWithHarness } from '../src/routing/harness-router.mjs';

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
  const result = await classifyWithHarness({ executable, data, prompt: 'classify', model: 'sample', signal: AbortSignal.timeout(5000) });
  assert.equal(result.text, data.text);
  assert.match(result.prompt, /^classify/);
  await assert.rejects(stat(result.cwd), { code: 'ENOENT' });
});

test('slow and oversized CLI responses fail closed', async t => {
  for (const [script, timeout] of [['setInterval(() => {}, 1000)', 250], ['console.log("x".repeat(160000))', 5000]]) {
    const executable = await cli(t, script);
    const request = { executable, data: {}, prompt: 'test', model: 'test', signal: AbortSignal.timeout(timeout) };
    await assert.rejects(classifyWithHarness(request), /CLI routing unavailable|timed out/);
  }
});

test('DSH uses its own account for a read-only, tool-free classification and cleans the overlay', async t => {
  const executable = await cli(t, `
    const fs = require('node:fs');
    const args = process.argv.slice(2);
    const data = JSON.parse(fs.readFileSync(0, 'utf8'));
    const overlay = fs.readFileSync(args[args.indexOf('--patch') + 1], 'utf8');
    if (args[0] !== 'headless' || !args.includes('read-only') || !args.includes('never') ||
        overlay.includes(data.text) || args.join(' ').includes(data.text) ||
        !overlay.includes('deepseek-account') || !overlay.includes('tool-bash\\n  disabled: true') ||
        !overlay.includes('tool-fs\\n  disabled: true') || !overlay.includes('session-persistence-jsonl')) process.exit(2);
    console.log(String.fromCharCode(96).repeat(3) + 'json');
    console.log(JSON.stringify({ cwd: process.cwd(), text: data.text, pro: overlay.includes('model: deepseek-v4-pro') }));
    console.log(String.fromCharCode(96).repeat(3));
  `);
  const data = { text: 'user message only on stdin' };
  const options = { dsh: true, executable, data, prompt: 'classify', signal: AbortSignal.timeout(5000) };
  const result = await classifyWithHarness(options);
  assert.equal(result.pro, false);
  assert.equal((await classifyWithHarness({ ...options, model: 'deepseek-v4-pro' })).pro, true);
  assert.equal(result.text, data.text);
  await assert.rejects(stat(result.cwd), { code: 'ENOENT' });
});
