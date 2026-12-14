# Performance checks

Run `npm ci` with Node.js 22 or later. These checks run on demand. They do not ship in the app, read your conversations, or send prompts to an agent.

## iPhone pairing and Home Screen

After installing the optional dependencies with `npm ci`, make `playwright-core` and its WebKit browser available and run `node bench/phone-smoke.mjs`. Set `PHONE_ENGINE=chromium` for a second engine, `PHONE_BROWSER` for a matching executable, or `PHONE_SHOTS` for a screenshot directory. The test runs the real pairing endpoint and workspace UI over loopback with synthetic messages and QR images. It simulates standalone mode. Installing the icon and using the physical camera still need a device check.

## Interface

With Chrome and `playwright-core` available, run the following checks separately from the repository root. These use synthetic conversations and local fixtures.

| Command | What it checks |
| --- | --- |
| `node bench/session-message-smoke.mjs` | Preview, confirmation, stale session rejection and preserving the main draft |
| `node bench/deliverables-smoke.mjs` | Separating tool receipts from reply references, locating and copying results, and opening Git changes on demand |
| `node bench/subtask-lifecycle-smoke.mjs` | Waiting, idle and finished children, lazy history and keyboard focus |
| `node bench/devices-smoke.mjs` | Opening saved SSH devices in Settings and copying a command without starting SSH |
| `node bench/changes-smoke.mjs` | Filtering files, jumping between hunks and refreshing a diff |

- Run `node bench/changes-native.mjs` with `SUPERA_HC` set and Git installed to check the same preview endpoint in a temporary repository with a native terminal.
- Run `node bench/available-terminals.mjs --browser` with Chrome, `playwright-core` and `SUPERA_HC` pointing to the native core. The test connects to a temporary PTY, checks input, disconnects and verifies that the process and labels are unchanged.
- Run `node bench/paired-smoke.mjs` with Chrome and `playwright-core` for independent drafts, terminal input, switching and stacked panes. Run `SUPERA_TEST_NATIVE=1 node --test test/paired.test.mjs` with the native core installed to check two isolated PTYs and stale connections.
- On a Mac, run `npm run bench:mac`. This compiles a small Swift harness and opens three temporary WebKit windows in succession. Leave the windows visible until they close.
- For a browser, run `npm run bench:web` and open the printed loopback URL. Use a viewport of 1180 × 780 at 2× scale for comparison. Inspect `window.__superaBench` in the console after the run. Reload for independent samples and stop the server with Ctrl+C.

Both use the production interface with local fixtures for eight sessions and 80 Markdown turns. The benchmark checks the selected session and all ten visible detail turns after each of 30 switches. It inserts 60 characters one at a time and checks the composer contents, focus and send button. The server serves only static assets. Unexpected API calls fail the run.

After timing ends, the benchmark selects an older exchange in the overview. It checks that the detail pane reopens at that exchange and offers a return to the latest message. It then checks that the overview’s **Latest** button sits above the transcript and moves focus to the overview without scrolling the detail pane or changing the draft.

The final check lengthens an earlier answer and pushes out the oldest turn while you are reading. Both panes must hold their reading positions within one CSS pixel with native scroll anchoring enabled or disabled. It also tests jumping to the first line of a long new reply and turning off the indicator.

`readyMs` measures navigation to the populated workspace after fonts and an animation frame. It excludes starting the desktop process and local services. `switchMs` and `inputMs` run from a synthetic event to the next animation frame callback. `frameMs` tracks intervals between callbacks. All values are milliseconds. Record the viewport, browser version, display refresh rate and power mode with comparisons. These measurements exclude hardware input latency, screen presentation and model inference.

### Live replies

With `npm run bench:web` running, append `?stream` to the loopback URL. This workload keeps the same 80 turns, opens a detail pane and renders a 250-item list and a 250-row table in separate live reply nodes. Each of 60 frames appends one item and one row while typing a character in the composer. The fixture checks input and focus, an existing text range, table row identity and agreement with a fresh render after appends, edits and late link definitions.

`renderMs` includes Markdown, layout and pinning both panes to the bottom. `inputToFrameMs` also includes the input event and wait for the next animation callback. This isolates the renderer and excludes event transport and model latency.

## Shell startup in Chrome

Use an installed Google Chrome and optional `playwright-core` 1.48 or later. To run the smoke test from the repository root without changing project dependencies, install the driver in a temporary directory.

```sh
driver=$(mktemp -d)
npm install --prefix "$driver" --no-save --ignore-scripts playwright-core@1
NODE_PATH="$driver/node_modules" node bench/shell-smoke.mjs
NODE_PATH="$driver/node_modules" node bench/terminal-links-smoke.mjs
NODE_PATH="$driver/node_modules" node bench/startup-smoke.mjs
NODE_PATH="$driver/node_modules" node bench/target-smoke.mjs
NODE_PATH="$driver/node_modules" node bench/detail-draft-smoke.mjs
```

