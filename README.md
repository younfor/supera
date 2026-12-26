<div align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/brand/banner-dark.svg">
    <img src="docs/brand/banner-light.svg" alt="SuperA" width="452">
  </picture>
  <p><strong>One composer. Every task keeps its own native session.</strong><br>
  Switch topics between Codex and Claude Code. SuperA brings the right conversation back.</p>
  <p>
    <a href="https://github.com/younfor/supera/releases/download/v0.2.0-preview.75/SuperA-arm64.dmg"><img alt="Mac · Apple Silicon" src="docs/brand/mac.svg" width="156"></a>
    <a href="https://github.com/younfor/supera/releases/download/v0.2.0-preview.75/SuperA-x86_64.dmg"><img alt="Mac · Intel" src="docs/brand/intel.svg" width="106"></a>
    <a href="https://github.com/younfor/supera/releases/download/v0.2.0-preview.75/SuperA-windows-amd64.zip"><img alt="Windows · WSL2" src="docs/brand/win.svg" width="146"></a>
    <a href="https://github.com/younfor/supera/releases/download/v0.2.0-preview.75/SuperA-linux-amd64.tar.gz"><img alt="Linux" src="docs/brand/linux.svg" width="80"></a>
    <a href="#npm"><img alt="Web · npm" src="docs/brand/web.svg" width="105"></a>
    <a href="https://github.com/younfor/supera/releases/download/android-v0.2.4/SuperA.apk"><img alt="Android" src="docs/brand/apk.svg" width="91"></a>
    <a href="devices/README.md#english"><img alt="iOS · PWA" src="docs/brand/ios.svg" width="101"></a>
  </p>
  <sub>English · <a href="README.zh-CN.md">简体中文</a> &nbsp; · &nbsp; <a href="#supera-in-40-seconds">Watch film</a> &nbsp; · &nbsp; <a href="#install">Setup & ARM64</a> &nbsp; · &nbsp; <a href="https://github.com/younfor/supera/releases/tag/v0.2.0-preview.75">Preview 75 · All downloads</a> &nbsp; · &nbsp; <a href="https://younfor.github.io/supera/"><b>Watch all 37 demos</b></a> &nbsp; · &nbsp; <a href="#features">Features</a></sub>
</div>

<a id="npm"></a>

