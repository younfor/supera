# SuperA user guide

[Overview](../README.md) · [中文版](guide.zh-CN.md) · [Mac app](mac.md)

To use the light theme from the feature demos, choose **Settings → Appearance & preferences → Theme → Gallery**. The default is Obsidian.

## Workspace features

- **Native terminals.** Keyboard, paste, resize and interrupt bytes go straight to the harness through herdr-core's attach streams. Closing the page detaches; the process keeps running.
- **Follow the task.** The composer stays put as the page follows the actual task selected by the router. Topics retain separate native histories. A new Codex task can receive the first message as soon as its thread is ready. Approval prompts keep the draft intact.
- **Combined chat.** Next to **Smart chat**, open **Follow** and choose **Combined chat** to see recent Codex and verified Claude Code turns together. Choose **Follow up** to direct just your next message to one task. Sending opens task details on the right or, on narrow screens, below the overview. This pane keeps a separate draft for each task. Reply here to bypass routing or choose **Terminal** to interact with the same process. The main composer still routes across tasks.
- **Revisit an exchange.** Click the task name below an earlier question. The detail pane highlights that exchange while the overview keeps your reading position and draft. Each pane has its own down arrow to jump to the latest message without scrolling the other pane.
- **Read a new reply from the start.** While you're reading earlier messages, select **New** or the down arrow with a dot to see the first line of the new reply.
- **Keep a follow-up on target.** Select **Follow up** in the overview. The recipient stays with your draft as you change views. Click × next to the name to remove the recipient and keep your text.
- **Swap drafts.** If a send fails while you’re writing the next message, **Swap draft** brings back the original text, images and recipient. Your new draft stays available. In the detail pane, expand **Draft kept** to recover or dismiss individual messages. The list lasts until you leave the page. Swapping never sends a message.
- **Check before resending.** When a delivery receipt is missing, a second attempt prompts you to check the conversation. Choose **View target session** if it’s still available. **Checked** keeps the draft in the editor until you send it yourself. This page remembers up to 12 uncertain deliveries. Reloading clears those reminders.
- **Resize the panes.** Drag the divider vertically on narrow screens or horizontally on wide screens. The browser remembers the split ratio and desktop widths separately. Double-click a divider to reset it.
- **Chat and terminal.** Compatible Codex sessions use native App Server text events with history polling as a fallback. Expand the progress line to see recent searches, page paths, filenames and short command labels. The last six rows appear first. Longer captions expand on click. Codex mouse reporting in full-screen mode uses the displayed row height to translate trackpad deltas. Claude Code uses per-process lifecycle hooks to identify the active local transcript. SuperA keeps up to 24 recent turns in chat and reads new records as they arrive. When Claude takes a follow-up during a running turn, chat shows it as a separate message with its own timestamp. The turn keeps one progress line. Large tool results are omitted from the progress view. The recent model name comes from the local Claude Code catalog when the ID matches exactly or differs only by a unique `[1m]` suffix. Native prompts remain interactive in the terminal. Antigravity CLI and TRAE CLI use the active terminal’s native conversation. New Pi sessions use a unique file assigned at launch. For older Pi sessions, the workspace, launch time and a delivered question or visible exchange must identify a single local record. Chat updates as the CLI writes its local history, showing up to 24 recent turns. When SuperA cannot verify the session, check Terminal. SuperA never chooses a conversation by folder or timestamp alone. For Pi and TRAE, send a single line of text from Chat. Commands, multiline input, sign-in and permission prompts stay in Terminal.
- **Antigravity CLI.** Choose Antigravity in a new session and optionally select a model from `agy models`. A first lookup can take up to 30 seconds. Use **Retry** if it times out. SuperA saves the last successful list privately on this device. For up to seven days, the picker can show it immediately after a restart under **Local cache**. SuperA refreshes it in the background for the next time you open the picker. Starting a session with a specific model requires a successful CLI lookup in this run within the last minute. SuperA reads the active model and effort from the native footer when available. Send plain text, including multiple lines, to an empty prompt when idle or after a completed turn. SuperA checks the pasted text before pressing Enter for multiline messages and follow-ups after a completed turn. If the terminal folds part of the paste, review the terminal before retrying. For sign-in, trust, busy terminals and commands, SuperA keeps a draft. Review any prompt in the terminal before resuming.
- **Antigravity in other tools.** In Claude Code, Codex or Pi, the Antigravity catalog enables only unique routes in the current session that match the provider, native model ID and effort. **Other sources** lists same-name alternatives separately. Each uses the selected source’s quota and settings.
- **Terminal links.** Hover over a web address or a labeled terminal link (OSC 8) to check its destination. Click to open it in your default browser on Mac or a new tab on the web. Dragging to select text does not open a link. Only HTTP and HTTPS links without embedded credentials are supported.
- **Automatic switches.** In Follow mode, your message appears immediately with the usual progress line below it. SuperA checks the destination in the background and sends only after it has a match. A follow-up stays in place. When another task is confirmed, the bubble flies to the sidebar and the destination opens from the center. You can type the next draft or press Esc to cancel while routing. A stop button appears after 1.2 seconds. Manual switches, disabled animations and Reduce Motion skip the flight.
- **Return to your last tab.** In Follow mode, reopening SuperA returns to the last open task if it is still available. This device remembers Chat or Terminal separately for each regular session. Temporary sessions are excluded.
- **Routing from Terminal.** “Direct terminal” means your keystrokes go to the active tool. Choose “Auto-routing” in the header to open and focus the shared composer with your draft intact. In Follow mode, sending from this composer keeps Terminal open even when the message goes to another session.
- **Title suggestions.** Click the sparkle next to the title in Chat or Terminal to generate an editable suggestion. You can also open Rename from the sidebar pencil or session menu and choose **Suggest title** or **Suggest name**. For a session, the category model receives excerpts from the last four user questions and their replies. If no usable turns are available, it uses the saved title and task excerpt. Category suggestions use only up to eight session titles. It follows the router by default and may use provider quota. Edit or undo the suggestion before clicking **Save**.
- **Delivery mode.** Use the menu beside the session title to switch between automatic routing and sending only to the current session.
- **Session tool.** The bottom left of the composer shows the current tool. If you choose a different default for new tasks, it appears alongside the current tool. With auto-routing, the model picker then shows the new tool’s workspace default. A model, reasoning level or Fast setting selected here applies only to new tasks using that tool in this workspace. Follow-ups keep their session model. Choose Auto to clear the preference. Use the handoff action to continue the current conversation with a different tool.
- **New session model.** Click **+** in the sidebar. As in chat, choose a tool at the bottom left of the composer and a model at the bottom right. Supported Codex models also show a lightning bolt for Fast mode and a reasoning level. Use the controls beside the title to choose a workspace or open the terminal. These choices apply only to this new session. Changing tools or workspaces resets the model and keeps your draft.
- **Models.** Click the model name in the composer. Search by name, ID or provider, or filter by plan, third party or local configuration. Models with the same name share a row. Expand it to choose a specific provider and ID. Escape returns to the filtered results. A single match can be selected directly.
- **Speed and effort.** In supported Codex sessions, click the bolt for standard or Fast speed and the effort label to change reasoning effort. A lit bolt means Fast is enabled and may increase usage. Both controls affect only the current session.
- **Sources.** Open **All sources** to filter by provider, native settings or Magpie, or browse another installed catalog. Browsing preserves the session, its history and your draft. Changing category or catalog resets the source filter. The original harness must list one unambiguous match. Other entries are marked **View only**. Codex prefers a live session in the same directory. It can also read the installed CLI’s model list and profiles, showing a labeled local cache while the lookup runs.
- **Native catalogs.** Claude Code and Codex work without Magpie. Claude Code discovery includes user and project settings, model aliases, allowlists and cached options. Use **Terminal picker** to check models outside the session’s verified list. The CLI determines the version behind each alias. Profiles, aliases and cached IDs alone do not establish access. Entries from different providers remain distinct.
- **Optional sources.** SuperA shows Magpie routes and quota when present. It does not probe arbitrary provider URLs or infer a model ID from a provider name.
- **Model label.** The composer prefers the model reported by the session. If a read fails, **Recent** identifies a label observed in that session within the last five minutes. **Configured default** identifies a local Claude Code setting. Neither hint selects a model. When no label is available, **Choose model** opens the catalog.
- **Native catalogs.** Claude Code uses its configured picker entries. Pi lists configured models and opens its native selector for confirmation, which also updates the Pi default. The terminal selector remains available for built-in choices.
- **Claude Code permissions.** In a live local session, open the shield beside the composer to check the current mode. With an idle, empty terminal prompt, choose **Cycle mode** and confirm to send one Shift+Tab. Claude Code controls the order of modes, which can include bypassing permission checks. If the new mode cannot be verified, check the terminal before switching again.
- **Codex review.** Open the shield and choose **Stop current task** to interrupt a running turn, including one waiting for approval. Review options appear once Codex reports the task and its subtasks are idle. Stopping keeps the session and draft. Completed actions are not undone. To use automatic review by default, enable **Auto-review for new Codex sessions** in **Settings → Extensions → Devices & access** on the host. This workspace preference preserves sandbox limits, managed policies, existing sessions and global Codex settings.
- **Conversation controls.** Markdown tables, lists, quotes and code work in both views. Expand the live status for public reasoning summaries and tool activity. Compatible idle Codex threads offer effort, approval and Fast controls. Below the composer, Codex estimates tokens per second from timed reply text. Claude Code shows a **Request** average including first-token latency and excluding tool execution. Hover for the sample and completed turn average. If step timing is missing, **Turn** includes tools and waiting. Context usage is shown separately.
- **Automatic naming and grouping.** Choose separate models for routing and grouping in Settings. By default a single routing decision also suggests a folder. When the models differ, ungrouped tasks can be classified after dispatch. Only a default loopback router can backfill older threads from local history. Use the pencil beside a category to rename the group. This name takes precedence over generated categories.

