export function fixture() {
  const policy = {strategy:'sft',dataset:'general',steps:12,interval:6,timing:'manual',
    at:'02:00',weekday:0,autoCollect:true,days:2,sources:['Codex','Claude Code']};
  const evaluation = {total:40,correct:38,parent:36,reference:40,regressions:0,improved:2,
    wrong:0,referenceWrong:0,blocked:1};
  const updated = '2026-06-12T18:20:00';
  return {version:1,revision:'v1',model:'Demo · 4 bit',batch:1,base:120,
    reference:'Teacher',examSize:40,checkpoints:5,storageMiB:320,
    runs:[{id:'sample',base:120,total:12,completed:12,trigger:'manual',phase:'completed',
      decision:'pending',kind:'train',checkpoint:132,label:'SFT · Demo',peakMiB:2440,count:2,
      validLoss:0.17,loss:0.09,started:updated,updated,evaluation}],
    policy,steps:[12,48],intervals:[6,12,24],sources:[...policy.sources],
    strategies:[{id:'sft',enabled:true,name:'LoRA SFT',detail:'Rank 8'},
      {id:'other',enabled:false,name:'DPO',detail:'Unavailable'}],
    datasets:[{id:'general',name:'Demo mix',train:100,valid:30,replay:50}],
    collection:{updated,schedule:'00:15',available:['Codex'],retained:0,skipped:2}};
}

export function cycleFixture() {
  const s=fixture();
  s.rsi=true;
  s.assistant={harness:'codex',model:''};
  s.strategies.push({id:'gentle',name:'Conservative',enabled:true,detail:'Lower rate'});
  s.pendingData={start:'2026-06-10',end:'2026-06-12',days:3,samples:12,calls:123,skipped:3,remaining:0,
    hash:'abcdef012345',groups:[{name:'cloud-cli',items:[{name:'git pr view',count:3},{name:'ci build log',count:2}]},
      {name:'chat-cli',items:[{name:'docs +fetch',count:7}]}]};
  Object.assign(s.runs[0],{cycle:true,policy:s.policy,data:s.pendingData,replay:12,assistant:s.assistant,
    dailyScore:{before:8,after:10,total:12,regressions:0,groups:[{name:'cloud-cli',before:3,after:4,total:5},
      {name:'chat-cli',before:5,after:6,total:7}]}});
  return s;
}

export function comparisonFixture() {
  const s=cycleFixture();
  const arm=(label,correct,remote)=>({label,correct,wrong:0,history:true,medianMs:1250,local:10,remote});
  s.integrations={
    name:'demo-cli',
    agents:[{agent:'Studio',enabled:false,editable:true},{agent:'Other',enabled:true,editable:false}],
    models:[{id:'live',step:120,label:'Current'},{id:'test',step:132,label:'Candidate'},
      {id:'latest',actual:'test',step:132,label:'Latest'},{id:'older',step:100,label:'Previous'}],
    references:[{id:'teacher',label:'Teacher'},{id:'rules',label:'Rules'}],
    policy:{left:'live',right:'latest',reference:'teacher',enabled:false},
    archive:{total:40,gained:3,lost:1,arms:[arm('Current',36,0),arm('Combo',38,20),arm('Teacher',40,100)]},
  };
  return s;
}
