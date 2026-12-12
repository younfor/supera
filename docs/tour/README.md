# SuperA · Product tour

[1080p MP4 with audio](supera.mp4) · [Looping WebP](preview.webp) · [Animation source](render.cjs) · [中文首页](../../README.zh-CN.md)

The 34-second tour is an illustration drawn in code with sample tasks. The terminal output, timings and conversation are scripted. No live chats or credentials are recorded.

## Rebuild

Use Node.js 22+, FFmpeg with libx264 and AAC, and libwebp's `img2webp`. The renderer uses Helvetica Neue, Menlo and Hiragino Sans GB on macOS. Install fonts covering Simplified Chinese if building elsewhere. The tools are separate from the app’s runtime dependencies.

From the repository root on macOS or Linux run

```sh
tools=$(mktemp -d)
npm install --prefix "$tools" @napi-rs/canvas@0.1.80
export NODE_PATH="$tools/node_modules"
bash docs/tour/build.sh
```

The script replaces `docs/tour/supera.mp4` and `docs/tour/preview.webp`. Set `FFMPEG` to an absolute executable path if needed. Check a single frame at 21 seconds before rendering the whole film.

```sh
node docs/tour/render.cjs --frame 21 /tmp/supera-frame.png
```

## 修改分镜

在 [render.cjs](render.cjs) 里改文字和动效，运行 [build.sh](build.sh) 重新输出。新图标可替换脚本读取的 [supera-mark.png](../../public/supera-mark.png)。字幕随画面绘制，配乐由 `score()` 合成。

| 时间 | 画面 | 修改位置 |
| --- | --- | --- |
| 0–3 秒 | 品牌和输入框 | `intro` |
| 3–9 秒 | 提交问题，切换话题 | `tasks`、`stage`、`composer`、`transfer` |
| 9–12 秒 | 自动分类 | `grouping` |
| 12–17 秒 | 跟随模式，接回运费任务 | `stage`、`transfer` |
| 17–25 秒 | 切换到原生终端，运行测试 | `interlude`、`cursor`、`terminalView` |
| 25–32 秒 | 汇总模式下查看子任务 | `overview` |
| 32–34 秒 | 项目地址 | `outro` |

`frame()` 将全片时间映射到基础分镜。调整插入镜头时，请一起检查字幕、音符和片尾循环。README 的下载图标和两种模式的对照图在 [docs/brand](../brand/) 中，可直接编辑 SVG。
