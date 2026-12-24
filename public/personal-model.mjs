import { trainingPanel } from './training.mjs';
import { comparisonPanel, usageForDay } from './comparison.mjs';
import { rsiPanel } from './rsi.mjs';

// Only aggregate labels reach the DOM. No HTML fragments, file paths or commands
// are evaluated. The workspace and terminal stay mounted underneath this view.
const text = (zh, en) => document.documentElement.lang === 'en' ? en : zh;
const number = value => value.toLocaleString(document.documentElement.lang);
const ratio = (n, d) => d ? `${+(100*n/d).toFixed(1)}%` : '—';
const sum = items => items.reduce((a,b) => a + b, 0);
const total = day => sum(day.sources.map(s => s.count));
const order = (a,b) => b.count - a.count || a.name.localeCompare(b.name);

export function sessionDays(sessions) {
  const byDate = new Map();
  for (const s of sessions) {
    if (s.archived || s.temporary || !s.harness || !Number.isFinite(s.updatedAt)) continue;
    const date = new Date(s.updatedAt);
    if (!Number.isFinite(date.getTime())) continue;
    const key = new Date(+date - date.getTimezoneOffset()*60000).toISOString().slice(0,10);
    if (!byDate.has(key)) byDate.set(key, new Map());
    const row = byDate.get(key);
    row.set(s.harness, (row.get(s.harness) || 0) + 1);
  }
  return [...byDate].sort(([a],[b]) => a.localeCompare(b)).map(([date, sources]) => ({
    date, sources: [...sources].map(([name,count]) => ({ name,count })), operations: [], samples: [],
  }));
}

export function analyzeDay(days, index) {
  const history = new Set();
  for (const day of days.slice(0,index)) for (const item of day.operations) history.add(item.name);
  const aggregates = new Map();
  const day = days[index];
  for (const item of day.operations) {
    if (!aggregates.has(item.name)) aggregates.set(item.name, {
      name: item.name, count: 0, sources: new Map(), fields: new Set(),
      first: index > 0 && !history.has(item.name),
    });
    const op = aggregates.get(item.name);
    op.count += item.count;
    op.sources.set(item.source, (op.sources.get(item.source) || 0) + item.count);
    for (const field of item.fields) op.fields.add(field);
  }
  const operations = [...aggregates.values()].sort(order);
  return { calls: total(day), operations, discovered: operations.filter(r => r.first).length };
}

function el(tag, className, ...children) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  node.append(...children.filter(item => item != null));
  return node;
}
const div = (cls,...nodes) => el('div',cls,...nodes);
const title = value => el('h3','',value);
const note = value => el('p','pm-note',value);
const badge = value => el('span','pm-chip',value);

function button(label, click, cls='') {
  const b = el('button',cls,label);
  b.type = 'button';
  b.addEventListener('click',click);
  return b;
}
function select(label, values, selected, change) {
  const node = el('select','');
  node.setAttribute('aria-label',label);
  for (const [i,name] of values.entries()) node.add(new Option(name, String(i)));
  node.selectedIndex = selected;
  node.addEventListener('change',()=>change(node.selectedIndex));
  return node;
}
function meter(n, max) {
  const bar = el('i','');
  bar.style.width = ratio(n, max || 1);
  return div('pm-meter',bar);
}
function bars(items, denominator) {
  return div('pm-bars',...items.map(item=>div('pm-stat',el('span','',item.name),
    meter(item.count,denominator),el('b','',number(item.count)),el('small','',ratio(item.count,denominator)))));
}
function scoreTable(rows, models) {
  const categories = new Map();
  for (const r of rows) {
    if (!categories.has(r.category)) categories.set(r.category, new Map());
    categories.get(r.category).set(r.model, r);
  }
  const header = el('tr', '', el('th', '', text('类别', 'Category')), ...models.map(m => el('th', '', m)));
  const body = el('tbody', '');
  for (const [name, scores] of categories) {
    const row = el('tr', '', el('th', '', name));
    for (const model of models) {
      const score = scores.get(model);
      row.append(score ? el('td', '', ratio(score.correct, score.total),
        el('small', '', number(score.correct) + ' / ' + number(score.total))) : el('td', '', '—'));
    }
    body.append(row);
  }
  const table = el('table', '', el('thead', '', header), body);
  const region = div('pm-table', table);
  region.tabIndex = 0;
  return region;
}