The test uses a fresh Chrome context for each combination of desktop (1100 × 704) or touch (390 × 844) and Shell alone or Shell with an assistant. It checks the first-use guide and its saved switch, workspace selection, and returning to an unsent chat draft. It types `pwd` into xterm and verifies the outgoing bytes and simulated reply. The touch check watches for unwanted input focus before an explicit tap.

With an assistant present, the test also simulates a rejected dispatch (503, `not_sent`) and a legacy failure with no delivery status (502). It checks that the composer distinguishes the outcomes, hides internal errors, retains the draft and makes no automatic retry after 15 seconds of virtual time and a session refresh.

All sessions, folders, API responses and terminal sockets are simulated. The test never starts a shell process. A physical device is still needed to verify the system keyboard.

The target smoke test checks the shared composer in Chinese and English. It captures the planned recipient across navigation and swaps drafts after a failed delivery, canceled route, or interrupted startup. It checks that creating a task or reusing a session ID cannot redirect an existing follow-up.

The detail test keeps two failed messages while sending a third, changes tasks, then swaps and discards individual drafts. It checks a narrow layout and confirms that a replacement terminal cannot inherit the old draft.

## Session boundaries and collaboration

With `playwright-core` and Chrome available, run each of these scripts with Node. They serve the production interface with simulated sessions.

- `bench/temporary-smoke.mjs` checks draft and attachment isolation, explicit creation and direct replies.
- `bench/related-smoke.mjs` checks grouping, narrow layouts, partial failures and retry.
- `bench/reference-smoke.mjs` checks drag and touch selection, preview and explicit delivery.
- `bench/text-import-smoke.mjs` checks that dropping text requires preview and never submits.
- `bench/collaboration-smoke.mjs` checks live updates, keyboard access, task selection and unloading.

For native checks, set `SUPERA_HC` to your local executable. Run `node bench/related-native.mjs` and `node bench/collaboration-native.mjs`. These use isolated directories and real PTYs running local test commands. They check grouping, parent and descendant identities, archival and extension switches without contacting a model.

## Native terminal inventory

Set `SUPERA_HC` to the absolute path of herdr-core. On a Mac after building, run

```sh
SUPERA_HC="$PWD/dist/SuperA.app/Contents/Helpers/Herdr Core.app/Contents/MacOS/herdr-core" npm run bench:native
```

This benchmark starts an isolated daemon with three temporary shells, checks every result and stops the daemon on exit. `warmupMs` records the first handshake. It reports median and p95 for 45 fresh connections, 45 requests using one connection, and 45 loopback HTTP requests to the session list. No results are cached.

## Recent-session routing

Run with an absolute path to herdr-core, for example after a Mac build

```sh
SUPERA_HC="$PWD/dist/SuperA.app/Contents/Helpers/hc" node bench/retrieval.mjs
```

The same isolated workspace runs 4, then 28 temporary PTYs. The Codex executable is replaced with `/bin/cat` so no coding agent starts. Three synthetic topics appear only in the earliest sessions’ `supera.lastDelivered` summaries. The foreground is always an unrelated session. Each size runs 45 sequential requests to `POST /api/route/plan`, cycling through all three targets. A wrong destination, an unexpected fallback or an automatic match for missing, duplicate or removed evidence fails the run.

`planMs` reports median and p95 wall time in milliseconds for successful matches after warmup, including loopback HTTP, native inventory, ranking and reading the response. A second set of 45 requests measures `planToDraftMs`, including the dispatch endpoint's fresh inventory and final target check. The idle PTYs have no chat transport, so every dispatch must yield an unsent draft. Setup and ambiguity checks are untimed. The benchmark excludes model inference, conversation history reads and rendering. Its hit count checks these fixed cases only.

With the same `SUPERA_HC` environment variable, run `node bench/workspace-routing.mjs` for a seven-terminal fixture. It checks switching projects and disambiguating overlapping task titles, including a new checkout appearing after planning, stale dispatch rejection, manual selection, ambiguous prompts and both extension switches. Like the retrieval workload it uses idle PTYs. The dispatch timer ends at an unsent draft.

## Local reference

One Apple M1 Pro, 1180 × 780, 2×, approximately 60 frame callbacks per second. Three runs per renderer with synthetic data. The ranges below are the smallest and largest observed values across runs. The browser ran headless and the WebKit window was visible.

| Renderer | Ready (ms) | Switch p95 (ms) | Input p95 (ms) |
| --- | ---: | ---: | ---: |
| WKWebView | 175–183 | 18 | 18 |
| Chrome 158 | 159–195 | 18–19.6 | 16.7–17.9 |

On the same machine, a separate native run with herdr-core 0.1.23 measured 23.09 ms median per fresh connection and list request, 0.35 ms per reused list request, and 0.71 ms for the full HTTP session list. The initial handshake took 155 ms on that run. A separate first run of the packaged helper took 1,289 ms for the handshake and 0.58 ms median for the subsequent HTTP reads. Repeat on the same hardware before drawing conclusions about small changes.
