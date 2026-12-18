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

export function installPersonalModel({ request, sessions, closeDrawer, onClose }) {
  const root=document.getElementById('personal-model');
  const toggle=document.getElementById('open-personal-model');
  const workspace=root.parentElement;
  const siblings=[workspace.querySelector('.main-area'),document.getElementById('hub-side')];
  let current,selectedDate,previousFocus,controller,previousInert;
  const closeButton=button('×',()=>close(true),'pm-close');
  function close(restore=false) {
    if(root.hidden)return;
    controller?.abort();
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
    const {days,results,local,error}=current;
    const index=days.findIndex(d=>d.date===selectedDate);
    const day=days[index];
    const content=div('pm-body');
    const actions=div('pm-controls');
    if(day) actions.append(select(text('统计日期','Date'),days.map(d=>d.date),index,i=>{selectedDate=days[i].date;draw();}));
    actions.append(button(text('刷新','Refresh'),load));
    closeButton.title=text('返回会话','Back to session');
    closeButton.setAttribute('aria-label',closeButton.title);
    actions.append(closeButton);
    const heading = div('pm-name',el('h2','',text('私有模型','Personal model')));
    if(current.updated) heading.append(note(text('更新于 ','Updated ') + current.updated.replace(/(\d)T(\d)/,'$1 $2')));
    const head=div('pm-head pm-top',heading,actions);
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
    try {
      ({ summary }=await request('/api/personal-model',{headers:{'X-SuperA-Local':'1'},signal}));
    }catch{error=true;}
    if(signal.aborted)return;
    current=summary||{days:sessionDays(sessions()),results:[],local:true,error};
    const ds=current.days;
    if(!ds.some(d=>d.date===selectedDate))selectedDate=ds.at(-1)?.date;
    root.removeAttribute('aria-busy');
    draw();
  }
  toggle.hidden=false;
  toggle.addEventListener('click',()=>{
    if(!root.hidden){close(true);return;}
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