function suitePanel(results) {
  const panel = div('pm-card');
  const suites = [...new Set(results.map(r => r.suite))];
  let group = 0, model = 0, comparing = false;
  function draw() {
    const rows = results.filter(r=>r.suite===suites[group]);
    const models = [...new Set(rows.map(r=>r.model))];
    const scores = rows.filter(r=>r.model===models[model]).sort((a,b)=>b.correct/b.total-a.correct/a.total);
    const controls = div('pm-controls',
      select(text('评测集','Evaluation set'),suites,group,i=>{group=i;model=0;comparing=false;draw();}));
    if (!comparing) controls.append(select(text('模型或方法','Model or method'),models,model,i=>{model=i;draw();}));
    if (models.length > 1) {
      const compare = button(comparing ? text('返回单项','Single view') : text('横向对比','Compare'),
        () => { comparing = !comparing; draw(); panel.querySelector('.pm-compare').focus(); }, 'pm-compare');
      controls.append(compare);
    }
    panel.replaceChildren(div('pm-head',title(text('能力分析','Performance')),controls),
      note(text('独立评测记录，不随统计日期变化。不同题集单独比较。','Recorded evaluations, independent of the selected date. Compare within a suite.')),
      comparing ? scoreTable(rows, models) : div('pm-bars',...scores.map(r=>div('pm-stat',el('span','',r.category),meter(r.correct,r.total),
        el('b','',`${number(r.correct)} / ${number(r.total)}`),el('small','',ratio(r.correct,r.total))))));
  }
  draw();
  return panel;
}
function example(sample) {
  const d = el('details','pm-sample',el('summary','',sample.operation));
  d.append(div('pm-fields',sample.synthetic ? badge(text('合成示例','Synthetic example')) : null,...sample.fields.map(badge)),
    div('pm-examples',div('',note(text('脱敏输入','Sanitized input')),el('pre','',sample.input)),
      div('',note(text('参考输出','Reference output')),el('pre','',sample.output))));
  return d;
}
function operationsPanel(ops,samples) {
  const list = div('pm-ops');
  const query = el('input','');
  query.type = 'search';
  query.placeholder = text('搜索操作、来源、参数','Search operations, sources, fields');
  query.setAttribute('aria-label',query.placeholder);
  let first = false;
  const filter = button(text('仅新操作','New only'),()=>{
    first=!first;filter.setAttribute('aria-pressed',String(first));draw();
  });
  filter.setAttribute('aria-pressed','false');
  function draw() {
    const term = query.value.trim().toLowerCase();
    const matches=ops.filter(r=>(!first||r.first)&&[r.name,...r.sources.keys(),...r.fields].join(' ').toLowerCase().includes(term));
    list.replaceChildren();
    if (!matches.length) list.append(note(text('没有匹配的操作','No matching operations')));
    let cursor = 0;
    function more() {
      for (const r of matches.slice(cursor,cursor+25)) {
        const records = samples.filter(x=>x.operation===r.name);
        const row = el('details','pm-operation',el('summary','',
          div('pm-head',div('pm-name',el('b','',r.name),r.first?badge(text('新','New')):null),
            div('pm-controls',records.length?badge(text('有样本','Sample')):null,el('strong','',number(r.count))))));
        row.append(note([...r.sources].map(([source,n])=>`${source} · ${number(n)}`).join('　')));
        if (r.fields.size) row.append(div('pm-fields',...[...r.fields].map(s=>el('code','',s))));
        if (records.length) row.append(...records.map(example));
        list.append(row);
      }
      cursor+=25;
      if(cursor<matches.length) {
        const b=button(text('查看更多','Show more'),()=>{b.remove();more();},'pm-more');
        list.append(b);
      }
    }
    more();
  }
  query.addEventListener('input',draw);
  draw();
  return div('pm-card',div('pm-head',title(text('工具与操作','Tools and operations')),div('pm-controls',filter,query)),
    note(text('展开查看来源、参数名和样本。同一次调用可能包含多个操作。','Expand to inspect sources, field names and samples. One call can include several operations.')),list);
}

