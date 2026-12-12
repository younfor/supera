# 从电脑连接手机 · Phone pairing

同一个 SuperA 工作区可临时连接手机浏览器、Android 或 iOS 客户端。普通启动始终只监听本机。需要连接时，在可信的私有网络上单独运行下面的命令。

**手机获得整个工作区和终端的操作权限。** 传输使用明文 HTTP。同一网络上的人可能截获会话和命令。请勿在公共 Wi-Fi、远程共享终端、录屏、日志采集或端口转发环境中使用。

## 开始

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

Run the commands above from a source checkout with Node.js 22+, herdr-core and your agent tools. Install the optional, separately locked QR helper with `npm ci --prefix devices --ignore-scripts`. Without it, the interactive terminal shows a single-use link. No cloud QR service is used.

**Trusted private LAN only.** HTTP traffic is unencrypted. A paired device can read sessions and control terminals. Avoid shared or recorded terminals, public networks and port forwarding. Use a physical interface on the same IPv4 subnet. WSL's default virtual network may be unreachable from a phone.

Choose an adapter and type `yes` to start. Scan within two minutes. The phone can connect for up to one hour. Press Enter or Ctrl+C to revoke access. Use the local URL shown after pairing for concurrent desktop access. Only one SuperA service should write the same workspace.

Tests use synthetic network interfaces and loopback sockets only.

```sh
node --test test/devices.test.mjs test/lan.test.mjs
```
