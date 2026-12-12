// Draw an illustrative product tour entirely from shapes, type and the project icon.
// No live agent output, network access, recorded windows or runtime dependencies.
const { createCanvas, loadImage, Path2D } = require('@napi-rs/canvas');
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const { writeFileSync, mkdtempSync, rmSync } = require('node:fs');
const { join } = require('node:path');
const { tmpdir } = require('node:os');

const FPS = 30, duration = 34, W = 1920, H = 1080;
const canvas = createCanvas(W, H), c = canvas.getContext('2d');
const white = '#f7f7f6', gray = '#a2a6b1', amber = '#ffbd56', mint = '#7be1c5', violet = '#c1a2ff';
const lerp = (a, b, t) => a + (b - a) * t;
const clip = t => Math.min(1, Math.max(0, t));
const ramp = (t, start, end) => clip((t - start) / (end - start));
function ease(t, a, b) { const u = ramp(t, a, b); return u * u * (3 - 2 * u); }
function out(t, a, b) { return 1 - (1 - ramp(t, a, b)) ** 4; }
let bird, backdrop;

function layer(opacity, draw) {
  if (opacity <= 0) return;
  c.save();
  c.globalAlpha *= opacity;
  draw();
  c.restore();
}
function zoom(x, y, scale) {
  c.translate(x, y);
  c.scale(scale, scale);
  c.translate(-x, -y);
}
function box(x, y, w, h, radius, color, edge) {
  c.beginPath();
  c.roundRect(x, y, w, h, radius);
  if (color) { c.fillStyle = color; c.fill(); }
  if (edge) { c.lineWidth = 1.2; c.strokeStyle = edge; c.stroke(); }
}
function dot(x, y, r, fill) {
  c.beginPath();
  c.arc(x, y, r, 0, 2 * Math.PI);
  c.fillStyle = fill;
  c.fill();
}
function line(spec, color, width = 2) {
  c.lineCap = c.lineJoin = 'round';
  c.strokeStyle = color;
  c.lineWidth = width;
  c.stroke(new Path2D(spec));
}
function print(str, x, y, size = 24, color = white, weight = 500, align = 'left', mono = false) {
  c.font = weight + ' ' + size + 'px ' + (mono ? 'Menlo, monospace' : '"Helvetica Neue", Arial, sans-serif');
  c.fillStyle = color;
  c.textAlign = align;
  c.textBaseline = 'middle';
  c.fillText(str, x, y);
  return c.measureText(str).width;
}
function glow(x, y, r, color) {
  const g = c.createRadialGradient(x,y,0,x,y,r);
  g.addColorStop(0, color);
  g.addColorStop(1, color.slice(0, 7) + '00');
  c.fillStyle = g;
  c.fillRect(x-r,y-r,r*2,r*2);
}
function background() {
  c.fillStyle = '#101115';
  c.fillRect(0, 0, 1280, 720);
  glow(105, 0, 750, '#ac612353');
  glow(1190, 710, 690, '#4c4aad55');
  for (let y = 0; y < 720; y += 24)
    for (let x = 16; x < 1280; x += 24) dot(x,y,.8,'#ffffff20');
}
function mark(x,y,size) { c.drawImage(bird,x,y,size,size); }
function arrow(x,y,fill) {
  dot(x,y,20,fill);
  layer(1, () => {
    c.translate(x,y);
    line('M0 9V-9 M-8 -1L0 -9 8 -1','#151619',2.7);
  });
}
function intro(t) {
  const exit = ease(t, 2.32, 2.91);
  layer(1 - exit, () => {
    zoom(640, 360, 1 + t * .012 + .09 * exit);
    for (const side of [-1,1]) {
      layer(1, () => {
        c.translate(640,360);
        c.scale(side,1);
        for (let i = -2; i <= 2; i++) {
          const color = [violet,mint,amber,mint,violet][i+2];
          const path = 'M695 '+i*128+' H532 C408 '+i*128+' 446 0 277 0';
          line(path,color+'40',1.6);
          const u = (t * .45 + .28 * Math.abs(i) + 1.17) % 1;
          layer(Math.sin(u*Math.PI), () => {
            c.setLineDash([45,900]);
            c.lineDashOffset = -u*495;
            line(path,color,3);
          });
        }
      });
    }
    mark(586,82,108);
    print('SuperA',640,250,74,white,700,'center');
    print('One composer.',640,353,72,white,700,'center');
    print('Every thread.',640,432,72,amber,700,'center');
    box(352,541,576,72,24,'#26282e','#ffffff35');
    const phrase = 'Why is checkout slow?';
    const length = Math.floor(ease(t,.26,1.67)*phrase.length);
    const w = print(phrase.slice(0,length),382,577,25);
    box(384+w,562,2,30,1,amber);
    arrow(889,577,length ? amber : gray);
  });
}
const tasks = [
  { title:'Checkout latency', agent:'Codex', folder:'Backend', color:mint },
  { title:'Dark mode', agent:'Claude Code', folder:'Interface', color:violet }
];
function row(i, active, t) {
  const { title, folder, color } = tasks[i];
  const y = 204 + 112 * i;
  print(folder,86,y,21,white,600);
  layer(1, () => {
    c.translate(44,y-10);
    line('M0 18V1Q0 0 2 0H10L14 4H25Q27 4 27 7V9M0 20L4 9H29L25 20Z',color,2);
  });
  if (active) box(26,y+28,268,52,12,'#34353d');
  dot(55,y+54,active ? 5 + Math.sin(t * 6) : 4,active ? color : '#757983');
  print(title,76,y+54,21, active ? white : gray,500);
}
function bubble(message,y) {
  c.font = '500 24px "Helvetica Neue", Arial, sans-serif';
  const w = c.measureText(message).width + 40;
  box(1125-w,y-27,w,54,23,'#244878');
  print(message,1105,y,24,white,500,'right');
}
function composer(t, active) {
  box(371,474,754,117,26,'#2b2d34','#ffffff29');
  const next = t < 7.1 ? 'Fix the dark mode toggle.' : 'Cache those shipping rates.';
  const amount = t < 7.1 ? ease(t,5.18,6.48) * (1-ease(t,6.52,6.56))
    : ease(t,9.22,10.48) * (1-ease(t,10.54,10.58));
  const w = print(amount ? next.slice(0,Math.ceil(amount*next.length)) : 'Ask a follow-up or start a task',398,510,23,amount ? white : '#9fa3af');
  if (amount) box(400+w,496,2,26,1,amber);
  line('M399 556l11 -6 11 6 -11 6z M399 562l11 6 11 -6 M399 568l11 6 11 -6',amber,2);
  print('Auto route',435,562,19,'#d5d7df');
  print(tasks[active].agent,1041,562,19,gray,500,'right');
  arrow(1090,556,amount ? amber : '#797d89');
}
function transfer(t,start,i) {
  const f = ease(t,start,start+.65), g = out(t,start+.63,start+1.28);
  if (t < start || g >= 1) return;
  const {color,title} = tasks[i], y = 258+112*i;
  const x = lerp(lerp(591,160,f),748,g);
  const v = lerp(lerp(510,y,f)-84*Math.sin(Math.PI*f),297,g);
  const phrase = i ? 'Fix the dark mode toggle.' : 'Cache those shipping rates.';
  layer((1-g)*ease(t,start,start+.08), () => {
    const width = 338-77*f + g*490, height = 58 + g*286;
    glow(x,v,200,color+'36');
    box(x-width/2,v-height/2,width,height,17,'#272a32',color);
    print(f < .77 ? phrase : title,x,v,22-4*f,color,600,'center');
  });
}

