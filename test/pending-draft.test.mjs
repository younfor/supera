import assert from 'node:assert/strict';
import test from 'node:test';
import { pendingDraftState } from '../public/workspace.mjs';
import { translateLabel } from '../public/i18n.mjs';

const eligible = { available: true, unchanged: true, ready: true, canFill: true };

test('Antigravity deferred sends never override a changed draft, blocked prompt or uncertain write', () => {
  const draft = { ...eligible, awaitingIdle: true };
  const state = pendingDraftState(draft);
  assert.equal(state.phase, 'deferred');
  assert.match(state.hint, /空闲后自动发送/);
  assert.doesNotMatch(translateLabel(state.title) + translateLabel(state.hint), /\p{Script=Han}/u);
  for (const change of [{ unknown: true }, { available: false }, { unchanged: false }, { blocked: true }, { sending: true }]) {
    assert.notEqual(pendingDraftState({ ...draft, ...change }).phase, 'deferred');
  }
});

test('a pending first send shows the automatic action until cancelled, changed or uncertain', () => {
  const draft = { ...eligible, starting: true };
  const state = pendingDraftState(draft);
  assert.equal(state.phase, 'waiting');
  assert.equal(state.title, '正在启动 Codex…');
  assert.doesNotMatch(state.hint, /终端|确认|登录/);
  assert.match(state.hint, /自动发送/);
  assert.doesNotMatch(translateLabel(state.title + ' · ' + state.hint), /\p{Script=Han}/u);
  const gate = pendingDraftState({ ...draft, blocked: true });
  assert.equal(gate.title, '等待终端确认');
  assert.match(gate.hint, /确认.*自动发送/);
  assert.doesNotMatch(translateLabel(gate.title + ' · ' + gate.hint), /\p{Script=Han}/u);
  assert.equal(pendingDraftState({ ...draft, unchanged: false }).phase, 'edited');
  assert.equal(pendingDraftState({ ...draft, unknown: true }).phase, 'unknown');
  assert.equal(pendingDraftState({ ...draft, available: false }).phase, 'unavailable');
});

test('directory confirmation always wins over idle, retry and fill controls', () => {
  const draft = { ...eligible, trust: true, retryImages: true };
  for (const blocked of [false, true]) {
    const state = pendingDraftState({ ...draft, blocked });
    assert.equal(state.phase, 'trust');
    assert.match(state.title, /目录确认/);
    assert.doesNotMatch(translateLabel(state.hint), /\p{Script=Han}/u);
  }
  assert.equal(pendingDraftState({ ...draft, unknown: true }).phase, 'unknown');
  assert.equal(pendingDraftState({ ...draft, unchanged: false }).phase, 'edited');
  assert.equal(pendingDraftState({ ...draft, available: false }).phase, 'unavailable');
  assert.equal(pendingDraftState({ ...eligible, ready: false, retryNative: true }).phase, 'review');
});

test('image retry preserves the reason and does not imply readiness or override an unknown send', () => {
  const draft = { ...eligible, ready: false, retryImages: true, reason: 'waiting for login' };
  assert.deepEqual(pendingDraftState(draft), { phase: 'review', title: '消息未发送', hint: draft.reason });
  assert.equal(pendingDraftState({ ...draft, unknown: true }).phase, 'unknown');
  assert.equal(pendingDraftState({ ...draft, blocked: true }).phase, 'waiting');
  assert.equal(translateLabel('已提交到终端 · Pi'), 'Submitted to terminal · Pi');
});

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
  const reason = '终端已有草稿或输入框暂不可确认。原文已保留。';
  for (const inTerminal of [false, true]) {
    const draft = { ...waiting, inTerminal };
    const state = pendingDraftState(draft);
    assert.equal(state.phase, 'waiting');
    assert.match(state.hint, /尚未确认会话是否就绪/);
    assert.match(state.hint, inTerminal ? /查看上方终端/ : /打开终端检查/);
    const english = translateLabel(state.hint);
    assert.match(english, /hasn’t confirmed the session is ready/);
    assert.match(english, inTerminal ? /Check the terminal above/ : /Open the terminal to check/);
    assert.doesNotMatch(state.hint + english, /登录|工作目录|sign.in|folder/i);
    assert.equal(pendingDraftState({ ...draft, reason }).hint, reason);
    assert.equal(pendingDraftState({ ...draft, blocked: true }).hint, '请在终端处理确认请求。');
  }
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
