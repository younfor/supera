# SuperA · Flight lines

[**Play the film**](https://younfor.github.io/supera/film/) · [1440p60 master](supera.mp4) · [Silent loop](preview.webp) · [41 individual demos](../demos/)

A 40-second product film drawn frame by frame in JavaScript. One checkout project moves across Codex, Claude Code and Antigravity native chat interfaces, shared terminals, approvals, handoff and mobile pairing. All prompts, results, file changes and timings are scripted examples. No personal sessions, credentials, screenshots or audio samples are used.

## Rebuild

Use Node.js 22+, FFmpeg with libx264 and AAC, and libwebp’s `img2webp`. The reference render uses Helvetica Neue, Menlo and Hiragino Sans GB on macOS. When substituting fonts on another system, check the frame layout before rendering.

From the repository root, install the drawing dependency in a separate directory. SuperA itself does not load any film code.

```sh
tools=$(mktemp -d)
npm install --prefix "$tools" @napi-rs/canvas@0.1.80
export NODE_PATH="$tools/node_modules"
node docs/tour/render.cjs --frame 6.8 "$tools/route.png"
node docs/tour/score.cjs "$tools/music.wav"
bash docs/tour/build.sh
```

The build writes the H.264 master with a fast-start header, a JPEG poster and a short looping WebP. It also writes an untracked 1080p60 MP4 for the GitHub player. The smaller encode uses two passes and a brand frame for its poster. Set `FFMPEG` to an absolute path to select a different encoder, or `USE_MASTER=1` to rebuild derivatives from the existing master.

## 修改分镜

在 [scenes.cjs](scenes.cjs) 改时间、镜头和中英文标题。在 [workspace.cjs](workspace.cjs) 改对话、会话切换和输入框。画面以 1920 × 1080 为坐标系，原片逐帧绘制为 2560 × 1440，每秒 60 帧。[art.cjs](art.cjs) 直接读取[矢量鸟标](../../scripts/supera.svg)，绘制金色曲面、光影和转场。[score.cjs](score.cjs) 合成 48 kHz 双声道配乐，120 BPM，每两秒一小节。

| 秒 | 画面 | 主要函数 |
| --- | --- | --- |
| 0–4 | 鸟标与开场 | `brand`、`silk` |
| 4–10 | Codex 原生聊天界面（思维链、工具分组、变更摘要与独立草稿） | `nativeChats`、`codexView` |
| 10–14 | 切换到 Claude Code 原生暖色主题与思维过程卡片 | `nativeChats`、`claudeView` |
| 14–20 | 切换到 Antigravity 原生界面（步骤计划进度环、雪花动效、切终端） | `nativeChats`、`antigravityView` |
| 20–26 | 切到同一会话的原生终端，确认一次测试命令 | `consoleScreen`、`approval` |
| 26–30 | 跨 Agent 预览上下文并无损接续到 Claude Code | `handoffCard` |
| 30–36 | 局域网扫码连接，手机接着看进度和回复 | `devices`、`phone` |
| 36–40 | 片尾与项目地址 | `brand` |

## 发布

1. 从仓库根目录运行 `cd docs/demos && npm run gallery`。生成的 `build/pages/` 包含画册和 `film/` 播放页。只将静态输出发布到 `gh-pages` 分支根目录。
2. 把 `supera-inline.mp4` 作为 GitHub 附件上传到本项目。把返回的附件地址单独放在两个 README 的视频段落内。在仓库首页检查播放、声音和全屏。
3. 检查 [Pages 播放器](https://younfor.github.io/supera/film/) 和下载文件。重新上传附件后，两份 README 都需要更新。
