const { mix, ramp, smooth, out, glide, ink, gold } = require('./art.cjs');
const { workspace } = require('./workspace.cjs');
const white = '#fffefa', gray = '#b4b5bd', mint = '#74e7b6', black = '#101115';

function scenes(a, assets) {
  const { c, group, shot, move, box, edge, dot, line, clip, light, label, bird, backdrop, silk, wipe } = a;
  const { icon, harnessMark, pointer, shell, macScreen, phoneScreen, tabs, status } = workspace(a, assets);

  function brand(t, end) {
    backdrop(true);
    const u = t - (end ? 36 : 0), z = out(u, 0, 1.11);
    const open = end ? 1 : glide(u, 0.72, 1.62);
    group(() => {
      shot(960, 540, 1.17 - 0.17 * z + 0.012 * u);
      silk(u, 0.58);
      light(718, 484, 680, 480, '#c3841519', '#ab6f0000');
    });
    group(() => {
      const s = 0.984 + 0.044 * glide(u, 0, 3.8);
      shot(960, 540, s);
      bird(mix(960, 656, open), mix(536, 477, open), mix(442, 245, open), end ? 1 : u * 1.44, smooth(u, 0.66, 2.34));
      group(() => {
        clip(810, 306, 700, 290);
        label('SuperA', mix(545, 825, open), 540, 176, white, 700);
      }, open);
      const title = out(u, end ? 0.14 : 1.29, end ? 0.98 : 2.04);
      group(() => {
        label(
          end ? 'github.com/younfor/supera' : 'Native chat for every coding agent.',
          960, 689 + 35 * (1 - title), end ? 44 : 46, '#f9e6bd', 500, 'center', end ? 'Menlo' : undefined
        );
      }, title);
      if (end) group(() => label('macOS  ·  Windows / WSL2  ·  Linux  ·  Web  ·  Android  ·  iOS (PWA)', 960, 765, 28, gray, 500, 'center'), smooth(u, 0.81, 1.52));
    }, end ? smooth(u, -0.35, 0.48) : 1);
  }

  function deck(t, at, title, caption, dark = false, end = 100) {
    const p = out(t, at, at + 0.62);
    group(() => {
      move(0, 26 * (1 - p));
      label(title, 960, 86, 66, dark ? white : ink, 700, 'center');
      label(caption, 960, 138, 30, dark ? '#ffd47a' : '#80520e', 500, 'center');
    }, p * (1 - smooth(t, end - 0.3, end)));
  }

  // Real SuperA UI showcase: Codex -> Claude Code -> Antigravity (dark + light toggle)
  function nativeChats(t) {
    backdrop(false);
    const rise = out(t, 3.72, 4.72);
    const toClaude = glide(t, 8.8, 9.6);
    const toAgy = glide(t, 13.4, 14.2);
    const toLight = glide(t, 16.8, 17.4);
    const zoom = glide(t, 18.2, 19.6);

    deck(t, 4.1, 'Codex native chat.', '真实还原 Codex 对话流、分组工具、Diff 与独立草稿', false, 9.0);
    deck(t, 9.0, 'Claude Code native chat.', '切换会话即刻进入 Claude 暖色原生主题与思考过程', false, 13.6);
    deck(t, 13.6, 'Antigravity · Dark & Light.', '原生步骤计划进度环、冰霜雪花动效与一键明暗切换', false, 19.5);

    const winW = 1360, winH = 808;
    group(() => {
      const drift = mix(0.96, 1.0, (t - 4.1) / 15.2);
      move(960, 616, drift + 0.28 * zoom);
      c.translate(-winW / 2 - 210 * zoom, -(winH + 38) / 2 + 120 * zoom);

      if (toClaude < 1) {
        group(() => macScreen(assets.codex, winW, winH, true, '#0e0f12'));
        // Subtle pointer clicking Claude row in sidebar at ~8.4s
        if (t > 7.6 && t < 9.1) {
          const p = glide(t, 7.7, 8.5);
          group(() => pointer(mix(560, 175, p), mix(520, 560, p), t, 8.65), smooth(t, 7.6, 7.9));
        }
      }
      if (toClaude > 0 && toAgy < 1) {
        group(() => {
          if (toClaude < 1) clip(winW * (1 - toClaude), -20, winW + 40, winH + 80);
          macScreen(assets.claude, winW, winH, true, '#1f1f1f');
          if (t > 12.2 && t < 13.7) {
            const p = glide(t, 12.3, 13.1);
            group(() => pointer(mix(640, 175, p), mix(490, 480, p), t, 13.25), smooth(t, 12.2, 12.5));
          }
        });
      }
      if (toAgy > 0) {
        group(() => {
          if (toAgy < 1) clip(winW * (1 - toAgy), -20, winW + 40, winH + 80);
          if (toLight < 1) {
            macScreen(assets.agyDark, winW, winH, true, '#0b1e2f');
          }
          if (toLight > 0) {
            group(() => {
              if (toLight < 1) clip(winW * (1 - toLight), -20, winW + 40, winH + 80);
              macScreen(assets.agyLight, winW, winH, false, '#daecf7');
            });
          }
          // Pointer moving to Terminal tab before zooming into Terminal scene
          if (t > 17.8 && t < 19.6) {
            const p = glide(t, 17.9, 19.1);
            group(() => pointer(mix(920, 1225, p), mix(540, 74, p), t, 19.45), smooth(t, 17.8, 18.1));
          }
        });
      }
    }, rise);
  }

  function night(t) {
    backdrop(true);
    group(() => { shot(960, 540, 1.35, 0.21); silk(t * 0.29, 0.39); });
  }

  function consoleScreen(t) {
    shell(1500, 714, true);
    const print = (msg, x, y, col = white, w = 400) => label(msg, x, y, 32, col, w, 'left', 'Menlo');
    harnessMark('codex', 70, 52, 26);
    label('Shipping rates cache', 96, 62, 34, white, 600);
    icon('code', 474, 51, 28, gold); label('Codex', 506, 60, 28, gray, 500);
    tabs(1153, 59, true, true); line(0, 84, 1500, 84, '#34353b', 2);
    edge(56, 128, 953, 172, 15, '#6b6d75', 2);
    print('>_ OpenAI Codex', 88, 184, white, 600);
    print('directory:', 88, 252, gray); print('~/studio/checkout', 316, 252);
    box(55, 349, 1390, 79, '#292b32', 10);
    print('›', 82, 401, gold, 600); print('Run the tests.', 128, 401);
    const r = out(t, 20.83, 21.20);
    group(() => {
      dot(77, 485, 7, gold);
      print('Running', 104, 496, '#ffe2a1', 600);
      const cmd = 'npm test -- shipping';
      const n = Math.round(cmd.length * ramp(t, 21, 21.86));
      print(cmd.slice(0, n), 280, 496, white);
      if (n < cmd.length) box(282 + n * 19.23, 466, 17, 34, white);
    }, r);
    group(() => {
      print('└', 100, 551, gray);
      print('Waiting for approval', 148, 551, '#efbf68');
    }, smooth(t, 21.95, 22.24));
    box(55, 597, 1390, 76, '#23242a', 10);
    print('›', 79, 646, '#b5b7be', 600); print('Ask Codex to do anything', 127, 646, '#838690');
  }

  function approval(t) {
    shell(1090, 469, true);
    icon('shield', 73, 75, 45, gold);
    label('Approval required', 123, 90, 44, white, 600);
    label('Codex    /    Shipping rates cache', 55, 154, 29, gray);
    box(54, 193, 982, 100, '#24252b', 19);
    icon('term', 97, 243, 30, mint);
    label('npm test -- shipping', 147, 254, 34, white, 400, 'left', 'Menlo');
    const p = out(t, 24.65, 24.91);
    edge(559, 338, 179, 78, 19, '#505056', 2);
    label('Deny', 649, 388, 32, white, 500, 'center');
    box(757, 338, 279, 78, p > 0.1 ? mint : gold, 19);
    label(p > 0.1 ? 'Allowed' : 'Allow once', 896, 388, 32, black, 600, 'center');
    const pos = glide(t, 23.67, 24.61);
    group(() => pointer(mix(1091, 948, pos), mix(504, 385, pos), t, 24.65), smooth(t, 23.67, 24.13));
  }

  function handoffCard(t) {
    const progress = out(t, 26.0, 26.91);
    const slide = glide(t, 28.08, 28.98);
    move(220, 288 + (1 - progress) * 460, 1 + slide * 0.05);
    group(() => {
      move(-236 * slide, 66 * slide, 1 - 0.084 * slide, -0.036 * slide);
      shell(1480, 554, true);
      icon('layers', 79, 75, 38, gold); label('Handoff to another agent', 127, 89, 44, white, 600);
      label('Keep original session intact', 1420, 85, 28, gray, 500, 'right');
      line(0, 138, 1480, 138, '#414147', 2);
      label('Selected context from Codex · Shipping rates cache', 62, 211, 29, gray, 500);
      ['Added 5-minute TTL cache in src/checkout/rates.ts', 'Verified 18/18 shipping tests passing'].forEach((item, i) => {
        const p = out(t, 26.35 + i * 0.19, 26.94 + i * 0.19);
        group(() => {
          const y = 292 + i * 82 + 25 * (1 - p);
          icon('done', 86, y - 10, 28, mint); label(item, 130, y, 31, white, 500);
        }, p);
      });
      box(55, 431, 520, 78, '#2e3036', 17);
      harnessMark('claude', 98, 470, 26);
      label('Continue in Claude Code', 130, 481, 30, white, 500); icon('next', 532, 470, 23, gold);
      group(() => pointer(480 - 148 * glide(t, 27.32, 28), 530 - 51 * glide(t, 27.32, 28), t, 28.03), smooth(t, 27.22, 27.66) * (1 - slide));
    });
    group(() => {
      move(594 + 500 * (1 - slide), 60 + 80 * (1 - slide), 1, 0.028);
      shell(915, 480, true);
      harnessMark('claude', 78, 68, 30);
      label('Claude Code', 112, 80, 40, white, 600);
      label('~/studio/checkout', 859, 75, 26, gray, 400, 'right', 'Menlo');
      line(0, 128, 915, 128, '#414147', 2);
      label('Context received · Original Codex thread preserved', 54, 200, 27, mint, 500);
      box(48, 238, 818, 88, '#23242a', 16);
      label('Review edge cases for multi-currency carts', 80, 292, 29, white, 500);
      status(54, 386, 'Analyzing currency rounding rules', false, t, gold);
    }, slide);
  }

  function terminal(t) {
    night(t);
    deck(t, 19.96, 'The same native terminal.', '对话与原生终端，共用同一个会话', true, 22.85);
    deck(t, 22.87, 'You decide what runs.', '在对话里一键确认敏感操作', true, 25.86);
    deck(t, 25.88, 'Handoff without losing context.', '跨 Agent 预览上下文，无损接续任务', true, 29.94);
    if (t < 23.5) group(() => {
      const u = glide(t, 20, 22.8);
      shot(960 - 102 * u, 540 + 6 * u, 1 + 0.103 * u);
      move(210, 247); consoleScreen(t);
    }, 1 - smooth(t, 22.48, 23.37) * 0.91);
    if (t > 22.45 && t < 26.52) group(() => {
      const y = out(t, 22.45, 23.32);
      const p = glide(t, 25.59, 26.49);
      shot(960, 540 + 793 * p, 1 + 0.116 * y);
      move(415, 373 + 630 * (1 - y));
      approval(t);
    }, smooth(t, 22.45, 22.98) * (1 - smooth(t, 25.62, 26.4)));
    if (t > 26) group(() => handoffCard(t), smooth(t, 26, 26.48));
  }

  function devices(t) {
    backdrop(false);
    const p = glide(t, 30.28, 31.54), f = glide(t, 33.8, 34.96), v = glide(t, 34.88, 35.99);
    const u = out(t, 29.8, 30.78);
    group(() => {
      move(0, (1 - u) * 30);
      label('Continue on your phone.', 960, 88, 68, ink, 700, 'center');
      label('局域网扫码配对，手机接着看步骤进度与原生终端', 960, 144, 32, '#80520e', 500, 'center');
    }, u * (1 - f));
    group(() => {
      shot(960, 540, 1 - 0.53 * v, -0.052 * v);
      if (f > 0) group(() => {
        move(263 - 191 * f, 257 - 84 * f, 0.79, -0.084 * f); consoleScreen(21.08);
      }, f);
      group(() => {
        const x = 220 - 140 * p + 140 * f + 12 * Math.sin((t - 30) * 0.8);
        move(x, 226 + 4 * p - 90 * f, 0.86 + 0.04 * f, -0.012 * p);
        macScreen(assets.agyDark, 1340, 796, true, '#0b1e2f');
      });
      group(() => {
        move(1900 - 570 * p + 29 * f, 232 - 34 * p - 74 * f, 0.94 + 0.028 * p, 0.045 - 0.058 * p + 0.052 * f);
        phoneScreen(assets.mobile);
      }, p);
    }, 1 - smooth(t, 35.1, 35.86));
  }

  function frame(t) {
    c.lineCap = 'round'; c.lineJoin = 'round';
    if (t < 4.39) brand(t, false);
    if (t < 19.57) wipe(t, 4, () => nativeChats(t));
    else if (t < 20.23) {
      nativeChats(t);
      group(() => {
        c.beginPath(); c.arc(1118, 389, 1620 * glide(t, 19.57, 20.23), 0, Math.PI * 2); c.clip();
        terminal(t);
      });
    } else if (t < 30.39) terminal(t);
    if (t >= 29.61 && t < 36.10) wipe(t, 30, () => devices(t));
    if (t > 35.2) wipe(t, 35.68, () => brand(t, true));
  }
  return frame;
}
module.exports = scenes;