// Chapter four. The tab click hands the same conversation to its terminal.
function cursor(t) {
  const u = ease(t,15.54,16.34);
  const click = ramp(t,16.35,16.86);
  layer(ease(t,15.48,15.72) * (1-ease(t,16.59,17.06)), () => {
    c.translate(lerp(954,507,u),lerp(462,84,u)-90*Math.sin(u*Math.PI));
    layer(1-click, () => {
      const r = 9+34*click;
      box(-r,-r,2*r,2*r,r,amber+'35',amber);
    });
    const shape = new Path2D('M0 0L0 30L8 23L15 37L21 34L14 20H25Z');
    c.fillStyle = white;
    c.fill(shape);
    c.lineWidth = 1.7;
    c.strokeStyle = '#141519';
    c.stroke(shape);
  });
}
function terminalView(t) {
  box(342,126,820,447,13,'#121418','#ffffff16');
  const mono = (s,x,y,fill=white) => print(s,x,y,21,fill,500,'left',true);
  mono('>_  OpenAI Codex',373,164,white);
  mono('~/shop',1043,164,gray);
  line('M372 192H1130','#ffffff20',1);
  mono('› Cache those shipping rates.',373,230,gray);
  mono('• Cached rates until the address changes.',373,270);
  const prompt = 'Run the shipping tests.';
  const sent = ease(t,18.82,19.04);
  const inputY = lerp(477,322,sent);
  box(362,inputY-26,777,52,8,'#24272d');
  const chars = prompt.slice(0,Math.ceil(ease(t,17.16,18.57)*prompt.length));
  const width = mono('› '+chars,376,inputY);
  if (t < 18.89 && (chars || Math.floor(t*3)%2)) box(377+width,inputY-13,11,26,1,mint);
  layer(ease(t,19.14,19.35), () => {
    mono(t < 19.9 ? '• Running' : '• Ran',373,378, t < 19.9 ? amber : gray);
    mono('npm test -- shipping',t < 19.9 ? 507 : 450,378);
  });
  ['unchanged address','new address'].forEach((s,i) => {
    layer(ease(t,19.88+i*.34,20.1+i*.34), () => {
      mono('PASS',403,419+i*35,mint);
      mono('cart / '+s,481,419+i*35);
    });
  });
  layer(ease(t,20.83,21.1), () => {
    mono('• Both shipping tests passed.',373,497);
    mono('›',373,540,gray);
    box(398,527,11,25,1,mint);
  });
}
function interlude(t) {
  const opacity = ease(t,13.52,13.93)*(1-ease(t,15.24,15.71));
  layer(opacity, () => {
    c.drawImage(backdrop,0,0,1280,720);
    const enter = out(t,13.52,14.29);
    print('NATIVE SESSION',640,226,22,amber,500,'center',true);
    c.translate(-70,0);
    print('Chat',523-70*(1-enter),337,86,white,700,'right');
    print('Terminal',736+70*(1-enter),337,86,mint,700);
    layer(enter, () => {
      line('M573 324H679L661 306 M679 324L661 342 M679 353H573L591 371 M573 353L591 335',amber,5);
    });
    c.translate(70,0);
    subtitle('对话和终端，共用同一个会话',640,456,33,white);
  });
}
function subtitle(text,x,y,size,color) {
  c.fillStyle = color;
  c.font = '500 '+size+'px "Hiragino Sans GB","Noto Sans CJK SC",sans-serif';
  c.textBaseline = 'middle';
  c.textAlign = 'center';
  c.fillText(text,x,y);
}

