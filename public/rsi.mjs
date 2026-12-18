const endpoint='/api/personal-model/control';
const headers={'X-SuperA-Local':'1'};
const t=(zh,en)=>document.documentElement.lang==='en'?en:zh;
const percent=(n,total)=>total?Number((n*100/total).toFixed(1))+'%':'—';
const rate=(n,total)=>percent(n,total)+' · '+n+'/'+total;
const date=s=>s.replace('T',' ').slice(0,16);
const active=r=>!['completed','failed','blocked','stopped'].includes(r.phase);
const phase=r=>t(...({
  queued:['准备开始','Queued'], collecting:['采集记录','Collecting'],preparing:['整理数据与测基线','Preparing baseline'],
  training:['正在训练','Training'],validating:['正在验证','Validating'],evaluating:['正在评分','Evaluating'],
  completed:['已完成','Complete'],stopped:['已停止','Stopped'],stopping:['停止中','Stopping'],
  failed:['未完成','Failed'],blocked:['未开训或已中止','Blocked'],
})[r.phase]);
const decision=r=>r.trigger==='history'?t('历史基线','Historical base'):t(...({
  pending:r.eligible?['可合入','Ready']:['未达标','Below target'],adopted:['已合入','Merged'],
  rejected:['未合入','Declined'],reverted:['已回退','Reverted'],superseded:['已过期','Superseded'],
})[r.decision]||[phase(r),phase(r)]);
const family=s=>s==='cloud-cli'?'Cloud CLI':s==='chat-cli'?'Chat CLI':s;
const method=r=>r.strategy==='gentle'?t('保守回放','Conservative'):t('均衡回放','Balanced');
const status=r=>r.completed+' / '+r.total+(r.kind==='shadow'?t(' 次评测',' evaluations'):t(' 步',' steps'));
const delta=x=>{const d=(x.after-x.before)*100/x.total;return (d>0?'+':'')+Number(d.toFixed(1))+t(' 个百分点',' pp');};
const summary=(s,r)=>{
  const x=r.evaluation,y=r.dailyScore;
  return [t('帮我分析这次训练结果和回归风险，先不执行任何变更。','Analyze this training run and its risks. Do not make changes.'),
    s.model,date(r.updated),phase(r),method(r),'#'+r.base,r.total?status(r):'',
    r.data?r.data.groups.map(g=>family(g.name)+' × '+g.items.reduce((n,i)=>n+i.count,0)).join(' / '):'',
    x?t('固定题 ','Fixed ')+x.parent+' → '+x.correct+'/'+x.total+' · '+s.reference+' '+x.reference+'/'+x.total+
      t(' · 误调用 ',' · Wrong calls ')+x.wrong+t(' · 退化 ',' · Regressions ')+x.regressions:'',
    y?t('同模板换值 ','Same template ')+y.before+' → '+y.after+'/'+y.total:'',decision(r)].filter(Boolean).join(' · ');
};

