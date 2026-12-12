# SuperA for Android

这是一款轻量的 Android 8.0+ 配对工具。界面跟随手机系统显示中文或英文。扫码、粘贴链接或将纯文本配对链接分享到 SuperA，核对 Mac 地址后，在默认浏览器中继续使用工作区。

## 安装和连接

1. 让手机和 Mac 连上同一个可信 Wi-Fi。首次安装时在 Mac 按 **⇧⌘M → 下载安卓端**，用手机相机扫码或用浏览器打开复制的链接。链接有效期为两分钟，关闭面板即撤销。该链接只下载 APK，无法访问工作区。安装前请与 Mac 上的 SHA-256 核对。
2. 在 Mac 的 SuperA 按 ⇧⌘M，选择网络并开启扫码。
3. 在 Android 点「扫码连接」，扫描二维码，核对地址后点「在浏览器中连接」。

配对二维码两分钟内有效，只能使用一次。Mac 使用局域网明文 HTTP。配对后可以查看会话并操作终端，请勿在公共网络使用。连接结束时在 Mac 停止共享。

## 自动更新

从 0.2.1 起，首页可以独立开关两个更新来源。

| 选项 | 默认 | 何时检查 |
| --- | --- | --- |
| 连接时检查更新 | 开启 | 核对地址并点「在浏览器中连接」后，只向这台 Mac 查询随附版本。无需外网，检查失败会继续连接。 |
| 从 GitHub 检查更新 | 关闭 | 开启时立即检查，之后回到首页前台时每 6 小时最多自动检查一次。无需配对或登录。在开关下点提示可手动检查。 |

检测到同签名的更高版本时，会自动下载不超过 8 MiB 的 APK 到应用私有缓存，并核对大小、SHA-256、包名、版本和签名。GitHub 更新就绪后，点首页「查看更新」再选择「安装更新」或「暂不安装」。从 Mac 获取更新时，可以选择「先连接」。首次安装可能需要在 Android 设置中允许此来源，返回后再点一次「安装更新」。安装始终需要系统确认。

应用不在后台轮询。扫码、粘贴配对或离开首页会中止正在进行的 GitHub 检查。连接工作区仍需 Mac 保持唤醒，并与手机连上同一可信网络。

早期 GitHub 预览版使用临时签名，不能自动升级。首次迁移请手动安装 0.2.1 或更高版本，如系统提示签名冲突，需先卸载旧的配对工具。Mac 上的会话不会因此删除。

## 隐私

- 只在点「扫码连接」后申请相机权限。画面由本机 Camera2 和 ZXing Core 解码，不保存图像。
- 只在点「粘贴配对链接」时读取剪贴板文本。不接受文件、任意网页或非私网 IPv4 地址。
- 局域网更新只访问你确认的私网 IPv4 地址，禁用 HTTP 重定向和代理。更新接口使用单独的令牌，不会兑换工作区配对码。
- 只有打开 GitHub 检查才会访问[公开版本清单](https://raw.githubusercontent.com/younfor/supera/main/android/preview.json)和 SuperA 发布资产。GitHub 会收到常规 HTTPS 请求，包括来源 IP。请求不会携带配对码、局域网地址、相机画面或剪贴板内容。
- 不申请共享存储权限，不嵌入 WebView，不保存配对链接。工作区交给默认浏览器打开。
- ZXing Core 3.5.3 依赖来自 [Maven Central](https://central.sonatype.com/artifact/com.google.zxing/core/3.5.3)，随 APK 附带[许可证](assets/LICENSE-ZXing.txt)。

## 从源码构建

需要 JDK 17 或更高版本、Android SDK Platform 36、Build Tools 35.0.0，以及常见的 Bash、curl、shasum、zip 工具。设置好 `ANDROID_HOME` 或 `ANDROID_SDK_ROOT` 后，在仓库根目录执行以下命令。

```sh
android/build.sh
```

脚本校验依赖 SHA-256，运行链接校验、离线扫码、更新来源和文件校验测试，生成并验证 `android/build/SuperA-debug.apk`。可用 `BUILD_TOOLS` 和 `COMPILE_SDK` 指定已安装的版本。临时调试签名保存在本机 `android/build/debug.p12`，不同签名的调试版本不能直接覆盖安装。该调试包不用于商店发布。

## 随 Mac 分发

在仓库根目录运行 `SUPERA_ANDROID_DIR="$PWD/android/build" npm run build:dmg`。打包只复制已校验的 APK 与 manifest.json。未指定目录的源码构建仍支持正常配对。

官方预览包使用离线签名。CI 先独立构建，再用 `verify-preview.sh` 比对固定版本的文件内容和签名。维护者升级时须增加 versionCode，使用原有的本地预览密钥（可用 `SUPERA_ANDROID_PREVIEW_KEY` 指定其绝对路径）运行 build.sh。通过 GitHub Git Data API 将**已签名的 APK** 暂存为 blob，在 `android/candidate.json` 填写生成的 manifest 字段和 `blob`（Git SHA）。构建期间保留 `android/preview.json` 指向上一次已发布版本，保证手机仍可检查更新。新版本发布后先匿名下载并核验 APK，再将候选清单移到 `android/preview.json`，加上实际预览标签 `release`，同一次提交删除候选文件。后续构建直接从该发布页取包。不要上传密钥。
