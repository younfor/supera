// A training job and an assistant session have independent lifetimes. Only the
// explicit follow-up action may open the composer. No message is submitted here.
export function trainingTag(session) {
  const title=session?.trainingTitle || session?.title;
  return !session?.temporary && !session?.archived && ['codex','claude'].includes(session?.harness) &&
    /^RSI · #\d+ · [a-zA-Z0-9_-]{1,12}$/.test(title) ? title : '';
}

export function trainingChats({request, sessions, harness, choices, models, register, open}) {
  const pending = new Map();
  const heading = row => row.chatTitle;
  const find = row => sessions().find(s => !s.temporary && !s.archived && s.state !== 'finished' &&
    (row.cycle ? trainingTag(s) : s.title) === heading(row) && ['codex','claude'].includes(s.harness));
  async function prepare(row) {
    const found = find(row);
    if (found) return found;
    if (pending.has(row.id)) return pending.get(row.id);
    const tool = row.cycle && row.assistant?.harness!=='none' ? row.assistant.harness : harness();
    const model = row.cycle && row.assistant?.model;
    if (!tool || !row.chatTitle) throw new Error('No agent');
    const promise = request('/api/sessions', {method:'POST',headers:{'Content-Type':'application/json'},
      body: JSON.stringify({harness:tool, title:heading(row), category:'训练',...(model?{initialModel:model}:{})})})
      .then(({session}) => { register(session); return session; })
      .finally(() => pending.delete(row.id));
    pending.set(row.id, promise);
    return promise;
  }
  return { find, prepare, harness, open, choices, models };
}

const phases = {
  queued:['排队中','Queued'], preparing:['准备中','Preparing'], collecting:['采集中','Collecting'],
  training:['训练中','Training'], validating:['验证中','Validating'], evaluating:['评测中','Evaluating'],
  stopping:['正在停止','Stopping'], stopped:['已停止','Stopped'], failed:['未完成','Failed'],
  blocked:['已拦截','Blocked'], completed:['已完成','Complete'],
};
const decisions = {
  pending:['待决定','Pending'], adopted:['已采纳','Adopted'], rejected:['未采纳','Declined'],
  superseded:['已过期','Superseded'], reverted:['已回退','Reverted'],
};
const busy = row => !['completed','failed','blocked','stopped'].includes(row.phase);
const stamp = value => value.replace('T',' ').slice(0,16);
const size = mib => mib >= 1024 ? (mib/1024).toFixed(2) + ' GiB' : mib + ' MiB';

