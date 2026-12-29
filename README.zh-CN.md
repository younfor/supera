<div align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/brand/banner-dark.svg">
    <img src="docs/brand/banner-light.svg" alt="SuperA" width="452">
  </picture>
  <p><strong>把各家编程助手的原生聊天界面与原生终端装进同一个工作台。</strong><br>
  在一个窗口里并行驱动 Codex、Claude Code、Antigravity、Pi、TRAE CLI 与 Shell。</p>
  <p>
    <a href="https://github.com/younfor/supera/releases/download/v0.2.0-preview.75/SuperA-arm64.dmg"><img alt="Mac · Apple Silicon" src="docs/brand/mac.svg" width="156"></a>
    <a href="https://github.com/younfor/supera/releases/download/v0.2.0-preview.75/SuperA-x86_64.dmg"><img alt="Mac · Intel" src="docs/brand/intel.svg" width="106"></a>
    <a href="https://github.com/younfor/supera/releases/download/v0.2.0-preview.75/SuperA-windows-amd64.zip"><img alt="Windows · WSL2" src="docs/brand/win.svg" width="146"></a>
    <a href="https://github.com/younfor/supera/releases/download/v0.2.0-preview.75/SuperA-linux-amd64.tar.gz"><img alt="Linux" src="docs/brand/linux.svg" width="80"></a>
    <a href="#npm"><img alt="Web · npm" src="docs/brand/web.svg" width="105"></a>
    <a href="https://github.com/younfor/supera/releases/download/android-v0.2.4/SuperA.apk"><img alt="Android" src="docs/brand/apk.svg" width="91"></a>
    <a href="devices/README.md#iphone--ipad"><img alt="iOS · PWA" src="docs/brand/ios.svg" width="101"></a>
  </p>
  <sub><a href="README.md">English</a> · 简体中文 &nbsp; · &nbsp; <a href="#40-秒看懂-supera">看视频</a> &nbsp; · &nbsp; <a href="#install">安装说明与 ARM64</a> &nbsp; · &nbsp; <a href="https://github.com/younfor/supera/releases/tag/v0.2.0-preview.75">预览版 75 · 全部下载</a> &nbsp; · &nbsp; <a href="https://younfor.github.io/supera/"><b>在线演示画册</b></a> &nbsp; · &nbsp; <a href="#features">功能</a></sub>
</div>

<a id="npm"></a>

