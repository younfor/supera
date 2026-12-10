# SuperA 原生终端工作区

SuperA 用 [herdr-core](https://herdr.dev/core/) 启动和保留原生 harness 终端。网页直接附着 PTY，使用 xterm.js 显示输出，键盘、粘贴、窗口尺寸和中断信号交给当前终端。切换或关闭页面只解除附着，后台进程仍由 herdr-core 管理。

## 启动

需要 macOS 或 Linux、Node.js 22+，以及 PATH 中的 `hc`。当前验证版本是 `hc 0.1.23`。

```sh
npm ci
npm start
```

打开 <http://127.0.0.1:4317>，选择已安装的 **Codex**、**Claude Code**、**Pi** 或 **Shell**。会话可指定名称和绝对工作目录。启动直接调用已安装的二进制，登录、模型选择和权限确认仍由 harness 自己处理。

- `SUPERA_PORT` 设置本地端口，默认 `4317`。
- `SUPERA_HC` 可以指定 `hc` 的绝对路径。
- `SUPERA_HOME` 设置独立状态目录，默认 `${XDG_STATE_HOME:-~/.local/state}/supera`。SuperA 在自己的 core 配置里禁用自动备注，使用独立的会话、状态和 socket。

## 引擎行为

- 启动传入原生 harness 的可执行文件路径。按键字节通过 [herdr-core 附着流](https://github.com/herdrdev/herdr-core/blob/v0.1.23/schema/README.md#attach-streams) 直达终端。
- 页面仅监听回环地址。新建会话与 WebSocket 接管要求来自同一个本地页面。
- 同一页面一次附着一个终端。关闭 SuperA 的 HTTP 服务后仍可再次启动并附着现存会话。终端退出后，列表显示其退出状态。
- 本阶段通过侧栏选择终端。Qwen4 自动归线是后续接入项。

## 验证

```sh
SUPERA_TEST_NATIVE=1 npm test
```

测试使用独立的 herdr-core 实例和两个临时 Shell，核对原始输入、Ctrl+C、调整尺寸、状态隔离及重启 SuperA 后重新附着。测试结束时清理该实例。