**Mac** · Open the DMG above and drag SuperA into Applications. **Web** · Run in your project with Node.js 22+ and [hc](https://herdr.dev/core/).

```sh
npm install -g github:younfor/supera
supera
```

## SuperA in 40 seconds

https://github.com/user-attachments/assets/86388e78-c8c9-433e-ab7f-e92a437667df

[**Watch in 1440p60**](https://younfor.github.io/supera/film/) · [37 feature demos](https://younfor.github.io/supera/) · [Animation and score](docs/tour/)

<sub>Illustrated with sample conversations, terminal output and timings.</sub>

<a id="features"></a>

## Switch topics without switching tabs

Ask Codex why checkout is slow. Ask Claude Code to fix dark mode. Then say **“Cache those shipping rates.”** SuperA can return to the checkout session with its files, terminal and previous answers intact.

<img src="docs/brand/views.svg" alt="Follow opens one native conversation. Overview puts the selected conversation beside the results." width="100%">

| Follow | Overview |
| --- | --- |
| The active task fills the workspace. Keep typing in the same place as the conversation changes. | See status and answers together. The side pane opens automatically. [Jump to an earlier exchange](docs/extensions.md#jump-to-original-exchange), reply or switch to the terminal. |

- **Auto-routing** looks at titles, summaries and recent turns. Clear matches stay local. For an ambiguous message, the selected router can receive the text and limited candidate context. [Routing & privacy](docs/guide.md#configuration)
- **Automatic categories** use an independently selectable model. Rename groups or preview suggested moves before applying them.
- **Native terminals** share a session with chat. Codex uses App Server events. Claude Code uses hooks and local transcripts. Antigravity CLI, Pi and TRAE CLI show messages from the matching native session in Chat. Shell is terminal-only.
- **Handoff** lets you review the context before switching agents. Keep the original session and continue in the new one.
- **Conversation references** let you bring one recent exchange into another Codex chat in the same folder. Review the excerpt and destination before sending. [Enable in Settings](docs/extensions.md#conversation-references)
- **[RSI training](docs/personal-model.md)** below Smart chat, hidden until you turn on **Show RSI training** in Settings, shows local activity, tools, sanitized examples and evaluation comparisons from any compatible source. An optional local controller adds collection settings, manual and scheduled training, experiment chats and reviewed checkpoints.
- **Remote workspaces** open in your browser through an [SSH alias](docs/ssh.md) or a [local pairing link](devices/README.md).
- **[Standard features](docs/guide.md#standard-features)** include image previews, code controls and quotes. They work by default without individual switches.
- **Optional extensions** add local retrieval, approval cards, subtask views and more. [Extension guide](docs/extensions.md)

<a id="install"></a>

## Choose a platform

| Platform | Install and run |
| --- | --- |
| **macOS 14+** | [Apple silicon](https://github.com/younfor/supera/releases/download/v0.2.0-preview.75/SuperA-arm64.dmg) · [Intel](https://github.com/younfor/supera/releases/download/v0.2.0-preview.75/SuperA-x86_64.dmg). Includes Node.js and hc. Sign in to your agent CLI first. [Mac guide](docs/mac.md) |
| **Web** | [Install with npm](#npm) on macOS or Linux and open <http://127.0.0.1:4317>. [Pinned version and upgrades](docs/guide.md#quick-start) |
| **Windows** | [x64](https://github.com/younfor/supera/releases/download/v0.2.0-preview.75/SuperA-windows-amd64.zip) · [ARM64](https://github.com/younfor/supera/releases/download/v0.2.0-preview.75/SuperA-windows-arm64.zip). Install Node.js 22+, hc and agents inside WSL2. Extract and open `SuperA.exe`. |
| **Linux** | [x64](https://github.com/younfor/supera/releases/download/v0.2.0-preview.75/SuperA-linux-amd64.tar.gz) · [ARM64](https://github.com/younfor/supera/releases/download/v0.2.0-preview.75/SuperA-linux-arm64.tar.gz). Install Node.js 22+, hc and agents. Extract and run `./SuperA.sh`. [Launcher guide](desktop/README.md) |
| **Android 8+** | [APK](https://github.com/younfor/supera/releases/download/android-v0.2.4/SuperA.apk) · [Pairing & updates](android/README.md). Release-signed. Uninstall the old debug companion once before switching. GitHub update checks are optional. |
| **iPhone & iPad** | [Pair in Safari and add SuperA to your Home Screen](devices/README.md#english). No TestFlight required. The [iOS build](https://github.com/younfor/supera/releases/download/v0.2.0-preview.75/SuperA-iOS-simulator.zip) is for [Xcode Simulator](ios/README.md) only. |

**First launch.** For English, choose **设置 → 外观与偏好 → 界面语言 → English**. Pick a routing model under Settings → Routing. Press **⌘N** to choose a project and start a separate task.

**Preview builds.** Compare the download with [SHA256SUMS](https://github.com/younfor/supera/releases/download/v0.2.0-preview.75/SHA256SUMS). Mac previews use an ad hoc signature without notarization. See [Apple’s instructions](https://support.apple.com/102445) or [build from source](docs/mac.md). For mobile access, press **⇧⌘M** on Mac. Pairing grants terminal access over plain HTTP, so use a trusted network.

[Guide](docs/guide.md) · [Benchmarks](bench/README.md) · [Changelog](CHANGELOG.md) · [Contributing](CONTRIBUTING.md) · [Security](SECURITY.md) · [MIT](LICENSE)
