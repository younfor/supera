# 从电脑连接手机 · Phone pairing

同一个 SuperA 工作区可临时连接手机浏览器、Android 或 iOS 客户端。普通启动始终只监听本机。Mac 版可以直接开启共享，其他平台也可使用下面的命令。

**手机获得整个工作区和终端的操作权限。** 传输使用明文 HTTP。同一网络上的人可能截获会话和命令。请勿在公共 Wi-Fi、远程共享终端、录屏、日志采集或端口转发环境中使用。

## iPhone / iPad

**用 Safari 添加到主屏幕（PWA）**，无需安装 iOS 软件包、配置签名或加入 TestFlight。

1. 让手机和 Mac 接入同一可信局域网。打开 Mac 版 SuperA，按 **⇧⌘M**，选择网络，点「开启扫码」。
2. 在 2 分钟内用 iPhone 或 iPad 系统相机扫描配对码，用 **Safari** 打开，等工作台出现。
3. 在 Safari 点「分享」→「添加到主屏幕」。如果看到「作为网页 App 打开」，保持开启，再点「添加」。以后从桌面点 **SuperA**。工作台侧栏也有安装指引。

使用期间保持电脑唤醒并开启共享。关掉已配对的面板不会断开连接。按 **⇧⌘M** 可随时「停止共享」。每次只允许一台设备，授权最长 1 小时。网页应用需要连接电脑，不能离线操作终端。

- **刚添加就提示配对，或授权已结束**：先在 Mac 停止旧共享，再开启扫码。从主屏幕打开 SuperA，点「拍摄配对码」，拍下完整的新二维码。照片在本机识别。也可手动粘贴当前地址的配对链接。请勿转发链接或二维码。
- **网络短暂中断**：恢复 Wi-Fi 后点「重新连接」。如果需要「重新配对」，请先保存未发送的文字。
- **图标打不开**：确认电脑已开启共享。系统优先使用原地址和端口 47632。电脑 IP 改变或此端口被占用时，请用系统相机重新扫码并重新添加图标。

## 命令行连接

电脑需要 Node.js 22+、`hc` 和可用的原生工具。在仓库根目录运行：

```sh
npm ci
npm ci --prefix devices --ignore-scripts
node devices/share.mjs
```

1. 先关闭写入同一工作区的其他 SuperA 服务，保留原生终端。此命令使用原来的 `SUPERA_HOME`，启动独立的本机服务。要同时使用电脑浏览器，请打开配对后终端显示的本机地址。
2. 选择和手机处于同一子网的 Wi-Fi 或有线网卡，确认地址后输入 `yes`。直接回车可取消。
3. 在 2 分钟内用手机相机或 SuperA 的扫码入口扫描二维码。一次只允许一台设备配对。需要链接时可用 `--link`。二维码依赖未安装或终端太小时也会显示链接。二维码和链接具有同等权限，请勿转发。
4. 保持终端开启。按回车或 Ctrl+C 可撤销配对并关闭本次服务。配对超时、授权满 1 小时、所选网卡地址变化或长时间挂起时也会停止。断开连接不会撤回设备已收到的数据。

```sh
node devices/share.mjs --help
node devices/share.mjs --list
node devices/share.mjs --interface en0
node devices/share.mjs --link
```

只支持常规以太网或 Wi-Fi 网卡上的私网 IPv4。若连接失败，请检查防火墙、设备隔离及本机网络权限。WSL 2 的默认虚拟网络通常无法从手机直接访问。请在有同子网地址的 Linux 或 macOS 主机运行。请勿向公网暴露端口。

## English

**iPhone and iPad Home Screen web app.** Connect to the same trusted LAN as the Mac. In SuperA on the Mac press **⇧⌘M** and select **Show QR Code**. Scan with Camera within two minutes, open in Safari and wait for the workspace. Choose **Share → Add to Home Screen**, leave **Open as Web App** on if offered and tap **Add**. No Apple developer membership or TestFlight is required.

Keep the computer awake and sharing. If the icon asks for a new pairing, stop the previous share, show a fresh code and photograph it inside the web app. The photo is decoded locally. Reconnect after a brief interruption. Save drafts before pairing again. If the address changes or port 47632 is unavailable, rescan with Camera and add the new address. No offline terminal access.

Run the commands above from a source checkout with Node.js 22+, herdr-core and your agent tools. Install the optional, separately locked QR helper with `npm ci --prefix devices --ignore-scripts`. Without it, the interactive terminal shows a single-use link. No cloud QR service is used.

**Trusted private LAN only.** HTTP traffic is unencrypted. A paired device can read sessions and control terminals. Avoid shared or recorded terminals, public networks and port forwarding. Use a physical interface on the same IPv4 subnet. WSL's default virtual network may be unreachable from a phone.

Choose an adapter and type `yes` to start. Scan within two minutes. The phone can connect for up to one hour. Press Enter or Ctrl+C to revoke access. Use the local URL shown after pairing for concurrent desktop access. Only one SuperA service should write the same workspace.

Tests use synthetic network interfaces and loopback sockets only.

```sh
node --test test/devices.test.mjs test/lan.test.mjs
```
