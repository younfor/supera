# SuperA

**One input for all your coding agents on Mac.** Ask Codex about checkout, switch to a design question for Claude Code, then ask about checkout again. SuperA finds the right session and brings it back into view.

[简体中文](README.zh-CN.md) · [Mac setup](docs/mac.md) · [User guide](docs/guide.md) · [Extensions](docs/extensions.md)

![The same composer follows a checkout task to a dark mode task and back](docs/supera-follow.gif)

*Demo with sample conversations. The selected task changes while the composer stays in place.*

## Run on Mac

On macOS 14 or later, install Node.js 22+, Xcode Command Line Tools and the agent CLI you want to use.

```sh
git clone https://github.com/younfor/supera.git
cd supera
npm run build:mac
open dist/SuperA.app
```

The app bundles Node.js and [herdr-core](https://herdr.dev/core/). Sign into your agents as usual. Choose a router in **设置 → 智能路由**, or press **⌘N** to start a specific task. The interface is currently in Chinese.

- **Follow** shows the matched conversation. **Overview** keeps results in the center and opens a live task on the right.
- **Chat or terminal** uses the same running session. Codex and Claude Code support chat. Pi, TRAE CLI, Gemini CLI and Shell run in the terminal.
- **Phone access** is optional. Press **⇧⌘M** to pair over trusted Wi-Fi. The connection uses plain HTTP and grants terminal access. [Limits and controls](docs/mac.md#phone-access)

The workspace runs locally. A remote router receives message text and limited session context. [Routing and privacy](docs/guide.md#configuration) · [Browser setup for macOS and Linux](docs/guide.md#quick-start) · [MIT](LICENSE)