- **Workspace routing.** Say “Check the SuperA login issue” while discussing another project. SuperA looks for a matching folder among active assistant sessions. One clear match can resume locally. When several tasks share a folder, routing is scoped to that folder. A project progress question such as “What is left to do on SuperA?” can resume the one task whose category and title both identify that project. When two checkouts share a name, choose a session or specify a longer path such as `beta/supera`. The extension is on by default. It skips explicit targets, new chats and image attachments, and never scans your disk. Without a configured router, short replies such as “got it” and “what next?” can continue the current session locally. When cues point to multiple tasks, SuperA keeps your draft and asks you to choose.

- **Switching topics.** With **Recent sessions** enabled, “Back to Redis timeout” can distinguish the full task title from “Nginx timeout” locally. A shared word like “timeout” alone is insufficient. For recurring ambiguity, enable **Remember session choices** under **Settings → Extensions → Sessions & routing**. When the same cues and candidates recur, a successful manual choice gets a **Last choice** marker. You still choose before anything is sent. This page keeps up to 16 preferences for 15 minutes without storing the message text. Clear them in settings, turn off the extension, or reload the page.
- **Collapse the composer.** Click the down arrow at the top right of the composer to make room for the terminal or chat. Select **Expand composer** to return to the same text, images, follow-up target and custom height.
- **Image input.** Paste or drop PNG, JPEG or WebP files into the main composer. Click a thumbnail to inspect the image before sending. Arrow keys switch images. Sent images appear in the message bubble when SuperA can verify the attachment in the current conversation. Click to enlarge. Missing images keep their caption and show a single availability notice. SuperA does not create a second image archive. Send images alone or with a single-line caption. SuperA sends native images to Codex chat, uses file references for Claude Code and Pi, and checks the attachment indicators in TRAE and Antigravity CLI. If a prompt needs attention or delivery is uncertain, the draft stays in the composer. Check the terminal before retrying.
- **Desktop notifications.** Under **Settings → Appearance & preferences**, enable alerts when tasks finish or need input. Background checks read only task IDs, revisions, states and timestamps.
  - **Mac app** — Click **Enable** and allow notifications. If previously denied, click **Open System Settings** and allow notifications under **Notifications → SuperA**. Alerts appear when you switch apps or minimize the window. They omit session titles and message text. Click one to return to SuperA. Quitting the app stops alerts.
  - **Browser** — Allow notifications for the site separately and keep the tab running. Turning alerts off stops monitoring in other tabs of the same browser.
