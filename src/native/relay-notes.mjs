import { randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { open, rename, rm, writeFile } from 'node:fs/promises';

function reject(message, status = 409) {
  throw Object.assign(new Error(message), { status });
}

// Only the SuperA-private config is passed here. Native delivery reads this
// setting afresh on each send. Preserve comments, other keys and TOML tables.
export async function nativeNotes(path) {
  try {
    await writeFile(path, 'notes = false\n', { flag: 'wx', mode: 0o600 });
  } catch (error) {
    if (error.code !== 'EEXIST') throw error;
  }
  async function read() {
    const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    try {
      const info = await file.stat();
      if (!info.isFile() || info.uid !== process.getuid() || info.nlink !== 1) reject('请检查工作区的终端配置文件。');
      const text = await file.readFile('utf8');
      const top = text.split(/^[ \t]*\[/m, 1)[0];
      const matches = [...top.matchAll(/^([ \t]*notes[ \t]*=[ \t]*)(true|false)[ \t]*(?:#.*)?\r?$/gm)];
      if (matches.length !== 1) reject('请在 SuperA 工作区配置中明确设置 notes = false 或 true。');
      const [entry] = matches;
      return { text, value: entry[2], start: entry.index + entry[1].length };
    } finally { await file.close(); }
  }
  let enabled = (await read()).value === 'true';
  let saving = false;
  return {
    get enabled() { return enabled; },
    async configure(next) {
      if (typeof next !== 'boolean') reject('请选择是否开启跨会话通知。', 400);
      if (saving) reject('正在保存设置。');
      saving = true;
      const temp = path + '.' + randomUUID();
      try {
        const { text, value, start } = await read();
        if (value !== String(next)) {
          const changed = text.slice(0, start) + next + text.slice(start + value.length);
          await writeFile(temp, changed, { flag: 'wx', mode: 0o600 });
          if ((await read()).text !== text) reject('终端配置已变化，请重新尝试。');
          await rename(temp, path);
        }
        enabled = next;
      } finally {
        saving = false;
        await rm(temp, { force: true });
      }
    },
  };
}
