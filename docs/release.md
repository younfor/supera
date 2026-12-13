One composer for multiple native agent sessions. Follow a conversation across topics, watch tasks in a second pane, or switch to the live terminal. [Getting started](https://github.com/younfor/supera#readme) · [简体中文](https://github.com/younfor/supera/blob/main/README.zh-CN.md)

**iPhone and iPad** · [Add SuperA to your Home Screen](https://github.com/younfor/supera/blob/@TAG@/devices/README.md#english) from Safari on the same trusted network as your Mac. No TestFlight required.

**Install the CLI from this release** on macOS or Linux with Node.js 22+ and [hc](https://herdr.dev/core/) on your PATH. Run `supera` in your project folder.

```sh
npm install -g https://github.com/younfor/supera/releases/download/@TAG@/younfor-supera-@VERSION@.tgz
supera
```

| Download | Requirements |
| --- | --- |
| SuperA-arm64.dmg | Apple silicon, macOS 14+ |
| SuperA-x86_64.dmg | Intel, macOS 14+ |
| SuperA-linux | Linux, Node.js 22+, hc and a browser |
| SuperA-windows | Windows with WSL2, Node.js 22+ and hc in WSL |
| SuperA.apk | Android companion, release signature, requires a trusted LAN |
| SuperA-iOS-simulator.zip | Xcode iOS Simulator only |
| younfor-supera-*.tgz | npm CLI, Node.js 22+ and hc |

Mac preview builds use an ad hoc signature without notarization. Stable Mac releases require a Developer ID signature and Apple notarization. If macOS blocks a download, build from source. Android 0.2.0+ checks the confirmed Mac for same-signature updates. From Android 0.2.1 you can also enable public GitHub update checks without a Mac. Android prompts before installing. When migrating from a debug-signed companion, uninstall it once before installing the release-signed APK. Phone settings reset. Mac sessions stay on the Mac. Phone pairing uses plain HTTP and grants terminal access. Use a trusted network only. Compare downloads with SHA256SUMS.