- **Recover drafts on reload.** Turn on **Recover drafts** in **Settings → Extensions → Input & preferences** to keep up to eight unsent drafts in this tab for up to 12 hours. This is off by default. Images and in-flight messages are excluded. Restoring never sends a message. Turning the extension off clears the backup and leaves the editor alone.
  A follow-up in the main composer includes a fingerprint to verify its original session, even after a rename. If the session closed, switched tools or can’t be verified, the text stays in the editor and sending is blocked. Click × beside the recipient and select a new target. **Swap draft** keeps the message you’re writing separate. **Append** is available only when neither message has a recipient. Drafts in the task panel appear only for the original task, folder and tool.
- **Preview a local app.** Enable **Live preview** under **Settings → Extensions → Projects & terminals** on this computer. When a terminal prints a line like `Local: http://localhost:5173/`, check the port and click the header link. On Mac, the separate preview window has its own temporary website data and a narrow view. Browsers open a new tab. SuperA checks only recent visible startup lines with simple loopback URLs, skips query strings and never scans ports or opens links automatically.
- **Navigate Git worktrees.** Enable **Git worktrees**, then use the session menu or its folder. Find a branch, return to a matching session, or open a blank chat with that worktree selected. The picker rechecks the folder on selection. It never creates, checks out or removes a worktree.
- **Reading window (Mac).** In a supported Codex or Claude Code session, choose **Open in Reader** from the session menu. The window keeps up to eight completed exchanges visible while you work elsewhere. Return to the same session before refreshing. The reader is read-only and does not start another agent.
- **Extension performance.** Enable this option and choose **View timings** for module import and activation times in this window. Earlier activations without samples remain unmeasured. These timings exclude chat latency. Turn it off to clear the samples.
- **Keyboard shortcuts.** Enable this extension and choose **Shortcuts** at the top of Settings to see the shortcuts supported by this window. Press Esc to return to Settings.
- **Browse project files.** Enable **Project files**, then open the folder next to a session title and choose **Browse files**. Filter the current folder, read a tracked UTF-8 file with line numbers or copy text. Hidden, ignored and potentially sensitive files are filtered. This read-only view is local, unavailable over phone pairing or SSH, and does not send files to a model.
- **Review local Git changes.** Turn on **Workspace changes** under **Settings → Extensions → Projects & terminals** for this SuperA workspace. Click the Git icon in the conversation header or task panel to list files under that session's working directory. Pick a tracked file to view its staged or unstaged diff. Use `/` to filter paths, `[` and `]` to switch files, and `,` and `.` to jump between hunks. Refresh tries to restore the same file and reading position. Untracked and conflicted entries display names only. This read-only view runs on demand and includes work from any session sharing the directory.
- **Switch tools in one conversation.** Open the session menu or harness menu to hand off between Codex and Claude Code. Review the excerpt above the composer and send a text message to confirm. Use one line for Claude Code. Returning to the original terminal carries only the intervening turns. The receiving tool sees the excerpt in its native prompt history. SuperA persists native IDs and turn references, and reconstructs the recent timeline on demand. Linked conversations archive in the workspace only. To prevent new handoffs, turn off **Switch tools** in **Settings → Extensions**.
- **Archive, resume, reattach.** One click archives a session. Undo within six seconds or use **Categories → Archived** to restore it. The same menu contains the **Running** filter. The session list refreshes automatically.
- **Codex updates.** When SuperA starts or resumes a native Codex chat, it skips the CLI update prompt so the session can open in the background. Run `codex` in a separate terminal to check for updates. Your global settings stay unchanged.
- **If resume is blocked.** Close the conversation in the app that is using it, then retry in SuperA. If Codex has archived the conversation, restore it in Codex first. SuperA keeps the original entry and never takes over another writer's session.
- **Works on a phone.** On a phone, swipe open the session drawer, search for a conversation, or find text in the terminal. Add it to the home screen and it opens full screen.