// This strip belongs to the native chat, outside the transcript and the draft.
// Reading local progress never posts a message to the selected assistant.
export function sessionTraining({request,active:current,draft}) {
  const box=document.createElement('section');
  box.className='rsi-stream';
  box.hidden=true;
  document.getElementById('chat-scroll').prepend(box);
  let tracked='',timer,revision=0;
  return function sync(selected) {
    const tag=selected?.title||'';
    const key=/^RSI · #\d+ · [a-zA-Z0-9_-]{1,12}$/.test(tag)?selected.id+tag:'';
    if (key===tracked) return;
    tracked=key;
    const generation=++revision;
    clearTimeout(timer);
    box.hidden=true;
    box.replaceChildren();
    if (!key) return;
    const isCurrent=()=>generation===revision && current()?.id===selected.id && current()?.title===tag;
    const title=document.createElement('strong'), detail=document.createElement('div');
    const bar=document.createElement('progress'), ask=document.createElement('button');
    const hint=document.createElement('small');
    ask.type='button';
    ask.textContent=t('带摘要追问','Ask about this run');
    ask.className='button subtle';
    detail.setAttribute('role','status');
    box.append(title,detail,bar,ask,hint);
    async function poll() {
      if (!isCurrent()) return;
      try {
        const {control:s}=await request(endpoint,{headers});
        if (!isCurrent()) return;
        const row=s?.runs.find(r=>r.cycle && r.chatTitle===tag);
        if (!row) {box.hidden=true;return;}
        box.hidden=false;
        const x=row.evaluation,y=row.dailyScore;
        title.textContent=['RSI',s.model,phase(row),row.total?status(row):''].filter(Boolean).join(' · ');
        detail.textContent=[row.data?row.data.samples+t(' 条新样本',' new samples'):'',
          row.checkpoint?'#'+row.checkpoint:'',row.loss==null?'':'Loss '+row.loss.toFixed(4),
          x?t('固定题 ','Fixed ')+x.parent+' → '+x.correct+'/'+x.total:'',
          y?t('换值题 ','Probes ')+y.before+' → '+y.after+'/'+y.total:'',row.detail].filter(Boolean).join(' · ');
        bar.max=row.total||1;
        if (row.total) bar.value=row.completed;
        else bar.removeAttribute('value');
        bar.hidden=!active(row);
        ask.onclick=()=>{
          if (isCurrent()) hint.textContent=draft(summary(s,row))?t('摘要已填入，确认后再发送。','Review the draft before sending.'):
            t('请先处理已有草稿。','Finish your existing draft first.');
        };
        if (!active(row)) return;
      } catch {
        if (!isCurrent()) return;
        detail.textContent=t('正在重连本机训练进度…','Reconnecting to local progress…');
      }
      timer=setTimeout(poll,2200);
    }
    void poll();
  };
}

