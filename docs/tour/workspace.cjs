// Scripted, synthetic examples. UI coordinates are relative to the Mac window.
const {mix, ramp, smooth, out, glide, ink, gold} = require('./art.cjs');
const muted='#787771', rule='#e4e2da', active='#eef2f7', green='#168661', paper='#fffefa';
const mono='Menlo';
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
  term:'M2 5L9 12L2 19M13 19H23',next:'M9 5L16 12L9 19',
  spark:'M12 2L14.5 9.5L22 12L14.5 14.5L12 22L9.5 14.5L2 12L9.5 9.5Z',
  sun:'M12 7A5 5 0 1 0 12 17A5 5 0 1 0 12 7M12 1V4M12 20V23M4.2 4.2L6.3 6.3M17.7 17.7L19.8 19.8M1 12H4M20 12H23M4.2 19.8L6.3 17.7M17.7 6.3L19.8 4.2'
};

// Harness visual identities matching SuperA's native chat themes.
const HARNESS = {
  codex: {
    name: 'Codex',
    title: 'Shipping rates',
    badge: '#10a37f',
    bg: '#ffffff',
    sidebar: '#f7f7f8',
    rule: '#e5e7eb',
    ink: '#111827',
    muted: '#6b7280',
    bubbleBg: '#f3f4f6',
    bubbleInk: '#111827',
    cardBg: '#f9fafb',
    cardBorder: '#e5e7eb',
    pillBg: '#ecfdf5',
    pillInk: '#047857',
    accent: '#10a37f',
    dark: false
  },
  claude: {
    name: 'Claude Code',
    title: 'Dark mode polish',
    badge: '#d97757',
    bg: '#faf9f5',
    sidebar: '#f3f1ea',
    rule: '#e5e1d8',
    ink: '#2d2a26',
    muted: '#7a756b',
    bubbleBg: '#efece3',
    bubbleInk: '#2d2a26',
    cardBg: '#f4f1e8',
    cardBorder: '#e3ded2',
    pillBg: '#fdf2ec',
    pillInk: '#b95838',
    accent: '#d97757',
    dark: false
  },
  antigravity: {
    name: 'Antigravity',
    title: 'Checkout refactor',
    badge: '#4c8dff',
    bg: '#f8fafc',
    sidebar: '#f1f5f9',
    rule: '#dde5f0',
    ink: '#0f172a',
    muted: '#64748b',
    bubbleBg: '#e8f0fe',
    bubbleInk: '#1e3a8a',
    cardBg: '#ffffff',
    cardBorder: '#dbe4f0',
    pillBg: '#eff6ff',
    pillInk: '#1d4ed8',
    accent: '#3b82f6',
    dark: false
  }
};

