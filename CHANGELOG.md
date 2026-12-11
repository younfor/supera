# Changelog

All notable changes to SuperA are documented here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and the project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Added

- Mobile workspace below 768px: swipeable session drawer with backdrop, drawer search, and a mobile top bar that carries the active session title and a waiting badge.
- Command palette (`⌘K` / `Ctrl K`) to search sessions by title, project or recently read chat content.
- Terminal find bar backed by `@xterm/addon-search`, with next/previous and match highlighting.
- Photo-library image input next to the send button (`<input type="file" accept="image/*">`), in addition to paste.
- Input history per session: `↑` recalls the last delivered message, `↓` and `Esc` return to the draft.
- Chat messages render code fences, inline code and links instead of one flat text block, plus a "back to latest" button when you scroll up.
- Optional notifications when a session finishes or starts waiting, with a settings toggle.
- Web app manifest, 180/192/512 icons, `theme-color` per theme, and `viewport-fit=cover` for home-screen installs.

### Changed

- New default theme: Codex-dark (near-black surfaces, one accent `#63a8f8`, 1px rules, opacity steps for secondary text). Tool marks are monochrome; the brand is a mono glyph instead of the coloured app icon.
- Flatter chrome: smaller radii, no shadows on the rail, ghost buttons, compact tool chips in the empty state.
- Liquid-glass layer: floating translucent sidebar, capsule composer and segmented control, specular top edges, and a soft gradient canvas behind them.

- The composer, session header and tabs collapse to one compact row each on phones, freeing vertical space for the terminal.
- Terminal font drops to 12px in the compact layout and refits on rotation.
- Empty state copy now describes routing instead of asking you to pick a tool first.

### Fixed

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
