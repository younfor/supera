<div align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/brand/banner-dark.svg">
    <img src="docs/brand/banner-light.svg" alt="SuperA" width="860">
  </picture>
  <h2>一个输入框，随时接回任何一件事。</h2>
  <p>SuperA 在 Mac 上把消息送回对应的编程助手。话题随你切换，每个任务保留自己的终端和上下文。</p>
  <p>
    <a href="https://github.com/younfor/supera/releases"><b>下载预览版</b></a>
    &nbsp; · &nbsp; <a href="docs/guide.zh-CN.md">使用指南</a>
    &nbsp; · &nbsp; <a href="https://github.com/younfor/supera/actions/workflows/ci.yml">构建记录</a>
    &nbsp; · &nbsp; <a href="README.md">English</a>
  </p>
  <img src="docs/supera-follow.gif" width="860" alt="先查结账性能，再改深色模式，最后一句缓存运费又回到结账任务">
  <br>
  <sub>演示用例 · Codex 查结账延迟 → Claude Code 改深色模式 →「把运费缓存一下」回到 Codex</sub>
</div>

## 用 npm 安装

在 macOS 或 Linux 上准备好 Node.js 22+、[hc](https://herdr.dev/core/) 和编程助手 CLI，进入项目文件夹后运行

```sh
npm install -g github:younfor/supera
supera
```

打开 <http://127.0.0.1:4317>。在「设置 → 外观与偏好 → 界面语言」可选中文或 English。[固定版本与升级](docs/guide.zh-CN.md#启动)

## 在 Mac 上开始

在[发布页](https://github.com/younfor/supera/releases)选择 `SuperA-arm64.dmg`（Apple 芯片）或 `SuperA-x86_64.dmg`（Intel）。需要 macOS 14+ 和已登录的编程助手 CLI。应用内含 Node.js 和 [herdr-core](https://herdr.dev/core/)。

预览版仅有本地签名，未经 Apple 公证。请先核对同一发布页的 `SHA256SUMS`。若系统无法验证开发者，确认来源可信后可按 [Apple 指引](https://support.apple.com/zh-cn/102445) 打开，或[从源码构建](docs/mac.md)。

```sh
git clone https://github.com/younfor/supera.git
cd supera
npm run build:mac
open dist/SuperA.app
```

打开「设置 → 智能路由」，选择检测到的模型，试一次跨话题追问。想单独开个任务就按 **⌘N**，直接输入，第一条消息发出前都能换工作目录。

## 你负责提问，SuperA 负责找回现场

| 你在做什么 | SuperA 怎么配合 |
| --- | --- |
| 来回切换话题 | **跟随**打开实际执行的会话。输入框留在原位，任务之间各自保留历史。 |
| 同时跟进好几件事 | **汇总**只看问题、进展和结论。右栏自动打开任务，能看过程、切终端、继续追问。 |
| 接手原生工具 | **对话和终端**连接同一任务。Codex 使用 App Server，Claude Code 通过钩子读取可核验的记录。Pi、TRAE、Gemini 和 Shell 可在终端使用。 |
| 换助手继续做 | **会话转接**先预览要带走的内容，发送时交给 Codex 或 Claude Code。原线程仍可回去。 |
| 整理已有工作 | **自动分类**可单独选模型。点侧栏「自动分类 → 重新分类」先预览再应用，也可以手动给分组改名。 |

**为什么有些追问几乎不用等？** 本机会用标题、短摘要和近期对话找候选。匹配明确时直接接回，遇到歧义再交给路由模型。可选的 EdgeJev 只在手动开启后下载。远程路由会收到本次消息文字和有限的候选信息。[数据范围与模型设置](docs/guide.zh-CN.md#选择路由模型)

## 其他入口

| 平台 | 用法 |
| --- | --- |
| [Windows 和 Linux](desktop/README.md) | 桌面启动器支持 amd64 和 arm64。Windows 需要在 WSL2 内安装 Node.js、`hc` 和助手。 |
| [手机浏览器](devices/README.md) · [Android](android/README.md) · [iOS](ios/README.md) | 在 Mac 按 **⇧⌘M** 临时开启局域网扫码。点「下载安卓端」扫码安装，连接时自动检查更新，也可开启 GitHub 检查。iOS 提供模拟器构建。 |

手机配对后可操作终端。连接使用明文 HTTP，仅适合可信局域网。[关闭共享](docs/mac.md#phone-access)

[扩展接口](docs/extensions.md) · [性能测试](bench/README.md) · [更新记录](CHANGELOG.md) · [参与开发](CONTRIBUTING.md) · [安全反馈](SECURITY.md) · [MIT](LICENSE)
