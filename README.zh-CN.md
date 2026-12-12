# SuperA

**一个输入框，和 Mac 上的多个编程助手对话。** 先让 Codex 查结账变慢的原因，再让 Claude Code 改深色模式。接着问「结账现在快了吗」，SuperA 会自动回到原来的会话。

[English](README.md) · [Mac 客户端](docs/mac.md) · [使用指南](docs/guide.zh-CN.md) · [扩展开发](docs/extensions.md)

![在同一个输入框里切换结账性能和深色模式两个任务，再回到原会话](docs/supera-follow.gif)

*演示使用示例对话。任务随话题切换，输入框留在原位。*

## 在 Mac 上运行

需要 macOS 14 或更新版本、Node.js 22+、Xcode 命令行工具，以及你常用的编程助手 CLI。

```sh
git clone https://github.com/younfor/supera.git
cd supera
npm run build:mac
open dist/SuperA.app
```

应用内含 Node.js 和 [herdr-core](https://herdr.dev/core/)。沿用各工具的登录，在「设置 → 智能路由」选路由模型，也可以按 **⌘N** 直接新建会话。

- **跟随任务**自动打开正在执行的会话。**汇总对话**在中间看结论，在右栏看过程、直接追问。
- **对话和终端**共用同一个会话。Codex 和 Claude Code 支持对话视图。Pi、TRAE CLI、Gemini CLI 和 Shell 可在终端使用。
- **手机接入**默认关闭。按 **⇧⌘M** 开启扫码。连接使用明文 HTTP，扫码后可操作终端，仅在可信 Wi-Fi 下使用。[查看限制与关闭方法](docs/mac.md#phone-access)

工作区运行在本机。使用远程路由时，消息文字和有限的会话信息会发给所选服务。[路由与隐私](docs/guide.zh-CN.md#选择路由模型) · [macOS 和 Linux 网页版](docs/guide.zh-CN.md#启动) · [MIT](LICENSE)
