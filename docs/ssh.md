# SSH workspaces · SSH 设备

[中文](#使用步骤)

Open a running SuperA workspace from another trusted computer. Each connection has its own browser origin and one-time pairing link. Use separate terminals to connect several devices at once.

## Quick start

1. On the **remote computer**, start SuperA in the desired project with `supera --port 4317`. Keep that workspace running on its loopback address.
2. On **this computer**, use a trusted OpenSSH alias such as `studio`. Configure the SSH username, port and identity through OpenSSH. Verify the server's host key independently before connecting. The SSH login must work without prompts.
3. Run the following commands in an interactive terminal.

```sh
supera ssh add studio
supera ssh add build-box --port 5050
supera ssh list
supera ssh connect studio
```

Open the displayed link in a trusted browser **on this computer** within two minutes. Anyone who redeems it can read conversations, access files and operate the remote terminal. Keep the link private. Pairing lasts at most one hour.

Check the browser tab and the bottom of the sidebar before running a command. Both show the destination, for example **SSH · studio**. The local Mac launcher is hidden for remote devices.

Press **Enter** or **Ctrl+C** in the connecting terminal to revoke the link and close the tunnel, including active WebSockets. Closing the browser tab alone does not stop the connection. The remote workspace keeps running. Use `supera ssh remove studio` to forget a saved alias. Remove and re-add it to change the remote SuperA port.

### Manage saved devices

On the local computer, open **Settings → Extensions → Devices & access → SSH devices**. Enable the extension and choose **Manage devices**. Refresh after adding a device with the CLI. The list reads aliases and remote SuperA ports from the same state directory as the workspace. Copy the command and run it in the terminal to connect. Opening the list does not start SSH or check whether a device is online.

### If the connection drops

- If SSH is still connected, restart the remote SuperA workspace on the same port and choose **Reconnect**. Keep the tab open to preserve unsent text. Reconnect checks the remote landing page, without resending your draft or starting a polling loop.
- If the terminal reports a lost connection, an expired link or a system pause, run `supera ssh connect studio` again and open the new link. Check the target session before resending any message whose delivery was uncertain.
- If cleanup is incomplete, check the local SSH processes for that connection. Each connection uses its own private temporary directory. Other connected devices and the remote workspace stay active.

## Requirements and boundaries

- Use Node.js 22+ on macOS, Linux or WSL2 with a recent `/usr/bin/ssh` supporting control sockets and stream-local forwarding. Run from a checkout with `node bin/supera.mjs ssh --help`.
- The selected SSH account must be allowed to forward to the remote SuperA listener at `127.0.0.1`. The `--port` flag sets that web port (1024–65535, default 4317). SSH transport settings come from the system client. Use only trusted SSH configuration, including any configured proxies or local hooks.
- Only `connect` starts SSH. It uses host-key checking, batch authentication, a dedicated nonpersistent SSH master and one private Unix socket. No remote installer, login shell, agent forwarding or additional configured port forwards are requested. The browser listener binds to a randomly assigned port on `127.0.0.1`. Browser traffic is local HTTP. OpenSSH encrypts traffic between computers.
- The registry stores just the alias and port under `$SUPERA_HOME/ssh-devices/`. The default home is `${XDG_STATE_HOME:-$HOME/.local/state}/supera`. The browser grant is shared by tabs in the same browser profile. Cookies can travel between ports on the same host. Use a trusted computer and local services, and a separate private browser window for sensitive projects.
- If login fails, verify the host key and noninteractive login in OpenSSH. If the workspace fails to open, check the remote web port, forwarding permissions and that SuperA is running.

## 使用步骤

1. 在远端电脑的项目目录运行 `supera --port 4317`，保持服务运行。无需开放 SuperA 的公网或局域网端口。
2. 在本机通过系统 OpenSSH 配好可信别名，例如 `studio`，核验主机密钥并确保可免交互登录。用户名、SSH 端口和身份由 OpenSSH 管理。仅使用你信任的配置，包括代理和本机脚本。
3. 运行 `supera ssh add studio` 保存设备，`supera ssh list` 查看设备，`supera ssh connect studio` 发起连接。远端 SuperA 如果使用其他端口，添加时用 `--port 5050` 指定，支持 1024–65535。
4. 两分钟内在**本机浏览器**打开一次性链接。配对后可查看远端会话、操作终端和访问文件。请勿分享链接或录屏。连接多台设备时，每台单独开一个终端。
5. 执行命令前，核对浏览器标签和侧栏底部的设备名，例如 **SSH · studio**。远程页面隐藏「在 Mac 打开」入口。
6. 在对应终端按回车或 Ctrl+C 撤销授权并关闭连接。只关网页会保留连接，最长授权一小时。断开后远端服务继续运行。用 `supera ssh remove studio` 删除本机记录，不影响已建立的连接。调整端口时先移除再添加。

### 管理已登记的设备

在本机打开「设置 → 扩展 → 设备与权限 → SSH 设备」，开启后点「管理设备」。用命令行登记后，点「刷新」查看与当前工作区共用状态目录的别名和远端 SuperA 端口。复制连接命令，在终端执行即可连接。打开列表不会启动 SSH 或检测设备是否在线。

### 断线后如何恢复

- 如果 SSH 还连着，请在远端用原端口重新启动 SuperA，再点「重新连接」。保持标签页打开可保留未发送的草稿。重连只检查远端首页，不会重发消息或持续轮询。
- 如果终端提示意外断线、授权到期或系统休眠，请重新运行 `supera ssh connect studio`，打开新链接。投递结果不明确时，请先核对目标会话，再决定是否重发。
- 如果提示未能完成清理，请检查该连接对应的本机 SSH 进程和临时目录。各设备使用独立目录，断开一台不影响其他连接。

本机支持 macOS、Linux 和 WSL2，需 Node.js 22+ 及支持控制套接字和 Unix 套接字转发的新版 `/usr/bin/ssh`。只在执行 `connect` 时联网。SSH 账号需能转发到远端的 `127.0.0.1`。远端无需额外安装程序，连接不会启动远端 shell。浏览器在本机通过随机回环端口配对，两台电脑之间由 SSH 加密传输。设备目录只保存别名和端口，不保存密码或密钥。

同一浏览器配置下的标签页共用配对授权。浏览器可能把 Cookie 发给同一主机的其他端口。请仅在可信电脑和可信本地服务环境中使用，敏感项目建议单独开隐私窗口。
