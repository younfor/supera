import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { english } from '../public/english.mjs';
import { interfaceLanguage, t, translateLabel, original, ui, installLanguage } from '../public/i18n.mjs';

test('all static Chinese labels and accessible names have an English translation', async () => {
  const markup = await readFile(new URL('../public/index.html', import.meta.url), 'utf8');
  const labels = [...markup.matchAll(/>([^<>]+)</g), ...markup.matchAll(/(?:title|aria-label|placeholder|content)="([^"]+)"/g)];
  for (const [, raw] of labels) {
    const label = raw.trim();
    if (label === '中文' || !/\p{Script=Han}/u.test(label)) continue;
    assert.ok(english[label], label);
    assert.doesNotMatch(translateLabel(label), /\p{Script=Han}/u, label);
  }
});

test('progress, approval and delivery labels retain the original meaning and counts', () => {
  assert.equal(translateLabel('1 轮'), '1 turn');
  assert.equal(translateLabel('3 轮 4 步  ·  ≈83 tok/s  ·  上下文 50%'), '3 turns · 4 steps  ·  ≈83 tok/s  ·  Context 50%');
  assert.equal(translateLabel('已完成，用时 3 分 1 秒 · 12 步'), 'Completed in 3m 1s · 12 steps');
  assert.equal(translateLabel('5 分 07 秒'), '5m 07s');
  assert.equal(translateLabel('1 小时 00 分'), '1h 00m');
  assert.equal(translateLabel('1 小时 5 秒'), '1h 5s');
  assert.equal(translateLabel('已完成，用时 1 小时 2 分 3 秒 · 12 步'), 'Completed in 1h 2m 3s · 12 steps');
  assert.equal(translateLabel('已提交到终端 · Claude Code · 项目'), 'Submitted to terminal · Claude Code · 项目');
  assert.equal(translateLabel('正在启动 Codex…'), 'Starting Codex…');
  assert.match(translateLabel('Claude Code 正在等待你确认工作目录。请在终端中核对，原文未发送。'), /confirm.*terminal.*not sent/);
  assert.match(translateLabel('请在终端核对工作目录和启动提示。就绪后，点「发送到此会话」继续。'), /Send to this session/);
  assert.match(translateLabel('消息未发送。暂时无法为 Codex 启动终端，请稍后再试。'), /^Message not sent/);
});

test('dynamic labels keep names, previews, paths and IDs verbatim', () => {
  assert.equal(translateLabel('重命名：设置'), 'Rename 设置');
  assert.equal(translateLabel('发送到「设置」 · /设置/中文'), 'Send to “设置” · /设置/中文');
  assert.equal(translateLabel('工作目录 /Projects/设置'), 'Working folder /Projects/设置');
  assert.equal(translateLabel('上次草稿 · 设置 · 新建'), 'Previous draft · 设置 · 新建');
  assert.equal(translateLabel('当前会话模型 设置'), 'Current session model 设置');
});

test('language changes rebind only managed UI labels, preserve child nodes and synchronize tabs', tctx => {
  assert.equal(interfaceLanguage(undefined), 'zh-CN');
  assert.equal(interfaceLanguage('other'), 'zh-CN');
  const handlers = {};
  const addEventListener = (event, callback) => { handlers[event] = callback; };
  const storage = new Map();
  const labels = new Set();
  const input = [{ value: 'zh-CN' }, { value: 'en' }];
  const documentElement = {};
  const doc = {
    documentElement,
    createTreeWalker: () => ({ nextNode: () => false }),
    querySelectorAll: selector => selector === '[data-ui]' ? labels : selector.startsWith('input') ? input : [],
    getElementById: () => ({ addEventListener }),
  };
  const globals = {
    document: doc, NodeFilter: { SHOW_TEXT: 4 }, window: { addEventListener },
    localStorage: { getItem: k => storage.get(k), setItem: (k, v) => storage.set(k, v) },
  };
  for (const [key, value] of Object.entries(globals)) {
    const initial = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { value, configurable: true });
    tctx.after(() => {
      if (initial) Object.defineProperty(globalThis, key, initial);
      else delete globalThis[key];
    });
  }
  installLanguage();
  const attributes = new Map();
  const node = {
    ownerDocument: doc,
    get textContent() { return this.firstChild?.data; },
    set textContent(data) { this.firstChild = { data, parentNode: this }; },
    setAttribute(key, value) { if (key === 'data-ui') labels.add(this); attributes.set(key, value); },
    hasAttribute: key => attributes.has(key), getAttribute: key => attributes.get(key),
  };
  ui(node, '设置');
  ui(node, '选择工作区', 'aria-label');
  const child = node.firstChild;
  assert.equal(documentElement.lang, 'zh-CN');
  assert.equal(child.data, '设置');
  handlers.change({ target: input[1] });
  assert.equal(documentElement.lang, 'en');
  assert.equal(storage.get('supera.language'), 'en');
  assert.equal(input[1].checked, true);
  assert.equal(node.firstChild, child);
  assert.equal(child.data, 'Settings');
  assert.equal(original(node), '设置');
  assert.equal(attributes.get('aria-label'), 'Choose workspace');
  assert.equal(t('已复制'), 'Copied');
  ui(node, '设置', '', '设置'); // A model named like a UI label.
  assert.equal(node.textContent, '设置');
  handlers.storage({ key: 'supera.language', newValue: 'zh-CN' });
  assert.equal(documentElement.lang, 'zh-CN');
  assert.equal(t('已复制'), '已复制');
  assert.equal(attributes.get('aria-label'), '选择工作区');
});
