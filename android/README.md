# SuperA for Android

这是一款轻量的 Android 8.0+ 配对工具。扫码、粘贴链接或将纯文本配对链接分享到 SuperA，核对 Mac 地址后，在默认浏览器中继续使用工作区。

1. 让手机和 Mac 连上同一个可信 Wi-Fi。
2. 在 Mac 的 SuperA 按 ⇧⌘M，选择网络并开启扫码。
3. 在 Android 点「扫码连接」，扫描二维码，核对地址后点「在浏览器中连接」。

配对二维码两分钟内有效，只能使用一次。Mac 使用局域网明文 HTTP。配对后可以查看会话并操作终端，请勿在公共网络使用。连接结束时在 Mac 停止共享。

## 隐私

- 只在点「扫码连接」后申请相机权限。画面由本机 Camera2 和 ZXing Core 解码，不保存图像。
- 只在点「粘贴配对链接」时读取剪贴板文本。不接受文件、任意网页或非私网 IPv4 地址。
- APK 不申请联网或存储权限，不嵌入 WebView，不保存配对链接。用户确认后将链接交给默认浏览器，后续联网和浏览器记录由浏览器管理。
- ZXing Core 3.5.3 依赖来自 [Maven Central](https://central.sonatype.com/artifact/com.google.zxing/core/3.5.3)，随 APK 附带[许可证](assets/LICENSE-ZXing.txt)。

## 从源码构建

需要 JDK 17 或更高版本、Android SDK Platform 36、Build Tools 35.0.0，以及常见的 Bash、curl、shasum、zip 工具。设置好 `ANDROID_HOME` 或 `ANDROID_SDK_ROOT` 后，在仓库根目录执行以下命令。

```sh
android/build.sh
```

脚本校验依赖 SHA-256，运行链接校验和离线扫码测试，生成并验证 `android/build/SuperA-debug.apk`。可用 `BUILD_TOOLS` 和 `COMPILE_SDK` 指定已安装的版本。临时调试签名保存在本机 `android/build/debug.p12`，不同签名的调试版本不能直接覆盖安装。该调试包不用于商店发布。
