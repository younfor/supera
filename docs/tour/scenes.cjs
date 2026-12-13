const {mix, ramp, smooth, out, glide, ink, gold}=require('./art.cjs');
const workspace=require('./workspace.cjs');
const white='#fffefa', gray='#b4b5bd', mint='#74e7b6', black='#101115';
function scenes(a) {
  const { c,group,shot,move,box,edge,dot,line,clip,grad,light,label,spaced,shadow,bird,backdrop,silk,wipe }=a;
  const { icon,pointer,shell,follow,overview,status,tabs,bubble }=workspace(a);
  function brand(t,end) {
    backdrop(true);
    const u=t-(end?36:0), z=out(u,0,1.11);
    const open=end?1:glide(u,.72,1.62);
    group(()=>{
      shot(960,540,1.17-.17*z+.012*u);
      silk(u,.58);
      light(718,484,680,480,'#c3841519','#ab6f0000');
    });
    group(()=>{
      const s=.984+.044*glide(u,0,3.8);
      shot(960,540,s);
      bird(mix(960,656,open),mix(536,477,open),mix(442,245,open),end?1:u*1.44,smooth(u,.66,2.34));
      group(()=>{
        clip(810,306,700,290);
        label('SuperA',mix(545,825,open),540,176,white,700);
      },open);
      const title=out(u,end?.14:1.29,end?.98:2.04);
      group(()=>{
        label(end?'github.com/younfor/supera':'One composer. Every conversation.',960,689+35*(1-title),end?44:47,'#f9e6bd',500,'center',end?'Menlo':undefined);
      },title);
      if(end) group(()=>label('macOS     ·     Windows / WSL2     ·     Linux     ·     Web     ·     Android     ·     iOS (PWA)',960,765,29,gray,500,'center'),smooth(u,.81,1.52));
    },end?smooth(u,-.35,.48):1);
  }
  // Retain the same typographic grid through the light and dark chapters.
  function deck(t,at,title,caption,dark=false,end=100) {
    const p=out(t,at,at+.62);
    group(()=>{
      move(0,29*(1-p));
      label(title,960,104,76,dark?white:ink,700,'center');
      label(caption,960,167,36,dark?'#ffd47a':'#80520e',500,'center');
    },p*(1-smooth(t,end-.3,end)));
  }
  function tasks(t) {
    backdrop(false);
    const intro=glide(t,5.39,6.36);
    const tilt=1-intro;
    const toSplit=glide(t,13.60,14.40);
    const push=glide(t,8.38,9.54)-glide(t,9.54,10.7);
    const zoom=glide(t,17.86,19.78);
    const rise=out(t,3.72,4.72);
    if(t<6.2)group(()=>{
      label('Just keep typing.',960,306,89,ink,700,'center');
      label('换个话题，接着聊。',960,382,42,'#81530c',500,'center');
    },1-smooth(t,5.33,5.85));
    deck(t,5.85,'Automatic routing & categories.','自动分类，追问接回原会话',false,9.72);
    deck(t,9.68,'Follow the task.','跟随模式  ·  只切会话，输入框留在原位',false,13.88);
    deck(t,13.88,'Overview. Separate sessions.','汇总模式  ·  主栏看进度，右侧直接追问',false,18.81);
    group(()=>{
      const s=mix(.99,1.035,(t-6.36)/13);
      const lead=1-smooth(t,5.1,6.1);
      move(960,620+16*intro,s+.08*push+.46*zoom+.465*tilt,-.012*lead);
      c.translate(-770-180*tilt-105*push-315*zoom,-384-249*tilt+150*zoom);
      if(tilt>0) {
        // Reveal the entire Mac window from the bounds of the floating composer.
        const rect=[410*tilt,550*tilt,1540-460*tilt,768-602*tilt,32];
        shadow(...rect,.84);
        clip(...rect);
      }
      if(toSplit<1)group(()=>follow(t));
      if(toSplit>0)group(()=>{
        if(toSplit<1)clip(1540*(1-toSplit),-110,1800,1080);
        overview(t);
      });
    },rise);
  }
  function night(t) {
    backdrop(true);
    group(()=>{shot(960,540,1.35,.21); silk(t*.29,.39);});
  }
  function consoleScreen(t) {
    shell(1500,714,true);
    const print=(msg,x,y,col=white,w=400)=>label(msg,x,y,32,col,w,'left','Menlo');
    label('Shipping rates',56,62,34,white,600);
    icon('code',370,51,28,gold);label('Codex',403,60,28,gray,500);
    tabs(1153,59,true,true); line(0,84,1500,84,'#34353b',2);
    edge(56,128,953,172,15,'#6b6d75',2);
    print('>_ OpenAI Codex',88,184,white,600);
    print('directory:',88,252,gray);print('~/studio/checkout',316,252);
    box(55,349,1390,79,'#292b32',10);
    print('›',82,401,gold,600);print('Run the tests.',128,401);
    const r=out(t,20.83,21.20);
    group(()=>{
      dot(77,485,7,gold);
      print('Running',104,496,'#ffe2a1',600);
      const cmd='npm test -- shipping';
      const n=Math.round(cmd.length*ramp(t,21,21.86));
      print(cmd.slice(0,n),280,496,white);
      if(n<cmd.length)box(282+n*19.23,466,17,34,white);
    },r);
    group(()=>{
      print('└',100,551,gray);
      print('Waiting for approval',148,551,'#efbf68');
    },smooth(t,21.95,22.24));
    box(55,597,1390,76,'#23242a',10);
    print('›',79,646,'#b5b7be',600);print('Ask Codex to do anything',127,646,'#838690');
  }
  function approval(t) {
    shell(1090,469,true);
    icon('shield',73,75,45,gold);
    label('Approval required',123,90,44,white,600);
    label('Codex    /    Shipping rates',55,154,29,gray);
    box(54,193,982,100,'#24252b',19);
    icon('term',97,243,30,mint);
    label('npm test -- shipping',147,254,34,white,400,'left','Menlo');
    const p=out(t,24.65,24.91);
    edge(559,338,179,78,19,'#505056',2);
    label('Deny',649,388,32,white,500,'center');
    box(757,338,279,78,p>.1?mint:gold,19);
    label(p>.1?'Allowed':'Allow once',896,388,32,black,600,'center');
    const pos=glide(t,23.67,24.61);
    group(()=>pointer(mix(1091,948,pos),mix(504,385,pos),t,24.65),smooth(t,23.67,24.13));
  }
  function files(t) {
    const progress=out(t,26.0,26.91);
    const slide=glide(t,28.08,28.98);
    move(220,288+(1-progress)*460,1+slide*.05);
    group(()=>{
      move(-236*slide,66*slide,1-.084*slide,-.036*slide);
      shell(1480,554,true);
      icon('file',79,75,38,gold);label('Artifacts',127,89,46,white,600);
      label('Shipping rates',1420,85,30,gray,500,'right');
      line(0,138,1480,138,'#414147',2);
      label('Earlier turns',62,211,30,gray,500);
      ['rates.ts','shipping.test.ts'].forEach((file,i)=>{
        const p=out(t,26.35+i*.19,26.94+i*.19);
        group(()=>{
          const y=295+i*83+25*(1-p);
          icon('code',86,y-11,32,mint);label(file,130,y,35,white,500,'left','Menlo');
          label('Show       Copy',1400,y,28,gray,500,'right');
        },p);
      });
      box(55,431,481,78,'#2e3036',17);
      label('View workspace changes',87,482,30,white,500);icon('next',490,470,23,gold);
      group(()=>pointer(450-148*glide(t,27.32,28),530-51*glide(t,27.32,28),t,28.03),smooth(t,27.22,27.66)*(1-slide));
    });
    group(()=>{
      move(594+500*(1-slide),60+80*(1-slide),1,.028);
      shell(915,480,true);
      label('Git changes',50,81,42,white,600);
      label('checkout',859,75,28,gray,400,'right','Menlo');
      line(0,128,915,128,'#414147',2);
      label('src/checkout/rates.ts',54,204,31,white,400,'left','Menlo');
      label('+12',775,204,28,mint,600,'right');label('−2',849,204,28,'#ff8c79',600,'right');
      box(0,247,915,78,'#451e23');
      box(0,325,915,114,'#14382c');
      label('− return fetchRates(cart)',49,298,29,'#ffb6ae',400,'left','Menlo');
      label('+ const key = cart.address.id',49,369,29,'#bdeed6',400,'left','Menlo');
      label('+ return cache.get(key, fetchRates)',49,415,29,'#bdeed6',400,'left','Menlo');
    },slide);
  }
  function terminal(t) {
    night(t);
    deck(t,19.96,'The same native terminal.','对话与终端，共用同一个原生会话',true,22.85);
    deck(t,22.87,'You decide what runs.','在对话里确认这一次操作',true,25.86);
    deck(t,25.88,'From answer to artifact.','查看生成的文件，核对 Git 变更',true,29.94);
    if(t<23.5)group(()=>{
      const u=glide(t,20,22.8);
      shot(960-102*u,540+6*u,1+.103*u);
      move(210,247);consoleScreen(t);
    },1-smooth(t,22.48,23.37)*.91);
    if(t>22.45&&t<26.52)group(()=>{
      const y=out(t,22.45,23.32);
      const p=glide(t,25.59,26.49);
      shot(960,540+793*p,1+.116*y);
      move(415,373+630*(1-y));
      approval(t);
    },smooth(t,22.45,22.98)*(1-smooth(t,25.62,26.4)));
    if(t>26)group(()=>files(t),smooth(t,26,26.48));
  }
  function phone() {
    shadow(0,0,436,811,72,.9);
    box(0,0,436,811,grad(0,5,433,811,'#8e8d85','#2e2e30','#a4a198','#232228'),72);
    box(5,5,426,801,black,68);box(15,15,406,781,white,60);clip(15,15,406,781,60);
    box(149,32,138,36,'#09090a',23);
    icon('split',58,120);label('Shipping rates',98,129,28,ink,600);
    tabs(47,194);line(15,216,420,216,'#dddcd8');
    bubble('Run the tests.',394,267,25);status(50,401,'Completed',true,0);
    label('All 18 tests passed.',49,475,32,ink,600);
    label('Rates are cached for',49,535,28,ink,400);
    label('five minutes.',49,573,28,ink,400);
    edge(34,644,369,91,30,'#d5d2ca',2);
    label('Follow up…',63,699,25,'#898781');dot(353,689,26,ink);icon('send',353,689,26,white);
    box(153,768,130,7,ink,5);
  }
  function devices(t) {
    backdrop(false);
    const p=glide(t,30.28,31.54),f=glide(t,33.8,34.96),v=glide(t,34.88,35.99);
    const u=out(t,29.8,30.78);
    group(()=>{
      move(0,(1-u)*30);
      label('Continue on your phone.',960,99,73,ink,700,'center');
      label('局域网扫码连接，手机接着聊',960,160,36,'#80520e',500,'center');
    },u*(1-f));
    group(()=>{
      shot(960,540,1-.53*v,-.052*v);
      if(f>0)group(()=>{
        move(263-191*f,257-84*f,.79,-.084*f);consoleScreen(21.08);
      },f);
      group(()=>{
        const x=moveDesktop(t,p,f);
        move(x,252+3*p-110*f,.86+.048*f,-.013*p);
        overview(18.38,true);
      });
      group(()=>{
        move(1900-610*p+29*f,264-38*p-74*f,.94+.028*p,.045-.058*p+.052*f);
        phone();
      },p);
    },1-smooth(t,35.1,35.86));
  }
  function moveDesktop(t,p,f) { return 298-198*p+152*f+15*Math.sin((t-30)*.8); }
  function frame(t) {
    c.lineCap='round';c.lineJoin='round';
    if(t<4.39)brand(t,false);
    if(t<19.57)wipe(t,4,()=>tasks(t));
    else if(t<20.23) {
      tasks(t);
      group(()=>{
        c.beginPath();c.arc(1118,389,1620*glide(t,19.57,20.23),0,Math.PI*2);c.clip();
        terminal(t);
      });
    } else if(t<30.39)terminal(t);
    if(t>=29.61&&t<36.10)wipe(t,30,()=>devices(t));
    if(t>35.2)wipe(t,35.68,()=>brand(t,true));
  }
  return frame;
}
module.exports=scenes;
