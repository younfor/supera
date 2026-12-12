One composer for multiple native agent sessions. Follow a conversation across topics, watch tasks in a second pane, or switch to the live terminal. [Getting started](https://github.com/younfor/supera#readme) · [简体中文](https://github.com/younfor/supera/blob/main/README.zh-CN.md)

| Download | Requirements |
| --- | --- |
| SuperA-arm64.dmg | Apple silicon, macOS 14+ |
| SuperA-x86_64.dmg | Intel, macOS 14+ |
| SuperA-linux | Linux, Node.js 22+, hc and a browser |
| SuperA-windows | Windows with WSL2, Node.js 22+ and hc in WSL |
| SuperA-debug.apk | Android companion, debug signature, requires a trusted LAN |
| SuperA-iOS-simulator.zip | Xcode iOS Simulator only |
| younfor-supera-*.tgz | npm CLI, Node.js 22+ and hc |

Mac preview builds use an ad hoc signature without notarization. Stable Mac releases require a Developer ID signature and Apple notarization. If macOS blocks a download, build from source. Android 0.2.0+ checks the confirmed Mac for same-signature updates. Android prompts before installing. Migrating from older CI builds with a different signature may require uninstalling the old companion. Phone pairing uses plain HTTP and grants terminal access. Use a trusted network only. Compare downloads with SHA256SUMS.
