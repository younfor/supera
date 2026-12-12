# Contributing to SuperA

English and Chinese are welcome. See our [community guidelines](CODE_OF_CONDUCT.md) and [security reporting instructions](SECURITY.md). For a larger change, open an issue first with the workflow you want to improve and how you would verify it. Keep each pull request focused on one behavior.

## Start a development workspace

Use Node.js 22+ and npm on macOS, Linux or a WSL 2 Linux distribution. Install [herdr-core](https://github.com/herdrdev/herdr-core) as `hc` for terminal work.

```sh
npm ci
npm test
SUPERA_HOME="$(mktemp -d)" SUPERA_PORT=0 npm start
```

Open the address printed by the server. The temporary directory separates SuperA's workspace state from your usual sessions. Your installed agent CLIs can still use their own accounts and files. Use synthetic conversations, a test project and disposable credentials where necessary.

## Find the right module

- [`server.mjs`](server.mjs) starts the Node service and connects HTTP and WebSocket handlers to the modules below.
- [`src/native/`](src/native/) contains the terminal transport, agent adapters, hooks, approvals and native chat readers. Keep the root `claude-hook.mjs` entry point stable. Existing Claude sessions invoke it by absolute path after an upgrade.
- [`src/routing/`](src/routing/) selects sessions, retrieves recent context and connects to routing models. The optional Python worker lives beside its Node launcher.
- [`src/sessions/`](src/sessions/) manages titles, category reviews and handoffs between agents.
- [`src/workspace/`](src/workspace/) reads project context and hosts workspace extensions.
- [`public/`](public/) contains the browser client. It has no build step.

## Make a change

- Use ES modules for server code. When adding a runtime asset, check both `package.json` and [`scripts/stage-runtime.sh`](scripts/stage-runtime.sh) so npm and desktop builds include it.
- Preserve native session identity, terminal input and approval boundaries. Keep routing, handoffs and extension work out of the terminal byte stream.
- Prefer [bundled extensions](docs/extensions.md) for optional features. Verify turning the feature off removes its controls and stops background work.
- Explain new dependencies, update the relevant lockfile and include applicable licenses. Document any changed settings or setup steps.

## Verify and submit

Add a regression test for behavior changes and run `npm test`. By default this skips native terminal tests. For changes to terminal input, attach, resize or reconnect, also run the [isolated native suite](docs/native-ci.md).

```sh
SUPERA_TEST_NATIVE=1 SUPERA_ROUTE_ALTERNATES='' node --test test/native.test.mjs
```

For platform changes, use the relevant guide and identify the systems you actually tested.

[Mac](docs/mac.md) · [Windows and Linux](desktop/README.md) · [Android](android/README.md) · [iOS](ios/README.md) · [Phone pairing](devices/README.md)

For UI changes, check both a desktop and a narrow layout. Attach a screenshot with sample data when it helps the review. Include commands run and any untested paths in the pull request.

Contributions are licensed under the project's [MIT license](LICENSE).
