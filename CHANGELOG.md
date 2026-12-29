# Changelog

All notable changes to SuperA are documented here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and the project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Added

- Queue further Side Ask questions behind the running one instead of waiting for it to finish, with the model's reasoning shown in its own fold. A reply quoted from selected text keeps the reading position instead of jumping to the newest turn.
- View up to 24 recent turns on demand in a read-only dialog for older local SuperA Claude Code terminals without hook labels. The optional Artifacts view stays within that snapshot.
- Detect a running local Magpie gateway and show provider allowances alongside local plan limits.
- See remaining Codex and cached Claude Code plan limits and reset times in the local sidebar.
- Install the web workspace with `npm install -g github:younfor/supera`. Release notes also include a pinned npm command.
- Switch between Chinese and English in Settings, including Mac menus and the phone connection panel.
- Start the first task without waiting on the router. New Mac workspaces default to a dedicated folder. Claude Code keeps the first draft until startup prompts are resolved.
- Optional HTTP mode for new Codex sessions when WebSocket requests repeatedly time out.
- Android 0.2.1 optionally checks public GitHub releases for verified updates independently of the Mac.

- Download the Android companion from a Mac using a separate QR code. On connection, Android checks for newer same-signer packages and offers an optional system-approved upgrade.
- Mac app with built-in terminal runtime, DMG packaging, optional update checks and QR pairing over a trusted LAN.
- Android debug APK, iOS simulator app, Windows and Linux launchers, and an installable npm tarball.
- Follow mode and a combined feed with a separate, interactive task pane. Native Codex and Claude Code sessions can hand off after an excerpt review.
- Separate routing and classification preferences, classification previews and an optional local matcher for recent conversations.
- Search, favorites and a persistent management shortcut in the Codex model menu.
- Extension API v1 with compatibility checks, tear-down on disable and optional priority loading.

### Changed

- Antigravity sessions fold a finished turn into one collapsed `Worked for` row, matching Antigravity. Reasoning that sits beside a tool step is listed inside it instead of breaking the turn into alternating Thought and step rows; reasoning on its own still shows as a Thought row.
- The Claude mark beside sessions and in the header is the official Claude logomark, filled like the Codex mark, instead of a stroked asterisk.

- The RSI training entry in the sidebar is hidden by default. Turn on **Show RSI training** in Settings to show it again.
- On desktop, paste or drop images into the composer. Touch devices keep the image picker.
- Reading history keeps the visible paragraph and text selection when older turns leave the live chat window. Workspace selection resolves typed paths on click as well as Return.
- Local routing now defers ambiguous and stale matches, and checks the destination again before delivery.
- Mac previews can discover a same-version stable build. Checking a private repository offers a browser link to Releases.

- Short follow-ups can use summaries and recent messages before calling a routing model. Diagnostics now distinguish automatic matching, EdgeJev and model-only tests.
- The sidebar keeps a local filter and the running and archive views. Archiving offers undo.
- Public progress updates and tool activity are separated from final Markdown replies.
- CI checks native PTYs and cross-platform builds. Stable Mac releases require Developer ID signing and notarization.

### Fixed

- Archiving a Codex session whose last turn ended without a result, such as on a usage limit, now hides it in the workspace instead of refusing with “当前 Codex 会话还不能接收聊天消息。”.
- SuperA recognizes Claude Code prompts with agent counts and gives clearer guidance when it can’t verify session readiness.
- Terminal web addresses and labeled OSC 8 links now open in the default browser on Mac or a separate tab on the web.
- Codex network compatibility mode now works with managed hooks when the default connection and login methods are unrestricted.

- Bare URLs in chat no longer swallow trailing full-width punctuation.

## [0.1.0] - 2026-12-11

First standalone release. SuperA was developed as a directory inside a personal wiki and is published here with its full history.

### Added

- Native terminal workspace for Codex, Claude Code, Pi and Shell, attached over herdr-core and rendered with xterm.js.
- Global input box with smart routing: a local OpenAI-compatible model decides whether a message continues the current session, switches to another one, or opens a new session.
- Codex chat view alongside the native terminal, sharing one PTY and one Codex thread through the App Server.
- Asynchronous session titles generated from conversation context, with manual names taking precedence.
- Automatic grouping of sessions into collapsible task folders based on the project they touch.
- Image input in the global box (PNG, JPEG, WebP; up to 4 images, 5 MiB each, 10 MiB total), with per-harness delivery.
- Session archive and restore, plus an option to show archived sessions.
- Manual rename, folder picker for working directories, and draggable input area height.
- Terminal model panel for inspecting and switching the active session model.
- Theme set: Herdr yellow, pure black, and light green.
- Native test suite covering raw input, Ctrl+C, resize, state isolation and reattach (`SUPERA_TEST_NATIVE=1 npm test`).

### Changed

- Claude Code deliveries use the native queue when the agent is working, and keep the draft when the input box is not verifiably empty.
- Cross-session routing plays the transition immediately and delivers the message in the background.
- Existing session titles are re-evaluated at most every 30 minutes.

### Fixed

- Focus returns to the global input after closing the model panel.
- Terminal preview scrolls directly instead of through the wrapper.
- Archived sessions are hidden by default.
- Contrast of accent text unified across themes.

[Unreleased]: https://github.com/younfor/supera/compare/v0.1.0...HEAD
[0.1.0]: https://github.com/younfor/supera/releases/tag/v0.1.0
