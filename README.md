<div align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/brand/banner-dark.svg">
    <img src="docs/brand/banner-light.svg" alt="SuperA" width="452">
  </picture>
  <p><strong>Native chat interfaces for every coding agent, with shared terminals.</strong><br>
  Run Codex, Claude Code, Antigravity, Pi, TRAE CLI and Shell in one workspace.</p>
  <p>
    <a href="https://github.com/younfor/supera/releases/download/v0.2.0-preview.75/SuperA-arm64.dmg"><img alt="Mac · Apple Silicon" src="docs/brand/mac.svg" width="156"></a>
    <a href="https://github.com/younfor/supera/releases/download/v0.2.0-preview.75/SuperA-x86_64.dmg"><img alt="Mac · Intel" src="docs/brand/intel.svg" width="106"></a>
    <a href="https://github.com/younfor/supera/releases/download/v0.2.0-preview.75/SuperA-windows-amd64.zip"><img alt="Windows · WSL2" src="docs/brand/win.svg" width="146"></a>
    <a href="https://github.com/younfor/supera/releases/download/v0.2.0-preview.75/SuperA-linux-amd64.tar.gz"><img alt="Linux" src="docs/brand/linux.svg" width="80"></a>
    <a href="#npm"><img alt="Web · npm" src="docs/brand/web.svg" width="105"></a>
    <a href="https://github.com/younfor/supera/releases/download/android-v0.2.4/SuperA.apk"><img alt="Android" src="docs/brand/apk.svg" width="91"></a>
    <a href="devices/README.md#english"><img alt="iOS · PWA" src="docs/brand/ios.svg" width="101"></a>
  </p>
  <sub>English · <a href="README.zh-CN.md">简体中文</a> &nbsp; · &nbsp; <a href="#supera-in-40-seconds">Watch film</a> &nbsp; · &nbsp; <a href="#install">Setup & ARM64</a> &nbsp; · &nbsp; <a href="https://github.com/younfor/supera/releases/tag/v0.2.0-preview.75">Preview 75 · All downloads</a> &nbsp; · &nbsp; <a href="https://younfor.github.io/supera/"><b>Interactive demos</b></a> &nbsp; · &nbsp; <a href="#features">Features</a></sub>
</div>

<a id="npm"></a>

**Mac** · Open the DMG above and drag SuperA into Applications. **Web** · Run in your project with Node.js 22+ and [hc](https://herdr.dev/core/).

```sh
npm install -g github:younfor/supera
supera
```

## SuperA in 40 seconds

<a href="https://younfor.github.io/supera/film/"><img src="docs/tour/preview.webp" alt="SuperA 40-second product film preview" width="100%"></a>

[**Watch in 1440p60 with sound**](https://younfor.github.io/supera/film/) · [Download 1440p60 MP4](docs/tour/supera.mp4) · [Animation and score](docs/tour/)

<sub>Illustrated with sample conversations, terminal output and timings.</sub>

<a id="features"></a>

## Native chat for every coding agent

Every session stays in its own native thread and renders in its own tool’s native chat style. Open a **Codex**, **Claude Code** or **Antigravity** session and switch seamlessly between rich chat and the live underlying terminal.

<img src="docs/brand/views.svg" alt="Native chat interfaces for Codex, Claude Code, and Antigravity alongside shared native terminals" width="100%">

| Native Chat | Native Terminal |
| --- | --- |
| Rich per-harness threads: Codex App diffs and grouped tool calls, Claude Desktop warm thinking blocks, and Antigravity step-plan progress chips, frost/snow composer effects and collapsible plans. | Toggle to the live terminal of the exact same session at any time—Codex App Server, Claude Code hooks, Antigravity CLI, Pi, TRAE CLI or Shell—without losing scrollback or state. |

- **Per-harness themes & workspace cues** follow the active session automatically, with harness icons in the sidebar, active-session quota priority in the status bar, a compact context ring, and isolated composer drafts per session.
- **Direct session delivery** sends each prompt straight to the open session with instant send-to-working feedback and no surprise rerouting.
- **Session organization & optional categorization** let you search, group by directory or custom categories, rename groups, or trigger on-demand re-categorization with a preview before applying.
- **Cross-agent handoff** lets you review the distilled context before switching agents—keep the original session intact and continue in the new one.
- **Native approvals & conversation references** surface command approval cards inline and let you bring a recent exchange into another session in the same folder. [Extension guide](docs/extensions.md)
- **[RSI training](docs/personal-model.md)** (hidden until you turn on **Show RSI training** in Settings) shows local activity, tools, sanitized examples and evaluation comparisons, with an optional local controller for training runs and reviewed checkpoints.
- **Remote & mobile workspaces** open in your browser through an [SSH alias](docs/ssh.md) or a [local QR pairing link](devices/README.md) on Android and iOS PWA.
- **[Standard features](docs/guide.md#standard-features)** include image drag-and-drop previews, code block controls and quote replies out of the box.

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

**First launch.** For English, choose **设置 → 外观与偏好 → 界面语言 → English**. Press **⌘N** to choose a project directory and start a new session.

**Preview builds.** Compare the download with [SHA256SUMS](https://github.com/younfor/supera/releases/download/v0.2.0-preview.75/SHA256SUMS). Mac previews use an ad hoc signature without notarization. See [Apple’s instructions](https://support.apple.com/102445) or [build from source](docs/mac.md). For mobile access, press **⇧⌘M** on Mac. Pairing grants terminal access over plain HTTP, so use a trusted network.

[Guide](docs/guide.md) · [Benchmarks](bench/README.md) · [Changelog](CHANGELOG.md) · [Contributing](CONTRIBUTING.md) · [Security](SECURITY.md) · [MIT](LICENSE)
