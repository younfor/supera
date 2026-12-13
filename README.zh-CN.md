<div align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/brand/banner-dark.svg">
    <img src="docs/brand/banner-light.svg" alt="SuperA" width="452">
  </picture>
  <p><strong>一个输入框，自动接回每个任务的原生会话。</strong><br>
  在 Codex 和 Claude Code 之间随时换话题，SuperA 帮你找到该接着聊的那一页。</p>
  <p>
    <a href="https://github.com/younfor/supera/releases/download/v0.2.0-preview.75/SuperA-arm64.dmg"><img alt="Mac · Apple Silicon" src="docs/brand/mac.svg" width="156"></a>
    <a href="https://github.com/younfor/supera/releases/download/v0.2.0-preview.75/SuperA-x86_64.dmg"><img alt="Mac · Intel" src="docs/brand/intel.svg" width="106"></a>
    <a href="https://github.com/younfor/supera/releases/download/v0.2.0-preview.75/SuperA-windows-amd64.zip"><img alt="Windows · WSL2" src="docs/brand/win.svg" width="146"></a>
    <a href="https://github.com/younfor/supera/releases/download/v0.2.0-preview.75/SuperA-linux-amd64.tar.gz"><img alt="Linux" src="docs/brand/linux.svg" width="80"></a>
    <a href="#npm"><img alt="Web · npm" src="docs/brand/web.svg" width="105"></a>
    <a href="https://github.com/younfor/supera/releases/download/android-v0.2.4/SuperA.apk"><img alt="Android" src="docs/brand/apk.svg" width="91"></a>
    <a href="devices/README.md#iphone--ipad"><img alt="iOS · PWA" src="docs/brand/ios.svg" width="101"></a>
  </p>
  <sub><a href="README.md">English</a> · 简体中文 &nbsp; · &nbsp; <a href="#install">安装说明与 ARM64</a> &nbsp; · &nbsp; <a href="https://github.com/younfor/supera/releases/tag/v0.2.0-preview.75">预览版 75 · 全部下载</a> &nbsp; · &nbsp; <a href="https://younfor.github.io/supera/"><b>在线体验 41 项功能</b></a> &nbsp; · &nbsp; <a href="#features">功能</a></sub>
</div>

<a id="npm"></a>