**Mac** 下载上方 DMG，拖入「应用程序」。**网页版** 在项目目录运行下方命令，需要 Node.js 22+ 和 [hc](https://herdr.dev/core/)。

```sh
npm install -g github:younfor/supera
supera
```

## 40 秒看懂 SuperA

<a href="https://younfor.github.io/supera/film/"><img src="docs/tour/preview.webp" alt="SuperA 40 秒产品短片预览" width="100%"></a>

[**高清原片 · 1440p60（带配乐）**](https://younfor.github.io/supera/film/) · [下载 1440p60 MP4](docs/tour/supera.mp4) · [动画与配乐源码](docs/tour/)

<sub>画面使用示例对话，终端输出和耗时均为演示。</sub>

<a id="features"></a>

## 各家编程助手，原生聊天界面一窗集成

每条会话保持独立上下文，并还原对应工具的原生聊天体验。在 **Codex**、**Claude Code**、**Antigravity** 之间切换时，界面风格、草稿与额度状态自动跟随，并可随时一键切到同一会话的原生终端。

<img src="docs/screenshots/native-chats.png" alt="SuperA 真实截图：Codex、Claude Code 与 Antigravity 原生聊天界面" width="100%">

| 原生聊天界面 | 共享原生终端 |
| --- | --- |
| 按助手还原原生交互细节：Codex 的分组工具调用与变更摘要、Claude 的暖色思维链折叠卡，以及 Antigravity 的步骤计划进度环、折叠卡片与冰霜雪花输入动效。 | 随时一键切到同一条会话的底层原生终端（Codex App Server、Claude Code 钩子、Antigravity CLI、Pi、TRAE CLI 或 Shell），对话记录与终端状态实时同步。 |

- **主题、图标与独立草稿**：切换会话自动跟随对应助手的明暗主题；侧边栏标识各 Agent 图标，状态栏优先显示当前会话所属助手的剩余额度与上下文进度环，每条会话的输入框草稿彼此隔离。
- **直接发送，所见即所得**：消息直接送达当前打开的会话，发送后即时衔接运行态反馈，不再隐式改路由。
- **会话管理与按需分类**：支持搜索、按项目目录或自定义分组浏览，也可随时点击右上角按钮预览并应用重新分类建议。
- **跨工具接续（Handoff）**：切换助手前先预览要带走的上下文，原会话完整保留，新会话无缝接着做。
- **原生命令确认与跨会话引用**：敏感命令支持在对话内卡片确认；也可把同一目录另一会话中的近期问答引用过来。[扩展说明](docs/extensions.md)
- **[RSI 训练](docs/personal-model.md)**：默认隐藏，在设置中开启「显示 RSI 训练入口」后可按日期查看本机活动、工具分布和清洗后样本，按题集对比模型，并接入本机控制器执行训练与断点评测。
- **远端与手机接力**：浏览器支持通过 [SSH 别名](docs/ssh.md#使用步骤) 连接远端工作区，也支持在 Android / iOS PWA 上[局域网扫码配对](devices/README.md)。
- **[常用功能](docs/guide.zh-CN.md#常用功能)**开箱即用：图片拖放预览、代码块工具和选文引用默认可用，无需逐项开启。

<a id="install"></a>

## 在 Mac 上用语音直发

选中一个 Agent 会话，保持输入框为空。按住发送键旁的麦克风或 ⌃⇧D，看到「正在听」后说话，松手将本机中文听写的原文直接交给该会话。首次授权麦克风和语音识别后，请重新按住。按 Esc、切换会话或离开窗口可取消待发送的听写。已有草稿、附件和引用不会被覆盖。投递沿用普通输入的授权与草稿规则。

SkyDive 保留原有对话入口。将回答展示为独立 Lightfield 卡片时，会传递来源会话身份，便于在卡片上连续追问。语音直发无需先启动 SkyDive。

## 下载与安装

| 平台 | 安装方式 |
| --- | --- |
| **macOS 14+** | [Apple 芯片](https://github.com/younfor/supera/releases/download/v0.2.0-preview.75/SuperA-arm64.dmg) · [Intel](https://github.com/younfor/supera/releases/download/v0.2.0-preview.75/SuperA-x86_64.dmg)。内含 Node.js 和 hc，先登录编程助手 CLI。[Mac 指南](docs/mac.md) |
| **网页版** | 在 macOS 或 Linux 上[用 npm 安装](#npm)，打开 <http://127.0.0.1:4317>。[固定版本和升级](docs/guide.zh-CN.md#启动) |
| **Windows** | [x64](https://github.com/younfor/supera/releases/download/v0.2.0-preview.75/SuperA-windows-amd64.zip) · [ARM64](https://github.com/younfor/supera/releases/download/v0.2.0-preview.75/SuperA-windows-arm64.zip)。在 WSL2 内安装 Node.js 22+、hc 和助手，解压后打开 `SuperA.exe`。 |
| **Linux** | [x64](https://github.com/younfor/supera/releases/download/v0.2.0-preview.75/SuperA-linux-amd64.tar.gz) · [ARM64](https://github.com/younfor/supera/releases/download/v0.2.0-preview.75/SuperA-linux-arm64.tar.gz)。准备 Node.js 22+、hc 和助手，解压后运行 `./SuperA.sh`。[启动器指南](desktop/README.md#中文版) |
| **Android 8+** | [下载 APK](https://github.com/younfor/supera/releases/download/android-v0.2.4/SuperA.apk) · [配对与更新](android/README.md)。首次改用正式签名版需卸载手机上的旧调试版。可选从 GitHub 检查更新。 |
| **iPhone 和 iPad** | [Safari 扫码后添加到主屏幕（PWA）](devices/README.md#iphone--ipad)，无需 TestFlight。[iOS 安装包](https://github.com/younfor/supera/releases/download/v0.2.0-preview.75/SuperA-iOS-simulator.zip)仅适用于 [Xcode 模拟器](ios/README.md)。 |

**第一次打开**，在「设置 → 外观与偏好 → 界面语言」可切换中文和 English。按 **⌘N** 选择项目目录并新建对话。

**预览版**请核对 [SHA256SUMS](https://github.com/younfor/supera/releases/download/v0.2.0-preview.75/SHA256SUMS)。Mac 版为本地签名，未经 Apple 公证。系统提示无法验证时可查看 [Apple 指引](https://support.apple.com/zh-cn/102445)或[从源码构建](docs/mac.md)。在 Mac 按 **⇧⌘M** 可开启手机配对。配对后可以操作终端，连接为明文 HTTP，请只在可信局域网使用。

[使用指南](docs/guide.zh-CN.md) · [性能测试](bench/README.md) · [更新记录](CHANGELOG.md) · [参与开发](CONTRIBUTING.md) · [安全反馈](SECURITY.md) · [MIT](LICENSE)
