# SuperA for Android

这是一款轻量的 Android 8.0+ 配对工具。界面跟随手机系统显示中文或英文。扫码、粘贴链接或将纯文本配对链接分享到 SuperA，核对 Mac 地址后，在默认浏览器中继续使用工作区。

## 安装和连接

1. [下载 SuperA.apk 正式签名版](https://github.com/younfor/supera/releases/download/android-v0.2.4/SuperA.apk)。从旧调试版切换时先卸载旧版，手机端偏好设置会重置，Mac 上的会话不受影响。旧 Mac 预览包内仍是调试版本，请优先使用此链接。
2. 让手机和 Mac 连上同一个可信 Wi-Fi。已随附正式 APK 的 Mac 版本也可以按 **⇧⌘M → 下载安卓端**，用手机相机扫码或用浏览器打开复制的链接。链接有效期为两分钟，关闭面板即撤销。该链接只下载 APK，无法访问工作区。安装前请与 Mac 上的 SHA-256 核对。
3. 在 Mac 的 SuperA 按 ⇧⌘M，选择网络并开启扫码。
4. 在 Android 点「扫码连接」，扫描二维码，核对地址后点「在浏览器中连接」。

配对二维码两分钟内有效，只能使用一次。Mac 使用局域网明文 HTTP。配对后可以查看会话并操作终端，请勿在公共网络使用。连接结束时在 Mac 停止共享。

## 自动更新

从 0.2.1 起，首页可以独立开关两个更新来源。

| 选项 | 默认 | 何时检查 |
| --- | --- | --- |
| 连接时检查更新 | 开启 | 核对地址并点「在浏览器中连接」后，只向这台 Mac 查询随附版本。无需外网，检查失败会继续连接。 |
| 从 GitHub 检查更新 | 关闭 | 开启时立即检查，之后回到首页前台时每 6 小时最多自动检查一次。无需配对或登录。在开关下点提示可手动检查。 |

检测到同签名的更高版本时，会自动下载不超过 8 MiB 的 APK 到应用私有缓存，并核对大小、SHA-256、包名、版本和签名。GitHub 更新就绪后，点首页「查看更新」再选择「安装更新」或「暂不安装」。从 Mac 获取更新时，可以选择「先连接」。首次安装可能需要在 Android 设置中允许此来源，返回后再点一次「安装更新」。安装始终需要系统确认。

应用不在后台轮询。扫码、粘贴配对或离开首页会中止正在进行的 GitHub 检查。连接工作区仍需 Mac 保持唤醒，并与手机连上同一可信网络。

从 0.2.3 起使用独立的正式证书。正式版只读取独立的安卓更新清单，旧版的 preview.json 保留供原有调试版查询。

## 隐私

- 只在点「扫码连接」后申请相机权限。画面由本机 Camera2 和 ZXing Core 解码，不保存图像。
- 只在点「粘贴配对链接」时读取剪贴板文本。不接受文件、任意网页或非私网 IPv4 地址。
- 局域网更新只访问你确认的私网 IPv4 地址，禁用 HTTP 重定向和代理。更新接口使用单独的令牌，不会兑换工作区配对码。
- 只有打开 GitHub 检查才会访问[公开版本清单](https://raw.githubusercontent.com/younfor/supera/android-releases/manifest.json)和 SuperA 发布资产。GitHub 会收到常规 HTTPS 请求，包括来源 IP。请求不会携带配对码、局域网地址、相机画面或剪贴板内容。
- 不申请共享存储权限，不嵌入 WebView，不保存配对链接。工作区交给默认浏览器打开。
- ZXing Core 3.5.3 依赖来自 [Maven Central](https://central.sonatype.com/artifact/com.google.zxing/core/3.5.3)，随 APK 附带[许可证](assets/LICENSE-ZXing.txt)。

## 从源码构建

需要 JDK 17 或更高版本、Android SDK Platform 36、Build Tools 35.0.0，以及常见的 Bash、curl、shasum、zip 工具。设置好 `ANDROID_HOME` 或 `ANDROID_SDK_ROOT` 后，在仓库根目录执行以下命令。

```sh
android/build.sh
```

脚本校验依赖 SHA-256，运行链接校验、离线扫码、更新来源和文件校验测试，生成并验证 `android/build/SuperA-debug.apk`。可用 `BUILD_TOOLS` 和 `COMPILE_SDK` 指定已安装的版本。临时调试签名保存在本机 `android/build/debug.p12`，不同签名的调试版本不能直接覆盖安装。该调试包不用于商店发布。

## 正式签名与分发

安卓版本独立于桌面版。更新 `AndroidManifest.xml` 中的 versionName 和 versionCode，完成本地测试后将主分支和对应标签一起推送。例如在准备好下一版 0.2.5 时执行以下命令。

```sh
bash android/build.sh --unsigned
git push --atomic origin HEAD:main HEAD:refs/tags/android-v0.2.5
```

GitHub Actions 校验标签与 main 提交，运行测试，在隔离的 `android-release` 环境签名。该环境仅允许安卓版本标签，使用 `SUPERA_ANDROID_STORE_B64` 和 `SUPERA_ANDROID_STORE_PASSWORD`。签名密钥为独立 PKCS12 文件，别名为 `supera-release`。仓库只记录公开证书的 SHA-256 指纹 `android/release.sha256`。请离线备份原密钥及密码，不要提交至仓库。

签名通过后自动发布 `SuperA.apk`、`manifest.json` 和 `SHA256SUMS`，核对发布文件后再更新 `android-releases` 分支的清单。桌面发布流程会下载对应版本并校验签名和每个 APK 文件，只有校验成功的正式包才随 Mac 分发。PR 运行无签名构建与测试。

本地正式构建使用 `bash android/build.sh --release`。将 `SUPERA_ANDROID_KEY_DIR` 指向含有 `release.p12` 和 `pass` 的私有目录。缺失密钥或证书不符时构建失败。随 Mac 打包可执行 `SUPERA_ANDROID_DIR="$PWD/android/build/release" npm run build:dmg`。
