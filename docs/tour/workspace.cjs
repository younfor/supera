// Scripted, synthetic examples. UI coordinates are relative to the Mac window.
const {mix, ramp, smooth, out, glide, ink, gold} = require('./art.cjs');
const muted='#787771', rule='#e4e2da', active='#ffe5a4', green='#168661', paper='#fffefa';
const mono='Menlo', rate='Cache those shipping rates.', theme='Fix the dark mode contrast.';
const glyphs={
  folder:'M2 7V4Q2 3 4 3H9L12 6H20Q22 6 22 8V9M2 7V19Q2 21 4 21H19L23 10H5L2 19',
  layers:'M1 7L12 1L23 7L12 13ZM1 12L12 18L23 12M1 17L12 23L23 17',
  photo:'M4 2H20Q22 2 22 4V20Q22 22 20 22H4Q2 22 2 20V4Q2 2 4 2ZM2 18L9 11L14 16L18 12L22 16M16 7A1 1 0 1 0 16 8Z',
  search:'M18 10A8 8 0 1 0 2 10A8 8 0 1 0 18 10M16 16L23 23',
  split:'M3 3H21Q23 3 23 5V19Q23 21 21 21H3Q1 21 1 19V5Q1 3 3 3M9 3V21',
  down:'M5 9L12 16L19 9',send:'M4 12L12 4L20 12M12 4V21',plus:'M12 3V21M3 12H21',
  done:'M2 12L9 19L22 5',code:'M7 6L1 12L7 18M17 6L23 12L17 18M15 2L9 22',
  gear:'M12 6A6 6 0 0 0 12 18A6 6 0 0 0 12 6M12 1A11 11 0 0 0 12 23A11 11 0 0 0 12 1',
  file:'M4 2H14L21 9V22H4ZM14 2V9H21M8 13H16M8 17H14',
  shield:'M12 1L22 5V11Q22 18 12 23Q2 18 2 11V5ZM8 12L11 15L16 9',
  term:'M2 5L9 12L2 19M13 19H23',next:'M9 5L16 12L9 19'
};
function workspace(a) {
  const {c,group,move,box,dot,path,edge,line,clip,grad,shadow,label,measure,bird,light}=a;
  function icon(name,x,y,s=24,col=ink) {
    group(()=>{ move(x-s/2,y-s/2,s/24); c.lineJoin='round'; c.lineCap='round';path(glyphs[name],col,1.9); });
  }
  function pointer(x,y,t,click) {
    group(()=>{
      move(x,y,1-.14*Math.exp(-(((t-click)*15)**2)));
      const p=ramp(t,click,click+.49);
      if(p>0&&p<1)group(()=>{dot(2,2,12+56*p,'#ffb40070');},1-p);
      const d='M0 0L34 26L19 29L10 44Z';
      path(d,'#ffffff',6);path(d,ink);
    });
  }
  function macbar() {
    ['#ff6159','#febd2e','#28c841'].forEach((col,i)=>dot(36+29*i,34,9,col));
    icon('split',317,34,24,muted);
  }
  function shell(w=1540,h=768,dark=false) {
    shadow(0,0,w,h,35,dark?.42:.92);
    box(0,0,w,h,dark?'#16171a':paper,34);
    clip(0,0,w,h,34);
    edge(0,0,w,h,34,dark?'#55555b':'#ffffff',3);
  }
  function sidebar(t,mode='Follow',checkout=true) {
    box(0,0,360,768,'#f7f6f2');
    line(360,0,360,768,rule,2); macbar();
    bird(51,106,49); label('SuperA',89,119,39,ink,700);
    icon('layers',48,189,29,'#b36b0c');label('Smart chat',72,198,24,ink,600);
    label(mode,298,197,21,muted,500,'right'); icon('down',313,190,19,muted);
    label('Categories',32,275,24,muted,500); icon('search',313,266,21,muted);
    const select=out(t,6.96,7.28)-glide(t,11.18,11.57);
    const rows=[['Checkout','Shipping rates','#198972'],['Design','Dark mode','#855dd1']];
    rows.forEach(([head,name,col],i)=>{
      const y=341+i*140;
      icon('folder',46,y-10,28,col);label(head,76,y,28,ink,600);
      label('1',319,y,24,muted,500,'right');
      const on=mode==='Overview' ? (checkout ? +!i : i) : (i?1-select:select);
      group(()=>box(20,y+20,320,63,active,15),on);
      line(49,y+25,49,y+76,'#dcdad3',2);
      group(()=>dot(49,y+51,6,col),on);
      label(name,74,y+61,26,ink,500);
    });
    line(28,681,332,681,rule,2);
    icon('split',46,724,24,muted);label('Local workspace',76,732,23,muted);icon('gear',314,724,22,muted);
  }
  function composer(x,y,w,text,agent,t,blink=false) {
    group(()=>{
      move(x,y); box(0,0,w,166,'#fefdfb',32);edge(0,0,w,166,32,'#dfdcd3',2);
      label(text||'Ask anything or follow up…',31,58,32,text?ink:'#969692');
      if(blink)box(34+measure(text,32),28,3,37,'#c5780d');
      icon('photo',45,121,28,muted);icon('shield',99,121,26,muted);
      icon('layers',158,121,25,'#ae6c11');label('Auto-routing',182,130,25,ink,500);
      icon('down',339,122,18,muted);
      if(w>630){label(agent,w-137,130,25,muted,500,'right');icon('down',w-111,122,18,muted);}
      dot(w-48,120,29,text?ink:'#e8e6df');icon('send',w-48,120,26,text?'white':muted);
    });
  }
  function bubble(text,x,y,size=30,right=true) {
    const bw=measure(text,size,500)+50;
    box(right?x-bw:x,y,bw,68,'#f0ece3',26);
    label(text,right?x-25:x+25,y+44,size,ink,500,right?'right':'left');
  }
  function status(x,y,txt,ok,t) {
    if(ok)icon('done',x+12,y-9,23,green);
    else for(let i=0;i<3;i++) {
      const r=4.5+6*(.5+.5*Math.sin(t*8+i*1.7));box(x+i*10,y-8-r,6,2*r,'#bf7816',3);
    }
    label(txt,x+40,y,25,ok?green:muted,500);
  }
  function tabs(x,y,terminal=false,dark=false) {
    const hi=dark?gold:ink,lo=dark?'#97979f':muted;
    label('Chat',x,y,26,terminal?lo:hi,600);label('Terminal',x+108,y,26,terminal?hi:lo,600);
    box(x+(terminal?108:0),y+19,terminal?103:58,4,dark?gold:'#b67714',2);
  }
  function conversation(i,t) {
    const isRate=i===1;
    const active=isRate?7.64:11.84;
    const question=isRate?rate:theme;
    label(isRate?'Shipping rates':'Dark mode',414,57,32,ink,700);
    label(isRate?'Codex':'Claude Code',688,55,24,muted,500);
    tabs(414,118);line(360,142,1540,142,rule,2);
    bubble(isRate?'Why is checkout slow?':'Review the new theme.',1482,174);
    label(isRate?'Shipping rates are fetched on every visit.':'The dark theme needs more contrast.',421,310,31,ink,500);
    const p=out(t,active,active+.45);
    group(()=>{
      bubble(question,1482,355+(1-p)*32);
      group(()=>status(423,491,isRate?'Updating the rate cache':'Checking text contrast',false,t),out(t,active+.4,active+.78));
    },p);
  }
  // This sequence runs only when the chosen session changes. The composer stays put.
  function follow(t) {
    shell();sidebar(t);
    const i=t<7.1?0:t<11.32?1:2;
    const reveal=glide(t,i===1?7.07:11.28,i===1?7.79:11.96);
    const y=i===1?391:531;
    group(()=>{
      clip(361,0,1179,768);
      if(i && reveal<1)group(()=>conversation(i-1,t),1-reveal);
      group(()=>{
        if(i){move(292,y,mix(.22,1,reveal));c.translate(-292,-y);}
        box(360,0,1180,532,paper);conversation(i,t);
      },i?smooth(reveal,0,.6):1);
    });
    const second=t>=9.81;
    const str=second?theme:rate;
    const launch=second?10.71:6.38;
    const typed=ramp(t,second?9.85:4.45,launch-.24);
    const text=t<launch ? str.slice(0,Math.ceil(typed*str.length)):'';
    composer(410,550,1080,text,i===1?'Codex':'Claude Code',t,t<launch);
    const p=glide(t,launch,launch+.78);
    if(p>0&&p<1)group(()=>{
      const x=mix(668,177,p),y=mix(591,second?531:391,p)-130*Math.sin(Math.PI*p);
      move(x,y,mix(1,.52,p),-.085*Math.sin(p*Math.PI));
      const b=measure(str,31,600)+56;
      shadow(-b/2,-34,b,68,24,.4);box(-b/2,-34,b,68,gold,24);
      label(str,0,11,31,ink,600,'center');
    },1-smooth(p,.8,1));
  }
  function overview(t,complete=false) {
    shell();sidebar(t,'Overview');
    const p=glide(t,15.2,16.14);
    const w=1180-554*p;
    group(()=>{
      move(360,0);
      label('Smart chat',41,60,34,ink,700);icon('split',w-52,49,25,muted);
      line(0,96,w,96,rule,2);
      bubble(theme,w-36,126,27);
      icon('folder',57,246,26,'#8451bd');label('Dark mode',84,254,26,muted,500);
      label('Updated the text colors.',42,311,30,ink,500);
      bubble(rate,w-36,353,27);
      icon('folder',57,467,26,green);label('Shipping rates',84,477,26,muted,500);
      if(complete)status(42,535,'All 18 tests passed',true,t);
      else status(42,535,'Updating the cache',false,t);
      composer(25,574,w-50,'','Auto',t);
    });
    if(p>0)group(()=>{
      move(360+w,0);box(0,0,554,768,'#f7f6f2');line(0,0,0,768,rule,2);
      tabs(36,64);line(0,88,554,88,rule,2);
      label('Shipping rates',36,149,31,ink,700);
      label('Codex',510,146,24,muted,500,'right');
      bubble(rate,518,195,26);
      status(36,333,'Added a 5-minute cache',true,t);
      label('Rates refresh when the',36,401,29,ink,500);
      label('shipping address changes.',36,441,29,ink,500);
      const text='Run the tests.';
      const reply=text.slice(0,Math.ceil(text.length*ramp(t,16.69,17.55)));
      if(t>=17.92)group(()=>{move(0,156*(1-out(t,17.92,18.37)));bubble(text,518,501,26);},out(t,17.92,18.24));
      box(22,618,510,104,paper,25);edge(22,618,510,104,25,rule,2);
      const ready=reply && t<17.92;
      label(ready?reply:'Reply to this session…',48,679,26,ready?ink:muted);
      dot(485,670,27,ready?ink:'#e8e6df');icon('send',485,670,23,ready?'white':muted);
      if(!complete)group(()=>pointer(mix(462,190,glide(t,18.43,19.38)),mix(699,53,glide(t,18.43,19.38)),t,19.57),smooth(t,18.2,18.58));
    });
  }
  return { icon, pointer, shell, follow, overview, status, tabs, macbar, bubble };
}
module.exports=workspace;
