import assert from 'node:assert/strict';
import { measure, nativeFixture, samples } from './native-fixture.mjs';

// Each topic occurs only in supera.lastDelivered, never a session title,
// category, PTY, or foreground selection. Keep at least one unrelated task.
const topics = ['西湖日落', '冰拿铁配比', '迷迭香栽培'];

await nativeFixture(async ({ request, cwd, shared }) => {
  const ids = [];
  const seed = (index, summary) => shared.request('terminal.label', {
    terminal: ids[index], labels: { 'supera.lastDelivered': summary },
  });
  const plan = topic => request('route/plan', {
    inbox: true, currentSessionId: ids.at(-1), text: topic + '还有什么要注意的？',
  });
  async function expectNoShortcut(topic) {
    const result = await plan(topic);
    assert.equal(result.mode, 'manual', 'Without a model, uncertain requests must remain unsent');
    assert.equal(result.sessionId, undefined);
  }
  for (const count of [4, 28]) {
    while (ids.length < count) {
      const { session } = await request('sessions', {
        harness: 'codex', cwd, title: '样例 ' + (ids.length + 1), category: '基准',
      });
      ids.push(session.id);
      await seed(ids.length - 1, '整理本周会议纪要，标注需要跟进的事项');
    }
    // The target is the oldest terminal even when the model shortlist is 24.
    await expectNoShortcut(topics[0]);
    for (const [i, topic] of topics.entries()) await seed(i, '帮我查一下' + topic + '的详细建议');
    const start = await request('sessions');
    assert.equal(start.sessions.length, count);
    assert.ok(start.sessions.every(s => s.state !== 'finished' && !topics.some(topic => s.title.includes(topic))));
    let hits = 0;
    const planMs = await measure(async n => {
      const index = n % topics.length;
      const result = await plan(topics[index]);
      assert.equal(result.action, 'continue');
      assert.equal(result.sessionId, ids[index]);
      assert.equal(result.source, 'retrieval');
      assert.equal(result.timing.retrieved, 1);
      assert.equal(result.timing.modelMs, undefined);
      assert.equal(result.timing.jevMs, undefined);
      hits++;
    });
    // Exercise the final destination check separately. The fixture has no
    // agent transport, so dispatch must stop at an unsubmitted draft.
    assert.ok(start.sessions.every(s => !s.chat));
    const planToDraftMs = await measure(async n => {
      const index = n % topics.length;
      const route = await plan(topics[index]);
      assert.equal(route.sessionId, ids[index]);
      assert.equal(route.source, 'retrieval');
      const result = await request('route/dispatch', { routeId: route.routeId });
      assert.equal(result.delivery, 'draft');
      assert.equal(result.session.id, ids[index]);
    });
    await seed(ids.length - 1, '另一个任务也在研究' + topics[0]);
    await expectNoShortcut(topics[0]);
    await seed(ids.length - 1, '整理本周会议纪要');
    await seed(0, '归纳本周预算');
    await expectNoShortcut(topics[0]);
    console.log({ sessions: count, samples, hits, planMs, planToDraftMs });
  }
}, { stubCodex: true });
