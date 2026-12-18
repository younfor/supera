import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chmod, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { trainingChats, trainingTag } from '../public/training.mjs';
import { normalizeControl, controlAction, due, trainingControl } from '../src/workspace/training.mjs';
import { fixture, cycleFixture } from './training-fixture.mjs';

test('review distinguishes lost cases from an unmet target and incomplete results', () => {
  const s=cycleFixture(), job=s.runs[0];
  const row=()=>normalizeControl(s).runs[0];
  assert.equal(row().eligible,true);
  assert.equal(row().review.gapExceeded,false);
  Object.assign(job.evaluation,{correct:37,improved:1});
  assert.equal(row().review.gapExceeded,true);
  assert.equal(row().review.fixedDecline,false);
  Object.assign(job.evaluation,{correct:38,improved:3,regressions:1});
  job.regressionGroups=[{name:'Review state',count:1,details:'private'}];
  assert.equal(row().review.fixedDecline,true);
  assert.equal(row().eligible,false);
  assert.deepEqual(row().regressionGroups,[{name:'Review state',count:1}]);
  job.regressionGroups[0].count=2;
  assert.throws(row);
  job.evaluation.regressions=0;
  job.dailyScore.regressions=1;
  assert.equal(row().review.probeDecline,true);
  assert.equal(row().eligible,false);
  job.dailyScore=null;
  assert.equal(row().review.complete,false);
  assert.equal(row().eligible,false);
  s.base++;
  assert.equal(row().review.stale,true);
  job.trigger='history';
  assert.equal(row().review,null);
});

test('a renamed training chat stays linked and archived ones are skipped',async()=>{
  const row=normalizeControl(cycleFixture()).runs[0];
  const chat={id:'x',trainingTitle:row.chatTitle,title:'Custom',harness:'codex'};
  const chats=trainingChats({sessions:()=>[chat]});
  assert.equal(trainingTag(chat),row.chatTitle);
  assert.equal(await chats.prepare(row),chat);
  chat.archived=true;
  assert.equal(trainingTag(chat),'');
  assert.equal(chats.find(row),undefined);
});

test('manual adoption requires a complete matched exam, current parent and no regressions', () => {
  const s = fixture();
  const adopt = () => controlAction({action:'adopt', revision:'v1', id:'sample'}, normalizeControl(s));
  assert.equal(adopt().id, 'sample');
  for (const invalid of [{correct:37},{wrong:1},{regressions:1},{total:41},{parent:39}]) {
    s.runs[0].evaluation = {...fixture().runs[0].evaluation, ...invalid};
    assert.throws(adopt);
  }
  s.runs[0].evaluation = fixture().runs[0].evaluation;
  for (const patch of [{phase:'failed'},{base:100},{checkpoint:0},{completed:11},{decision:'rejected'},{evaluation:null}]) {
    s.runs[0] = {...fixture().runs[0],...patch};
    assert.throws(adopt);
  }
  assert.equal(controlAction({action:'reject', revision:'v1', id:'sample'}, normalizeControl(s)).action,'reject');
});

test('control protocol allowlists settings and rejects stale or overlapping requests', () => {
  const raw=fixture();
  raw.runs[0].secret='PRIVATE';
  const state=normalizeControl(raw);
  assert.doesNotMatch(JSON.stringify(state), /PRIVATE/);
  const apply = (action,params={})=>controlAction({action,revision:'v1',...params},state);
  for (const change of [{at:'25:00'},{steps:4},{interval:24},{timing:'now'},{sources:[]},
    {sources:['unknown']},{sources:['Codex','Codex']},{strategy:'other'},{dataset:'../x'}]) {
    assert.throws(()=>apply('save',{policy:{...state.policy,...change}}));
  }
  assert.deepEqual(apply('train',{command:'ignored'}),{action:'train',revision:'v1'});
  assert.deepEqual(apply('save',{policy:{...state.policy,path:'/tmp'}}).policy,state.policy);
  for (const action of ['tick','shell','rollback','stop','delete']) assert.throws(()=>apply(action));
  assert.throws(()=>apply('train',{revision:'v2'}));
  state.runs[0].phase='queued';
  for (const action of ['train','collect','adopt','save']) assert.throws(()=>apply(action));
  assert.throws(()=>apply('stop',{id:'wrong'}));
  assert.equal(apply('stop',{id:'sample'}).id,'sample');
});

test('local calendar, no catch-up', () => {
  const p=fixture().policy, date=new Date(2026,5,7,2,0);
  assert.equal(due(p,date),false);
  assert.equal(due({...p,timing:'daily'},date),true);
  assert.equal(due({...p,timing:'weekly'},date),true);
  assert.equal(due({...p,timing:'weekly',weekday:1},date),false);
  assert.equal(due({...p,timing:'daily'},new Date(+date+60000)),false);
});

