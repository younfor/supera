// Running Claude sessions keep this absolute command path across upgrades.
import { pathToFileURL } from 'node:url';
import { recordHook } from './src/native/claude-hook.mjs';

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  // A read-only integration must never block a native submission.
  await recordHook(process.argv[2]).catch(() => {});
}