export function trainingPanel(box, section, {request,chats,el,div,note,title,badge,button,text:t,number,meter,onCollection}) {
  const training = section === 'training';
  const path = '/api/personal-model/control';
  const headers = {'X-SuperA-Local':'1'};
  const controller = new AbortController();
  const {signal} = controller;
  const phase = row => t(...phases[row.phase]);
  const controls = (...nodes) => div('pm-controls',...nodes);
  const card = (...nodes) => div('pm-card pm-stack',...nodes);
  const head = (...nodes) => div('pm-head',...nodes);
  const message = div('pm-notice');
  message.setAttribute('role','status');
  const form = div('pm-training');
  const history = div('pm-training');
  let state, policy, dirty=false, writing=false, asking=false, timer, epoch=0;
  let autoChat = Boolean(chats?.harness());
  const active = () => state.runs.find(busy);
  const facts = pairs => div('pm-facts', ...pairs.map(([name,value]) =>
    div('pm-card',note(name),el('strong','',value))));
  const say = value => message.replaceChildren(...(value ? [note(value)] : []));
  function action(label,fn,cls='',disabled=false) {
    const b=button(label,fn,cls);
    b.disabled=disabled;
    return b;
  }
  function cancel() {
    asking=false;
    form.inert=history.inert=false;
    message.replaceChildren();
  }
  function confirm(question, detail, label, fn) {
    if (asking || writing) return;
    asking=true;
    form.inert=history.inert=true;
    const back=button(t('取消','Cancel'),cancel);
    message.replaceChildren(card(title(question),note(detail),controls(back,
      button(label,()=>{cancel();void fn();},'pm-primary pm-confirm'))));
    message.scrollIntoView({block:'nearest'});
    back.focus({preventScroll:true});
  }
  async function send(action,id) {
    if (writing || signal.aborted || (dirty && action!=='save')) return;
    const body={action,revision:state.revision,id};
    if (action==='save') body.policy=policy;
    ++epoch;
    writing=true;
    form.inert=history.inert=true;
    say(t('提交中…','Working…'));
    try {
      const response=await request(path,{method:'POST',headers:{...headers,'Content-Type':'application/json'},
        body:JSON.stringify(body)},20000);
      const next=response.control;
      let result=action==='save'?t('设置已保存。','Settings saved.'):t('状态已更新。','Updated.');
      const job=next.runs[0];
      if (action==='train' && autoChat && chats?.harness() && job?.kind==='train' && job.trigger==='manual') {
        try {
          await chats.prepare(job);
          result=t('已创建独立会话。点「带摘要追问」可编辑草稿。','Session created. Follow up with an editable summary.');
        } catch {
          result=t('训练已提交，建会话失败。可单独重试建会话，无需再训练。','Training submitted. Retry just the session below.');
        }
      }
      if (signal.aborted) return;
      draw(next);
      say(result);
    } catch {
      if (!signal.aborted) say(t('未确认操作结果，请先刷新核对状态。','Result unknown. Refresh to check the state before retrying.'));
    } finally {
      writing=false;
      form.inert=history.inert=false;
      schedule();
    }
  }
  function checkbox(name,value,change,disabled=false) {
    const node=el('input','');
    node.type='checkbox';node.checked=value;node.disabled=disabled;
    node.addEventListener('change',()=>change(node.checked));
    return el('label','pm-check',node,name);
  }
  function edit(name,value) {
    policy[name]=value;
    if (name==='steps' && policy.interval>value) policy.interval=Math.min(...state.intervals);
    dirty=JSON.stringify(state.policy)!==JSON.stringify(policy);
    say('');
    const focus=document.activeElement?.dataset.pm;
    settings();
    drawHistory();
    if (focus) [...form.querySelectorAll('[data-pm]')].find(n=>n.dataset.pm===focus)?.focus({preventScroll:true});
  }
  function pick(name,label,options) {
    const node=el('select','');
    node.dataset.pm=name;
    options.forEach(item=>{
      const [value,caption,disabled]=Array.isArray(item)?item:[item,String(item)];
      const opt=new Option(caption,String(value),false,value===policy[name]);
      opt.disabled=Boolean(disabled);
      node.add(opt);
    });
    node.addEventListener('change',()=>edit(name,typeof policy[name]==='number'?Number(node.value):node.value));
    return el('label','pm-choice',label,node);
  }
  function settings() {
    const s=state,p=policy,a=active();
    const save=action(t('保存设置','Save settings'),()=>{
      if (training && p.timing!=='manual') {
        confirm(t('开启定时训练？','Enable scheduled training?'),
          t('仅 SuperA 运行且电脑唤醒时触发。错过不补跑，不自动采纳。','Requires SuperA running and awake. No catch-up or auto-adoption.') +
            (p.scheduledChat==='none'?'':t(' 同时在后台新建空会话。',' Also create an empty background session.')),
          t('保存并启用','Save and enable'),()=>send('save'));
      } else void send('save');
    },dirty?'pm-primary':'',!dirty || !!a || !p.sources.length || !p.at);
    const footer = controls(save);
    if (dirty) footer.append(button(t('撤销修改','Discard'),()=>{draw(state);say('');}));
    const inputs=div('pm-stack');
    if (training) {
      const strategy=s.strategies.find(m=>m.id===p.strategy);
      const data=s.datasets.find(d=>d.id===p.dataset);
      const manual=p.timing==='manual';
      const schedule=controls(pick('timing',t('触发方式','Trigger'),[
        ['manual',t('仅手动','Manual only')],['daily',t('每天','Daily')],['weekly',t('每周','Weekly')]]));
      if (p.timing==='weekly') schedule.append(pick('weekday',t('星期','Day'),
        t('日一二三四五六','SMTWTFS').split('').map((d,i)=>[i,t('周'+d,['Sun','Mon','Tue','Wed','Thu','Fri','Sat'][i])])));
      if (!manual) {
        const at=el('input','');at.type='time';at.value=p.at;at.dataset.pm='at';
        at.addEventListener('change',()=>edit('at',at.value));
        schedule.append(el('label','pm-choice',t('本机时间','Local time'),at));
        const agent=chats?.harness();
        const choice=p.scheduledChat!=='none'?p.scheduledChat:agent;
        const extra=checkbox(t('定时训练时新建后台会话','Create a background session when scheduled')+
          (choice?' · '+choice:''),p.scheduledChat!=='none',v=>edit('scheduledChat',v?choice:'none'),!choice);
        extra.firstChild.dataset.pm='scheduledChat';
        schedule.append(extra);
      }
      const config=div('pm-options',
        pick('strategy',t('训练策略','Strategy'),s.strategies.map(m=>[m.id,m.name,!m.enabled])),
        pick('dataset',t('训练集','Dataset'),s.datasets.map(d=>[d.id,d.name])),
        pick('steps',t('新增步数','Steps'),s.steps),
        pick('interval',t('每几步保存','Save every'),s.intervals.filter(n=>n<=p.steps)));
      const unavailable=s.strategies.filter(m=>!m.enabled);
      const info=el('details','pm-info',el('summary','',t('可用策略与限制','Strategy details')),
        ...s.strategies.map(m=>note(m.name+' · '+m.detail+(m.enabled?'':t(' · 暂不可用',' · unavailable')))));
      const count=t('训练 ','Train ')+data.train+t(' 条，含旧题 ',' · replay ')+data.replay+t(' 条，验证 ',' · validation ')+data.valid+t(' 条','');
      inputs.append(config,note(strategy.detail+' · '+count));
      if (unavailable.length) inputs.append(info);
      inputs.append(schedule,note(manual?t('仅在你确认后开始训练。','Starts after your confirmation.'):
        t('需保持 SuperA 运行且电脑唤醒。错过不补跑，结果需手动采纳。','Requires SuperA running and awake. No catch-up. Manual adoption.')));
      const tool=chats?.harness();
      const chat=checkbox(t('手动训练时新建独立会话','Open a dedicated session on manual start')+
        (tool?' · '+tool:t(' · 暂无可用助手',' · No agent')), autoChat && !!tool,value=>{autoChat=value;},!tool);
      const start=action(t('开始训练','Start training'),()=>{
        confirm(t('确认开始本机训练？','Start local training?'),
          [s.model,'#'+s.base+' → #'+(s.base+p.steps),strategy.name,data.name,'Batch '+s.batch,
            t('每 ','Save every ')+p.interval+t(' 步保存',' steps'),autoChat && tool?
            t('同时新建空会话，不发送消息。','Create an empty session. No message sent.'):null].filter(Boolean).join(' · '),
          t('确认训练','Start'),()=>send('train'));
      },'pm-primary pm-start',!!a||dirty);
      const top=card(head(controls(title(s.model),badge(t('基线 ','Base ')+'#'+s.base),badge('Batch '+s.batch)),start),
        head(note(t('只训练候选版本，采纳仅影响下轮训练。','Trains a candidate. Adoption changes only the next training base.')),chat));
      if (a) top.append(head(controls(badge(phase(a)),note(a.label)),stopButton(a)));
      if (s.previous!=null) top.append(controls(action(t('回退到 ','Restore ')+'#'+s.previous,()=>confirm(
        t('回退训练基线？','Restore training base?'),t('保留所有断点，不更改现用工具。','All checkpoints and the live tool remain intact.'),
        t('确认回退','Restore'),()=>send('rollback')),'',!!a||dirty)));
      form.replaceChildren(top,card(head(title(t('训练计划','Training plan')),footer),inputs));
    } else {
      const c=s.collection;
      const toggles=controls(...s.sources.map((src,i)=>{
        const label=checkbox(src,p.sources.includes(src),checked=>edit('sources',
          s.sources.filter(v=>v===src?checked:p.sources.includes(v))));
        label.firstChild.dataset.pm='source'+i;
        return label;
      }));
      inputs.append(toggles,controls(pick('days',t('回看天数','Days to scan'),[1,2,7]),
        checkbox(t('自动采集','Scheduled collection')+' · '+c.schedule,p.autoCollect,v=>edit('autoCollect',v))));
      if (!p.sources.length) inputs.append(note(t('至少选择一个来源。可取消自动采集。','Choose a source or pause scheduled collection.')));
      inputs.append(note(t('仅汇总调用数量、工具名与参数名。停用来源会保留已有历史。','Aggregates counts and tool/field names. Pausing preserves history.')));
      const collect=action(t('立即采集','Collect now'),()=>confirm(t('刷新本机汇总？','Refresh local data?'),
        p.sources.join(' · ')+t('，不启动训练。','. No training.'),t('开始采集','Collect'),()=>send('collect')),'pm-primary pm-collect',!!a||dirty);
      const data=card(title(t('已验证的训练集','Verified datasets')),
        note(t('每日脱敏样本只用于分析，通过校验后才能纳入训练。下列训练集有重叠，请勿相加。','Daily samples stay separate until verified. Datasets overlap.')),
        ...s.datasets.map(d=>head(el('b','',d.name),note(t('训练 ','Train ')+d.train+t(' · 旧题 ',' · Replay ')+d.replay+t(' · 验证 ',' · Validation ')+d.valid))));
      form.replaceChildren(card(head(title(t('上次采集','Last collection')+' · '+stamp(c.updated)),collect),
        note(t('可读来源 ','Available ')+c.available.join(' / ')+t(' · 跳过 ',' · Skipped ')+number(c.skipped)+t(' · 保留历史天数 ',' · Days retained ')+c.retained)),
        card(head(title(t('采集设置','Collection settings')),footer),inputs),data);
    }
    if (a) for (const n of form.querySelectorAll('input,select')) n.disabled=true;
    if (dirty) form.append(note(t('有未保存的调整。保存或撤销后再运行。','Save or discard changes to run.')));
  }

  async function follow(row,b) {
    b.disabled=true;
    try {
      const session=await chats.prepare(row);
      if (signal.aborted) return;
      const x=row.evaluation;
      const summary=[t('请只分析本次训练，给出下一步建议。不要执行训练、采纳或发布。','Analyze this run and suggest next steps. Do not train, adopt or publish.'),
        state.model,row.label,stamp(row.updated),phase(row),
        '#'+row.base+' → '+(row.checkpoint?'#'+row.checkpoint:'—'),row.completed+'/'+row.total,
        row.validLoss==null?'':'Validation loss '+row.validLoss.toFixed(5),
        x?t('答对 ','Correct ')+x.correct+'/'+x.total+t('，对照 ',' vs ')+x.reference+'/'+x.total+
          t('，误调用 ',' · wrong calls ')+x.wrong+t('，退化 ',' · regressions ')+x.regressions:''].filter(Boolean).join(' · ');
      if (!chats.open(session,summary)) {
        say(t('会话已就绪。当前输入框忙或有草稿，未覆盖内容。','Session ready. The editor is busy or contains a draft.'));
        drawHistory();
      }
    } catch { say(t('建会话失败，可重试。训练状态不受影响。','Session unavailable. Training is unaffected.')); }
    finally { b.disabled=false; }
  }
  function stopButton(r) {
    return action(t('停止任务','Stop job'),()=>confirm(t('停止当前任务？','Stop this job?'),
      t('保留最近的完整断点，训练基线不变。','Keep the latest complete checkpoint. The base is unchanged.'),
      t('确认停止','Stop'),()=>send('stop',r.id)),'pm-stop');
  }
  function entry(r) {
    const running=busy(r), train=r.kind==='train', x=r.evaluation;
    const label=controls(badge(phase(r)),title(r.label));
    if (r.decision!=='none') label.append(badge(t(...decisions[r.decision])));
    const panel=card(head(label,note(stamp(r.started)+' · '+({manual:t('手动','Manual'),
      scheduled:t('定时','Scheduled'),history:t('历史','History')})[r.trigger])));
    panel.dataset.phase=r.phase;
    const buttons=controls();
    if (train) {
      panel.append(head(el('b','', '#'+r.base+' → '+(r.checkpoint?'#'+r.checkpoint:t('等待断点','Awaiting checkpoint'))),
        note(r.completed+' / '+r.total+t(' 步',' steps'))),meter(r.completed,r.total));
      const stats=[r.count+t(' 个断点',' checkpoints'),r.peakMiB?t('进程峰值 ','Peak RSS ')+size(r.peakMiB):'',
        r.loss==null?'':'Loss '+r.loss.toFixed(4),r.validLoss==null?'':t('验证损失 ','Validation loss ')+r.validLoss.toFixed(5)];
      panel.append(note(stats.filter(Boolean).join(' · ')));
      if (x) {
        panel.append(facts([[t('候选答对','Correct'),x.correct+'/'+x.total],[state.reference,x.reference+'/'+x.total],
          [t('误调用 / 参考','Wrong / Ref.'),x.wrong+' / '+x.referenceWrong],[t('进步 / 退化','Gains / Losses'),x.improved+' / '+x.regressions]]),
          note(t('对比父版本答对 ','Parent correct ')+x.parent+'/'+x.total+t(' · 被拦截的尝试涉及 ',' · Blocked attempts on ')+x.blocked+t(' 题',' cases')));
      }
      if (r.decision==='pending') {
        const ok=r.eligible;
        panel.append(div(ok?'pm-positive':'pm-warning',ok?t('评测通过，可手动采纳。','Passed. Ready for review.'):
          t('暂不可采纳。检查正确率、误调用和退化题。','Ineligible. Check accuracy, wrong calls and regressions.')));
        buttons.append(action(t('采纳为下轮基线','Adopt as next base'),()=>confirm(
          t('将下次训练基线设为 ','Set next training base to ')+'#'+r.checkpoint+'？',
          t('其余候选将过期，可回退一次。现用 CLI 不变。','Other candidates expire. One rollback is available. Live CLI unchanged.'),
          t('确认采纳','Adopt'),()=>send('adopt',r.id)),'pm-primary pm-adopt',!ok||dirty||!!active()),
          action(t('不采纳','Decline'),()=>confirm(t('不采纳这次结果？','Decline this candidate?'),
            t('保留断点与评测记录。此决定不可撤销。','Keeps files and scores. The decision is final.'),
            t('确认不采纳','Decline'),()=>send('reject',r.id)),'pm-reject',dirty||!!active()));
      }
      if (chats && (chats.harness() || chats.find(r))) {
        const b=action(chats.find(r)?t('带摘要追问','Follow up'):t('新建会话并带入摘要','Discuss in new session'),
          ()=>follow(r,b),'pm-follow',dirty);
        b.title=t('只填入可编辑的草稿，不会自动发送。','Prepare an editable draft without sending.');
        buttons.append(b);
      }
    }
    if (r.detail) panel.append(note(r.detail));
    if (running && !training) buttons.prepend(stopButton(r));
    if (buttons.childElementCount) panel.append(buttons);
    return panel;
  }
  function drawHistory() {
    const rows=state.runs.filter(row=>busy(row)||row.kind===(training?'train':'collect'));
    const parts=[];
    if (training) {
      parts.push(head(title(t('训练记录','Training history')),note(state.checkpoints+t(' 个断点 · ',' checkpoints · ')+size(state.storageMiB))),
        note(state.reference+' · '+state.examSize+' · '+t('采纳条件 · 同题正确率落后参考不超过 5 个百分点，误调用不增加，父版本做对的题不能退化。','Adoption requires a gap of at most 5 pp, no extra wrong calls and no regressions vs. parent.')));
    } else if (rows.length) parts.push(title(t('任务记录','Jobs')));
    history.replaceChildren(...parts,...rows.map(entry));
  }
  function draw(next) {
    if (next?.runs[0]?.kind==='collect') onCollection();
    state=next;dirty=false;
    if (!state) {
      box.replaceChildren(card(title(t('未连接本机训练服务','No local controller')),
        note(t('数据分析仍可使用。需在本机配置独立的训练控制器，才能启动任务和管理基线。','Analytics remain available. Install a private controller to manage local jobs.'))));
      return;
    }
    policy={...state.policy};
    settings();
    drawHistory();
    box.replaceChildren(message,form,history);
  }
  function schedule() {
    clearTimeout(timer);
    if (!signal.aborted && state) timer=setTimeout(read,active()?2200:20000);
  }
  async function read() {
    if (writing || asking || dirty || (state && document.hidden)) return schedule();
    const id=++epoch;
    try {
      const {control}=await request(path,{headers,signal});
      if (signal.aborted || epoch!==id || asking || writing || dirty) return;
      if (!state || state.revision!==control?.revision) draw(control);
      else if (active()) {
        const changed=active().phase!==control.runs.find(busy)?.phase;
        state=control;
        if (changed && !form.contains(document.activeElement)) settings();
        if (!history.contains(document.activeElement)) drawHistory();
      }
    } catch {
      if (!signal.aborted && id===epoch) {
        const warning=t('训练状态读取失败，请刷新并检查本机权限。','Cannot read training status. Check permissions and refresh.');
        if (!state) box.replaceChildren(div('pm-warning',warning));
        else say(warning);
      }
    } finally { schedule(); }
  }
  box.append(note(t('正在读取本机训练状态…','Loading local status…')));
  void read();
  return ()=>{controller.abort();clearTimeout(timer);++epoch;};
}
