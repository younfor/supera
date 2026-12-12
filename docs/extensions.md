# Adding a bundled extension

SuperA loads browser features from a fixed catalog. Add a file under `public/extensions/`, an explicit asset entry in `server.mjs`, and a record in `public/extensions.mjs`. Use a stable ID, a short user-facing title and description, a default and a literal dynamic import. Settings stores only an on/off preference per ID. Do not resolve modules from conversation content or user-supplied paths.

Export a synchronous `activate({ signal, onMarkdown })` entry point. The host creates a new signal for each activation. On disable it aborts the signal, and ignores imports that finish after the user has turned the feature off. Register DOM listeners with `{ signal }` and clean up added elements and timers on abort. A module must be safe to activate again.

`onMarkdown(decorate, signal)` visits visible Markdown bodies on activation and runs when a new body is rendered. Keep decorators idempotent. Avoid subscribing to every DOM mutation or adding work to the terminal data stream. Keep user text as text nodes. The code block tools and the quote action show the two patterns.

A setting that controls server-side behavior needs a server-side check too. Cross-tool handoff keeps its switch in the private workspace directory so all tabs see the same policy. Previously linked turns can still be read when new transfers are disabled.

For optional workspace readers, add an explicit loader to `workspace-extensions.mjs` and set `workspace: true` in the browser catalog. The server persists a private enable flag per extension. These extensions start disabled. The browser receives `activeSession()` and `invoke(session, body, signal)`. The server validates the origin, switch and live session, supplies the working directory and cancels pending calls on disable or disconnect. Resolve paths from the session and validate selections against the current data. Keep responses bounded and avoid background reads. See `workspace-changes.mjs` for an example.

Test on and off states, reload, fast re-enabling during an import, and a narrow viewport. Verify that disabling an extension removes its controls without changing message text or existing drafts.