### Read history from an older Claude Code terminal

On the local computer, select a live Claude Code terminal started by SuperA without a session hook label. Choose **… → View conversation history**. The read-only dialog shows public prompts and replies from up to 24 recent turns in the last 1 MiB of the current transcript. Choose **Refresh** to read again. With **Artifacts** enabled, its button inside the dialog lists confirmed write filenames and references from completed replies in this snapshot only.

Opening or refreshing checks the foreground process, working folder and Claude session registration. SuperA never searches by title, imports another session or polls this history. Closing the dialog, switching sessions, archiving or exiting clears the snapshot. It stays out of combined chat, search, the reading window and shared caches. The terminal keeps `chat: false`. Temporary, archived, linked and finished sessions, paired devices and SSH connections are excluded. Setting `SUPERA_CLAUDE_HOOKS=0` also disables this viewer.

The local API accepts `POST /api/sessions/:id/legacy-history` with the workspace `Origin`, `X-SuperA-Local: 1`, `Content-Type: application/json` and only `{"createdAt": 123}` using the selected session’s creation timestamp. A successful, uncached response has this shape.

```json
{
  "id": "t1", "createdAt": 123, "readOnly": true,
  "messages": [{"id": "q", "role": "user", "text": "Update the guide"}, {"id": "a", "role": "assistant", "text": "Done."}],
  "trace": [{"promptId": "q", "answerId": "a", "status": "completed", "files": [{"name": "guide.md", "kind": "update"}]}]
}
```

Each turn has a `promptId`, an optional final `answerId` and status `completed` or `inProgress`. Optional `files` contain only safe basenames from successful `write` or `update` receipts on completed turns. Missing, empty or unverifiable history returns HTTP 409 with `{"error":"…"}` and no messages.

## Standard features

These features are built in and work by default, without individual switches.

- When the local Magpie gateway reports limits, **Plan limits** opens the Magpie view first. Each provider shows its own remaining allowances and reset times, with pack counts where available. Badges indicate remote providers and the most recently used one. Choose **Local plans** to see native CLI data. SuperA discovers the port in the local config directory's `magpie/gateway.json` and reads only `/v1/magpie/quotas` on loopback. It never launches Magpie, uses gateway keys or changes provider settings.
- **Plan limits** at the bottom of the local sidebar shows the lowest remaining percentage across standard windows, prioritizing Codex. Open it to see all reported windows, local reset times, and a refresh button. The foreground workspace checks about every five minutes. Codex uses the local CLI account. Claude Code uses its existing local usage cache only. Refreshing does not contact Claude. If the cache is unavailable, try `/usage` in Claude Code. These figures are separate from API balances and conversation context.
- **Task transitions** follow the active task. **Compact overview** keeps questions, status and answers in the main pane. Use **Jump to original exchange** to inspect a task’s progress in the detail pane. The **New reply indicator** takes you to the start of an unread answer.
- **Session suggestions** rank titles and categories locally when routing is uncertain. Choose a session to send or open a new draft. **Check before resending** helps prevent duplicate messages. **Message cards** show source labels on incoming messages. Displaying a card doesn’t turn on cross-session notifications.
- **Working folder** lets you click a folder name to copy the full path. In the folder picker, **Folder matching** accepts part of a name. Press Tab to complete the path.
- **Image drop & preview** lets you inspect attachments. **Code controls** copy, wrap or fold long blocks. **Quote selection** inserts selected text above your draft in the same pane without sending.
- **Filter extensions** is always available in **Settings → Extensions**. Search by name, purpose or enabled state.