// The folder names describe organization. Routing still picks the underlying task.
function grouping(t) {
  const alpha = ease(t,8.77,9.2)*(1-ease(t,11.8,12.42));
  layer(alpha, () => {
    c.drawImage(backdrop,0,0,1280,720);
    const enter = out(t,8.77,9.54);
    c.translate(0,28*(1-enter));
    print('AUTO-GROUPING',102,220,20,amber,500,'left',true);
    print('Two topics.',100,306,65,white,700);
    print('Sorted.',100,380,65,amber,700);
    subtitle('自动分类，任务各归其位',239,466,28,white);
    layer(1, () => {
      c.translate(704,115);
      c.scale(1.52,1.52);
      box(0,0,310,319,23,'#22242b','#ffffff38');
      print('Categories',34,43,22,white,600);
      line('M28 72H282','#ffffff23',1);
      tasks.forEach(({color},i) => {
        const lift = out(t,9+i*.56,9.7+i*.56);
        layer(lift, () => {
          c.translate(45*(1-lift),-97);
          row(i,false,t);
          dot(55,258+112*i,5,color);
        });
      });
    });
  });
}
function overview(t) {
  const slide = out(t,25.17,25.94);
  const aside = ease(t,26.53,27.21);
  const done = ease(t,29.55,30.05);
  layer(slide * (1-ease(t,31.77,32.37)), () => {
    c.drawImage(backdrop,0,0,1280,720);
    print('Overview keeps both tasks in sight.',640,33,35,white,700,'center');
    subtitle('汇总模式，主栏看结论，右栏跟进每一步',640,75,21,amber);
    c.translate(44,112+54*(1-slide));
    box(0,0,1192,640,22,'#191a1f','#ffffff45');
    c.clip();
    box(0,0,240,650,0,'#222329');
    mark(20,22,45);
    print('SuperA',76,45,30,white,700);
    print('Overview',30,113,23,white,600);
    line('M175 110l7 7 7 -7',gray);
    layer(1, () => {
      c.scale(.77,.81);
      row(0,false,t);
      row(1,true,t);
    });
    const split = lerp(1192,744,aside);
    const x = (split-744)*.5;
    c.translate(x,0);
    print('Smart chat',275,46,24,white,600);
    line('M273 88H706','#ffffff26',1);
    print('Checkout latency',275,140,20,mint,600);
    print('Shipping rates are cached.',275,182,23);
    print('Both tests passed.',275,216,23);
    line('M273 265H706','#ffffff26',1);
    print('Dark mode',275,318,20,violet,600);
    print('Check the contrast, too.',275,360,23);
    layer(1-done, () => {
      dot(282,420,5+1.7*Math.sin(9*t),amber);
      print('Checking contrast…',301,420,21,gray);
    });
    layer(done, () => print('Both themes pass.',275,420,23,mint,500));
    box(268,491,448,98,20,'#2a2c33','#ffffff22');
    print('Ask a follow-up',290,525,22,gray);
    arrow(681,553,gray);
    c.translate(-x,0);
    layer(aside, () => {
      c.translate(split,0);
      box(0,0,448,640,0,'#202126');
      line('M0 0V640','#ffffff26',1);
      print('Chat',29,43,21,white,600);
      print('Terminal',108,43,21,gray);
      box(28,73,47,3,1,violet);
      print('Dark mode',29,134,24,white,600);
      print('Claude Code',415,134,19,violet,500,'right');
      box(89,190,331,62,21,'#244878');
      print('Check the contrast, too.',255,221,22,white,500,'center');
      layer(ease(t,27.39,27.84), () => print(done > .5 ? 'Contrast checks complete.' : 'Checking both themes…',29,300,22));
      ['Dark','Light'].forEach((label,i) => {
        layer(ease(t,27.95+i*.63,28.43+i*.63), () => {
          const y = 344+i*57;
          box(29,y,390,45,12,i ? '#f1efe8' : '#14151a','#ffffff25');
          print(label,49,y+22,19,i ? '#202126' : white);
          print('PASS',396,y+22,19,i ? '#12674d' : mint,500,'right',true);
        });
      });
      box(26,506,396,72,24,'#2c2d34','#ffffff28');
      print('Reply to this task',48,542,20,gray);
      arrow(386,542,gray);
    });
  });
}
function stage(t) {
  const active = +(t > 7.17 && t < 11.2), terminal = t >= 16.43;
  const {title,agent,color} = tasks[active];
  const step = t < 7.17 ? 0 : t < 11.2 ? 1 : t < 16.43 ? 2 : 3;
  const change = [2.52,7.17,11.2,16.43][step];
  const enter = out(t, change, change + .58);
  const lift = out(t,2.45,3.15);
  const captions = [
    ['One composer for every task.', '在同一个输入框里，先问 Codex 为什么结账慢'],
    ['Auto-route each request.', '换个话题，自动路由到 Claude Code'],
    ['Follow the conversation.', '跟随模式下，再说运费就回到原来的 Codex 会话'],
    ['Continue in Terminal.', '直接在原生终端追问，接着跑测试'],
  ];
  layer(lift, () => {
    layer(enter, () => {
      print(captions[step][0],640,33+16*(1-enter),35,white,700,'center');
      subtitle(captions[step][1],640,75+16*(1-enter),21,amber);
    });
    c.translate(46,111+94*(1-lift));
    zoom(594,0,.935+.05*lift);
    zoom(852,300,1+.052*ease(t,16.5,17.64));
    box(0,0,1188,660,25,'#18191e','#ffffff4d');
    c.clip();
    box(0,0,316,665,0,'#212227');
    ['#fb655c','#f5bf4e','#57c452'].forEach((col,i) => dot(32+i*22,32,7,col));
    mark(32,67,46);
    print('SuperA',88,91,32,white,700);
    print('Follow',267,94,18,gray,500,'right');
    line('M274 91l6 6 6 -6',gray);
    print('TASKS',44,156,16,gray,600);
    row(0,!active,t);
    layer(ease(t,6.35,6.87), () => row(1,active,t));
    line('M316 0V660 M316 106H1188','#ffffff1c',1.3);
    print(title,370,39,25,white,600);
    print(agent,1121,39,20,color,500,'right');
    print('Chat',370,83,19,terminal ? gray : white,600);
    print('Terminal',452,83,19,terminal ? white : gray,600);
    const select = ease(t,16.36,16.63);
    box(370+82*select,103,44+34*select,3,1.5,color);
    layer(enter, () => {
      c.translate(0,22*(1-enter));
      if (terminal) {
        terminalView(t);
        return;
      }
      bubble(active ? 'Fix the dark mode toggle.' : 'Why is checkout slow?',168);
      const p = out(t,active ? 7.81 : 3.64,active ? 8.5 : 4.35);
      layer(p, () => {
        c.translate(0,12*(1-p));
        print(active ? 'Theme preferences now survive a refresh.' :
          'Checkout fetches shipping rates on every edit.',372,243,25);
        if (step < 2) {
          box(372,284,752,100,16,'#202227','#ffffff19');
          print(active ? 'theme.ts' : 'checkout.ts',396,311,18,gray,500,'left',true);
          print(active ? '+ saveTheme(preference)' : '  await fetchRates(cart.address)',396,352,23,color,500,'left',true);
        } else {
          bubble('Cache those shipping rates.',322);
          layer(out(t,11.95,12.66), () => {
            print('Rates are cached until the address changes.',372,390,25);
            print('shipping.ts    +12   −2',372,431,20,mint,500,'left',true);
          });
        }
      });
    });
    if (!terminal) composer(t,active);
    transfer(t,6.53,1);
    transfer(t,10.56,0);
    cursor(t);
  });
  interlude(t);
}