// A matched task is the unit here. Daily tool events can include retries and
// substeps, so they never seed the workload estimate.
export function estimateImpact(group, tasks) {
  if (!Number.isSafeInteger(tasks) || tasks < 1 || tasks > 1000000) return null;
  const { baseline: a, candidate: b, total } = group;
  const change = (before, after) => before ? (before - after) / before : null;
  return {
    saved: a.remote - b.remote,
    remoteChange: change(a.remote, b.remote),
    medianChange: change(a.p50Ms, b.p50Ms),
    projectedTokens: Math.round((a.remote - b.remote) * tasks / total),
    projectedSeconds: Math.round((a.meanMs - b.meanMs) * tasks / 1000),
  };
}

function usagePanel(days,index,control) {
  const day=days[index], name=control?.integrations?.name;
  const usage=usageForDay(day,name);
  const prev=index>0?usageForDay(days[index-1],name):null;
  const panel=div('pm-card pm-stack pm-usage');
  const top=div('pm-head',title(text('使用分析','Usage analysis')));
  if (prev) top.append(note(text('对比 ','vs ')+days[index-1].date));
  panel.append(top);
  const tools=div('rsi-scores');
  for (const {tool,matched,count,services} of usage.rows.slice(0,3)) {
    const before=prev?.rows.find(x=>x.tool===tool)?.count??0;
    const delta=count-before;
    const first=[...services].sort((a,b)=>b[1]-a[1])[0];
    const tile=div('rsi-score',div('pm-head',el('b','',tool),prev?note((delta>0?'+':'')+number(delta)):null),
      el('strong','',number(count)),note(text('有同名样本 ','With sample ')+ratio(matched,count)));
    if (first) tile.append(note(text('最多 ','Top ')+first[0]+' × '+number(first[1])));
    tools.append(tile);
  }
  if (name) {
    const agentLabels=[...usage.agents].map(([agent,n])=>agent+' × '+number(n));
    const replay=control.runs.filter(r=>r.report && r.updated.slice(0,10)===day.date);
    tools.append(div('rsi-score',el('b','',name),el('strong','',number(usage.appearances)),
      note(agentLabels.join(' · ')||text('未记录命令','No recorded commands')),
      note(text('当日完成回放 ','Replays completed ')+number(replay.length))));
  }
  panel.append(tools,note(text('按命令出现次数统计，可能包含帮助和试跑。比例表示有同名合成样本的次数占比，无法据此确认 Skill 加载、成功调用或实际节省。',
    'Counts may include help and dry runs. Coverage is the share with a matching synthetic sample. Loading, success and savings require separate evidence.')));
  return panel;
}

function skillPanel(skills) {
  const labels = [text('Skill','Skill'),text('来源','Agent'),text('安装','Installed'),
    text('加载','Loaded'),text('已核实调用','Verified calls')];
  const status = state => state === null ? text('未确认','Unknown') : state ? text('是','Yes') : text('否','No');
  const head = el('tr','',...labels.map(label => el('th','',label)));
  const body = el('tbody','',...skills.map(s => el('tr','',el('th','',s.name),el('td','',s.agent),
    el('td','',status(s.installed)),el('td','',status(s.loaded)),
    el('td','',s.calls === null ? '—' : number(s.calls)))));
  const table = div('pm-table',el('table','',el('thead','',head), body));
  table.tabIndex = 0;
  return div('pm-card pm-skills', title(text('Skill 状态','Skill status')),
    note(text('按最近一次汇总展示。安装只表示发现技能文件。加载和调用需有运行记录，缺少证据时显示未确认或 —。',
      'Latest report. A file confirms installation only. Loading and calls require runtime records. Missing evidence is shown as Unknown or —.')), table);
}

