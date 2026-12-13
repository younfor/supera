import assert from 'node:assert/strict';
import test from 'node:test';
import { pendingDraftState } from '../public/workspace.mjs';
import { translateLabel } from '../public/i18n.mjs';

const eligible = { available: true, unchanged: true, ready: true, canFill: true };

test('only a matching, unchanged, ready draft can be sent to its native session', () => {
  assert.equal(pendingDraftState(eligible).phase, 'ready');
  for (const [override, phase] of [
    [{ available: false }, 'unavailable'], [{ unchanged: false }, 'edited'],
    [{ blocked: true }, 'waiting'], [{ ready: false }, 'fill'],
    [{ ready: false, canFill: false }, 'waiting'],
  ]) assert.equal(pendingDraftState({ ...eligible, ...override }).phase, phase);
});

test('a write or an unconfirmed terminal paste suppresses both send and paste, even across edits', () => {
  for (const key of ['writing', 'unknown', 'sending']) {
    for (const patch of [{}, { unchanged: false }, { available: false, ready: false }]) {
      const state = pendingDraftState({ ...eligible, ...patch, [key]: true });
      assert.equal(state.phase, key);
      assert.doesNotMatch(translateLabel(state.title + ' · ' + state.hint), /\p{Script=Han}/u);
    }
  }
  assert.match(pendingDraftState({ ...eligible, unknown: true }).hint, /避免重复发送/);
});

test('draft guidance adapts to the active surface and preserves a native refusal', () => {
  const waiting = { ...eligible, ready: false, canFill: false };
  assert.match(pendingDraftState(waiting).hint, /终端/);
  assert.match(pendingDraftState({ ...waiting, inTerminal: true }).hint, /上方/);
  const reason = '终端已有草稿或输入框暂不可确认。原文已保留。';
  assert.equal(pendingDraftState({ ...waiting, reason }).hint, reason);
  for (const patch of [{}, { ready: true }, { inTerminal: true }, { canFill: true }, { blocked: true },
    { unchanged: false }, { available: false }, { reason }]) {
    const state = pendingDraftState({ ...waiting, ...patch });
    assert.doesNotMatch(translateLabel(state.title + ' · ' + state.hint), /\p{Script=Han}/u);
  }
});

test('an idle Claude terminal alone cannot establish readiness or override a refused submission', () => {
  const idle = { ...eligible, claudeIdle: true };
  const refusal = '未确认 Claude 输入框为空。原文已保留。';
  assert.equal(pendingDraftState(idle).phase, 'ready');
  for (const patch of [{ ready: false }, { reason: refusal }, { ready: false, reason: refusal }]) {
    const draft = { ...idle, ...patch };
    for (const connection of [{}, { connected: true }, { inTerminal: true }]) {
      const state = pendingDraftState({ ...draft, ...connection });
      assert.equal(state.phase, 'waiting');
      assert.equal(state.title, '消息未发送');
      assert.equal(state.hint, patch.reason || '请在终端确认 Claude Code 已就绪。');
      assert.doesNotMatch(translateLabel(state.hint), /\p{Script=Han}/u);
    }
    const terminal = { ...draft, inTerminal: true, connected: true };
    assert.equal(pendingDraftState(terminal).phase, 'review');
    for (const [override, phase] of [
      [{ blocked: true }, 'waiting'], [{ unchanged: false }, 'edited'], [{ available: false }, 'unavailable'],
      [{ unknown: true }, 'unknown'], [{ writing: true }, 'writing'], [{ sending: true }, 'sending'],
    ]) assert.equal(pendingDraftState({ ...terminal, ...override }).phase, phase);
  }
});
