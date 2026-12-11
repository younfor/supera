# Contributing to SuperA

Thanks for taking a look. SuperA is small on purpose: a Node server, a browser client, and a routing layer. Please keep changes in that shape.

## Before you start

- **Open an issue first** for anything larger than a bug fix or a small polish. It saves you from building something that does not fit.
- **One concern per pull request.** Separate refactors from behavior changes.
- **No new runtime dependencies** unless there is no reasonable alternative. The current set is `@xterm/xterm`, `@xterm/addon-fit`, and `ws`.

## Development

```sh
npm ci
npm start          # http://127.0.0.1:4317
```

State lives in `SUPERA_HOME` (default `~/.local/state/supera`). Point it at a scratch directory while developing so you do not disturb your real sessions:

```sh
SUPERA_HOME=$(mktemp -d) npm start
```

## Tests

```sh
npm test                     # unit tests
SUPERA_TEST_NATIVE=1 npm test  # + native PTY tests (starts an isolated herdr-core)
```

Add a test for every behavior change. The native suite is the one that catches regressions in input handling, resize and reattach — if you touch the terminal path, run it.

## Code style

- ES modules, no build step, Node 22.
- Keep browser code in `public/`, server code at the repository root.
- Prefer the native harness interfaces over hooks or prompt edits. That is the whole point of the project.

## Commit messages

Conventional-commit style, scoped to the area you touched:

```
feat(supera): route short follow-ups to the active session
fix(supera): keep the draft when the target input is not empty
```

## Reporting bugs

Include:

- what you expected and what happened,
- the harness and its version (Codex 0.175.0, Claude Code, Pi, shell),
- `hc` version,
- relevant lines from the server log, with secrets removed.

## License

By contributing you agree that your work is licensed under the [MIT License](LICENSE).
