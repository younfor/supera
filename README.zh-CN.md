# SuperA 原生终端工作区

SuperA 用 [herdr-core](https://herdr.dev/core/) 启动和保留原生 harness 终端。网页直接附着 PTY，使用 xterm.js 显示输出，键盘、粘贴、窗口尺寸和中断信号交给当前终端。切换或关闭页面只解除附着，后台进程仍由 herdr-core 管理。

## 启动

需要 macOS 或 Linux、Node.js 22+，以及 PATH 中的 `hc`。当前验证版本是 `hc 0.1.23`。

```sh
npm ci
npm start
```

打开 <http://127.0.0.1:4317>，选择已安装的 **Codex**、**Claude Code**、**Pi** 或 **Shell**。新建会话默认沿用当前会话的工作目录。首次启动使用 SuperA 的启动目录。需要切换时，点击「选择文件夹」在本机目录中浏览。登录、模型选择和权限确认由原生 harness 处理。

- `SUPERA_PORT` 设置本地端口，默认 `4317`。
- `SUPERA_HC` 可以指定 `hc` 的绝对路径。
- `SUPERA_CODEX` 可以指定 Codex CLI 的绝对路径，适用于同时安装了多个版本的机器。
- `SUPERA_HOME` 设置独立状态目录，默认 `${XDG_STATE_HOME:-~/.local/state}/supera`。SuperA 在自己的 core 配置里禁用自动备注，使用独立的会话、状态和 socket。

## 智能归线

在底部的全局输入框提问。路由模型根据当前会话、候选标题和简短任务摘要自动决定续聊、切换到其他会话或新建。续聊在当前会话原地投递。归线到另一个会话时会先播放切换动效，投递原文在后台进行。缺少可靠目标的独立问题会新建会话并自动切过去。

上下拖动输入区上沿的分隔条，可调整输入框高度。聚焦分隔条后也可用上下方向键调整，双击分隔条可恢复默认高度。

全局输入框支持粘贴 PNG、JPEG 和 WebP，可先预览和移除，再发送图片或图文。每次最多 4 张，单张 5 MiB，合计 10 MiB。路由模型只处理文字。Codex 收到原生图片，Claude Code 用本地文件引用，Pi 可把图片路径填入终端提交。本地图片副本存放在 SuperA 的私有临时目录，超过 7 天的副本会在后续准备图片时清理。

路由连接 OpenAI 兼容的 Chat Completions 接口。例如，本机运行 Qwen4 时可以这样启动。

```sh
SUPERA_ROUTE_BASE_URL=http://127.0.0.1:8000/v1 \
SUPERA_ROUTE_MODEL=qwen4-35b-a3b \
npm start
```

- 默认路由模型为 `qwen4-35b-a3b`。需要认证的接口可通过环境变量 `SUPERA_ROUTE_API_KEY` 提供密钥。
- 模型接收消息原文和有限的会话信息。本机模型可以参考近期 Claude 会话显示的简短 recap。终端滚屏留在本地。投递成功后显示目标工具、会话和原文预览，未发送时保留输入。
- 本机模型获得任务线索后会在后台首次命名。已有自动标题的会话至少间隔 30 分钟才会让模型重评，有新线索才会触发。同主题的追问沿用原标题，手填名称优先。
- 侧栏按可折叠的任务文件夹显示会话，行内标注各自的 harness。本机模型结合任务和工作目录中最近的项目清单或 README 简介，优先复用同一项目或同类工作的文件夹。旧会话也会异步补归类，线索不足时显示在「未归类」。已退出的会话可在「已退出」中展开查看。
- 点击侧栏会话或会话标题旁的铅笔可重命名。手动保存的标题会保留，自动命名不再更新它。
- 侧栏会话行的归档按钮会将会话移出默认列表和智能归线候选。在左下角「设置」打开「显示已归档会话」，即可查看和恢复会话。显示偏好保存在当前浏览器。能核实原生线程的空闲 Codex 会话会同步归档其历史。Claude Code 本地 CLI、Pi 和无法核实线程的会话保留原生历史，由 SuperA 归档。
- 已就绪的 Codex 聊天会话可直接接收原文。确认 Claude Code 的原生输入框为空时，单行普通消息会提交到终端。Claude 工作中会按原生 Enter 的行为排队，SuperA 显示「等待 Claude 处理」。待确认、已有输入或无法核验输入框时保留草稿。herdr-core 0.1.23 的条件发送支持 `idle` 和 `working`。

## 聊天与原生终端

用支持 App Server Unix socket 的 Codex 新建会话。终端栏的「聊天 / 终端」可原地切换，两个视图共享同一个 PTY 和 Codex 线程。聊天展示会话消息，全局输入框会将归线后的原文通过 `turn/start` 发送到可用的 Codex 会话。SuperA 使用 harness 原生接口，不安装 hooks 或修改 harness 提示词。[Codex App Server](https://learn.chatgpt.com/docs/app-server#connect-the-cli-terminal-ui)

底部输入框在两个视图都可用，按回车会智能归线。切换会话后会聚焦这个全局输入框。终端附着后，点击终端可直接输入、粘贴和操作审批，滚轮也可直接使用。

## 手机端

没有单独的移动版：同一台机器上用手机打开 `http://<机器地址>:4317` 即可，768px 以下自动切换布局。

- 会话列表变成抽屉：点左上角按钮，或从屏幕左缘右滑打开；左滑或点遮罩关闭。抽屉顶部是会话搜索。
- 输入框固定在底部、避开手势条；键盘弹出时用 `visualViewport` 收缩终端高度，不会把输入区顶出屏幕。
- 终端有独立查找栏（xterm.js search addon），支持上一条 / 下一条。
- `↵` 发送、`⇧↵` 换行、`↑` 取回上一条消息；图片按钮直接调系统相册。
- 「设置」会在当前浏览器记住主题：峡湾蓝（默认）、石墨、松针绿、暮紫。经典 Herdr 黄和浅绿仍可选；旧版 Codex（`black`）偏好显示为低彩石墨，不会改写旧存储值。工作区、浏览器 `theme-color` 和终端共用配色，状态色含义不变。添加到 iOS 主屏幕后，实际状态栏样式仍由 iOS 控制。
- 视图切换、抽屉、图片预览和终端光标闪烁跟随系统的「减少动态效果」设置。
- 在 Safari 或 Chrome 里「分享 → 添加到主屏幕」即可全屏运行，manifest 与图标由 SuperA 自己提供，不需要 Service Worker。

效果图见 [README.md](README.md#mobile) 的 Mobile 一节。

## 引擎行为

- 启动传入原生 harness 的可执行文件路径。按键字节通过 [herdr-core 附着流](https://github.com/herdrdev/herdr-core/blob/v0.1.23/schema/README.md#attach-streams) 直达终端。
- 页面仅监听回环地址。新建会话与 WebSocket 附着要求来自同一个本地页面。
- 同一页面一次附着一个终端。关闭 SuperA 的 HTTP 服务后仍可再次启动并附着现存会话。终端退出后，列表显示其退出状态。
- 通过侧栏选择会话。状态和 PTY 仍由 herdr-core 托管，Codex 聊天经会话自己的本地 App Server 连接。

## 验证

```sh
SUPERA_TEST_NATIVE=1 npm test
```

测试使用独立的 herdr-core 实例和两个临时 Shell，核对原始输入、Ctrl+C、调整尺寸、状态隔离及重启 SuperA 后重新附着。测试结束时清理该实例。

聊天联调用 Codex 0.175.0、本地模型模拟器和 Chromium 核对原文提交、同一线程回读及切回原生终端。

路由单测覆盖模型决策校验、不可用时手动选择和重复请求去重。另用本机 Qwen4、Chromium 和隔离的 herdr-core 测试了短句续接、跨会话切换、自动命名及原生草稿保留。
