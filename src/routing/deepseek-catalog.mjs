import { open, realpath } from 'node:fs/promises';
import { resolve } from 'node:path';

// Only read the installed client's public catalog, never evaluate its code or
// use account tokens. Version labels describe this catalog, not server weights.
export async function deepseekCatalog(executable) {
  const cli = await realpath(executable);
  if (!cli.endsWith('/Contents/Resources/runtime/cli/bin/dsh')) return {};
  const file = await open(resolve(cli, '../../../../app.asar'), 'r');
  try {
    const read = async (position, length) => {
      const buffer = Buffer.alloc(length);
      if ((await file.read(buffer, 0, length, position)).bytesRead !== length) throw new Error('Incomplete catalog');
      return buffer;
    };
    // Electron ASAR header (two Pickle records) and a single, bounded entry.
    const header = await read(0, 16);
    const offset = header.readUInt32LE(4);
    const size = header.readUInt32LE(12);
    if (header.readUInt32LE(0) !== 4 || size > 12 * 1024 * 1024 || offset < size + 8 || offset > size + 11) return {};
    const root = JSON.parse((await read(16, size)).toString());
    const module = 'dsh/node_modules/@deepseek-ai/dsh-llm-deepseek'.split('/')
      .reduce((dir, key) => dir?.files?.[key], root);
    const entry = module?.files?.src?.files?.['models.ts'] ?? module?.files?.lib?.files?.['index.js'];
    if (!entry || !Number.isSafeInteger(entry.size) || entry.size < 1 || entry.size > 512 * 1024 ||
        !/^\d{1,10}$/.test(entry.offset)) return {};
    const source = (await read(8 + offset + Number(entry.offset), entry.size)).toString();
    const names = {};
    for (const [, id, name] of source.matchAll(/\bid:\s*['"](deepseek-flash|deepseek-v4-pro)['"],\s*name:\s*['"](DeepSeek-V\d+(?:\.\d+)?-(?:Flash|Pro))['"]/g)) {
      names[id] = name;
    }
    return names;
  } finally { await file.close(); }
}