function impactPanel(studies) {
  const panel = div('pm-impact');
  let studyIndex = 0, categoryIndex = 0, volume = '100';
  const seconds = ms => number(+(ms / 1000).toFixed(3)) + ' s';
  const percent = value => value === null ? '—' : ratio(Math.abs(value), 1);
  function draw() {
    const study = studies[studyIndex];
    const group = study.categories[categoryIndex];
    const { baseline: a, candidate: b, total } = group;
    const stats = estimateImpact(group, total);
    const isReplay = study.scope === 'replay';
    const allRemote = group.direct === total;
    const endToEnd = study.timing === 'endToEnd';
    const scopes = { simulation: text('模拟工具','Simulated tools'), replay: text('历史回放','Replay'), live: text('真实任务','Live tasks') };
    const controls = div('pm-controls',
      select(text('对照实验','Study'), studies.map(s => s.name), studyIndex,
        i => { studyIndex = i; categoryIndex = 0; draw(); }),
      select(text('任务类别','Task group'), study.categories.map(c => c.name), categoryIndex,
        i => { categoryIndex = i; draw(); }));
    const names = div('pm-name',title(study.baseline + ' → ' + study.candidate),badge(scopes[study.scope]));
    const summary = div('pm-card',div('pm-head',names,controls),note(study.note));
    const fact = (name, value, detail) => div('pm-card',note(name),el('strong','',value),note(detail));
    const savedTime = a.p50Ms >= b.p50Ms;
    const slower = endToEnd ? text('端到端耗时增加','E2E time increase') : text('模型耗时增加','Model time increase');
    const faster = endToEnd ? text('端到端耗时减少','E2E time reduction') : text('模型耗时减少','Model time reduction');
    const facts = div('pm-facts',
      allRemote ? fact(text('接管状态','Delegation'),text('未接管','No handoff'),text('全部直送大模型','All sent directly')) :
      fact(stats.saved < 0 ? text('远端 Token 增加','More remote tokens') : text('远端 Token 节省','Remote tokens saved'),
        percent(stats.remoteChange),number(a.remote) + ' → ' + number(b.remote)),
      fact(text('本地独立处理','Local only'),ratio(group.local,total),number(group.local) + ' / ' + number(total)),
      fact(text('整题正确率','Task accuracy'),ratio(b.correct,total),
        text('基线 ','Baseline ') + ratio(a.correct,total) + ' · ' + number(b.correct) + ' / ' + number(total)),
      (isReplay || allRemote) ? fact(text('本地 Token','Local tokens'),number(b.local),
        allRemote ? text('不推算节省','No projection') : text('未测完整耗时','Timing unavailable')) :
        fact(savedTime ? faster : slower,percent(stats.medianChange),'P50 · ' + seconds(a.p50Ms) + ' → ' + seconds(b.p50Ms)));
    const segments = [
      [text('仅本地处理','Local only'), group.local],
      [text('直接交大模型','Direct to large model'), group.direct],
      [text('本地尝试后兜底','Fallback after local attempt'), group.fallback],
    ];
    const strip = div('pm-routing');
    const legend = div('pm-legend');
    for (const [name, count] of segments) {
      const bar = el('i','');
      bar.style.flexGrow = String(count);
      strip.append(bar);
      legend.append(div('pm-name',el('i',''),el('span','',name),el('b','',number(count))));
    }
    const responsibilities = div('pm-card pm-roles',
      div('pm-head',title(text('方案分工与本组去向','Workflow and group routing')),
        badge(number(total) + text(' 道题',' tasks'))),strip,legend,
      ...study.steps.map((step, i) => div('pm-step',
        el('b','',String(i+1).padStart(2,'0') + '  ' + step.name),badge(step.owner),note(step.detail))));
    const input = el('input','');
    input.type = 'number';
    input.min = '1';
    input.max = '1000000';
    input.value = volume;
    const output = div('pm-estimates');
    output.setAttribute('aria-live','polite');
    function project() {
      volume = input.value;
      const estimate = estimateImpact(group, input.valueAsNumber);
      if (!estimate) {
        output.replaceChildren(note(text('请输入 1 至 1,000,000 的整数。','Enter a whole number from 1 to 1,000,000.')));
        return;
      }
      const { projectedTokens: tokens, projectedSeconds: time } = estimate;
      const amount = (value, unit) => div('', note(value < 0 ? text('预计增加','Estimated extra') : text('预计节省','Estimated savings')),
        el('b','',number(Math.abs(value)) + ' ' + unit));
      output.replaceChildren(amount(tokens, text('远端 Token','remote tokens')));
      if (!isReplay) output.append(amount(time, endToEnd ? text('秒 · 端到端','s · E2E') : text('秒 · 模型耗时','s · model time')));
    }
    input.addEventListener('input', project);
    project();
    const forecast = div('pm-card pm-forecast',
      div('pm-head',title(text('按任务量估算','Estimate by volume')),
        el('label','pm-controls',text('同类任务数','Similar tasks'),input)),
      output,note(text('按所选样本每题的平均差值推算。工具调用数不等于任务数。远端用量包含缓存输入与输出，本地 Token 单列。',
        'Based on mean differences per matched task. Tool calls are not tasks. Remote totals include cached inputs and outputs. Local tokens are separate.')));
    const columns = [
      [text('远端 Token','Remote tokens'), r => number(r.remote)],
      [text('本地 Token','Local tokens'), r => number(r.local)],
      [text('输入缓存命中率','Cached input share'), r => ratio(r.cached, r.input)],
      [text('答对题数','Correct'), r => number(r.correct) + ' / ' + number(total)],
      [text('错误读取提议 · 题','Proposed misreads · tasks'), r => number(r.proposals)],
      [text('实际误读 · 题','Actual misreads · tasks'), r => number(r.misreads)],
    ];
    if (!isReplay) columns.splice(3,0,...['meanMs','p50Ms','p95Ms'].map((key,i) =>
      [[text('平均耗时','Mean time'),'P50','P95'][i], r => seconds(r[key])]));
    const detail = div('pm-table',el('table','',
      el('thead','',el('tr','',el('th','',text('指标','Metric')),el('th','',study.baseline),el('th','',study.candidate))),
      el('tbody','',...columns.map(([label, format]) =>
        el('tr','',el('th','',label),el('td','',format(a)),el('td','',format(b)))))));
    detail.tabIndex = 0;
    const measures = div('pm-card',title(text('同题明细','Matched comparison')),detail);
    if (!isReplay) measures.append(note(endToEnd ? text('计时为端到端耗时。','Timing covers end-to-end execution.') :
      text('计时只含模型推理，不含冷启动、工具网络和外层调度。','Model time excludes loading, tools and orchestration.')));
    const noDelegation = text('该组全部直接交给大模型。两次请求的用量和时长可能不同，不计作本地接管收益。',
      'All tasks went directly to the large model. Differences between requests are not attributed to local execution.');
    panel.replaceChildren(summary, facts, responsibilities, allRemote ? div('pm-analysis',noDelegation) : forecast, measures);
  }
  draw();
  return panel;
}

