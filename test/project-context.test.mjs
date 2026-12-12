import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createProjectReader } from '../src/workspace/project-context.mjs';

async function fixture(t) {
  const root = await mkdtemp(join(tmpdir(), 'supera-project-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  return root;
}

test('finds the nearest application in a Git worktree without reading its pointer', async t => {
  const root = await fixture(t);
  const repository = join(root, 'product-wiki');
  const app = join(repository, 'supera');
  const docs = join(app, 'docs');
  await mkdir(docs, { recursive: true });
  await Promise.all([
    writeFile(join(repository, '.git'), 'gitdir: /private/git-pointer-should-never-appear\n'),
    writeFile(join(repository, 'README.md'), '# Product Wiki\n\nDocumentation for all the projects.\n'),
    writeFile(join(app, 'package.json'), JSON.stringify({ name: '@workspace/supera', description: '统一调度原生 Harness 的终端工作区。' })),
    writeFile(join(app, 'README.md'), '# SuperA 原生终端工作区\n\n另有更新说明和文档供开发团队阅读。\n'),
    writeFile(join(docs, 'README.md'), '# 操作手册\n\n如何构建和运行这个应用。\n'),
  ]);
  assert.deepEqual(await createProjectReader()(docs), {
    name: 'SuperA', purpose: '统一调度原生 Harness 的终端工作区。', repository: 'product-wiki',
  });
});

test('falls back to a nested README lead inside Git and strips links, paths and code', async t => {
  const root = await fixture(t);
  const repository = join(root, 'toolbox');
  const app = join(repository, 'display-tool');
  await mkdir(join(repository, '.git'), { recursive: true });
  await mkdir(app);
  await writeFile(join(app, 'README.md'), [
    '# 窗口工作台', '', '~~~sh', 'git clone git@private.example:repos/never-share', '~~~', '',
    'A [desktop workbench](https://private.example/hidden) for arranging windows from /Users/test/private.', '',
    '## Operations', '', 'FIXTURE_PRIVATE_LATER_SECTION', '',
  ].join('\n'));
  assert.deepEqual(await createProjectReader()(app), {
    name: '窗口工作台', purpose: 'A desktop workbench for arranging windows from', repository: 'toolbox',
  });
});

test('uses standalone Rust and Python project metadata, and skips ordinary directories', async t => {
  const root = await fixture(t);
  const rust = join(root, 'core-runtime');
  const python = join(root, 'api');
  const notes = join(root, 'notes');
  await Promise.all([mkdir(rust), mkdir(python), mkdir(notes)]);
  await Promise.all([
    writeFile(join(rust, 'Cargo.toml'), '[package]\nname = "rust-core"\ndescription = "Keeps native sessions open."\n[dependencies]\n'),
    writeFile(join(python, 'pyproject.toml'), '[project]\nname = "资料分类"\n[project.urls]\nprivate = "https://private.example"\n'),
    writeFile(join(python, 'README.md'), '# 项目简介\n\n从多种文件格式提取文档内容并生成目录。\n'),
    writeFile(join(notes, 'README.md'), '# Personal Notes\n\nA regular directory outside a repository.\n'),
  ]);
  const readProject = createProjectReader();
  assert.deepEqual(await readProject(rust), { name: 'rust-core', purpose: 'Keeps native sessions open.' });
  assert.deepEqual(await readProject(python), { name: '资料分类', purpose: '从多种文件格式提取文档内容并生成目录。' });
  assert.equal(await readProject(notes), undefined);
  assert.equal(await readProject('relative/path'), undefined);
  assert.equal(await readProject(join(root, 'missing')), undefined);
});

test('skips symlinked and oversized manifests and only reads a README prefix', async t => {
  const root = await fixture(t);
  const app = join(root, 'repo');
  await mkdir(join(app, '.git'), { recursive: true });
  const outside = join(root, 'outside.json');
  await writeFile(outside, JSON.stringify({ name: 'outside', description: 'FIXTURE_OUTSIDE_SENTINEL' }));
  await Promise.all([
    symlink(outside, join(app, 'package.json')),
    writeFile(join(app, 'pyproject.toml'), '[project]\nname = "oversized"\n#' + 'x'.repeat(30_000)),
    writeFile(join(app, 'README.md'), '# README App\n\nA workbench for local terminals.\n\n' + ' '.repeat(5000) + 'FIXTURE_LATE_SENTINEL'),
    writeFile(join(app, '.env'), 'TOKEN=FIXTURE_SECRET_SENTINEL\n'),
  ]);
  assert.deepEqual(await createProjectReader()(app), {
    name: 'README App', purpose: 'A workbench for local terminals.', repository: 'repo',
  });
});

test('briefly caches a project and refreshes its purpose', async t => {
  const root = await fixture(t);
  const manifest = join(root, 'package.json');
  let now = 1_000;
  const readProject = createProjectReader({ now: () => now });
  await writeFile(manifest, '{"name":"workbench","description":"Manage sessions"}');
  assert.equal((await readProject(root)).purpose, 'Manage sessions');
  await writeFile(manifest, '{"name":"workbench","description":"Organize related tasks"}');
  assert.equal((await readProject(root)).purpose, 'Manage sessions');
  now += 60_000;
  assert.equal((await readProject(root)).purpose, 'Organize related tasks');
});