function workspace(a) {
  const {c,group,move,box,dot,path,edge,line,clip,grad,shadow,label,measure,bird}=a;

  function icon(name,x,y,s=24,col=ink) {
    group(()=>{ move(x-s/2,y-s/2,s/24); c.lineJoin='round'; c.lineCap='round';path(glyphs[name],col,1.9); });
  }

  function harnessMark(kind, x, y, s=22) {
    group(()=>{
      move(x, y);
      if (kind === 'codex') {
        dot(0, 0, s*0.52, '#111827');
        c.strokeStyle = '#ffffff';
        c.lineWidth = Math.max(1.5, s*0.09);
        for (let i = 0; i < 6; i++) {
          const ang = (i * Math.PI) / 3;
          c.beginPath();
          c.arc(Math.cos(ang)*s*0.14, Math.sin(ang)*s*0.14, s*0.17, ang - 0.8, ang + 1.5);
          c.stroke();
        }
      } else if (kind === 'claude') {
        dot(0, 0, s*0.52, '#d97757');
        c.strokeStyle = '#fffaf5';
        c.lineWidth = Math.max(1.6, s*0.1);
        for (let i = 0; i < 8; i++) {
          const ang = (i * Math.PI) / 4;
          c.beginPath();
          c.moveTo(Math.cos(ang)*s*0.08, Math.sin(ang)*s*0.08);
          c.lineTo(Math.cos(ang)*s*0.33, Math.sin(ang)*s*0.33);
          c.stroke();
        }
      } else {
        dot(0, 0, s*0.52, '#1d4ed8');
        c.strokeStyle = '#93c5fd';
        c.lineWidth = Math.max(1.8, s*0.11);
        c.beginPath();
        c.moveTo(-s*0.24, s*0.22);
        c.quadraticCurveTo(0, -s*0.44, s*0.24, s*0.22);
        c.stroke();
        dot(0, -s*0.1, s*0.09, '#ffffff');
      }
    });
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

  function shell(w=1540,h=768,dark=false,bgColor=null) {
    shadow(0,0,w,h,35,dark?.42:.92);
    box(0,0,w,h,bgColor||(dark?'#16171a':paper),34);
    clip(0,0,w,h,34);
    edge(0,0,w,h,34,dark?'#55555b':'#ffffff',3);
  }

  function sidebar(activeKey='codex', t=0) {
    const h = HARNESS[activeKey] || HARNESS.codex;
    box(0,0,360,768,h.sidebar);
    line(360,0,360,768,h.rule,2); macbar();
    bird(51,102,48); label('SuperA',89,115,38,h.ink,700);
    // New session pill button
    box(24,148,312,52,h.bg,14); edge(24,148,312,52,14,h.rule,1.5);
    icon('plus',52,174,20,h.ink); label('New session',76,182,22,h.ink,600);
    label('⌘N',312,181,19,h.muted,500,'right',mono);

    // Filter row: Sessions + Search + Re-categorize
    label('Sessions',30,248,22,h.ink,600); icon('down',134,240,16,h.muted);
    icon('search',278,240,19,h.muted); icon('spark',318,240,19,h.muted);

    // Sidebar row: highlight active session cleanly
    const rows = [
      ['codex', 'Checkout', 'Shipping rates', '2m'],
      ['claude', 'Design', 'Dark mode polish', '5m'],
      ['antigravity', 'Core', 'Checkout refactor', 'now']
    ];
    rows.forEach(([key, groupName, title, ago], i) => {
      const y = 304 + i * 118;
      const on = key === activeKey;
      icon('folder',44,y-8,20,h.muted); label(groupName,68,y,20,h.muted,600);
      if (on) {
        box(18, y+14, 324, 64, key==='claude'?'#ece7db':key==='antigravity'?'#e2ecfc':'#eceef2', 14);
        box(18, y+26, 4, 40, HARNESS[key].accent, 2);
      }
      harnessMark(key, 48, y+46, 24);
      label(title, 74, y+54, 24, h.ink, on?600:500);
      label(ago, 326, y+52, 18, h.muted, 500, 'right');
    });

    // Bottom quota & workspace strip
    line(24,660,336,660,h.rule,2);
    harnessMark(activeKey, 44, 692, 20);
    const quotaText = activeKey==='codex' ? 'Codex 5h · 84%' : activeKey==='claude' ? 'Claude 5h · 91%' : 'Antigravity · Active';
    label(quotaText, 64, 699, 19, h.ink, 500);
    icon('split',44,734,20,h.muted); label('~/studio/checkout',68,741,19,h.muted,500,'left',mono);
    icon('gear',320,734,20,h.muted);
  }

  function tabs(x,y,terminal=false,dark=false,accent='#b67714') {
    const hi=dark?gold:ink, lo=dark?'#97979f':muted;
    label('Chat',x,y,25,terminal?lo:hi,600);
    label('Terminal',x+102,y,25,terminal?hi:lo,600);
    box(x+(terminal?102:0),y+17,terminal?100:56,4,dark?gold:accent,2);
  }

  function bubble(text,x,y,size=28,right=true,bg='#f0ece3',fg=ink) {
    const bw=measure(text,size,500)+48;
    box(right?x-bw:x,y,bw,62,bg,24);
    label(text,right?x-24:x+24,y+41,size,fg,500,right?'right':'left');
  }

  function status(x,y,txt,ok,t,accent='#bf7816') {
    if(ok) icon('done',x+12,y-9,22,green);
    else for(let i=0;i<3;i++) {
      const r=4.5+5.5*(.5+.5*Math.sin(t*8+i*1.7));
      box(x+i*10,y-8-r,6,2*r,accent,3);
    }
    label(txt,x+40,y,23,ok?green:muted,500);
  }

  function composer(x,y,w,text,key,t,blink=false) {
    const h = HARNESS[key] || HARNESS.codex;
    group(()=>{
      move(x,y);
      // Subtle frost rim for Antigravity composer
      if (key === 'antigravity') {
        box(-3,-3,w+6,154,grad(0,0,w,0,'#dbeafe','#eff6ff','#e0f2fe'),31);
      }
      box(0,0,w,148,'#ffffff',28); edge(0,0,w,148,28,h.cardBorder,2);
      const placeholder = key==='codex' ? 'Ask Codex anything…' : key==='claude' ? 'Reply to Claude…' : 'Ask Antigravity anything…';
      label(text||placeholder,28,54,28,text?h.ink:'#94a3b8');
      if(blink) box(32+measure(text,28),26,3,34,h.accent);
      // Bottom toolbar: attachment, harness pill, context ring, send button
      icon('photo',42,108,24,h.muted);
      const pillW = measure(h.name, 20, 600) + 58;
      box(78,86,pillW,42,h.pillBg,21);
      harnessMark(key,102,107,20);
      label(h.name,122,115,20,h.pillInk,600);
      // Mini context ring on right
      c.beginPath(); c.arc(w-108,107,13,0,Math.PI*2); c.strokeStyle=h.rule; c.lineWidth=3.5; c.stroke();
      c.beginPath(); c.arc(w-108,107,13,-Math.PI/2,-Math.PI/2+Math.PI*1.35); c.strokeStyle=h.accent; c.lineWidth=3.5; c.stroke();
      dot(w-46,107,24,text?h.ink:'#e5e7eb');
      icon('send',w-46,107,21,text?'#ffffff':h.muted);
    });
  }

  function topHeader(key, terminal=false) {
    const h = HARNESS[key];
    harnessMark(key, 404, 52, 28);
    label(h.title, 430, 61, 31, h.ink, 700);
    const pillW = measure(h.name, 20, 600) + 40;
    const pillX = 430 + measure(h.title, 31, 700) + 22;
    box(pillX, 34, pillW, 36, h.pillBg, 18);
    label(h.name, pillX + pillW/2, 59, 20, h.pillInk, 600, 'center');
    tabs(1240, 60, terminal, false, h.accent);
    line(360, 92, 1540, 92, h.rule, 2);
  }

  // Native Codex thread: clean monochrome surface, grouped tool calls + diff pill
  function codexView(t) {
    const h = HARNESS.codex;
    shell(1540,768,false,h.bg);
    sidebar('codex', t);
    topHeader('codex', false);

    bubble('Cache shipping rates for 5 minutes and add a regression test.', 1490, 122, 25, true, h.bubbleBg, h.bubbleInk);

    // Thinking + tool summary group
    const p1 = out(t, 5.2, 6.0);
    group(()=>{
      box(402, 206, 1088, 122, h.cardBg, 18); edge(402, 206, 1088, 122, 18, h.cardBorder, 1.5);
      label('Thought for 4s  ·  3 tool calls', 428, 242, 21, h.muted, 600);
      icon('code', 438, 286, 20, h.accent);
      label('Edited src/checkout/rates.ts', 460, 294, 22, h.ink, 500, 'left', mono);
      box(900, 268, 70, 32, '#ecfdf5', 8); label('+12', 935, 291, 20, '#047857', 600, 'center', mono);
      box(978, 268, 56, 32, '#fef2f2', 8); label('−2', 1006, 291, 20, '#dc2626', 600, 'center', mono);
      label('npm test -- shipping  ✓ 18 passed', 1466, 293, 20, '#047857', 500, 'right', mono);
    }, p1);

    const p2 = out(t, 6.1, 6.9);
    group(()=>{
      label('Added an in-memory TTL cache keyed by cart.address.id.', 406, 386, 29, h.ink, 600);
      label('Rates stay cached for 5 minutes and invalidate automatically on address change.', 406, 430, 25, h.muted, 400);
      // Native subtle action bar
      label('Codex · 14:32 · Copy · Retry', 406, 476, 19, h.muted, 500);
    }, p2);

    const draft = 'Check cache hit metrics';
    const typed = ramp(t, 7.2, 8.6);
    composer(402, 578, 1088, draft.slice(0, Math.ceil(typed*draft.length)), 'codex', t, typed>0 && typed<1);
  }

  // Native Claude thread: warm ivory paper, terracotta mark, thinking accordion, clean serif-feel spacing
  function claudeView(t) {
    const h = HARNESS.claude;
    shell(1540,768,false,h.bg);
    sidebar('claude', t);
    topHeader('claude', false);

    bubble('Audit dark mode contrast across modals and badges.', 1490, 122, 25, true, h.bubbleBg, h.bubbleInk);

    // Warm thinking & tool accordion
    box(402, 206, 1088, 114, h.cardBg, 18); edge(402, 206, 1088, 114, 18, h.cardBorder, 1.5);
    harnessMark('claude', 436, 240, 22);
    label('Thinking process  ·  Read 4 stylesheets', 462, 248, 22, h.pillInk, 600);
    label('Checked WCAG AA contrast on .modal-card, .badge-muted and code chips.', 428, 292, 22, h.muted, 400);

    const p = out(t, 10.6, 11.4);
    group(()=>{
      label('Raised muted label contrast from 3.4:1 to 5.8:1 across dark surfaces.', 406, 384, 29, h.ink, 600);
      label('Each harness keeps its own native theme, draft and scroll position as you switch.', 406, 428, 25, h.muted, 400);
      status(406, 482, 'Completed · 4 files updated', true, t, h.accent);
    }, p);

    composer(402, 578, 1088, '', 'claude', t, false);
  }

  // Native Antigravity thread: cool slate, frost/snow composer rim, native step-plan progress ring + grouped tools
  function antigravityView(t, complete=false) {
    const h = HARNESS.antigravity;
    shell(1540,768,false,h.bg);
    sidebar('antigravity', t);
    topHeader('antigravity', false);

    bubble('Split checkout pricing into a pure service and verify tests.', 1490, 122, 25, true, h.bubbleBg, h.bubbleInk);

    // Antigravity step-plan progress chip + expandable card
    box(402, 204, 1088, 178, h.cardBg, 18); edge(402, 204, 1088, 178, 18, h.cardBorder, 1.5);
    // Progress ring
    c.beginPath(); c.arc(438, 242, 13, 0, Math.PI*2); c.strokeStyle='#dbeafe'; c.lineWidth=3.5; c.stroke();
    c.beginPath(); c.arc(438, 242, 13, -Math.PI/2, -Math.PI/2+Math.PI*2); c.strokeStyle='#2563eb'; c.lineWidth=3.5; c.stroke();
    label('4/4 steps', 464, 250, 22, '#1d4ed8', 700);
    label('Plan completed  ·  6 grouped tools', 588, 250, 21, h.muted, 500);
    const steps = [
      'Extract pure rate calculator from checkout controller',
      'Wire 5-minute TTL cache & invalidation hook',
      'Run full checkout test suite (18/18 passing)'
    ];
    steps.forEach((st, idx) => {
      const y = 294 + idx * 36;
      icon('done', 438, y-8, 18, '#16a34a');
      label(st, 464, y, 21, h.ink, 500);
    });

    label('Refactored pricing into src/checkout/pricing.ts with zero regressions.', 406, 440, 28, h.ink, 600);
    if (complete) status(406, 492, 'All 18 tests passed · Ready to switch to Terminal', true, t, h.accent);
    else status(406, 492, 'Verifying edge cases in checkout.test.ts', false, t, h.accent);

    // Falling snow dots near Antigravity composer
    for (let i = 0; i < 12; i++) {
      const sx = 430 + i * 92 + Math.sin(t*1.6 + i) * 14;
      const sy = 532 + ((t * 24 + i * 19) % 44);
      dot(sx, sy, 2.5 + (i % 2), '#93c5fd');
    }

    const replyText = 'Run the tests.';
    const typed = complete ? 0 : ramp(t, 16.4, 17.6);
    composer(402, 578, 1088, typed>0 ? replyText.slice(0, Math.ceil(typed*replyText.length)) : '', 'antigravity', t, typed>0 && typed<1);

    if (!complete) {
      const pClick = glide(t, 18.2, 19.3);
      group(()=>pointer(mix(1240, 1390, pClick), mix(640, 56, pClick), t, 19.55), smooth(t, 18.0, 18.4));
    }
  }

  return { icon, harnessMark, pointer, shell, sidebar, codexView, claudeView, antigravityView, status, tabs, macbar, bubble };
}
module.exports=workspace;
