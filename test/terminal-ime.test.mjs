import test from 'node:test';
import assert from 'node:assert/strict';
import { attachTerminalIme } from '../public/terminal-ime.mjs';

function fixture() {
  const dataset = {};
  const preview = { style: {}, classList: { add() {}, remove() {} } };
  const field = Object.assign(new EventTarget(), {
    style: {}, ownerDocument: { documentElement: { dataset } },
    querySelector: selector => selector === '.composition-view' ? preview : null,
  });
  const options = {};
  const writes = [];
  let renders = 0;
  const detach = attachTerminalIme({
    element: field, textarea: field, options, input: text => writes.push(text),
    onCursorMove() {
      renders++;
      return { dispose() { renders--; } };
    },
  });
  const emit = (type, props, init) => field.dispatchEvent(Object.assign(new Event(type, init), props));
  function type(data, keyCode = 229) {
    emit('keydown', { keyCode });
    emit('input', { inputType: 'insertText', data });
    emit('keyup');
  }
  return { type, emit, dataset, preview, options, writes, detach, renders: () => renders };
}

test('Mac IME emits each direct or marked commit once in event order', () => {
  const t = fixture();
  t.dataset.superaMac = 'true';
  t.type('e');
  t.emit('keydown', { keyCode: 229 });
  t.emit('compositionstart');
  assert.equal(t.preview.style.transform, 'translate(0px, 0px)');
  t.emit('compositionupdate', { data: 'wo' });
  assert.equal(t.preview.textContent, 'wo');
  t.emit('input', { inputType: 'insertFromComposition', data: '我' });
  assert.deepEqual(t.writes, ['e']);
  t.emit('compositionend', { data: '我' });
  t.type('d');
  assert.deepEqual(t.writes, ['e', '我', 'd']);
  assert.equal(t.renders(), 0);
  t.detach();
});

test('Shift+S delivers a single capital S on keydown without waiting for text events', () => {
  const t = fixture();
  const down = { key: 'S', code: 'KeyS', keyCode: 83, shiftKey: true };
  const press = props => t.emit('keydown', { ...down, ...props }, { cancelable: true });
  assert.equal(press(), true); // Browser
  t.dataset.superaMac = 'true';
  t.options.screenReaderMode = true;
  assert.equal(press(), true);
  t.options.screenReaderMode = false;
  for (const props of [{ ctrlKey: true }, { metaKey: true }, { altKey: true }, { shiftKey: false },
    { keyCode: 229 }, { isComposing: true }, { getModifierState: key => key === 'CapsLock' }]) {
    assert.equal(press(props), true);
  }
  t.emit('compositionstart');
  assert.equal(press(), true);
  t.emit('compositionend', { data: '' });
  assert.deepEqual(t.writes, []);
  assert.equal(press(), false); // Cancel the browser's duplicate edit.
  assert.deepEqual(t.writes, ['S']);
  assert.equal(press({ repeat: true }), false);
  t.emit('keyup', down);
  assert.deepEqual(t.writes, ['S', 'S']);
  t.detach();
});

test('a dead key followed by Shift+letter keeps the accented edit', () => {
  const t = fixture();
  t.dataset.superaMac = 'true';
  t.emit('keydown', { key: 'Dead' });
  t.emit('keydown', { key: 'Shift', shiftKey: true });
  assert.equal(t.emit('keydown', { key: 'E', shiftKey: true }, { cancelable: true }), true);
  t.emit('input', { inputType: 'insertText', data: 'É' });
  assert.deepEqual(t.writes, ['É']);
  t.detach();
});

test('non-cancelable Shift+letter uses the committed text only if xterm missed its printable keypress', () => {
  const t = fixture();
  t.dataset.superaMac = 'true';
  const down = { key: 'S', keyCode: 83, shiftKey: true };
  const edit = data => t.emit('input', { inputType: 'insertText', data });
  t.emit('keydown', down);
  t.emit('keypress', { charCode: 83 });
  edit('S');
  t.emit('keyup');
  assert.deepEqual(t.writes, []); // Normal keypress belongs to xterm.
  t.emit('keydown', down);
  edit('S');
  t.emit('keydown', { ...down, repeat: true });
  t.emit('keypress', { charCode: 0 });
  edit('Ś');
  t.emit('keyup');
  assert.deepEqual(t.writes, ['S', 'Ś']);
  t.detach();
});

test('Shift fallback does not survive shortcuts, composition, focus changes or the next key', () => {
  const t = fixture();
  t.dataset.superaMac = 'true';
  const down = { key: 'S', keyCode: 83, shiftKey: true };
  const edit = () => t.emit('input', { inputType: 'insertText', data: 'S' });
  for (const props of [{ ctrlKey: true }, { metaKey: true }, { altKey: true }, { shiftKey: false }]) {
    t.emit('keydown', { ...down, ...props });
    edit();
  }
  for (const type of ['blur', 'keyup', 'keydown']) {
    t.emit('keydown', down);
    t.emit(type, { key: 's', keyCode: 83 });
    edit();
  }
  t.emit('keydown', down);
  t.emit('compositionstart');
  edit();
  t.emit('compositionend', { data: '你' });
  edit();
  assert.deepEqual(t.writes, ['你']);
  t.detach();
});

test('blur, cancellation and teardown discard preedit and stop tracking the cursor', () => {
  const t = fixture();
  t.dataset.superaMac = 'true';
  for (const end of [() => t.emit('blur'), () => t.emit('compositionend', { data: '' }), t.detach]) {
    t.emit('compositionstart');
    t.emit('compositionupdate', { data: 'word' });
    assert.equal(t.renders(), 1);
    end();
    assert.equal(t.renders(), 0);
    assert.equal(t.preview.textContent, '');
    t.emit('compositionend', { data: 'stale' });
  }
  t.type('x');
  assert.deepEqual(t.writes, []);
});

test('bridge leaves regular input to xterm and cannot inject control keys or write to a disabled terminal', () => {
  const t = fixture();
  t.type('web');
  t.dataset.superaMac = 'true';
  t.type('a', 65);
  t.type('text\r');
  t.options.screenReaderMode = true;
  t.type('screen reader');
  t.options.screenReaderMode = false;
  t.options.disableStdin = true;
  t.type('read only');
  assert.deepEqual(t.writes, []);
  t.detach();
});
