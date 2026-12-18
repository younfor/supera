import test from 'node:test';
import assert from 'node:assert/strict';
import { summarizeChat } from '../public/session-brief.mjs';

const question = { role: 'user', text: '把「连接手机」移到设置旁边。', id: 'q1' };
const reply = text => ({ role: 'assistant', id: 'a1', text });
function snapshot(...messages) {
  return { threadId: 'thread', status: 'ready', messages, trace: [{
    status: 'completed', startedAt: 120000, durationMs: 3500,
    steps: [{ command: 'private command' }], summary: 'private thought',
  }] };
}

test('keeps meaningful request across a short confirmation and links to actual messages', () => {
  const data = snapshot(question, reply('方案一还是二？'), { ...question, text: '1 吧', id: 'q2' },
    { ...reply('**已完成**\n- 已移除三个入口。\n- 新版已经打包。\n\n待处理：请确认安装时间。'), id: 'a2' });
  const brief = summarizeChat(data);
  assert.equal(brief.goal, question.text);
  assert.equal(brief.label, '已完成');
  assert.equal(brief.progress, '已移除三个入口。 新版已经打包。');
  assert.match(brief.pending, /请确认安装时间/);
  assert.equal(brief.updatedAt, 123500);
  assert.deepEqual([brief.requestId, brief.answerId, brief.threadId], ['q1', 'a2', 'thread']);
  assert.doesNotMatch(JSON.stringify(brief), /private/);
});

test('does not carry a previous reply or pending item into an unrelated task', () => {
  const data = snapshot(question, reply('等待管理员授权。'), { ...question, text: '检查启动速度', id: 'q2' });
  const brief = summarizeChat({ ...data, status: 'busy', trace: [{ status: 'inProgress' }] });
  assert.equal(brief.goal, '检查启动速度');
  assert.equal(brief.requestId, 'q2');
  assert.equal(brief.answerId, undefined);
  assert.equal(brief.progress + brief.pending, '');
  assert.equal(brief.label, '正在处理');
});

test('a review request stays a step in local mode, not the task title', () => {
  const data = snapshot(question, reply('已调整按钮位置。'), { ...question, text: '你找 deepseek cr 下再找我', id: 'q2' });
  assert.equal(summarizeChat(data).goal, question.text);
  assert.equal(summarizeChat(data).requestId, question.id);
});

test('keeps pending bullets under their own heading and skips an empty list', () => {
  const data = snapshot(question, reply('已修复侧栏布局。\n### 待处理\n- 复测窄屏\n- 发布新版'));
  const brief = summarizeChat(data);
  assert.equal(brief.progress, '已修复侧栏布局。');
  assert.equal(brief.pending, '复测窄屏 发布新版');
  assert.equal(summarizeChat(snapshot(question, reply('测试已通过。\n待处理：暂无'))).pending, '');
});

test('keeps approval, failed and interrupted turns distinct from completed work', () => {
  const data = snapshot(question, reply('Tests passed. Waiting for approval.'));
  const brief = summarizeChat(data);
  assert.equal(brief.progress, 'Tests passed.');
  assert.equal(brief.pending, 'Waiting for approval.');
  assert.equal(summarizeChat({ ...data, status: 'approval' }).approval, true);
  assert.equal(summarizeChat({ ...data, trace: [{ status: 'failed' }] }).label, '执行失败');
  assert.equal(summarizeChat({ ...data, trace: [{ status: 'interrupted' }] }).label, '已中断');
  assert.equal(summarizeChat(snapshot(question, reply('这里有两种方案。'))).label, '最新进展');
});

test('does not expose unavailable chats, code blocks, links or unbounded content', () => {
  assert.equal(summarizeChat({ ...snapshot(question), status: 'unavailable' }), null);
  assert.equal(summarizeChat(snapshot()), null);
  const data = snapshot({ ...question, text: '[图片 1] 看看 [链接](https://example.org/token)' },
    reply('~~~sh\nsecret\n~~~\n> private\n' + '测试'.repeat(1024)));
  const brief = summarizeChat(data);
  assert.equal(brief.goal, '看看 链接');
  assert.ok(brief.progress.length <= 130);
  assert.doesNotMatch(JSON.stringify(brief), /private|secret|token/);
  assert.equal(summarizeChat(snapshot({ ...question, text: '[图片 ×1]' }), '查看图片').goal, '查看图片');
});
