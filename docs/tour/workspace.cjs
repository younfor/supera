// Real SuperA UI frame loader and macOS/iOS device mockups for the 40s product film.
const { join } = require('node:path');
const { loadImage } = require('@napi-rs/canvas');
const { mix, ramp, smooth, out, glide, ink, gold } = require('./art.cjs');

const white = '#fffefa', gray = '#b4b5bd', mint = '#74e7b6', black = '#101115';
const glyphs = {
  code: 'M7 6L1 12L7 18M17 6L23 12L17 18M15 2L9 22',
  shield: 'M12 1L22 5V11Q22 18 12 23Q2 18 2 11V5ZM8 12L11 15L16 9',
  term: 'M2 5L9 12L2 19M13 19H23',
  layers: 'M1 7L12 1L23 7L12 13ZM1 12L12 18L23 12M1 17L12 23L23 17',
  done: 'M2 12L9 19L22 5',
  next: 'M9 5L16 12L9 19',
};

async function loadRealAssets() {
  const dir = join(__dirname, 'captures');
  const [codex, claude, agyDark, agyLight, mobile] = await Promise.all([
    loadImage(join(dir, 'codex-chat.png')),
    loadImage(join(dir, 'claude-chat.png')),
    loadImage(join(dir, 'antigravity-dark.png')),
    loadImage(join(dir, 'antigravity-light.png')),
    loadImage(join(dir, 'mobile-chat.png')),
  ]);
  return { codex, claude, agyDark, agyLight, mobile };
}

