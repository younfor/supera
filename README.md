<div align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/brand/banner-dark.svg">
    <img src="docs/brand/banner-light.svg" alt="SuperA" width="860">
  </picture>
  <h2>One composer. A separate conversation for every task.</h2>
  <p>SuperA for Mac routes each message to the right coding agent. Switch topics and keep every terminal and its history intact.</p>
  <p>
    <a href="https://github.com/younfor/supera/releases"><b>Get the preview</b></a>
    &nbsp; · &nbsp; <a href="docs/guide.md">Guide</a>
    &nbsp; · &nbsp; <a href="https://github.com/younfor/supera/actions/workflows/ci.yml">Builds</a>
    &nbsp; · &nbsp; <a href="README.zh-CN.md">简体中文</a>
  </p>
  <img src="docs/supera-follow.gif" width="860" alt="A shipping-rate follow-up returns to the checkout task after a detour into dark mode">
  <br>
  <sub>Sample session · Codex investigates checkout latency → Claude Code adjusts dark mode → “Cache those shipping rates” returns to Codex</sub>
</div>

## Install with npm

On macOS or Linux, install Node.js 22+, [hc](https://herdr.dev/core/) and your agent CLI. From a project folder run

```sh
npm install -g github:younfor/supera
supera
```

Open <http://127.0.0.1:4317>. For English, choose **设置 → 外观与偏好 → 界面语言 → English**. [Pinned packages and upgrades](docs/guide.md#quick-start)

## Start on a Mac

Pick `SuperA-arm64.dmg` for Apple silicon or `SuperA-x86_64.dmg` for Intel from [Releases](https://github.com/younfor/supera/releases). Bring macOS 14+ and a signed-in agent CLI. The app bundles Node.js and [herdr-core](https://herdr.dev/core/).

Previews use ad hoc signing without Apple notarization. Verify the DMG against the same release’s `SHA256SUMS`. If macOS cannot verify the developer, follow [Apple’s guidance](https://support.apple.com/102445) only if you trust the download, or [build locally](docs/mac.md).

```sh
git clone https://github.com/younfor/supera.git
cd supera
npm run build:mac
open dist/SuperA.app
```

Pick a detected router under **设置 → 智能路由** and try the sample. To start a separate task, press **⌘N** and type. You can change the working directory up until the first send.

## Keep the context with the work

| When you want to… | How it works |
| --- | --- |
| Pick up an earlier topic | **Follow** opens the session doing the work. The composer stays put. Each task keeps its own history. |
| Track several tasks | **Overview** keeps questions, status and answers in the center. The side pane opens the task automatically so you can inspect steps, reply directly or use the terminal. |
| Take over a running agent | **Chat and terminal** share a session. Codex exposes App Server events. Claude Code hooks identify the local transcript. Pi, TRAE, Gemini and Shell run in the terminal. |
| Change agents mid-task | **Handoff** lets you review an excerpt before sending it to Codex or Claude Code. The original thread stays available. |
| Organize the sidebar | **Grouping** has its own model setting. Review proposed moves before applying them or rename a folder yourself. |

**Why can a follow-up skip a model call?** SuperA checks titles, short summaries and recent conversation snippets locally. Clear matches go straight back to the task. Ambiguous messages go to the selected router. Optional EdgeJev downloads only when enabled. A remote router receives message text and limited candidate data. [Routing and privacy](docs/guide.md#configuration)

## More ways to connect

| Platform | Getting started |
| --- | --- |
| [Windows and Linux](desktop/README.md) | Desktop launchers for amd64 and arm64. Windows needs Node.js, `hc` and your agent CLIs inside WSL2. |
| [Mobile web](devices/README.md) · [Android](android/README.md) · [iOS](ios/README.md) | Press **⇧⌘M** on Mac to pair over Wi-Fi. Select **下载安卓端** for a download-only QR code. Android checks for updates when connecting and offers optional GitHub checks. The iOS build targets the simulator. |

Paired devices can control the terminal. Use a trusted network because pairing uses plain HTTP. [Stop sharing](docs/mac.md#phone-access)

[Extensions](docs/extensions.md) · [Benchmarks](bench/README.md) · [Changelog](CHANGELOG.md) · [Contributing](CONTRIBUTING.md) · [Security](SECURITY.md) · [MIT](LICENSE)
