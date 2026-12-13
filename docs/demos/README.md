# SuperA · 41 feature demos

[**Open the interactive gallery ↗**](https://younfor.github.io/supera/) · [Source](src/) · [40-second film](https://younfor.github.io/supera/film/) · [Back to SuperA](../../README.md) · [简体中文](README.zh-CN.md)

Halfway through planning a camping trip, you remember a coffee recipe from an earlier chat. Ask how to make it for two. **Follow** brings back the coffee session with the original ratio.

![The message flies to the sidebar and the coffee session opens with the recipe scaled for two](gif/45.gif)

[Routing](#routing) · [Collaboration](#collaboration) · [Projects](#projects) · [Devices](#devices) · [Mac](#mac) · [Settings](#settings) · [Actions](#actions)

Select a feature to open its GIF. All clips have Chinese captions. We recorded 38 in the app with sample data. Clips 29 and 39 illustrate Mac interactions. Clip 35 diagrams the access rules. The demos use fictional sessions and run no system commands.

<a id="routing"></a>

## Sessions and routing

| # | Feature | What you’ll see |
| --: | --- | --- |
| 01 | [Workspace routing](gif/01.gif) | Name a project in your message. If two workspaces share a name, choose the right one before sending. |
| 02 | [Follow up across topics](gif/02.gif) | Go from login tests back to a sunset at West Lake just by asking about the trip. |
| 03 | [Remember session choices](gif/03.gif) | Your last pick moves up the list on this page. You still choose where to send. |
| 04 | [Temporary chat](gif/04.gif) | Keep a one-off question out of routing, categories and Overview. The native tool may keep a record. |
| 05 | [Related sessions](gif/05.gif) | Group similar tasks from one folder while keeping their chat histories separate. |
| 06 | [Drag in context](gif/06.gif) | Drag an exchange from Overview into a draft. Review the excerpt and destination before sending. |

<a id="collaboration"></a>

## Collaboration and terminals

| # | Feature | What you’ll see |
| --: | --- | --- |
| 07 | [Collaboration](gif/07.gif) | Follow messages between sessions and open a completed subtask to read its result. |
| 08 | [Side by side](gif/08.gif) | Keep a draft in each pane and switch either one to its own terminal. |
| 09 | [Connect to a terminal](gif/09.gif) | Attach to an existing terminal in the workspace. Detach and leave its process running. |
| 10 | [Send to another session](gif/10.gif) | Preview a reply and forward it to an idle session in the same folder. |
| 12 | [Group subtasks](gif/12.gif) | Find tasks waiting for a reply first. Browse idle and finished tasks separately. |

<a id="projects"></a>

## Projects and code

| # | Feature | What you’ll see |
| --: | --- | --- |
| 14 | [Workspace changes](gif/14.gif) | Filter a Git diff by filename and jump to the changed lines. |
| 15 | [Live preview](gif/15.gif) | Open a local development page from a URL in terminal output. |
| 16 | [Project files](gif/16.gif) | Browse text files tracked by Git and read source lines alongside the chat. |
| 17 | [Workspace snapshots](gif/17.gif) | Save a two-pane layout by name and restore it later. Snapshots store only the layout. |
| 18 | [Git worktrees](gif/18.gif) | Find a branch and return to the task in its working directory. |
| 20 | [Artifacts](gif/20.gif) | Distinguish tool edits from reply references and open the Git changes for the workspace. |

<a id="devices"></a>

## Devices and handoff

| # | Feature | What you’ll see |
| --: | --- | --- |
| 21 | [SSH devices](gif/21.gif) | Check a saved host and port, then copy the command to run in your terminal. |
| 22 | [Agent handoff](gif/22.gif) | Choose which exchanges to take from Codex to Claude Code and preview them first. |
| 24 | [Needs attention](gif/24.gif) | Return to the original chat for an approval, a question or a failed task. |
| 25 | [Phone approvals](gif/25.gif) | Review the full command and folder on a paired phone before deciding. |

<a id="mac"></a>

## Mac desktop

| # | Feature | What you’ll see |
| --: | --- | --- |
| 29 | [Reading window](gif/29.gif) | Keep an exchange open in a separate window while you switch tasks. |
| 32 | [Keyboard shortcuts](gif/32.gif) | Look up shortcuts for your platform and enabled features. |
| 39 | [Update checks](gif/39.gif) | Check daily while the app is active. Confirm downloads and stable installs separately. Install previews manually. |

<a id="settings"></a>

## Settings and extensions

| # | Feature | What you’ll see |
| --: | --- | --- |
| 35 | [Extension access](gif/35.gif) | Three simulated requests illustrate local and paired-device rules. There is no per-extension approval panel. |
| 36 | [Extension performance](gif/36.gif) | Check module load and activation times on this page. Turning recording off clears the samples. |
| 37 | [Model detection](gif/37.gif) | Rescan signed-in tools and local services. Choose routing and categorization models separately. |
| 38 | [Themes](gif/38.gif) | Compare palettes and switch to Gallery, the theme inspired by these demos. |

<a id="actions"></a>

## Built-in actions

| # | Feature | What you’ll see |
| --: | --- | --- |
| 40 | [Working folder](gif/40.gif) | Click the folder beside the session title to see and copy its full path. |
| 41 | [Fuzzy folder search](gif/41.gif) | Type “stfr” to find “storefront” in the current folder. |
| 42 | [Image preview](gif/42.gif) | Drop a screenshot into the composer and inspect it at full size before sending. |
| 43 | [Code controls](gif/43.gif) | Wrap long lines, collapse a block and copy all its code while folded. |
| 44 | [Quote a selection](gif/44.gif) | Select a passage and add it above the draft in the same pane. |
| 45 | [Session transitions](gif/45.gif) | In Follow mode the message flies to its task and the session opens. The effect plays only when switching tasks. |
| 46 | [Compact overview](gif/46.gif) | Read progress and conclusions in the center. Inspect commands and follow up on the right. |
| 47 | [Check before resending](gif/47.gif) | If delivery is uncertain, check the destination first. Dismissing the notice keeps the draft unsent. |
| 48 | [New reply indicator](gif/48.gif) | Keep your place while reading older messages. Jump to the new reply when ready. |
| 49 | [Jump to the original](gif/49.gif) | Open an earlier exchange from Overview at its exact place in the source session. |
| 50 | [Session suggestions](gif/50.gif) | If several tasks match, pick the conversation you meant to continue. |
| 51 | [Filter extensions](gif/51.gif) | Search by keyword and narrow the results to enabled extensions. |
| 52 | [Message cards](gif/52.gif) | See where a message came from and where it went. Expand it for details. |

## Offline viewing and production

Open `docs/demos/index.html` in a local checkout. Use the arrow keys to switch demos or select a step to pause on its key frame. IDs stay stable when a feature retires, so you can share links like [the Gallery theme](https://younfor.github.io/supera/#38).

Node.js 22+ can build both a self-contained `build/SuperA-功能演示.html` and a static site in `build/pages/` without installing dependencies.

```sh
cd docs/demos
npm run gallery
```

To change a clip, edit the [storyboard](src/book.mjs) or its capture script. Run `npm ci` at the repository root first. With Chrome, CJK fonts and FFmpeg installed, the following example records demo 38.

```sh
cd docs/demos
npm install
npm run capture -- 38
npm run render -- --replace 38
npm run gallery
npm run check
```

Omit both numeric arguments to regenerate all demos. The `--replace` flag overwrites selected GIFs. Review the GIFs, step images and catalog before committing. The live gallery serves only the contents of `build/pages/` at the root of the `gh-pages` branch.