function workspace(a, assets) {
  const { c, group, move, box, dot, path, edge, line, clip, grad, shadow, label } = a;

  function icon(name, x, y, s = 24, col = ink) {
    group(() => {
      move(x - s / 2, y - s / 2, s / 24);
      c.lineJoin = 'round';
      c.lineCap = 'round';
      path(glyphs[name], col, 1.9);
    });
  }

  function harnessMark(kind, x, y, s = 22) {
    group(() => {
      move(x, y);
      if (kind === 'codex') {
        dot(0, 0, s * 0.52, '#111827');
        c.strokeStyle = '#ffffff';
        c.lineWidth = Math.max(1.5, s * 0.09);
        for (let i = 0; i < 6; i++) {
          const ang = (i * Math.PI) / 3;
          c.beginPath();
          c.arc(Math.cos(ang) * s * 0.14, Math.sin(ang) * s * 0.14, s * 0.17, ang - 0.8, ang + 1.5);
          c.stroke();
        }
      } else if (kind === 'claude') {
        dot(0, 0, s * 0.52, '#d97757');
        c.strokeStyle = '#fffaf5';
        c.lineWidth = Math.max(1.6, s * 0.1);
        for (let i = 0; i < 8; i++) {
          const ang = (i * Math.PI) / 4;
          c.beginPath();
          c.moveTo(Math.cos(ang) * s * 0.08, Math.sin(ang) * s * 0.08);
          c.lineTo(Math.cos(ang) * s * 0.33, Math.sin(ang) * s * 0.33);
          c.stroke();
        }
      } else {
        dot(0, 0, s * 0.52, '#1d4ed8');
        c.strokeStyle = '#93c5fd';
        c.lineWidth = Math.max(1.8, s * 0.11);
        c.beginPath();
        c.moveTo(-s * 0.24, s * 0.22);
        c.quadraticCurveTo(0, -s * 0.44, s * 0.24, s * 0.22);
        c.stroke();
        dot(0, -s * 0.1, s * 0.09, '#ffffff');
      }
    });
  }

  function pointer(x, y, t, click) {
    group(() => {
      move(x, y, 1 - 0.14 * Math.exp(-(((t - click) * 15) ** 2)));
      const p = ramp(t, click, click + 0.49);
      if (p > 0 && p < 1) group(() => { dot(2, 2, 12 + 56 * p, '#ffb40070'); }, 1 - p);
      const d = 'M0 0L34 26L19 29L10 44Z';
      path(d, '#ffffff', 6);
      path(d, ink);
    });
  }

  function shell(w = 1540, h = 768, dark = true) {
    shadow(0, 0, w, h, 32, dark ? 0.55 : 0.85);
    box(0, 0, w, h, dark ? '#16171a' : '#fffefa', 28);
    clip(0, 0, w, h, 28);
    edge(0, 0, w, h, 28, dark ? '#4b4e57' : '#ffffff', 2.5);
  }

  // Render an authentic Retina screenshot inside a sleek macOS window bezel with traffic lights.
  function macScreen(img, w = 1480, h = 878, dark = true, barBg = null) {
    const titleH = 38;
    shadow(0, 0, w, h + titleH, 26, dark ? 0.65 : 0.85);
    box(0, 0, w, h + titleH, barBg || (dark ? '#181a1f' : '#eef1f5'), 24);
    clip(0, 0, w, h + titleH, 24);
    // macOS window titlebar
    box(0, 0, w, titleH, barBg || (dark ? '#181a1f' : '#f1f5f9'));
    ['#ff5f57', '#febc2e', '#28c840'].forEach((col, i) => dot(26 + i * 22, titleH / 2, 6.5, col));
    line(0, titleH, w, titleH, dark ? 'rgba(255,255,255,0.08)' : 'rgba(15,23,42,0.08)', 1.5);
    // Crisp high-DPI screenshot of real SuperA UI
    c.imageSmoothingEnabled = true;
    c.imageSmoothingQuality = 'high';
    c.drawImage(img, 0, titleH, w, h);
    // Outer bezel highlight
    edge(0, 0, w, h + titleH, 24, dark ? 'rgba(255,255,255,0.16)' : 'rgba(15,23,42,0.12)', 2);
  }

  function phoneScreen(img) {
    const W = 404, H = 816;
    shadow(0, 0, W, H, 66, 0.9);
    box(0, 0, W, H, grad(0, 5, W, H, '#8e8d85', '#2e2e30', '#a4a198', '#232228'), 66);
    box(5, 5, W - 10, H - 10, black, 62);
    box(15, 15, W - 30, H - 30, '#070709', 54);
    clip(15, 15, W - 30, H - 30, 54);
    c.imageSmoothingEnabled = true;
    c.imageSmoothingQuality = 'high';
    // Leave top safe-area for Dynamic Island
    box(15, 15, W - 30, 44, '#070709');
    c.drawImage(img, 15, 54, W - 30, H - 74);
    // Dynamic Island & home indicator
    box(138, 26, 128, 30, '#000000', 15);
    box(140, H - 24, 124, 5, 'rgba(255,255,255,0.55)', 3);
  }

  function tabs(x, y, terminal = false, dark = true) {
    const hi = dark ? gold : ink, lo = dark ? '#97979f' : '#787771';
    label('Chat', x, y, 25, terminal ? lo : hi, 600);
    label('Terminal', x + 102, y, 25, terminal ? hi : lo, 600);
    box(x + (terminal ? 102 : 0), y + 17, terminal ? 100 : 56, 4, dark ? gold : '#b67714', 2);
  }

  function status(x, y, txt, ok, t, accent = '#bf7816') {
    if (ok) icon('done', x + 12, y - 9, 22, mint);
    else for (let i = 0; i < 3; i++) {
      const r = 4.5 + 5.5 * (0.5 + 0.5 * Math.sin(t * 8 + i * 1.7));
      box(x + i * 10, y - 8 - r, 6, 2 * r, accent, 3);
    }
    label(txt, x + 40, y, 23, ok ? mint : gray, 500);
  }

  return {
    icon,
    harnessMark,
    pointer,
    shell,
    macScreen,
    phoneScreen,
    tabs,
    status,
    assets,
  };
}

module.exports = { workspace, loadRealAssets };
