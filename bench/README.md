# Performance checks

Run `npm ci` with Node.js 22 or later. These checks run on demand. They do not ship in the app, read your conversations, or send prompts to an agent.

## Interface

- On a Mac, run `npm run bench:mac`. This compiles a small Swift harness and opens three temporary WebKit windows in succession. Leave the windows visible until they close.
- For a browser, run `npm run bench:web` and open the printed loopback URL. Use a viewport of 1180 × 780 at 2× scale for comparison. Inspect `window.__superaBench` in the console after the run. Reload for independent samples and stop the server with Ctrl+C.

Both use the production interface with local fixtures for eight sessions and 80 Markdown turns. The benchmark checks the selected session and all ten visible detail turns after each of 30 switches. It inserts 60 characters one at a time and checks the composer contents, focus and send button. The server serves only static assets. Unexpected API calls fail the run.

`readyMs` measures navigation to the populated workspace after fonts and an animation frame. It excludes starting the desktop process and local services. `switchMs` and `inputMs` run from a synthetic event to the next animation frame callback. `frameMs` tracks intervals between callbacks. All values are milliseconds. Record the viewport, browser version, display refresh rate and power mode with comparisons. These measurements exclude hardware input latency, screen presentation and model inference.

## Native terminal inventory

Set `SUPERA_HC` to the absolute path of herdr-core. On a Mac after building, run

```sh
SUPERA_HC="$PWD/dist/SuperA.app/Contents/Helpers/Herdr Core.app/Contents/MacOS/herdr-core" npm run bench:native
```

This benchmark starts an isolated daemon with three temporary shells, checks every result and stops the daemon on exit. `warmupMs` records the first handshake. It reports median and p95 for 45 fresh connections, 45 requests using one connection, and 45 loopback HTTP requests to the session list. No results are cached.

## Local reference

One Apple M1 Pro, 1180 × 780, 2×, approximately 60 frame callbacks per second. Three runs per renderer with synthetic data. The ranges below are the smallest and largest observed values across runs. The browser ran headless and the WebKit window was visible.

| Renderer | Ready (ms) | Switch p95 (ms) | Input p95 (ms) |
| --- | ---: | ---: | ---: |
| WKWebView | 175–183 | 18 | 18 |
| Chrome 158 | 159–195 | 18–19.6 | 16.7–17.9 |

On the same machine, a separate native run with herdr-core 0.1.23 measured 23.09 ms median per fresh connection and list request, 0.35 ms per reused list request, and 0.71 ms for the full HTTP session list. The initial handshake took 155 ms on that run. A separate first run of the packaged helper took 1,289 ms for the handshake and 0.58 ms median for the subsequent HTTP reads. Repeat on the same hardware before drawing conclusions about small changes.