**Mac** 下载上方 DMG，拖入「应用程序」。**网页版** 在项目目录运行下方命令，需要 Node.js 22+ 和 [hc](https://herdr.dev/core/)。

```sh
npm install -g github:younfor/supera
supera
```

<div align="center">
  <a href="https://raw.githubusercontent.com/younfor/supera/main/docs/tour/supera.mp4"><img src="docs/tour/preview.webp" width="100%" alt="从结账慢聊到深色模式，再一句话回到运费缓存，切到原生终端运行测试"></a>
  <br>
  <sub><a href="https://raw.githubusercontent.com/younfor/supera/main/docs/tour/supera.mp4"><b>▶ 34 秒看懂 SuperA · 1080p MP4</b></a> &nbsp; · &nbsp; 双语动画演示 &nbsp; · &nbsp; <a href="docs/demos/README.zh-CN.md"><b>41 支功能演示 GIF</b></a> &nbsp; · &nbsp; <a href="docs/tour/">视频源码</a></sub>
</div>

<a id="features"></a>

## 话题随时换，任务接着做

先让 Codex 查结账为什么慢，再让 Claude Code 修深色模式。接着说一句 **「把运费缓存一下」**，SuperA 就能接回结账任务。刚才的终端、文件和讨论都还在。

<img src="docs/brand/views.svg" alt="跟随模式打开正在执行的对话，汇总模式在右栏显示独立会话" width="100%">

| 跟随模式 | 汇总模式 |
| --- | --- |
| 主界面直接打开正在执行的会话，输入框位置不变。适合在多个话题间来回切换。 | 主栏集中看问题、状态和结论，右栏自动展开子会话。点任务名[回到当时的问答](docs/extensions.md#jump-to-original-exchange)，继续追问或切到终端。 |

- **自动路由**结合标题、摘要和近期问答寻找会话。匹配明确时在本机完成。需要模型判断时，路由模型可收到消息正文和部分候选信息。[路由与隐私](docs/guide.zh-CN.md#选择路由模型)
- **自动分类**单独选模型。可以手动改分类名，也能先预览重新分类的建议，再勾选应用。
- **原生终端**和对话共用同一会话。Codex 读取 App Server 事件，Claude Code 通过钩子识别本地记录。Pi、TRAE、Gemini 和 Shell 可在终端使用。
- **跨工具接续**在切换助手前预览要带走的上下文，原会话仍可继续使用。
- **跨会话引用**可把汇总里最近的一段问答带到同一目录的另一条 Codex 会话。确认内容和接收会话后再发送。[在设置中开启](docs/extensions.md#conversation-references)
- **多设备**支持在浏览器通过 [SSH 别名](docs/ssh.md#使用步骤) 连接远端工作区，也可直接[局域网扫码配对](devices/README.md)。
- **[常用功能](docs/guide.zh-CN.md#常用功能)**已内置。图片拖放与预览、代码块工具和选文引用等默认可用，无需逐项开启。
- **按需扩展**在设置里开关本机检索、命令确认卡片和子任务等功能。EdgeJev 仅在手动开启后下载。[扩展说明](docs/extensions.md)

<a id="install"></a>

## 下载与安装

| 平台 | 安装方式 |
| --- | --- |
| **macOS 14+** | [Apple 芯片](https://github.com/younfor/supera/releases/download/v0.2.0-preview.75/SuperA-arm64.dmg) · [Intel](https://github.com/younfor/supera/releases/download/v0.2.0-preview.75/SuperA-x86_64.dmg)。内含 Node.js 和 hc，先登录编程助手 CLI。[Mac 指南](docs/mac.md) |
| **网页版** | 在 macOS 或 Linux 上[用 npm 安装](#npm)，打开 <http://127.0.0.1:4317>。[固定版本和升级](docs/guide.zh-CN.md#启动) |
| **Windows** | [x64](https://github.com/younfor/supera/releases/download/v0.2.0-preview.75/SuperA-windows-amd64.zip) · [ARM64](https://github.com/younfor/supera/releases/download/v0.2.0-preview.75/SuperA-windows-arm64.zip)。在 WSL2 内安装 Node.js 22+、hc 和助手，解压后打开 `SuperA.exe`。 |
| **Linux** | [x64](https://github.com/younfor/supera/releases/download/v0.2.0-preview.75/SuperA-linux-amd64.tar.gz) · [ARM64](https://github.com/younfor/supera/releases/download/v0.2.0-preview.75/SuperA-linux-arm64.tar.gz)。准备 Node.js 22+、hc 和助手，解压后运行 `./SuperA.sh`。[启动器指南](desktop/README.md#中文版) |
| **Android 8+** | [下载 APK](https://github.com/younfor/supera/releases/download/android-v0.2.4/SuperA.apk) · [配对与更新](android/README.md)。首次改用正式签名版需卸载手机上的旧调试版。可选从 GitHub 检查更新。 |
| **iPhone 和 iPad** | [Safari 扫码后添加到主屏幕（PWA）](devices/README.md#iphone--ipad)，无需 TestFlight。[iOS 安装包](https://github.com/younfor/supera/releases/download/v0.2.0-preview.75/SuperA-iOS-simulator.zip)仅适用于 [Xcode 模拟器](ios/README.md)。 |

**第一次打开**，在「设置 → 智能路由」选路由模型。「外观与偏好 → 界面语言」可切换中文和 English。按 **⌘N** 打开新对话，发送前可选项目目录。

**预览版**请核对 [SHA256SUMS](https://github.com/younfor/supera/releases/download/v0.2.0-preview.75/SHA256SUMS)。Mac 版为本地签名，未经 Apple 公证。系统提示无法验证时可查看 [Apple 指引](https://support.apple.com/zh-cn/102445)或[从源码构建](docs/mac.md)。在 Mac 按 **⇧⌘M** 可开启手机配对。配对后可以操作终端，连接为明文 HTTP，请只在可信局域网使用。

[使用指南](docs/guide.zh-CN.md) · [性能测试](bench/README.md) · [更新记录](CHANGELOG.md) · [参与开发](CONTRIBUTING.md) · [安全反馈](SECURITY.md) · [MIT](LICENSE)
