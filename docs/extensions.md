# Adding a bundled extension

SuperA loads browser features from a fixed catalog. Add a file under `public/extensions/`, an explicit asset entry in `server.mjs`, and a record in `public/extensions.mjs`. Use a stable ID, a short user-facing title and description, and a literal dynamic import. Use `chatImpact` for features on the conversation path. It explains the phase and behavior without guessing the latency. Do not resolve modules from conversation content or user-supplied paths.

## Standard features and optional extensions

New browser extensions start enabled when the user has no saved preference. Omit `defaultOn` for this behavior. Set `defaultOn: false` for an explicit opt-in. A saved switch always takes precedence.

新增扩展默认开启。用户手动关闭后，重启和升级都会保留选择。已有扩展沿用原有默认值。工作区扩展等待服务器确认开关状态后再加载。

Use an optional entry for a feature with its own switch. Users can choose **Pin** to move it to **Appearance & preferences** and prioritize it at the next startup. Moving it back preserves the switch. Both locations enforce compatibility and permission checks.

Set the optional entry’s `group` to `routing` (Sessions & routing), `collab` (Collaboration & handoff), `project` (Projects & terminals), `devices` (Devices & access) or `general` (Input & preferences). See the [extension groups](guide.md#optional-tools).

可选扩展的 `group` 决定它在[扩展设置](guide.zh-CN.md#可选扩展)中的位置。会话与路由用 `routing`，协作与接续用 `collab`，项目与终端用 `project`，设备与权限用 `devices`，输入与偏好用 `general`。

Entries marked `core: true` provide [standard features](guide.md#standard-features). They have no switch or pin control. Old pins are ignored. An explicit `off` from a previous version still applies until the user restores these features in **Appearance & preferences**. The extension filter is always available and loads on the first visit to **Extensions**.

[常用功能](guide.zh-CN.md#常用功能)在目录中标记为 `core: true`，默认可用，没有独立开关，旧版中点过「内置」的常用功能也不再单列。旧版明确关闭的功能保留原偏好，可在「外观与偏好」中一并恢复。「扩展筛选」始终可用，首次打开「扩展」时才加载。可选扩展仍有开关，点「内置」可移到「外观与偏好」并优先加载。

## Browser API v1

Set `apiVersion: 1` in the catalog and export `const apiVersion = 1` from new modules. Omitted versions mean v1 for existing modules. This integer tracks the browser API independently of SuperA releases. Keep additions backward compatible and bump it for breaking changes. The host checks the catalog before import and the module before activation.

Export `activate({ apiVersion, signal })`. Only code block tools receive `onMarkdown` and only session suggestions receive `onSuggestions`. Bundled modules share a JavaScript environment. These hooks limit accidental interference and provide lifecycle management. They do not sandbox third-party scripts. Activation may be asynchronous. Register DOM listeners with `{ signal }`, clean up elements and timers on abort, and check `signal.aborted` after awaiting work. Disabling or restarting creates a clean boundary between activations.

An incompatible module, failed import, rejected activation or failed host-registered rendering callback pauses that extension in the current tab. The saved preference stays intact. For an optional extension, Settings shows the reason. Toggle it off and on to retry a transient failure. For a standard feature, check the browser console and reload to retry. Update and reload for an incompatible API. If a server omits a workspace extension, the client disables its controls until support returns. Bundled modules share the page, so handle errors in independent DOM listeners, timers and background tasks inside the module.

`onMarkdown(decorate, signal)` visits visible Markdown bodies on activation and runs when a new body is rendered. Keep decorators idempotent. Avoid subscribing to every DOM mutation or adding work to the terminal data stream. Keep user text as text nodes. The code block tools and the quote action show the two patterns.

A setting that controls server-side behavior needs a server-side check too. Cross-tool handoff keeps its switch in the private workspace directory so all tabs see the same policy. Previously linked turns can still be read when new transfers are disabled.

For optional workspace readers, add an explicit loader to [`src/workspace/workspace-extensions.mjs`](../src/workspace/workspace-extensions.mjs) and set `workspace: true` in the browser catalog. The server persists a private preference per extension. New catalog entries and readers passed in the second argument of `workspaceExtensions` start enabled. The third argument is for explicit opt-ins. Keep the existing defaults stable so older preference files retain their meaning. Declare `operation: true` only for modules with a per-session operation. These receive `invoke(session, body, signal)`. Declare `readsSession: true` for modules that need `activeSession()`. Invocations use both the caller’s cancellation signal and the extension’s lifetime signal. The server validates the origin, switch and live session, supplies the working directory and cancels pending calls on disable or disconnect. Resolve paths from the session and validate selections against the current data. Keep responses bounded and avoid background reads. See [`workspace-changes.mjs`](../src/workspace/workspace-changes.mjs) for an example.

Test reload and a narrow viewport. For standard features, check defaults, migration of old preferences and restoration. For optional extensions, test both switch states and fast re-enabling during an import. Verify that disabling an extension removes its controls without changing message text or existing drafts.

## Jump to original exchange

In the overview, click a task name or **Follow up** to see that question and answer in the detail pane. Select the down arrow in the task heading to jump to the newest message. This built-in shortcut uses the loaded conversation. It doesn't fetch additional history or change the destination of a message.

汇总模式下，点任务名或「追问」，右栏会定位到对应问答。点任务标题旁的向下箭头可回到最新消息。定位只使用已读取的会话内容，不额外请求历史，也不改变消息的发送目标。

## New reply indicator

When you're reading earlier messages, a completed answer below the visible area can turn **Latest** into **New**. Select it to read from the first line of the new answer. Scroll down to the answer yourself and the indicator clears. Each pane works independently. In a narrow window, look for a dot on the down arrow.

The indicator uses existing conversation updates and runs locally. The detail pane's arrow is provided by **Jump to original exchange**.

回看历史时，如果下方有新的完整答复，「最新」会变成「新回复」。点一下就能从这条回复的第一行开始读。自己往下滚到回复时，提示也会消失。各栏独立显示，窄窗口用向下箭头上的圆点提示。

提示只使用已有的会话更新。右栏箭头由「定位原对话」提供。

## Conversation references

Enable **Settings → Extensions → Sessions & routing → References in combined chat**. In Overview, choose **Reference** under a recent reply. You can also ask to refer to another conversation. Review the source, destination, excerpt, message and attachment count. Sending without the excerpt uses the original routing choice. Cancel to keep editing.

The extension starts off. It considers one visible, completed exchange from the last 30 minutes. The receiving session must be an existing Codex chat in the same working directory. Questions are limited to 120 characters and replies to 320. Review the text yourself, since filtering cannot identify every sensitive detail. The source turn is checked again on confirmation. The excerpt goes to the receiving agent and can persist in its native history. No extra model call is required.

在 **设置 → 扩展 → 会话与路由 → 汇总对话引用** 开启。进入汇总模式，在回复下点「引用」，或明确提到要参考另一个会话。发送前可核对来源、接收会话、摘录、消息和图片数量。选择「不附引用」会沿用原来的发送方式，取消可继续编辑。

默认关闭。每次只引用最近 30 分钟内的一段可见、已完成的问答，接收方限同工作目录下已有的 Codex 会话。问题最多 120 字，回复最多 320 字。请自行核对敏感信息。确认时会重新核对来源，摘录会发给目标助手，并可能保留在目标会话的原生记录中。引用本身无需额外调用模型。
