# SuperA for Mac

[English overview](../README.md) · [中文介绍](../README.zh-CN.md)

## Build

Run `npm run build:mac` from the repository on a Mac with Node.js 22+ and Xcode Command Line Tools. This downloads pinned Node.js and herdr-core builds for the current CPU, checks SHA-256 digests, installs locked production packages in a staging directory and compiles the AppKit host. The app requires macOS 14 or later. Apple silicon has been tested locally. Intel builds require an Intel build environment.

Open `dist/SuperA.app` or copy it to Applications. The ZIP next to it is a local development build with an ad hoc signature. It has no Developer ID signature or Apple notarization. Building from source is recommended.

The app starts its own local service on 127.0.0.1 port 43180, with a system-assigned port if busy. It only opens the listener it started. Browser preferences are scoped to the app and port. By default the terminal workspace is shared with a web instance using the same `SUPERA_HOME`. Close unused windows to avoid concurrent edits. Quitting closes the local service and any phone connection. Running terminal sessions remain under herdr-core.

The bundled runtime looks for agent CLIs in `~/.local/bin`, `/opt/homebrew/bin`, `/usr/local/bin` and the inherited PATH. New conversations start in `~/SuperA Workspace` by default. Click the folder in a new conversation to choose a project. Verify the path before trusting a folder in an agent’s terminal. Existing sessions keep their original directory. The desktop host also accepts `SUPERA_WORKDIR`, `SUPERA_HOME` and `SUPERA_ROUTE_PROVIDER` via environment variables or macOS preferences under `dev.younfor.SuperA`. [Model configuration](guide.md#configuration)

| Shortcut | Action |
| --- | --- |
| ⌘N | New conversation |
| ⌘, | Settings |
| ⌘1 / ⌘2 | Chat / terminal for the visible task |
| ⌘F | Find in the active terminal |
| ⌘+ / ⌘− / ⌘0 | Zoom in, out or reset |
| ⇧⌘M | Phone access |

[Run the renderer and native terminal benchmarks](../bench/README.md)

## Downloads and updates

Run `bash mac/dmg.sh --no-build` after building to package the local app. Preview downloads are ad hoc signed. For stable releases see [signing and notarization](signing.md).

Choose **SuperA → Check for Updates…** or turn on **Check for Updates Automatically** in the Mac app. The daily check is opt-in. It reads [public release metadata](https://github.com/younfor/supera/releases) while the app is active. No login or Mac-to-phone pairing is needed. The prompt shows the new version and download size. Choose **Later** or Esc to keep working. Nothing downloads before you choose **Download**.

- Numbered Mac previews check the 20 most recent releases for this Mac’s architecture. A stable build takes precedence over previews with the same version number. Unnumbered previews check for a compatible stable build. Stable installations stay on the stable channel.
- SuperA checks the file size and SHA-256 digest, then asks again. Preview disk images need manual installation. Keep your Mac’s security checks enabled.
- For a stable update, **Install and Relaunch** requires a writable, user-owned SuperA.app in Applications or ~/Applications. The disk image and app must pass Developer ID, notarization and version checks. If the installed app has a signing team, it must match. Save unsent drafts before confirming. SuperA waits for its local service to exit, swaps the apps and keeps the previous one in a hidden `.SuperA-backup-<UUID>` folder beside the new app. In Finder press ⇧⌘. to show it. If the system rejects the launch and no instance has started, SuperA attempts to restore the previous app.

For a downloaded preview, compare `shasum -a 256 SuperA-arm64.dmg` (Intel uses `SuperA-x86_64.dmg`) with the matching entry in the release’s `SHA256SUMS`. Drag SuperA into Applications and launch it. If the developer cannot be verified and you trust the source, see [Apple’s instructions](https://support.apple.com/102445). Stop if the checksum differs or macOS reports malware or damage.

If the browser service detected a local installation, click **本地工作区** to open the same running workspace in the Mac client. Keep the browser service running while that window is in use.

## Phone access

**⇧⌘M → 下载安卓端** opens a two-minute link for the bundled [Android companion](../android/README.md). Close the panel to revoke it. This download uses a separate listener with no workspace access. On a subsequent pairing, the Android app can check the confirmed Mac for a newer APK with the same signing certificate. Android requires confirmation before installation. Builds without a bundled APK still support pairing.

**仅在可信的同一局域网内使用。** 手机能查看工作区、操作终端和访问终端可访问的文件。局域网传输使用明文 HTTP。请勿在公共网络、端口转发或共享屏幕时开启。

1. Mac 和手机连到同一个 Wi-Fi。点侧栏底部的手机图标，或在菜单栏选「工作区 → 连接手机」。快捷键是 **⇧⌘M**。
2. 确认网络，点「开启扫码」，用手机相机扫描。二维码 2 分钟内有效，只能兑换一次。连接时 Mac 需保持唤醒。
3. 授权最长保留 1 小时。点手机图标再点「停止共享」，或关闭 Mac 主窗口，立即断开。Mac 睡眠时也会停止共享。再次访问需要新二维码。断线后页面会遮住工作区。已传到手机的数据无法远程收回，请在用完后关闭页面。

如果连不上，检查两台设备是否在同一子网，以及 macOS 本地网络权限和 Wi-Fi 的设备隔离设置。部分手机浏览器在 HTTP 下会限制剪贴板和通知。

**Use only on a trusted LAN.** Click the phone icon at the bottom of the sidebar or press **⇧⌘M**, choose the Mac's local address, click **开启扫码** and scan with the phone camera. The phone gets full workspace and terminal access over unencrypted HTTP. No cloud relay is involved. A code expires after two minutes or its first use. The paired browser is bound to the phone's IP for up to one hour. Click **停止共享** or close the main window to revoke access. Sleep also stops sharing. The page covers the workspace on disconnect. Close the tab after use, since revocation cannot erase data already sent to the phone. The mobile browser may restrict clipboard and notification features on HTTP.