export function rsiPanel(box,section,{request,chats,el,div,note,title,badge,button,meter,onCollection}) {
  const stack=(...nodes)=>div('pm-stack',...nodes);
  const line=(...nodes)=>div('pm-controls',...nodes);
  const head=(...nodes)=>div('pm-head',...nodes);
  const card=(...nodes)=>div('pm-card pm-stack',...nodes);
  const strong=value=>el('strong','',value);
  const content=stack(), feedback=div('pm-note'), sheet=div('rsi-sheet');
  feedback.setAttribute('role','status');
  box.append(feedback,sheet,content);
  box.classList.add('rsi-home');
  const abort=new AbortController(),signal=abort.signal;
  let state,timer,writing=false,version=0;
  const current=()=>state?.runs.find(active);
  const action=(label,fn,css='',disable=false)=>{
    const b=button(label,fn,css);
    b.disabled=disable;
    return b;
  };
  function dismiss() {
    sheet.replaceChildren();
    content.inert=writing;
  }
  function prompt(label,body,submit,accept) {
    const back=button(t('取消','Cancel'),dismiss);
    const ok=button(submit,()=>{dismiss();void accept();},'pm-primary rsi-confirm');
    sheet.replaceChildren(card(head(title(label),back),body,line(ok)));
    content.inert=true;
    sheet.scrollIntoView({block:'nearest'});
    back.focus({preventScroll:true});
  }
  function field(name,options,value) {
    const select=el('select','');
    for (const [id,label] of options) select.add(new Option(label,id,false,id===value));
    return [el('label','pm-choice',name,select),select];
  }
  function setup(mode,source) {
    const schedule=mode==='schedule';
    const choices=chats.choices();
    const preferred=state.assistant;
    const use=choices.includes(preferred.harness)?preferred.harness:chats.harness()||'none';
    const [tool,harness]=field('Harness',[...choices.map(id=>[id,id==='codex'?'Codex':'Claude Code']),
      ['none',t('仅记录','Record only')]],use);
    harness.dataset.rsi='harness';
    const [llm,model]=field(t('会话模型','Chat model'),[],null);
    model.dataset.rsi='model';
    const hint=note('');
    let seq=0;
    async function refresh() {
      const id=++seq;
      const name=harness.value;
      model.replaceChildren(new Option(t('跟随默认模型','Workspace default'),''));
      model.disabled=name==='none';
      hint.textContent='';
      if (model.disabled) return;
      const saved=preferred.harness===name && preferred.model;
      if (saved) model.add(new Option(saved,saved,false,true));
      try {
        const list=await chats.models(name);
        if (seq!==id) return;
        for (const {id:value,label} of list) {
          if (!/^[a-zA-Z0-9][a-zA-Z0-9._:/@+-]{0,159}$/.test(value)) continue;
          if (value!==saved) model.add(new Option(label,value));
        }
      } catch {if (id===seq) hint.textContent=t('模型列表暂不可用，仍可沿用默认模型。','Catalog unavailable. You can use the default.');}
    }
    harness.onchange=refresh;
    const [strategy,methodSelect]=field(t('重训策略','Strategy'),state.strategies.filter(x=>x.enabled).map(x=>
      [x.id,x.id==='sft'?t('均衡 · 新旧样本约 1:1','Balanced · 1:1'):t('保守 · 更多旧题、较低学习率','Conservative · extra replay and lower LR')]),
      source?.strategy==='sft'?'gentle':'sft');
    const [clock,timing]=field(t('自动训练','Schedule'),[['manual',t('关闭','Off')],['daily',t('每天 02:00','Daily at 02:00')]],state.policy.timing);
    const explanation=schedule?t('按本机时间，需保持 SuperA 运行且电脑唤醒。无新样本则跳过，不自动合入。','Local time while awake and running. No data skips the run. Manual approval.'):
      source?t('复用原数据和起始断点，单独生成候选，方便比较策略。','Reuse the dataset and starting checkpoint for a separate candidate.'):
        t('补采当天和近期漏训记录，自动分类、训练并评分。内存不足时停止。','Collect missing activity, classify, train and score. Stops under memory pressure.');
    prompt(schedule?t('训练偏好','Preferences'):source?t('换策略重训','Retrain'):t('开始新一轮 RSI','Start a new run'),
      stack(note(explanation),div('rsi-choices',schedule?clock:source?strategy:null,tool,llm),hint,
        note(t('会话用于跟进和追问，只有你发送消息后模型才会收到摘要。','Chat tracks the run. The model receives a summary only when you send it.'))),
      schedule?t('保存偏好','Save'):t('开始训练','Start'),()=>send(mode,{harness:harness.value,model:model.value,
        ...(schedule?{enabled:timing.value==='daily'}:{strategy:source?methodSelect.value:'sft',...(source?{id:source.id}:{})})}));
    void refresh();
  }
  async function send(action,fields={}) {
    if (writing || signal.aborted) return;
    const before=state;
    ++version;
    writing=content.inert=true;
    feedback.textContent=t('提交中…','Submitting…');
    try {
      const {control:next}=await request(endpoint,{method:'POST',headers:{...headers,'Content-Type':'application/json'},
        body:JSON.stringify({revision:before.revision,action,...fields})},20000);
      const job=next.runs[0];
      let result=t('记录已更新。','Updated.');
      if (['cycle','retry'].includes(action) && job?.cycle && !before.runs.some(r=>r.id===job.id)) {
        onCollection();
        if (fields.harness!=='none') {
          try {
            const session=await chats.prepare(job);
            if (!signal.aborted && chats.open(session,'')) return;
            result=t('会话已建好。保留当前草稿，可稍后进入。','Session created. Your existing draft is preserved.');
          } catch {
            result=t('训练任务已提交，建会话失败。可从记录重试建会话。','Job submitted. Retry opening the chat from its record.');
          }
        }
      }
      if (!signal.aborted) {render(next);feedback.textContent=result;}
    } catch {
      feedback.textContent=t('未能确认结果，请刷新核对记录后再试。','Refresh to check the result before retrying.');
    } finally {writing=content.inert=false;schedule();}
  }
  function dataset(data) {
    if (!data?.samples) return note(t('暂时没有待训样本。开始时会重新检查本机历史。','Nothing queued. Starting a run checks local history again.'));
    const area=stack();
    for (const group of data.groups) {
      const buckets=new Map();
      for (const item of group.items) {
        const name=item.name.split(' ')[0];
        if (!buckets.has(name)) buckets.set(name,[]);
        buckets.get(name).push(item);
      }
      const total=group.items.reduce((n,item)=>n+item.count,0);
      area.append(el('details','rsi-group',el('summary','',family(group.name)+' · '+total),
        ...[...buckets].map(([name,items])=>el('details','rsi-sub',
          el('summary','',name+' · '+items.reduce((n,item)=>n+item.count,0)),
          ...items.map(item=>head(el('code','',item.name),badge('× '+item.count)))))));
    }
    return area;
  }
  function score(name,x) {
    return div('rsi-score',note(name),strong(percent(x.before,x.total)+' → '+percent(x.after,x.total)),
      note(x.before+' → '+x.after+' / '+x.total+' · '+delta(x)));
  }
  function record(r) {
    const x=r.evaluation,y=r.dailyScore,h=r.historical;
    const chips=line(badge(decision(r)),strong(r.cycle?method(r):r.label),r.kind==='shadow'?null:note('#'+r.base+(r.checkpoint?' → #'+r.checkpoint:'')));
    const item=card(head(chips,note(date(r.started))));
    item.dataset.phase=r.phase;
    const btns=line();
    if (active(r)) {
      item.append(head(note(r.detail||phase(r)),note(r.total?status(r):'')),meter(r.completed,r.total||1));
      btns.append(button(t('停止','Stop'),()=>prompt(t('停止当前任务？','Stop this run?'),
        note(r.kind==='shadow'?t('不完整的回放不会计分。','Incomplete replays are not scored.'):t('保留完整断点和上次基线。','Keep complete checkpoints and current base.')),t('确认停止','Stop'),()=>send('stop',{id:r.id}))));
    } else if (r.detail && !h) item.append(note(r.detail));
    if (x || h) {
      const o=x||h;
      const fixed=x?score(t('固定题 · 训练前后','Fixed · before and after'),{before:x.parent,after:x.correct,total:x.total}):
        div('rsi-score',note(t('固定题 · 本机','Fixed · local')),strong(rate(h.correct,h.total)),note(t('缺少同口径训前成绩','No comparable prior score')));
      item.append(div('rsi-scores',fixed,y?score(t('当轮换值题','Value probes'),y):null,
        div('rsi-score',note(state.reference),strong(rate(o.reference,o.total)),note(t('固定题对照','Fixed reference')))));
      if (x) item.append(note(t('误调用 / 参考 ','Wrong calls / reference ')+x.wrong+' / '+x.referenceWrong+
        t(' · 固定题退化 ',' · Regressions ')+x.regressions+(y?t(' · 换值题退化 ',' · Probe regressions ')+y.regressions:'')));
    }
    if (r.data) {
      const detail=el('details','rsi-data',el('summary','',r.data.start+' — '+r.data.end+' · '+r.data.samples+
        t(' 条新样本 + ',' new + ')+r.replay+t(' 条旧题',' replay')),dataset(r.data));
      if (y) for (const g of y.groups) detail.append(note(family(g.name)+' · '+g.before+' → '+g.after+' / '+g.total));
      detail.append(note(t('换值题沿用训练模板，替换了参数值。数据版本 ','Probes use the same templates with different values. Dataset ')+r.data.hash));
      item.append(detail);
    }
    if (r.decision==='pending') {
      if (r.eligible) btns.append(action(t('合入下轮基线','Merge into next base'),()=>prompt(t('合入训练基线？','Merge into training base?'),
        note(t('其他候选将过期，现用 CLI 不变。','Other candidates expire. Live CLI remains unchanged.')),
        t('确认合入','Merge'),()=>send('adopt',{id:r.id})),'pm-primary',!!current()));
      else item.append(note(t('需完整评分，距参考不超过 5 个百分点，误调用不增加，固定题和换值题均无退化。','Requires full scores, at most a 5 pp gap, no extra wrong calls and no regressions.')));
      btns.append(action(t('不合入','Decline'),()=>prompt(t('放弃这个候选？','Decline this candidate?'),note(t('保留记录与断点。','Keep record and checkpoints.')),
        t('确认不合入','Decline'),()=>send('reject',{id:r.id})),'',!!current()));
    }
    if (r.cycle) {
      if (r.data && !active(r)) btns.append(action(t('换策略重训','Retrain'),()=>setup('retry',r),'rsi-retry',!!current()));
      if (chats.find(r)||chats.harness()) btns.append(action(t('进入会话','Open session'),async()=>{
        try {
          const session=await chats.prepare(r);
          if (!signal.aborted && !chats.open(session,'')) feedback.textContent=t('当前有草稿，已保留。请先处理草稿。','Existing draft preserved. Finish it first.');
        } catch {feedback.textContent=t('会话不可用，训练未受影响。','Session unavailable. Training unaffected.');}
      },'rsi-open-chat'));
    }
    if (btns.childElementCount) item.append(btns);
    return item;
  }
  function render(s) {
    const expanded=[...content.querySelectorAll('details[open]')].map(n=>n.firstChild.textContent);
    state=s;
    const p=s.pendingData;
    const top=head(stack(el('h2','',t('RSI 训练记录','RSI training runs')),
      note(s.model+t(' · 训练基线 #',' · Training base #')+s.base)),
      line(button(s.policy.timing==='daily'?t('每天 02:00','Daily 02:00'):t('训练偏好','Preferences'),()=>setup('schedule'),'rsi-preferences'),
        action(t('＋ 新一轮训练','＋ New run'),()=>setup('cycle'),'pm-primary rsi-start',!!current())));
    const queue=card(head(line(title(t('待训练数据','Training queue')),badge((p?.samples||0)+t(' 条',' samples'))),
      note(p?.samples?p.start+' — '+p.end:t('已处理','Up to date'))),dataset(p));
    if (p?.samples) {
      const stripes=div('rsi-stripes');
      for (const g of p.groups) {
        const stripe=el('i','');
        stripe.style.flex=String(g.items.reduce((a,i)=>a+i.count,0));
        stripes.append(stripe);
      }
      queue.insertBefore(stripes,queue.children[1]);
      queue.append(note(p.calls+t(' 次匹配调用 · 按天和操作去重 · 仅已验证的只读模板',' matched calls · one sample per day and operation · verified read-only templates')+
        (p.remaining?t(' · 余下 ',' · ')+p.remaining+t(' 条留待下轮',' deferred'):'')));
    }
    const runs=s.runs.filter(r=>r.kind==='train'||active(r));
    const actions=line(note(s.checkpoints+t(' 个断点',' checkpoints')));
    if (s.previous!=null) actions.append(action(t('回退基线','Restore'),()=>prompt(t('恢复上次基线？','Restore previous base?'),
      note('#'+s.base+' → #'+s.previous),t('回退','Restore'),()=>send('rollback')),'',!!current()));
    const jobs=runs.map(record);
    content.replaceChildren(top,...(current()?[jobs.shift()]:[]),queue,head(title(t('历史记录','History')),actions),...jobs);
    for (const n of content.querySelectorAll('details')) if (expanded.includes(n.firstChild.textContent)) n.open=true;
  }
  function schedule() {
    clearTimeout(timer);
    if (!signal.aborted) timer=setTimeout(read,current()?2000:20000);
  }
  async function read() {
    if (writing||sheet.childElementCount||document.hidden && state) return schedule();
    const id=++version;
    try {
      const {control}=await request(endpoint,{headers,signal});
      if (id!==version||signal.aborted||sheet.childElementCount) return;
      if (!control?.rsi) throw new Error();
      if (state?.revision!==control.revision||current()) render(control);
    } catch {
      if (!signal.aborted) feedback.textContent=t('训练记录读取失败，请刷新。','Cannot load training runs. Refresh to retry.');
    } finally {schedule();}
  }
  void read();
  return ()=>{++version;abort.abort();clearTimeout(timer);};
}
