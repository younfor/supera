// The entire film lives in a 1920 × 1080 vector space. Render at any 16:9 size.
const { createCanvas, Path2D } = require('@napi-rs/canvas');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const W = 1920, H = 1080, gold = '#ffbf19', ink = '#1b1c20';
const mix = (a,b,u) => a + (b-a)*u;
const clamp = a => Math.min(1,Math.max(0,a));
const ramp = (t,a,b) => clamp((t-a)/(b-a));
const smooth = (t,a,b) => { const u = ramp(t,a,b); return u*u*(3-2*u); };
const out = (t,a,b) => 1 - (1-ramp(t,a,b))**4;
const glide = (t,a,b) => { const u = ramp(t,a,b); return u*u*u*(10+u*(6*u-15)); };
const wing = readFileSync(join(__dirname,'../../scripts/supera.svg'),'utf8')
  .split('<g id="small-trails">')[0].match(/ d="[^"]+"/g).map(s=>new Path2D(s.slice(4,-1)));
const paths = new Map();
function studio(width) {
  const k = width/W, canvas = createCanvas(width,H*k);
  let c = canvas.getContext('2d');
  c.scale(k,k);
  function group(fn, alpha=1) {
    if (alpha<=0) return;
    c.save(); c.globalAlpha *= Math.min(alpha,1); fn(); c.restore();
  }
  function move(x,y,scale=1,r=0) { c.translate(x,y); c.rotate(r); c.scale(scale,scale); }
  function shot(cx,cy,scale,skew=0) { move(960,540,scale,skew); c.translate(-cx,-cy); }
  function round(x,y,w,h,r) { c.beginPath(); c.roundRect(x,y,w,h,r); }
  function fill(col) { c.fillStyle=col; c.fill(); }
  function box(x,y,w,h,col,r=0) {
    c.fillStyle=col;
    if (r) { round(x,y,w,h,r); c.fill(); } else c.fillRect(x,y,w,h);
  }
  function stroke(col,l=1) { c.strokeStyle=col; c.lineWidth=l; c.stroke(); }
  function edge(x,y,w,h,r,col,l=1) { round(x,y,w,h,r); stroke(col,l); }
  function dot(x,y,r,col) { c.beginPath(); c.arc(x,y,r,0,Math.PI*2); fill(col); }
  function line(x,y,x2,y2,col,l=1) { c.beginPath();c.moveTo(x,y);c.lineTo(x2,y2);stroke(col,l); }
  function path(d,col,l=0) {
    if(!paths.has(d)) paths.set(d,new Path2D(d));
    if(l) { c.strokeStyle=col; c.lineWidth=l; c.stroke(paths.get(d)); }
    else { c.fillStyle=col; c.fill(paths.get(d)); }
  }
  function clip(x,y,w,h,r=0) { round(x,y,w,h,r);c.clip(); }
  function gradient(g,colors) {
    colors.forEach((v,i)=> Array.isArray(v) ? g.addColorStop(...v) : g.addColorStop(i/(colors.length-1),v));
    return g;
  }
  const grad = (x,y,u,v,...colors)=>gradient(c.createLinearGradient(x,y,u,v),colors);
  function light(x,y,w,h,color,end='#ffffff00') {
    group(()=>{ c.translate(x,y); c.scale(w,h);
      box(-1,-1,2,2,gradient(c.createRadialGradient(0,0,0,0,0,1),[color,end])); });
  }
  function font(s,w=400,f='Helvetica Neue') { c.font=w+' '+s+'px "'+f+'", "Hiragino Sans GB", sans-serif'; }
  function measure(str,s,w=400,f) { font(s,w,f); return c.measureText(str).width; }
  function label(str,x,y,s,col=ink,w=400,align='left',f) {
    font(s,w,f); c.textAlign=align; c.textBaseline='alphabetic'; c.fillStyle=col; c.fillText(str,x,y);
  }
  function spaced(str,x,y,s,spacing,col) {
    font(s,600); c.textAlign='left'; c.fillStyle=col;
    for (const ch of str) { c.fillText(ch,x,y); x+=c.measureText(ch).width+spacing; }
  }
  function shadow(x,y,w,h,r,strength=1) {
    // Concentric penumbras avoid doing a large blur on each moving window.
    for (let i=1;i<=30;i++) {
      const d=i*2.4;
      box(x-d,y-d*.32+6,w+2*d,h+1.8*d,'rgba(34,23,7,'+(.032*strength*(1-i/31)**2)+')',r+d);
    }
  }
  function bird(x,y,w,t=1,sweep=0) {
    group(()=>{
      move(x-w/2,y-w*.39,w/1041); c.translate(-109,-171);
      wing.forEach((p,i)=>{
        const a=out(t,.06*i,.63+.12*i);
        group(()=>{
          c.translate((1-a)*(i?-520:-180),(1-a)*(i?90:-260));
          c.fillStyle=i ? grad(130,620,786,765,'#ffd554','#ffb200','#c77000') :
            grad(160,165,860,773,'#fff1af','#ffcc31','#ffba00','#ffae00','#de7f00');
          c.fill(p);
          if(w<150)return;
          c.clip(p);
          if(i===0) path('M109 171L909 510L772 789L109 171Z','#ffd04966');
          const b=1520*sweep-280;
          box(-20,-10,1400,1300,grad(b,500,b+410,340,'#fff4c000','#fff6c799','#fff4c000'));
          c.strokeStyle='#fff8ce99';c.lineWidth=6;c.stroke(p);
        },a);
      });
    });
  }
  const mattes = new Map();
  function backdrop(dark) {
    if(!mattes.has(dark)) {
      const original = c;
      const bg = createCanvas(width,H*k); c=bg.getContext('2d'); c.scale(k,k);
      if(dark) {
        box(0,0,W,H,grad(0,0,W,H,'#0e0f12','#09090c','#151414'));
        light(1480,30,1200,1030,'#68441877','#1a110000');
        light(270,1020,1070,850,'#5633204f','#26110000');
      } else {
        box(0,0,W,H,grad(0,H,1550,-180,'#ddcfb5','#fffaf0','#ede9df','#f8f4eb'));
        light(120,30,1000,900,'#fffefa');
        light(1830,840,1040,1020,'#ffca55ad','#ffc53600');
        for(let i=0;i<46;i++) {
          c.beginPath();c.moveTo(1060+i*35,-100);
          c.bezierCurveTo(1740+i*22,270,1960-i*23,930,1080-i*31,1300);
          stroke('#fffdf666',1.4);
        }
      }
      mattes.set(dark,bg); c=original;
    }
    c.drawImage(mattes.get(dark),0,0,W,H);
  }
  // Ruled surfaces in perspective. Individual filaments converge toward the beak.
  function silk(t,alpha=1) {
    group(()=>{
      for(const side of [-1,1]) {
        const phase=side*.8+.54*t;
        const lift=90*Math.cos(phase), travel=100*Math.sin(phase);
        const metal=grad(0,0,1920,0,'#97520b00','#b7772288','#ffe597cc','#ad651a6b','#ffcc4899','#d5811400');
        for(let j=0;j<64;j++) {
          const u=j/63;
          const pinch=side*(260+lift+175*u);
          c.beginPath();
          c.moveTo(-130,540+side*(750-u*725)-travel);
          c.bezierCurveTo(330,540+side*(u*600-70)+lift,740,540+pinch,980,540+pinch*.88);
          c.bezierCurveTo(1370,540+pinch*.68,1520,540-side*(640*u-480)+travel,2090,540+side*(550-410*u));
          stroke(metal, j===0?2.2:1.05);
        }
      }
    },alpha);
  }
  function wipe(t,at,draw) {
    const p=glide(t,at-.39,at+.39);
    if(p===1) return draw();
    if(!p)return;
    group(()=>{
      c.translate(-630+p*3540,0); c.transform(1,0,-.44,1,0,0);
      box(-1000,-20,1000,1140,grad(-550,0,0,0,'#ed9000','#ffc119','#ffdf75'));
      box(-50,-20,35,1140,'#ffb200');
    });
    group(()=>{
      const x=-1110+p*3540;
      c.beginPath();c.moveTo(x,0);c.lineTo(x-475,1080);c.lineTo(-1700,1080);c.lineTo(-1700,0);c.clip();
      draw();
    });
  }
  return { c,canvas,group,move,shot,box,fill,stroke,edge,dot,line,path,clip,grad,light,measure,label,spaced,shadow,bird,backdrop,silk,wipe };
}
module.exports={ studio, mix, clamp, ramp, smooth, glide, out, gold, ink };