If you turned off any of these features in an earlier version, they stay off after an upgrade. The filter is the only exception. **Settings → Appearance & preferences** shows **Restore standard features disabled in earlier versions** only when a feature is still off. Select it to restore them all without changing your optional extensions.

## Optional tools

Open **Settings → Extensions** to search by name or browse five groups.

| Group | Examples |
| --- | --- |
| Sessions & routing | Workspace routing, Recent sessions, Temporary chat, References in combined chat |
| Collaboration & handoff | View side by side, Native subtasks, Switch tools |
| Projects & terminals | Artifacts, Workspace changes, Live preview |
| Devices & access | SSH devices, Command approvals, Session permissions |
| Input & preferences | Recover drafts, Drop text excerpts, Keyboard shortcuts |

Shared settings apply to the whole workspace. Choose **Pin** to move a tool to **Appearance & preferences → Built-in features** and prioritize it at startup. Moving it back preserves its switch setting.

### Artifacts

Enable **Settings → Extensions → Projects & terminals → Artifacts**. In a regular Codex or Claude Code chat, open **… → Artifacts** in the main conversation header. The list shows up to 60 items from completed turns already loaded in this chat.

- **This turn · Tool results** shows filenames from successful Codex patches or confirmed Claude Code writes. Completed image generation links back to the activity record. These records do not verify that a file still exists.
- **This turn · Reply** lists links, paths and code blocks from the final reply. Expand a reference, choose **Show** to find the original, or copy its text. A path in the reply does not confirm a write.
- **Earlier turns** keeps previous results separate. Opening Artifacts does not scan the disk, visit links or contact a model.

With **Workspace changes** enabled, choose **View workspace changes** to read the current folder’s Git changes. These may include manual edits and changes from other sessions.

### Devices and session controls

- **SSH devices.** On the local computer, open **Settings → Extensions → Devices & access → SSH devices**. Enable it and select **Manage devices**. The list shows aliases and remote SuperA ports registered by [the CLI](ssh.md) in the same state directory. Copy a connection command and run it in a terminal to pair. Opening the list does not read SSH keys, connect or check device status.
- **Handoff scope.** Enable **Handoff scope** alongside **Switch tools**. When switching between Codex and Claude Code, check the destination and folder. Choose the most recent turn or recent exchanges and review exactly what will be included. A changed session or outdated preview stops the send.
- **Needs attention.** Click the sidebar count or choose this option in the category menu to separate sessions waiting for input from failures. Select a row to open the original conversation or terminal. Opening a row never answers a prompt.
- **Phone approval layout.** On a paired phone with approval cards enabled, review the command and its destination on the paired computer. Larger buttons use the same single-request approval flow. Unsupported prompts still require the terminal.

### Drafts and sessions

- **Preview dropped text.** Enable **Drop text excerpts** and drag selected text or a small UTF-8 `.txt` or `.md` file into a conversation. Preview the quotation, then insert it in your draft. The limit is 8,000 bytes. Review the text for private information before sending. The excerpt becomes part of the message and may be used for routing.
- **Share one exchange.** Enable **References in combined chat**. In the combined feed, click **Reference** under a reply or drag it into the composer. Dragging a session from the sidebar picks its latest eligible exchange. Preview the exact excerpt, select a different, idle Codex session in the same folder and confirm before sending. Only visible exchanges from the past 30 minutes are eligible. Remove the reference to keep writing without it.
- **Temporary chats.** Enable **Settings → Extensions → Sessions & routing → Temporary chat**, then choose **+ → Temporary chat**. Each message goes directly to that session. It stays out of routing, automatic categories, references and the combined feed. Its draft stays in the current page only. Disabling the extension stops new temporary chats. You can still reopen existing ones in the sidebar. Archiving hides a chat without stopping its terminal. The native assistant may retain history.
- **Group related sessions.** Turn on **Related sessions** in **Settings → Extensions → Sessions & routing**. In a categorized session, open **… → Find related sessions**. Suggestions use titles in that folder, locally. Select the conversations you want to move. Their native histories and terminals stay separate.

