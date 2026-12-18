import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normalizeControl, controlAction } from '../src/workspace/training.mjs';
import { usageForDay } from '../public/comparison.mjs';
import { comparisonFixture, cycleFixture } from './training-fixture.mjs';

test('only managed, changed skill registrations are allowed while idle',()=>{
  const s=comparisonFixture();
  const query=(patch={},state=s)=>controlAction({action:'skill',agent:'Studio',enabled:true,revision:'v1',...patch},normalizeControl(state));
  assert.deepEqual(query({path:'host',command:'denied'}),{action:'skill',agent:'Studio',enabled:true,revision:'v1'});
  for (const patch of [{agent:'Other',enabled:false},{enabled:false},{enabled:1},{revision:'old'},{agent:'../../x'}])
    assert.throws(()=>query(patch));
  assert.throws(()=>query({},cycleFixture()));
  s.runs[0].phase='evaluating';
  assert.throws(()=>query());
});

test('shadow uses distinct catalog versions, a saved reference and no client-supplied paths',()=>{
  const s=comparisonFixture();
  const source=s.integrations;
  source.models[0].sha='private';
  const state=normalizeControl(s);
  assert.equal(state.integrations.models[0].sha,undefined);
  const save=patch=>controlAction({revision:'v1',action:'shadow-settings',settings:{...source.policy,...patch}},state);
  for (const patch of [{left:'test'},{right:'live'},{right:'./file'},{reference:'api'},{enabled:'true'}])
    assert.throws(()=>save(patch));
  const settings=save({right:'older',reference:'rules',path:'file',enabled:true}).settings;
  assert.deepEqual(settings,{left:'live',right:'older',reference:'rules',enabled:true});
  const run=()=>controlAction({revision:'v1',action:'shadow',settings},state);
  assert.deepEqual(run(),{revision:'v1',action:'shadow'});
  state.integrations.models.splice(0,1);
  assert.throws(run);
});

test('replay results have matching totals, a historical reference and no promotion path',()=>{
  const s=comparisonFixture();
  const report=structuredClone(s.integrations.archive);
  for (const arm of report.arms.slice(0,2)) Object.assign(arm,{history:false,remote:0});
  const row={...s.runs[0],kind:'shadow',total:80,completed:80,decision:'none',cycle:false,evaluation:null,report};
  s.runs=[row];
  assert.equal(normalizeControl(s).runs[0].eligible,false);
  for (const action of ['adopt','reject','retry']) assert.throws(()=>controlAction(
    {action,revision:'v1',id:row.id,strategy:'sft'},normalizeControl(s)));
  for (const patch of [{phase:'blocked'},{completed:79},{report:null},{report:{...report,lost:0}},{decision:'pending'}]) {
    s.runs=[{...row,...patch}];
    assert.throws(()=>normalizeControl(s));
  }
  s.runs=[row];
  report.arms[1].remote=1;
  assert.throws(()=>normalizeControl(s));
  report.arms[1].remote=0;
  report.arms[2].history=false;
  assert.throws(()=>normalizeControl(s));
});

test('daily coverage weights operations by count, deduplicates templates and separates command appearances',()=>{
  const day={operations:[{name:'devcli read',source:'A',count:4},{name:'devcli write',source:'B',count:6},
    {name:'demo-cli help',source:'A',count:2},{name:'demo-cli',source:'B',count:1}],
    samples:[{operation:'devcli read',synthetic:true},{operation:'devcli read',synthetic:true},{operation:'devcli write'}]};
  const {appearances,agents,rows}=usageForDay(day,'demo-cli');
  assert.equal(appearances,3);
  assert.equal(agents.get('A'),2);
  assert.equal(rows[0].matched,4);
  assert.equal(rows[0].count,10);
});