test('private protocol never executes on reads and sends sanitized stdin once per slot',
  {skip:process.platform==='win32'},async t=>{
    const home=await mkdtemp(join(tmpdir(),'supera-train-'));
    t.after(()=>rm(home,{recursive:true,force:true}));
    const c=trainingControl(home), dir=join(home,'personal-model-control');
    assert.equal(await c.read(),null);
    await mkdir(dir,{mode:0o700});
    const exe=join(dir,'control'), log=join(dir,'calls');
    const state=fixture();
    state.policy.timing='daily';
    await writeFile(join(dir,'status.json'),JSON.stringify(state),{mode:0o600});
    await writeFile(exe,'#!/bin/sh\n/bin/cat >>calls\necho >>calls\necho ok\n',{mode:0o700});
    assert.equal((await c.read()).model,state.model);
    await assert.rejects(readFile(log));
    const date=new Date(2026,5,7,2,0);
    await Promise.all([c.tick(date),c.tick(date)]);
    await c.apply({action:'train',revision:'v1',cmd:'do not execute'});
    assert.deepEqual((await readFile(log,'utf8')).trim().split('\n').map(x=>JSON.parse(x)),[
      {action:'tick',revision:'v1'},{action:'train',revision:'v1'}]);
    await chmod(exe,0o755);
    await assert.rejects(c.read());
    await rm(exe);
    await symlink('/bin/true',exe);
    await assert.rejects(c.read());
  });

test('one background session per launch, no messages or terminal input, no existing session hijack',async()=>{
  const sessions=[], writes=[];
  const chats=trainingChats({harness:()=> 'codex',sessions:()=>sessions,register:s=>sessions.push(s),
    request: async (path,opts)=>{
      writes.push(path);
      const body=JSON.parse(opts.body);
      assert.deepEqual(Object.keys(body),['harness','title','category']);
      return {session:{...body,id:'tx'}};
    }, open:()=>assert.fail('should stay in background')});
  const row=normalizeControl(fixture()).runs[0];
  await Promise.all([chats.prepare(row), chats.prepare(row)]);
  assert.equal((await chats.prepare(row)).id,'tx');
  assert.deepEqual(writes,['/api/sessions']);
  assert.doesNotMatch(sessions[0].title,/Demo/);
});

test('scheduled chat is opt-in, gets no prompt, and only follows an accepted new job',
  {skip:process.platform==='win32'},async t=>{
    const home=await mkdtemp(join(tmpdir(),'supera-train-clock-'));
    t.after(()=>rm(home,{recursive:true,force:true}));
    const dir=join(home,'personal-model-control'),calls=[];
    const c=trainingControl(home, body=>calls.push(body));
    await mkdir(dir,{mode:0o700});
    await writeFile(join(dir,'control'),'#!/bin/sh\n/bin/cat >/dev/null\n/bin/cp next status.json\necho ok\n',{mode:0o700});
    const state=fixture();
    state.policy.timing='daily';
    const save=(name)=>writeFile(join(dir,name),JSON.stringify(state),{mode:0o600});
    for (let i=0;i<3;i++) {
      if (i>0) state.policy.scheduledChat='claude';
      await save('status.json');
      if (i!==2) state.runs[0]={...state.runs[0],id:'scheduled'+i,trigger:'scheduled'};
      await save('next');
      await c.tick(new Date(2026,5,7+i,2,0));
    }
    assert.deepEqual(calls,[{harness:'claude',title:'训练 · 120 → 132 · scheduled1',category:'训练'}]);
  });

test('RSI only accepts a known plan, existing dataset and matching test results',()=>{
  const s=cycleFixture();
  const apply=(action,fields={})=>controlAction({revision:s.revision,action,harness:'codex',model:'demo',...fields},normalizeControl(s));
  assert.equal(apply('adopt',{id:'sample'}).id,'sample');
  assert.equal(apply('retry',{id:'sample',strategy:'gentle'}).strategy,'gentle');
  assert.equal(apply('cycle',{strategy:'sft',path:'unknown'}).path,undefined);
  assert.equal(apply('schedule',{enabled:true}).model,'demo');
  for (const fields of [{id:'missing'},{model:'--flag'},{harness:'shell'},{strategy:'other'}]) {
    assert.throws(()=>apply('retry',{id:'sample',strategy:'sft',...fields}));
  }
  s.runs[0].dailyScore.regressions=1;
  assert.throws(()=>apply('adopt',{id:'sample'}));
  s.runs[0].dailyScore=null;
  assert.throws(()=>apply('adopt',{id:'sample'}));
  s.rsi=false;
  assert.throws(()=>apply('cycle',{strategy:'sft'}));
});