### Working across sessions

- **View side by side.** Enable **Settings → Extensions → Collaboration & handoff → View side by side**. Use the split icon on another session in the sidebar, or choose **… → View side by side** in an open session. Each pane has its own draft and terminal. On narrow screens, drag the horizontal divider to resize the panes. Closing the second pane leaves the task running.
- **Send to another session.** Enable the extension, then choose **Forward…** under the latest completed reply in the main chat. Pick an idle Codex or Claude Code conversation in the same folder. Write a note, optionally include the reply and review the exact message before sending. The preview expires after a minute. Only recent replies in regular, unswitched conversations qualify. If delivery is uncertain, check the destination first.
- **Group subtasks by status.** Enable this with **Native subtasks**. Children that need a response appear first. Idle terminals can take more work, even after their last turn finished. Expand **Finished** to inspect exited tasks that the native service still retains. Collapsing a group keeps its processes running.

## Mobile

See [pairing a phone with your Mac](mac.md#phone-access) before enabling LAN access.

Use the browser, [Android release APK](../android/README.md) or [iOS Simulator app](../ios/README.md). The [LAN companion](../devices/README.md) connects to the host workspace. At 768px or below, the session list becomes a drawer, the input box pins to the bottom above the gesture bar, and the terminal refits when the keyboard opens or the phone rotates.

The phone views below use sample projects and conversations.

| | |
| --- | --- |
| Empty state | ![Empty state](screenshots/mobile/01-empty.png) |
| Session drawer | ![Session drawer](screenshots/mobile/02-drawer.png) |
| Terminal | ![Terminal](screenshots/mobile/03-terminal.png) |
| Mint | ![Mint](screenshots/mobile/04-mint.png) |
| Amber | ![Amber](screenshots/mobile/05-herdr.png) |
| Landscape | ![Landscape](screenshots/mobile/06-landscape.png) |

- **Drawer.** Tap the top-left button or swipe in from the left edge; swipe left or tap the backdrop to close. Session search sits at the top of the drawer.
- **Keyboard and safe areas.** `visualViewport` drives `--visual-height`, so the terminal and input box shrink instead of sliding under the keyboard; `env(safe-area-inset-*)` keeps controls clear of the notch and home indicator.
- **Input.** `↵` sends, `⇧↵` breaks the line, `↑` recalls your last message in that session, and the image button opens the photo library.
- **Find.** The terminal has its own search bar (xterm.js search addon) with next/previous.
- **Themes.** The default is [Obsidian](../THIRD_PARTY_NOTICES.md). Settings preserves earlier choices including Fjord, Graphite, Pine and Dusk. Light themes include Gallery, Amber and Mint. An existing Codex (`black`) preference appears as the low-color Graphite palette without overwriting the stored value. The same palette drives the workspace, browser `theme-color` and terminal colors; status colors keep their meaning. On installed iOS web apps, the status-bar treatment is still controlled by iOS.
- **Motion.** SuperA follows the system’s Reduce Motion setting for tab, drawer and attachment transitions and terminal cursor blinking.

A phone link expires. Scan a new code after the Mac stops sharing.

## Requirements

- macOS or Linux
- Node.js 22+
- [`hc`](https://herdr.dev/core/) (herdr-core CLI) on `PATH` — verified with `hc 0.1.23`
- At least one harness installed: Codex, Claude Code, Pi, TRAE CLI, Antigravity CLI, or a shell

## Quick start

Install the CLI directly from the public repository. Run it in the project you want your agent to use. The browser workspace uses the current directory.

```sh
npm install -g github:younfor/supera
supera
```

For a reproducible install, copy the versioned npm command from [Releases](https://github.com/younfor/supera/releases) or download and verify the tarball against `SHA256SUMS`, then run `npm install -g ./younfor-supera-0.2.0.tgz`. To update the GitHub install, run the install command again. To remove the CLI, run `npm uninstall -g @younfor/supera`. The package includes the web workspace and pairing CLI. It expects `hc` and agent CLIs to be installed separately.

Developers can run `npm ci` followed by `npm start` in a checkout.

Open <http://127.0.0.1:4317>. Press **+** for a blank conversation with the current working directory preselected. Click the folder name to choose another directory. Single-click to select, double-click to enter, or paste a path. The first send creates an independent session. The terminal shortcut starts the selected tool without sending anything.

## Language and startup

On the first visit to an empty workspace, SuperA can start a local Codex terminal before you type if Codex is the default tool and supports native chat. The first ordinary message can use that same terminal. Preparation sends no prompt and makes no trust or sign-in decisions. If setup takes longer, the native terminal opens. While you type, choose **Continue setup in Codex** to open it without losing the draft.

When you use **+** to start a Codex session and send the first message, Chat shows startup progress and any native confirmation prompt. SuperA waits up to two minutes for the original empty thread. Your unchanged message and images will send once when ready. Edit the draft or choose **Cancel wait** to stop automatic delivery. If you switch to Terminal, it stays open when Codex is ready.

Select **设置 → 外观与偏好 → 界面语言 → English** for English. UI text changes without altering messages or terminal output. On Mac the menus and phone panel follow the interface language.

With no eligible conversations, an ordinary first message starts the default tool directly. Explicit agent requests can still use the router.

When Claude Code is ready, press Enter once in the main composer to send a single-line message or image, including the first message in a new session. Claude queues follow-ups while it works, even with a collapsed task list. Once the terminal accepts a follow-up, you can type the next message without a separate queue notice in Chat. If the terminal has a draft or needs sign-in or approval, SuperA keeps your message. Resolve the prompt in Terminal, then choose **Send to this session**. If delivery is uncertain, check the terminal before sending again.

If Codex keeps retrying its WebSocket connection, **Settings → Extensions → Devices & access → Codex network compatibility** is an opt-in HTTP transport for new Codex sessions. It uses a separate provider ID (`supera_openai_http`) with the default OpenAI connection. SuperA checks the configuration at launch. Policies that only manage hooks are supported when login methods and local use are unrestricted. Custom providers, proxy environment variables and other managed restrictions block this mode. Existing sessions retain their transport. Use the full session list when resuming across provider IDs.

## Configuration

| Variable | Default | Purpose |
| --- | --- | --- |
| `SUPERA_PORT` | `4317` | Local HTTP port |
| `SUPERA_HC` | `hc` from `PATH` | Absolute path to herdr-core |
| `SUPERA_CODEX` | `codex` from `PATH` | Absolute path to the Codex CLI, for machines with several versions |
| `SUPERA_TRAE` | `traecli` | TRAE CLI executable path |
| `SUPERA_AGY` | `agy` | Antigravity CLI executable for native sessions and quota checks |
| `SUPERA_CLAUDE_HOOKS` | enabled | Set to `0` to disable hooks for new Claude Code sessions and the on-demand history viewer |
| `SUPERA_HOME` | `${XDG_STATE_HOME:-~/.local/state}/supera` | State directory (sessions, sockets, config) |
| `SUPERA_ROUTE_PROVIDER` | `http` | Default router, one of `magpie`, `dsh`, `codex`, `deepseek`, `http` |
| `SUPERA_DSH` | Installed DSH CLI or macOS app | Override the executable used for DeepSeek Harness |
| `DEEPSEEK_API_KEY` | — | Server-side key for the DeepSeek API profile |
| `SUPERA_ROUTE_ALTERNATES` | Available profiles | Comma-separated allowed alternatives, or empty for none |
| `SUPERA_ROUTE_BASE_URL` | — | OpenAI-compatible base URL for the routing model |
| `SUPERA_ROUTE_MODEL` | `gpt-6.2-astra` for Codex, `qwen4-35b-a3b` for HTTP | Routing model name |
| `SUPERA_ROUTE_API_KEY` | — | API key, when the endpoint requires one |

The server checks native CLI availability, the visible Codex catalog and loopback model lists on ports 11434 and 1234. The routing settings reuse detection results for one minute. After signing in, click **Scan again** to refresh the list immediately. Discovery also reads DeepSeek API and compatible endpoint settings from `$XDG_CONFIG_HOME/supera/.env` (default `~/.config/supera/.env`). Detection does not send a prompt. Try a sample to verify account access.

**Choose a routing model.** The routing settings and the unified inbox use the same picker as chat. Search by name, ID or source. If several sources share a name, open the row to choose one. Esc goes back and keeps your filters. Choosing a source saves only the routing or category preference and leaves the chat model unchanged. Category suggestions can follow the router or use a separate model. Magpie lists individual text models and omits automatic routing groups. The Magpie default prefers `traex/deepseek-v4.1-flash`. If the ID disappears, it follows a dated release only when exactly one exists for the same provider and model. After a 404, SuperA refreshes the catalog and retries once if a replacement is available. Explicit versions stay pinned. SuperA never falls back to the direct DeepSeek API. Magpie can use provider quota.

**Check for a follow-up first.** Explicit destinations and new chats bypass routing. Simple acknowledgements stay local. For other messages with an active task, the selected router checks the message against that task alone. For standalone writing and creation requests, SuperA also checks locally for links to the current topic. For example, after a release check, “Write up these results” stays in the session while “Write a history of astronomy” prompts a search for another task. Image markers can inform this check. The routing model never receives the image itself.

**Find another task only after a topic change.** SuperA excludes the current session and searches with the new message. With Recent sessions enabled, BM25 ranks folders, titles and summaries alongside recent keyword matches. The router checks up to two candidates for evidence of the same task or creates a new one. Changing topics can use two model calls. During an outage, recent context can keep clear follow-ups in place, such as a request to sync and test a change just merged. Ambiguous messages stay in the composer. Local matching remains available without a routing model.

The **Recent sessions** extension is on by default. The follow-up check can send the selected router excerpts of the last three confirmed composer messages in this session, up to 80 characters each, in order. Local hints indicate the last public reply’s outcome, whether it asked a question, and whether any key terms recur in the new message. The existing task summary is used when excerpts are unavailable. The in-memory excerpt and keyword caches each hold up to 64 sessions for 30 minutes. Disabling the extension clears both caches.

For additional context, turn on **Settings → Routing → Use recent replies for follow-ups**. This option defaults to off, requires Recent sessions and applies only to the selected provider and model on this device. The follow-up check can use the last three visible exchanges in this session from the past 30 minutes, up to 80 characters per question and 240 per reply. SuperA filters code blocks, links and potentially sensitive lines. Private reasoning and tool logs are excluded. Reply excerpts stay out of destination selection and categorization.

While an answer is pending, you can add a constraint such as “Without a GPU, how can we do that?” SuperA prefers the original task when recent context supplies the goal. With no recent context, it keeps the draft for you to choose a session. A question with a different goal still goes through normal routing.

In **Settings → Routing**, **Try matching** exercises a synthetic follow-up using a summary when retrieval is enabled. **Test router** calls the configured router directly and can incur charges. Both use sample data.

Choose a router in **Settings → Routing** and try the built-in sample. It uses synthetic topics without reading your sessions or dispatching a task. Both model choices persist in this browser independently of the execution model. Explicit new chats bypass routing. For separate classification and explicit new chats, the folder model can receive up to 360 characters of the message and up to 24 existing folder names. Direct replies from the task panel bypass both models. The server controls endpoints and credentials.

The DeepSeek account menu reads the installed macOS client's bundled catalog for Flash and V4 Pro labels, with the request ID below each. If no catalog is available, the menu shows the Flash alias alone. Test a route to check access. The catalog cannot establish the deployed server version.

For DeepSeek Flash, use `npm run start:dsh` with a signed-in DeepSeek Harness installation, or `npm run start:deepseek` with `DEEPSEEK_API_KEY`. The classifiers receive message text, candidate metadata and brief task summaries. Account usage or API charges may apply. A compatible service such as Luna can use the HTTP profile with its own URL, model ID and optional API key.

Run `npm run start:gpt` with a signed-in Codex CLI (tested with 0.174.0). The optional classifier uses [non-interactive Codex](https://developers.openai.com/codex/noninteractive/) in an ephemeral read-only directory. It sends the message text, candidate session metadata and short summaries to GPT. Images, local recaps and project descriptions are excluded. Routing uses your account quota and may be cancelled before dispatch. The selected conversation model is independent.

Use the composer's **This session only** option to skip classification for a specific session in this tab. The Codex model menu also provides this switch, quick model and reasoning level changes, and access to the full catalog.

To use local Qwen4, run

```sh
SUPERA_ROUTE_BASE_URL=http://127.0.0.1:8000/v1 \
SUPERA_ROUTE_MODEL=qwen4-35b-a3b \
npm start
```

## How it works

```
Browser (xterm.js + chat UI)
        │  WebSocket (loopback only)
        ▼
   SuperA server  ──►  herdr-core  ──►  PTY  ──►  Codex / Claude Code / Pi / TRAE / Antigravity / Shell
        │
        └──►  routing model (Codex CLI or OpenAI-compatible Chat Completions)
```

- The workspace binds to loopback. An optional, separately authenticated listener serves a paired phone while sharing is enabled on Mac.
- The task panel can also attach a child terminal. Session state and PTYs stay under herdr-core, so restarting SuperA does not kill them.
- SuperA keeps its own herdr-core configuration, with its own sessions, state and socket. Automatic notes default to off. Enabling **Cross-session messages and alerts** under **Settings → Extensions** adds sender tags and child task notifications, which may trigger a new parent turn.
- The router model sees the message text and a small amount of session context (titles, task summaries, recent recaps). The router receives no terminal scrollback. An explicitly paired phone can see and operate the terminal.

## Testing

```sh
SUPERA_TEST_NATIVE=1 npm test
```

The native suite spins up an isolated herdr-core instance and two temporary shells to verify raw input, Ctrl+C, resize, state isolation, and reattaching after a SuperA restart. The chat suite has been exercised against Codex 0.175.0 with a local model simulator and Chromium. Router unit tests cover decision validation, manual selection when the model is unavailable, and duplicate-request de-duplication.

## Status

Preview. `0.2.x` — the API and the on-disk state format may still change.

## Contributing

Issues and pull requests are welcome. See [CONTRIBUTING.md](../CONTRIBUTING.md).

## License

[MIT](../LICENSE)
