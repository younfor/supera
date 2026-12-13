import { test } from 'node:test';
import assert from 'node:assert/strict';
import { choiceFolders } from '../public/choice-folders.mjs';
import { activate } from '../public/extensions/suggestions.mjs';

const task = (id, cwd, title = 'API 回归') => ({ id, cwd, title, category: '开发', harness: 'codex' });

test('only matching titles need folder hints, using the shortest distinguishing suffix', () => {
  const targets = [
    task('a', '/home/demo/release/app'), task('b', '/home/demo/test/app/', ' ＡPI  回归 '),
    task('c', '/home/demo/site', 'api 回归'), task('d', '/home/demo/test/app', '文档'),
  ];
  assert.deepEqual([...choiceFolders(targets)], [['a', 'release/app'], ['b', 'test/app'], ['c', 'site']]);
  assert.deepEqual([...choiceFolders(targets.slice(2))], []);
});

test('nested roots, identical workspaces and absent paths remain distinguishable', () => {
  const targets = [task('a', '/app'), task('b', '/src/app'), task('c', '/'), task('d')];
  assert.deepEqual([...choiceFolders(targets)], [['a', '/app'], ['b', 'src/app'], ['c', '/'], ['d', '#d']]);
  assert.deepEqual([...choiceFolders([task('e', '/repo'), task('f', '/repo')])], [['e', '#e'], ['f', '#f']]);
});

class Node {
  childNodes = [];
  style = { setProperty() {} };
  setAttribute(key, value) { this[key] = value; }
  addEventListener(type, handler) { this[type] = handler; }
  after(node) { this.next = node; }
  remove() { this.removed = true; }
  append(...nodes) {
    for (const node of nodes) node.parentNode = this;
    this.childNodes.push(...nodes);
  }
  replaceChildren(...nodes) {
    for (const node of this.childNodes) node.parentNode = null;
    this.childNodes = [];
    this.append(...nodes);
  }
}

test('suggestions show hints after ranking, retain exact recipients and restore native shortcuts on teardown', t => {
  const previous = globalThis.document;
  globalThis.document = { createElement: () => new Node() };
  t.after(() => { if (previous) globalThis.document = previous; else delete globalThis.document; });
  let render;
  activate({ onSuggestions: fn => { render = fn; } });
  const title = new Node(), container = new Node(), shortcut = new Node();
  title.textContent = '原始标题';
  container.append(shortcut);
  const targets = [task('t1', '/demo/docs', '文档'), task('t2', '/demo/A/app'), task('t3', '/demo/B/app')];
  const selected = [];
  const close = render({
    targets, folders: choiceFolders(targets), title, container, text: 'API',
    categoryColor: () => '#abc', toolLabel: () => 'Codex', choose: session => selected.push(session),
  });
  const buttons = container.childNodes[0].childNodes;
  assert.deepEqual(buttons.map(b => b.childNodes[1].textContent), ['A/app · Codex', 'B/app · Codex', '开发 · Codex']);
  assert.ok(buttons[1]['aria-label'].includes('B/app'));
  assert.ok(buttons[1].title.includes('/demo/B/app'));
  assert.equal(selected.length, 0);
  buttons[1].click();
  assert.equal(selected[0], targets[2]);
  close();
  assert.equal(title.textContent, '原始标题');
  assert.equal(container.childNodes[0], shortcut);
  assert.ok(title.next.removed);
  buttons[0].click();
  assert.equal(selected.length, 1);
});