export function installPersonalModel({ request, sessions, closeDrawer, onClose, chats }) {
  const root=document.getElementById('personal-model');
  const toggle=document.getElementById('open-personal-model');
  const workspace=root.parentElement;
  const siblings=[workspace.querySelector('.main-area'),document.getElementById('hub-side')];
  let current,selectedDate,previousFocus,controller,previousInert;
  let section, control, disposeTraining, collectionChanged=false, connected=false;
  const closeButton=button('×',()=>close(true),'pm-close');
  function close(restore=false) {
    if(root.hidden)return;
    controller?.abort();
    disposeTraining?.();
    root.hidden=true;
    root.removeAttribute('aria-busy');
    workspace.removeAttribute('data-personal');
    toggle.setAttribute('aria-pressed','false');
    siblings.forEach((s,i)=>{s.inert=previousInert[i];});
    onClose();
    if(restore){
      const node=previousFocus?.isConnected&&previousFocus.offsetWidth?previousFocus:toggle;
      node.focus({preventScroll:true});
      if(!node.matches(':focus')) document.getElementById('drawer-open')?.focus({preventScroll:true});
    }
    controller=null;current=null;previousFocus=null;
    root.replaceChildren();
  }
  function draw() {
    disposeTraining?.();
    disposeTraining=null;
    const {days,results,local,error,handoffs=[],skills=[]}=current;
    const pages = connected ? [['rsi',text('训练记录','Training runs')]] : [];
    if (!section) section=connected?'rsi':'overview';
    pages.push(['overview',text('每日概览','Daily overview')]);
    if (!connected) pages.push(['training',text('训练中心','Training')]);
    pages.push(['collection',text('数据与采集','Data & collection')]);
    if (handoffs.length) pages.push(['impact',text('分工与收益','Delegation & impact')]);
    const managed=connected && control.integrations;
    if (managed) pages.push(['shadow',text('影子对比','Shadow comparison')]);
    if (skills.length || managed) pages.push(['skills',managed?text('Skill 管理','Manage skills'):text('Skill 状态','Skill status')]);
    if (!pages.some(([key]) => section === key)) section = 'overview';
    const index=days.findIndex(d=>d.date===selectedDate);
    const day=days[index];
    const content=div('pm-body');
    const actions=div('pm-controls');
    if(day && section === 'overview') actions.append(select(text('统计日期','Date'),days.map(d=>d.date),index,i=>{selectedDate=days[i].date;draw();}));
    actions.append(button(text('刷新','Refresh'),load));
    closeButton.title=text('返回会话','Back to session');
    closeButton.setAttribute('aria-label',closeButton.title);
    actions.append(closeButton);
    const heading = div('pm-name',el('h2','',text('私有模型','Personal model')));
    if(current.updated && section!=='rsi') heading.append(note(text('更新于 ','Updated ') + current.updated.replace(/(\d)T(\d)/,'$1 $2')));
    const head=div('pm-head pm-top',heading,actions);
    if (pages.length > 1) {
      const nav = div('pm-controls pm-navigation');
      for (const [key,label] of pages) {
        const item = button(label, () => {
          section = key;
          draw();
          if (key === 'overview' && (collectionChanged || control?.runs.some(r=>r.kind==='shadow' && !r.report))) void load();
          root.querySelector('.pm-nav-' + key).focus({preventScroll:true});
        }, 'pm-nav-' + key);
        item.setAttribute('aria-pressed', String(section === key));
        nav.append(item);
      }
      content.append(nav);
    }
    if (section !== 'overview') {
      if (section === 'rsi' || section === 'training' || section === 'collection') {
        const box = div('pm-training');
        content.append(box);
        const view = section==='rsi' ? rsiPanel : trainingPanel;
        disposeTraining = view(box, section, {
          request,chats,el,div,note,title,badge,button,text,number,meter,
          onCollection: () => { collectionChanged=true; },
        });
      } else if (managed && (section==='skills'||section==='shadow')) {
        const box=div('pm-training');
        content.append(box);
        disposeTraining=comparisonPanel(box,section,{
          request,el,div,note,title,badge,button,text,number,skills,skillPanel,meter,onChange:s=>{control=s;},
        });
      } else content.append(section === 'impact' ? impactPanel(handoffs) : skillPanel(skills));
      root.replaceChildren(head,content);
      root.scrollTop = 0;
      return;
    }
    if (error) content.append(div('pm-warning',text('汇总读取失败，请检查文件格式和权限。现显示本机会话统计。','Cannot read the summary. Check its format and permissions. Showing local session counts.')));
    if(local) content.append(div('pm-card pm-empty',title(text('本机会话概览','Local sessions')),
      note(text('按最后活跃日统计当前非临时、未归档的会话，并非历史调用量。','Current non-temporary, unarchived sessions by last active date, not historical call counts.')),
      note(text('可在 SuperA 的本机状态目录接入 personal-model.json，显示任意工具来源、脱敏样本和评测结果。','Add personal-model.json in the local SuperA state directory for tool counts, sanitized examples and evaluations.'))));
    const evaluation = results.length ? suitePanel(results) : null;
    if(day) {
      const {calls,operations,discovered}=analyzeDay(days,index);
      const top=[...day.sources].sort(order);
      const end=Math.min(days.length,Math.max(7,index+1));
      const series=days.slice(Math.max(0,end-7),end);
      const max=Math.max(1,...series.map(total));
      const facts=local?[[text('会话','Sessions'),calls],[text('来源','Sources'),top.length]]:[
        [text('工具调用','Tool calls'),calls],[text('操作种类','Operations'),operations.length],
        [text('新操作','New operations'),index?discovered:null],[text('脱敏样本','Samples'),day.samples.length]];
      content.append(div('pm-facts',...facts.map(([name,n])=>div('pm-card',note(name),el('strong','',n===null?'—':number(n))))));
      if (!local && (operations.length || managed)) content.append(usagePanel(days,index,control));
      const plot=div('pm-plot');
      for(const row of series) {
        const n=total(row);
        const col=button('',()=>{selectedDate=row.date;draw();},'pm-col');
        col.title=row.date;
        col.setAttribute('aria-pressed',String(row===day));
        const bar=el('i','');
        bar.style.height=Math.max(n?3:0,Math.round(n/max*98))+'px';
        col.append(el('small','',number(n)),bar,el('span','',row.date.slice(5).replace('-','/')));
        plot.append(col);
      }
      const trend=div('pm-card',title(local?text('最后活跃分布','Last activity'):text('调用趋势','Call activity')),plot);
      const sources=div('pm-card',title(text('来源分布','Sources')),bars(top,calls));
      content.append(div('pm-two',trend,sources));
      if(!local) {
        const insights=[];
        if(index>0){
          const before=days[index-1],delta=calls-total(before);
          insights.push(`${text('对比','vs.')} ${before.date}　${delta>0?'+':''}${number(delta)} ${text('次调用','calls')}`);
        }
        if(operations.length)insights.push(`${text('最高频','Top operation')}　${operations[0].name} · ${number(operations[0].count)}`);
        if(discovered) insights.push(text('首次出现','New in this window')+'　'+operations.filter(r=>r.first).slice(0,4).map(r=>r.name).join(' · '));
        if(insights.length) content.append(div('pm-analysis',...insights.map(msg=>el('span','',msg))));
        if(evaluation)content.append(evaluation);
        if(operations.length)content.append(operationsPanel(operations,day.samples));
        if(day.samples.length)content.append(div('pm-card',title(text('清洗后样本','Sanitized examples')),
          note(text('仅展示数据源提供的字段名和示例，不会执行其中的操作。','Only supplied field names and examples are displayed. No operation is executed.')),
          ...day.samples.map(example)));
      }
    } else if(!results.length)content.append(note(text('暂无可分析的数据。','No data yet.')));
    if(!day && evaluation)content.append(evaluation);
    if(!local)content.append(note(text('本机汇总 · 新操作相对于此前有记录的日期。','Local snapshot · New operations are relative to prior recorded dates.')));
    root.replaceChildren(head,content);
    root.scrollTop = 0;
  }
  async function load() {
    controller?.abort();
    controller=new AbortController();
    const {signal}=controller;
    root.setAttribute('aria-busy','true');
    let summary,error=false;
    const capabilities=request('/api/personal-model/control',{headers:{'X-SuperA-Local':'1'},signal})
      .then(v=>v.control).catch(()=>null);
    try {
      ({ summary }=await request('/api/personal-model',{headers:{'X-SuperA-Local':'1'},signal}));
    }catch{error=true;}
    const ready=await capabilities;
    if(signal.aborted)return;
    control=ready;
    connected=control?.rsi===true;
    collectionChanged=false;
    current=summary||{days:sessionDays(sessions()),results:[],local:true,error};
    const ds=current.days;
    if(!ds.some(d=>d.date===selectedDate))selectedDate=ds.at(-1)?.date;
    root.removeAttribute('aria-busy');
    draw();
  }
  const enabled=document.getElementById('rsi-enabled');
  document.getElementById('rsi-visibility').hidden=false;
  function setVisible(value) {
    enabled.checked=value;
    toggle.hidden=!value;
    if (!value) close();
  }
  const preference='supera.showRSI';
  // Hidden until the owner turns the entry on in Settings.
  try { setVisible(localStorage.getItem(preference)==='true'); } catch { setVisible(false); }
  enabled.addEventListener('change',()=>{
    setVisible(enabled.checked);
    try { localStorage.setItem(preference,String(enabled.checked)); } catch {}
  });
  window.addEventListener('storage',event=>{
    if(event.key===preference) setVisible(event.newValue==='true');
  });
  toggle.addEventListener('click',()=>{
    if(toggle.hidden)return;
    if(!root.hidden){close(true);return;}
    if(connected)section=undefined;
    previousFocus=document.activeElement;
    previousInert=siblings.map(s=>s.inert);
    siblings.forEach(s=>{s.inert=true;});
    closeDrawer();
    workspace.dataset.personal='true';
    toggle.setAttribute('aria-pressed','true');
    root.hidden=false;
    root.replaceChildren(div('pm-head pm-top',el('h2','',text('正在读取本机汇总…','Reading local summary…')),closeButton));
    root.focus({preventScroll:true});
    void load();
  });
  document.addEventListener('keydown',event=>{
    if(event.key!=='Escape'||root.hidden||event.defaultPrevented||document.querySelector('dialog[open], :popover-open')||workspace.dataset.drawerOpen==='true')return;
    event.preventDefault();close(true);
  });
  const locale=new MutationObserver(()=>{if(current&&!root.hidden)draw();});
  locale.observe(document.documentElement,{attributeFilter:['lang']});
  return {close,visible:()=>!root.hidden};
}
