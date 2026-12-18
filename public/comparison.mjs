// All model and agent IDs come from a local controller. No command is assembled here.
const endpoint='/api/personal-model/control';
const headers={'X-SuperA-Local':'1'};
const active=r=>!['completed','failed','blocked','stopped'].includes(r.phase);

export function usageForDay(day,skillName) {
  const samples=new Set(day.samples.filter(s=>s.synthetic).map(s=>s.operation));
  const tools=new Map(),agents=new Map();
  let appearances=0;
  for (const {name,count,source} of day.operations) {
    const [tool,service]=name.split(/\s+/);
    if (tool===skillName) {
      appearances+=count;
      agents.set(source,(agents.get(source)||0)+count);
      continue;
    }
    if (!tools.has(tool)) tools.set(tool,{tool,count:0,matched:0,services:new Map()});
    const row=tools.get(tool);
    row.count+=count;
    if (samples.has(name)) row.matched+=count;
    if (service) row.services.set(service,(row.services.get(service)||0)+count);
  }
  const rows=[...tools.values()].sort((a,b)=>b.count-a.count);
  const relevant=rows.filter(x=>x.matched || /cli$/i.test(x.tool));
  return {appearances,agents,rows:relevant.length?relevant:rows};
}

export function comparisonPanel(box,section,ui) {
  const {request,el,div,note,title,badge,button,text:t,number,skills,skillPanel,onChange,meter}=ui;
  const abort=new AbortController(),signal=abort.signal;
  const card=(...nodes)=>div('pm-card pm-stack',...nodes);
  const head=(...nodes)=>div('pm-head',...nodes);
  const line=(...nodes)=>div('pm-controls',...nodes);
  const content=div('pm-stack'),feedback=div('pm-note'),sheet=div('rsi-sheet');
  feedback.setAttribute('role','status');
  box.classList.add('rsi-home');
  box.append(feedback,sheet,content);
  let state,timer,writing=false;
  function prompt(label,detail,action,fields={}) {
    clearTimeout(timer);
    content.inert=true;
    const cancel=button(t('取消','Cancel'),()=>{
      sheet.replaceChildren();
      content.inert=false;
      schedule();
    });
    const ok=button(t('确认','Confirm'),()=>{
      sheet.replaceChildren();
      void refresh({action,...fields,revision:state.revision});
    },'pm-primary pm-confirm');
    sheet.replaceChildren(card(head(title(label),cancel),note(detail),line(ok)));
    sheet.scrollIntoView({block:'nearest'});
    cancel.focus({preventScroll:true});
  }
  function registrations(data,busy) {
    const rows=skills.map(s=>({...s}));
    const panel=card(title(data.name),note(t(
      '控制本机各 Agent 能否在新会话中发现这个 Skill。已打开的会话可能需要重新开始。没有运行记录时，加载状态仍显示未确认。',
      'Control discovery for new sessions on this Mac. Restart an existing session to pick up changes. Loading requires runtime evidence.')));
    for (const a of data.agents) {
      const row=rows.find(s=>s.name===data.name && s.agent===a.agent);
      if (row) row.installed=a.enabled;
      else rows.push({name:data.name,agent:a.agent,installed:a.enabled,loaded:null,calls:null});
      const enabled=!a.enabled;
      const toggle=button(a.enabled?t('已开启','On'):t('已关闭','Off'),()=>prompt(
        a.agent+' · '+(enabled?t('开启 ','Enable '):t('关闭 ','Disable '))+data.name+'?',
        t('会修改该 Agent 的用户级 Skill 链接，影响本机所有项目。保留 CLI、权重和训练基线。',
          'Changes this agent’s user-level skill link for all projects on this Mac. Keeps the CLI, weights and training baseline.'),
        'skill',{agent:a.agent,enabled}),'pm-toggle');
      toggle.disabled=busy||!a.editable;
      toggle.setAttribute('role','switch');
      toggle.setAttribute('aria-checked',String(a.enabled));
      toggle.setAttribute('aria-label',a.agent+' · '+data.name);
      panel.append(head(line(el('b','',a.agent),!a.editable?note(t('路径不可管理，保留现状','Unmanaged location, preserved')):null),toggle));
    }
    return [panel,skillPanel(rows)];
  }
  function results(x,caption) {
    const {total,arms,gained,lost}=x;
    const cols=[t('模型','Model'),t('正确','Correct'),t('误调用','Wrong calls'),
      t('本机 tokens','Local tokens'),t('远端 tokens','Remote tokens'),t('用时 P50','Time P50')];
    const header=el('tr','',...cols.map(name=>el('th','',name)));
    const rows=arms.map(a=>el('tr','',el('th','',a.label,' ',badge(a.history?t('历史','Saved'):t('本轮','Replay'))),
      ...[a.correct+'/'+total+' · '+Number((a.correct*100/total).toFixed(1))+'%',number(a.wrong),number(a.local),
        number(a.remote),number(a.medianMs/1000)+' s'].map(v=>el('td','',v))));
    const table=div('pm-table',el('table','',el('thead','',header),el('tbody','',...rows)));
    table.tabIndex=0;
    const gap=(arms[1].correct-arms[2].correct)*100/total;
    const baseline=arms[2].remote;
    const savings=baseline?Number(((baseline-arms[1].remote)*100/baseline).toFixed(1)):null;
    const impact=el('strong','',savings===null?'—':Math.abs(savings)+'%');
    return card(head(title(caption),badge(total+t(' 道同题',' matched cases'))),
      div('rsi-scores',
        div('rsi-score',note(t('第二行比第一行多答对','Newly correct vs first row')),el('strong','',number(gained))),
        div('rsi-score',note(t('由对变错','Regressions')),el('strong','',number(lost))),
        div('rsi-score',note(t('正确率 · 第二行对参考','Accuracy · second vs reference')),
          el('strong','',(gap>0?'+':'')+Number(gap.toFixed(1))+t(' 个百分点',' pp'))),
        div('rsi-score',note((savings<0?t('远端用量多','More remote tokens'):t('远端用量少','Fewer remote tokens'))+
          t(' · 第二行对参考',' · second vs reference')),impact)),table,
      note(t('末行为同题历史参考。Token 含输入与输出，用时为单题中位数。统一评测流程可能与现用 CLI 不同，不含实际会话和失败兜底成本。',
        'Last row is a saved reference. Tokens include input and output. Times are medians per case. The benchmark may differ from the live CLI and excludes full sessions and fallback costs.')));
  }
  function setup(data,busy) {
    const {models,references,policy}=data;
    const picks=div('rsi-choices');
    function field(key,label,options) {
      const select=el('select','');
      select.dataset.compare=key;
      for (const row of options) select.add(new Option(row.label,row.id));
      select.value=policy[key];
      select.disabled=busy;
      picks.append(el('label','pm-choice',label,select));
      return select;
    }
    const a=field('left',t('本机 A','Local A'),models);
    const b=field('right',t('本机 B','Local B'),models);
    const ref=field('reference',t('历史参考','Saved reference'),references);
    const auto=el('input','');
    auto.type='checkbox';
    auto.checked=policy.enabled;
    auto.disabled=busy;
    const read=()=>({left:a.value,right:b.value,reference:ref.value,enabled:auto.checked});
    const save=button(t('保存设置','Save settings'),()=>prompt(t('保存影子设置？','Save replay settings?'),
      auto.checked?t('每次成功完成 RSI 训练后自动回放。现在不会开始。','Replay automatically after successful RSI training. Does not start now.'):
        t('仅手动回放，正式调用保持不变。','Manual replays only. Live calls are unchanged.'),'shadow-settings',{settings:read()}),'pm-save-shadow');
    const run=button(t('立即回放','Replay now'),()=>prompt(t('开始本机回放？','Start local replay?'),
      t('两版模型逐个加载，内存不足自动停止。只用固定只读样本，不执行真实命令，不请求远端模型。',
        'Models load one at a time and stop under memory pressure. Fixed samples only. No live tools or remote calls.'),'shadow'),'pm-primary pm-run-shadow');
    const message=note('');
    function update() {
      const drafts=read();
      const dirty=Object.keys(drafts).some(k=>drafts[k]!==policy[k]);
      const valid=a.value && b.value && ref.value && models[a.selectedIndex].alias!==models[b.selectedIndex].alias;
      save.disabled=busy||!valid||!dirty;
      run.disabled=busy||!valid||dirty;
      message.textContent=busy?t('任务进行中，结束后可编辑。','Wait for the active job to finish.'):
        !valid?t('请选两个不同的可用版本和一份参考。','Choose two different available models and a reference.'):
        dirty?t('保存后即可回放。','Save before replaying.'):t('仅本机运行 · 不改变正式调用','Local only · Live calls unchanged');
    }
    for (const input of [a,b,ref,auto]) input.addEventListener('change',update);
    update();
    return card(head(title(t('影子对比','Shadow comparison')),badge(t('离线','Offline'))),picks,
      head(el('label','pm-check',auto,t('训练后自动回放','Replay after training')),line(save,run)),message);
  }
  function render(s) {
    const data=s.integrations;
    const job=s.runs.find(active);
    if (section==='skills') return content.replaceChildren(...registrations(data,!!job));
    const nodes=[setup(data,!!job)];
    const runs=s.runs.filter(r=>r.kind==='shadow');
    for (const [i,r] of runs.entries()) {
      const stamp=r.updated.replace('T',' ').slice(0,16);
      if (r.report) {
        const result=results(r.report,t('本机回放 · ','Local replay · ')+stamp);
        nodes.push(i===0?result:el('details','pm-info',el('summary','',stamp+' · '+r.report.arms.slice(0,2).map(a=>a.label).join(' / ')),result));
      } else {
        const stop=active(r)&&r.phase!=='stopping'?button(t('停止回放','Stop replay'),()=>prompt(t('停止回放？','Stop replay?'),
          t('本轮不计分。','This run will not be scored.'),'stop',{id:r.id})):null;
        const row=card(head(title(stamp),stop),note((r.detail||r.phase)+' · '+r.completed+'/'+r.total));
        row.dataset.phase=r.phase;
        if (active(r)) row.append(meter(r.completed,r.total));
        nodes.push(i===0?row:note(stamp+' · '+(r.detail||r.phase)));
      }
    }
    if (!runs.length) nodes.push(note(t('尚无本机回放。','No local replays yet.')));
    if (data.archive) nodes.push(results(data.archive,t('历史对照 · 固定题集','Archive · fixed cases')));
    content.replaceChildren(...nodes);
  }
  function schedule() {
    if (!signal.aborted && state?.runs.some(active)) timer=setTimeout(refresh,2200);
  }
  async function refresh(payload) {
    if (writing || signal.aborted) return;
    clearTimeout(timer);
    writing=!!payload;
    if (writing) feedback.textContent=t('提交中…','Submitting…');
    try {
      const {control}=await request(endpoint,payload?{method:'POST',headers:{...headers,'Content-Type':'application/json'},
        body:JSON.stringify(payload)}:{headers,signal},20000);
      if (signal.aborted) return;
      if (!control?.integrations) throw new Error();
      state=control;
      onChange(state);
      render(state);
      feedback.textContent=payload?t('已更新','Updated'):'';
    } catch {
      if (signal.aborted) return;
      content.replaceChildren(button(t('重新读取','Reload'),()=>void refresh()));
      feedback.textContent=t('未确认操作结果，请重新读取后检查。','Result not confirmed. Reload to check.');
      state=null;
    } finally {
      content.inert=writing=false;
      schedule();
    }
  }
  void refresh();
  return ()=>{clearTimeout(timer);abort.abort();};
}
