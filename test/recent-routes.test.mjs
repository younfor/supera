import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createRecentIndex, retrieveRecent } from '../recent-routes.mjs';
import { createRouteControl } from '../route-control.mjs';

const t1 = {id:'t1',title:'旅行摄影',category:'旅行',summary:'西湖日落靠北山街效果不错',harness:'codex',cwd:'/travel'};
const t2 = {id:'t2',title:'冰拿铁',category:'饮品',summary:'晨雾咖啡豆',harness:'codex',cwd:'/drink'};
const message = '西湖日落几点拍更好？';
function fixture(entries, options = {}) {
  const calls = [];
  const api = createRouteControl({
    inventory: async () => ({ sessions: entries, retrieve: (text, sessions) => retrieveRecent(text, sessions, options.lookup) }),
    router: { decide(input) { calls.push(input); return { action: 'clarify', candidates: [] }; } },
    harnesses: [{ id: 'codex', executable: '/codex' }], deliver: async () => ({delivery:'sent'}), remember: async () => {},
    ...options,
  });
  return { calls, api, ask: (text, opts) => api.plan({ text, currentSessionId: t2.id, inbox: true, ...opts }) };
}

test('a recent delivery summary can identify an implicit follow-up, never a different scope, reset, new topic or risky action', async () => {
  const { ask, calls } = fixture([t1,t2]);
  const result = await ask(message);
  assert.equal(result.sessionId, t1.id);
  assert.equal(result.source,'retrieval');
  assert.equal(result.timing.retrieved,1);
  assert.equal(calls.length,0);
  assert.equal((await ask('西湖日落几点拍比较好？')).source, 'retrieval');
  assert.equal((await ask('比较西湖日落和黄山日出？')).action, 'clarify');
  for (const text of ['先不说西湖日落，给我订张票', '西湖日落 vs 苏州园林？','上次西湖日落删了吗？','新任务西湖日落','写个脚本']) {
    assert.equal((await ask(text)).action,'clarify',text);
  }
  for (const opts of [{cwd:t2.cwd},{imageCount:1}]) assert.equal((await ask(message,opts)).action,'clarify');
  assert.equal((await ask(message,{currentOnly:true})).sessionId,t2.id);
  assert.equal((await ask(message,{createOnly:true,currentSessionId:undefined, defaultHarness:'codex'})).action,'create');
});

test('two tasks with the same keyword veto a title shortcut even when one is newer', async () => {
  const { ask, calls } = fixture([{...t1,title:'咖啡豆购买'}, {...t2,title:'晨雾配比',summary:'今天购买咖啡豆的口味'}]);
  assert.equal((await ask('之前说的咖啡豆')).action,'clarify');
  assert.equal(calls.length,1);
});

test('rank the entire eligible set before capping candidates, keeping foreground and most recently updated', async () => {
  const many = Array.from({length:40},(_,i)=>({...t1,id:'t'+(i+3),title:'一般',summary:'',updatedAt:Date.now()-i*1000}));
  const { ask,calls } = fixture([t1,t2,...many]);
  await ask('帮我分析西湖日落');
  assert.equal(calls[0].sessions.length,24);
  assert.deepEqual(calls[0].sessions.slice(0,3).map(s=>s.id), ['t2','t1','t3']);
});

test('JEV may confirm a single weak summary match, never overrule unrelated lexical evidence', async () => {
  for (const id of ['t1','t2',undefined]) {
    let count = 0;
    const { ask, calls } = fixture([t1,t2],{score:async (text, sessions) => {
      assert.equal(sessions[0].id,t1.id);count++;return id;
    }});
    const result = await ask('之前说的西湖呢？');
    assert.equal(count,1);
    assert.equal(calls.length,id === 't1'?0:1);
    assert.equal(result.source,id === 't1'?'jev':undefined);
  }
});

test('a private answer can rank a session, but cannot send alone or enter the cloud input or dispatch output', async t => {
  let clock=1;
  const index = createRecentIndex(()=>clock);
  t.after(index.clear);
  const terminal = {address:t1.id,created_ms:123,turn:8,labels:{'supera.chat':'private'}};
  index.observe(terminal,{status:'ready',timeline:[{
    status:'completed',messages:[{role:'user',text:'帮我研究迷迭香栽培'}, {role:'assistant',text:'罗勒种子 PRIVATEANSWER 注意温度'}],
    steps:[{detail:'PRIVATEOUTPUT'}],progress:['PRIVATEPROGRESS'],
  }]},'etag');
  const lookup = s=>s.id === t1.id ? index.lookup(terminal) : null;
  assert.equal(lookup(t1).answers.has('privateanswer'),true);
  assert.equal(lookup(t1).answers.has('privateoutput'),false);
  assert.equal(index.lookup({...terminal,turn:9}),null);
  assert.equal(index.lookup({...terminal,link:{}}),null);
  const {ask,api,calls} = fixture([t1,t2],{lookup});
  assert.equal((await ask('之前提到罗勒种子呢？')).action,'clarify');
  const r=await ask('之前迷迭香栽培怎么样？');
  assert.equal(r.sessionId,t1.id);
  const result=await api.dispatch({routeId:r.routeId});
  assert.doesNotMatch(JSON.stringify({calls,r,result}),/PRIVATEANSWER|PRIVATEOUTPUT|PRIVATEPROGRESS|迷迭香/);
  clock+=31*60_000;
  assert.equal(index.lookup(terminal),null);
  index.clear();
});

test('auto, local and model diagnostics are separate with no terminal reads or surprise model load',async()=>{
  let calls=0;
  const api=createRouteControl({router:{decide:async()=>{calls++;return{action:'continue',sessionId:'t1'}}},
    inventory:assert.fail,harnesses:[],score:assert.fail,localReady:()=>false,sampleRetrieval:retrieveRecent});
  const auto = await api.probe({mode:'auto'});
  assert.equal(auto.matched,true);
  assert.equal(auto.source, 'retrieval');
  assert.equal((await api.probe({mode:'jev'})).matched,false);
  assert.equal(calls,0);
  assert.equal((await api.probe({mode:'model'})).matched,true);
  assert.equal(calls,1);
  await assert.rejects(api.probe({mode:'junk'}),{status:400});
});
