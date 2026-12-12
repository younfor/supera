# SuperA for Android

这是一款轻量的 Android 8.0+ 配对工具。扫码、粘贴链接或将纯文本配对链接分享到 SuperA，核对 Mac 地址后，在默认浏览器中继续使用工作区。

## 安装和连接

1. 让手机和 Mac 连上同一个可信 Wi-Fi。首次安装时在 Mac 按 **⇧⌘M → 下载安卓端**，用手机相机扫码或用浏览器打开复制的链接。链接有效期为两分钟，关闭面板即撤销。该链接只下载 APK，无法访问工作区。安装前请与 Mac 上的 SHA-256 核对。
2. 在 Mac 的 SuperA 按 ⇧⌘M，选择网络并开启扫码。
3. 在 Android 点「扫码连接」，扫描二维码，核对地址后点「在浏览器中连接」。

配对二维码两分钟内有效，只能使用一次。Mac 使用局域网明文 HTTP。配对后可以查看会话并操作终端，请勿在公共网络使用。连接结束时在 Mac 停止共享。

## 自动更新

Mac 与手机使用同一个可信 Wi-Fi。每次 Mac 开启扫码后，配对二维码都包含当前局域网地址、临时端口和一次性配对码。手机确认地址后，即可向这台 Mac 查询安卓端版本。只需扫一次配对码。更新不经过 GitHub，无需另开下载二维码。Mac 必须保持唤醒，网络需要允许设备之间互访。

从 Android 0.2.0 起，默认开启「连接时检查更新」，可在首页或核对地址时关闭。确认要连接的 Mac 后，安卓端检查该 Mac 附带的版本。有同签名的更高版本才会下载，校验文件大小、SHA-256、包名、版本和签名后，选择「安装更新」或「先连接」。首次安装更新可能需要在安卓系统设置中允许此来源。安装完成后请重新扫码。

关闭检查、Mac 未附安装包或检查失败时，仍可使用浏览器连接。安卓端不会在后台轮询，也不需要 GitHub 登录。更新来源是你确认的 Mac，只有当 Mac 带有新版安卓安装包时才会提示。聊天界面始终由 Mac 提供。

早期 GitHub 预览版使用临时签名，不能自动升级。首次迁移请手动安装 0.2.0，如系统提示签名冲突，需先卸载旧的配对工具。Mac 上的会话不会因此删除。

## 隐私

- 只在点「扫码连接」后申请相机权限。画面由本机 Camera2 和 ZXing Core 解码，不保存图像。
- 只在点「粘贴配对链接」时读取剪贴板文本。不接受文件、任意网页或非私网 IPv4 地址。
- 安卓端仅为更新访问你确认的局域网 IPv4 地址。禁用 HTTP 重定向和代理。更新接口使用单独的令牌，不会兑换工作区配对码。安装由安卓系统确认。
- 不申请共享存储权限，不嵌入 WebView，不保存配对链接。工作区交给默认浏览器打开。
- ZXing Core 3.5.3 依赖来自 [Maven Central](https://central.sonatype.com/artifact/com.google.zxing/core/3.5.3)，随 APK 附带[许可证](assets/LICENSE-ZXing.txt)。

## 从源码构建

需要 JDK 17 或更高版本、Android SDK Platform 36、Build Tools 35.0.0，以及常见的 Bash、curl、shasum、zip 工具。设置好 `ANDROID_HOME` 或 `ANDROID_SDK_ROOT` 后，在仓库根目录执行以下命令。

```sh
android/build.sh
```

脚本校验依赖 SHA-256，运行链接校验和离线扫码测试，生成并验证 `android/build/SuperA-debug.apk`。可用 `BUILD_TOOLS` 和 `COMPILE_SDK` 指定已安装的版本。临时调试签名保存在本机 `android/build/debug.p12`，不同签名的调试版本不能直接覆盖安装。该调试包不用于商店发布。

## 随 Mac 分发

在仓库根目录运行 `SUPERA_ANDROID_DIR="$PWD/android/build" npm run build:dmg`。打包只复制已校验的 APK 与 manifest.json。未指定目录的源码构建仍支持正常配对。

官方预览包使用离线签名。CI 先独立构建，再用 `verify-preview.sh` 比对固定版本的文件内容和签名。维护者升级时须增加 versionCode，使用原有的本地预览密钥（可用 `SUPERA_ANDROID_PREVIEW_KEY` 指定其绝对路径）运行 build.sh。通过 GitHub Git Data API 将**已签名的 APK** 暂存为 blob，在 preview.json 记录 blob 的 Git SHA 和生成的 manifest 字段。首次发布后增加 release 字段，填入实际的预览标签，后续构建直接从该发布页取包。不要上传密钥。