function outro(t) {
  const finish = out(t,22.02,22.68);
  layer(finish*(1-ease(t,23.56,24)), () => {
    zoom(640,360,.92+.08*finish);
    mark(579,168,122);
    print('SuperA',640,370,98,white,700,'center');
    print('github.com/younfor/supera',640,475,30,amber,500,'center',true);
  });
}
function frame(t) {
  c.save();
  c.drawImage(backdrop,0,0);
  c.scale(W/1280,H/720);
  if (t < 3) intro(t);
  // Pause the base animation for two explanatory inserts. Keep the final
  // title independent so the terminal stays hidden behind the overview.
  const base = t - Math.min(3.6,Math.max(0,t-8.83)) - Math.min(6.4,Math.max(0,t-25.25));
  if (t >= 2.45 && t < 25.67) layer(1-ease(t,25.18,25.67), () => stage(base));
  if (t > 8.77 && t < 12.42) grouping(t);
  if (t > 25.17 && t < 32.37) overview(t);
  if (t > 32.02) outro(base);
  if (t > 33.56) layer(ease(t,33.56,34), () => intro(t-duration));
  c.restore();
}

// Short original plucks with a soft attack, aligned with the transitions.
function score(file) {
  const rate = 48000;
  const pcm = Buffer.alloc(rate * duration * 2);
  const notes = [[0,220],[.14,329.63],[.29,440],[2.53,293.66],[2.69,440],
    [3.69,554.37],[6.53,440],[6.67,587.33],[7.17,659.26],[7.87,493.88],
    [10.56,659.26],[10.7,493.88],[11.2,440],[12,554.37],[13.96,329.63],
    [14.07,329.63],[16.36,440],[16.54,554.37],[18.84,329.63],[19.93,440],[20.26,554.37],
    [20.88,659.25],[22.05,220],[22.18,329.63],[22.31,440],[22.44,554.37]];
  for (const note of notes) {
    if (note[0] >= 22) note[0] += 10;
    else if (note[0] >= 9) note[0] += 3.6;
  }
  notes.push([9.12,329.63],[9.75,493.88],[12.03,440],[25.31,293.66],
    [26.68,440],[28.06,554.37],[28.71,659.26],[29.81,440]);
  for (const [time,f] of notes) {
    const offset = Math.round(time * rate);
    for (let n = 0; n < rate * 1.45; n++) {
      const x = n / rate, p = x * 2 * Math.PI * f;
      const gain = 4600 * Math.min(1,x*72) * Math.exp(-4.5*x);
      const pos = 2*(offset+n);
      pcm.writeInt16LE(Math.round(pcm.readInt16LE(pos) + gain * (Math.sin(p)+.19*Math.sin(p*2.003))),pos);
    }
  }
  writeFileSync(file,pcm);
}
async function main() {
  bird = await loadImage(join(__dirname,'../../public/supera-mark.png'));
  c.save();
  c.scale(W/1280,H/720);
  background();
  c.restore();
  backdrop = createCanvas(W,H);
  backdrop.getContext('2d').drawImage(canvas,0,0);
  if (process.argv[2] === '--frame') {
    frame(Number(process.argv[3]));
    writeFileSync(process.argv[4], canvas.toBuffer('image/png'));
    return;
  }
  const temp = mkdtempSync(join(tmpdir(),'supera-film-'));
  const sound = join(temp,'tour.pcm');
  try {
    score(sound);
    const encoder = spawn(process.env.FFMPEG || 'ffmpeg', [
      '-v','error','-y','-f','rawvideo','-pix_fmt','rgba','-s',W+'x'+H,'-r',String(FPS),'-i','pipe:0',
      '-f','s16le','-ar','48000','-ac','1','-i',sound,'-c:v','libx264','-preset','medium',
      '-crf','17','-pix_fmt','yuv420p','-c:a','aac','-b:a','96k','-movflags','+faststart',
      join(__dirname,'supera.mp4')
    ], {stdio:['pipe','inherit','inherit']});
    const closed = once(encoder,'close');
    for (let i=0; i<duration*FPS; i++) {
      frame(i/FPS);
      if (!encoder.stdin.write(Buffer.from(canvas.data()))) await once(encoder.stdin,'drain');
    }
    encoder.stdin.end();
    if ((await closed)[0]) throw new Error('Video encoding failed');
  } finally { rmSync(temp,{recursive:true,force:true}); }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
