# SuperA for iPhone and iPad

**直接在真机上使用**，请看 [Safari 添加到主屏幕（PWA）](../devices/README.md#iphone--ipad)。无需 Xcode 或开发者会员。下文介绍原生客户端。

这个轻量客户端连接同一局域网里运行的 SuperA Mac 版。扫码、配对和连接管理用 SwiftUI 与 AVFoundation 实现。会话、智能路由和终端使用 Mac 当前提供的工作台，在 WKWebView 中运行。手机无需安装模型、命令行工具或第三方 SDK。

## 连接

1. 两台设备接入可信的同一局域网。在 Mac 上打开 SuperA，按 **⇧⌘M** 开启手机访问。
2. 在 iPhone 或 iPad 点「扫描二维码」，允许相机和本地网络访问。也可在复制链接后主动点「粘贴配对链接」。仅在此时读取剪贴板。
3. 右上角的菜单可断开或重新扫码。若只是短暂掉线，可在工作台点「重新连接」。如需立即撤销共享，请在 Mac 上关闭手机访问。

**只在可信网络使用。** 连接采用明文 HTTP 和 WebSocket，拥有配对权限的设备能查看会话和操作终端。二维码相当于一次性密码，不要转发或截图分享。手机断开会销毁本机临时网页数据。Mac 端的共享期限和撤销由 Mac 管理。

## 构建

需要完整 Xcode 和 iOS SDK，最低部署版本为 iOS 16。没有外部依赖。保留仓库目录结构，打开 `ios/SuperA.xcodeproj`，选择共享方案 `SuperA`。构建阶段自动读取 `public/icon-512.png` 并生成不含透明通道的 AppIcon。

在仓库根目录可无签名构建模拟器应用。

```sh
xcodebuild -project ios/SuperA.xcodeproj -scheme SuperA \
  -configuration Debug -sdk iphonesimulator \
  -destination 'generic/platform=iOS Simulator' \
  -derivedDataPath "${TMPDIR:-/tmp}/SuperA-iOS" \
  CODE_SIGNING_ALLOWED=NO build
```

模拟器可以通过粘贴链接配对。相机扫码、系统本地网络授权、软键盘与终端输入请用真机验证。真机安装需要在 Xcode 选择自己的签名团队和可用的 Bundle Identifier。

## 开发验证

`sh ios/test.sh` 可在支持 macOS 13 的命令行开发工具上运行。它检查工程、图标和 Swift 语法，用 macOS WebKit 编译共享容器，并在进程内模拟配对响应，覆盖恶意链接、私网范围、Cookie 与网络规则。它不会打开摄像头、访问现有会话或请求签名。

地址必须精确匹配 Mac 生成的 RFC 1918 IPv4、端口和 43 个 URL 安全字符组成的配对码。原生网络会话只向该地址的 `/_pair` 提交一次配对码，拒绝重定向和认证挑战。工作台拿到的是独立的临时 HttpOnly Cookie，浏览器地址不含配对码。顶层导航只允许原工作台首页，内容规则限定同一主机和端口。应用不使用中继，也不把配对码或 Cookie 写入偏好设置或钥匙串。
