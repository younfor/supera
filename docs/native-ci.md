# Native terminal checks

[CI](../.github/workflows/ci.yml) runs the native terminal suite separately after the unit tests. The first run of `npm test` skips this suite by design. The **Native PTY tests** step must pass at least one test, with no skips. It checks terminal input, resizing, isolation and reconnecting after a SuperA restart.

To run just that suite with a local [herdr-core](https://herdr.dev/core/) installation, use Node 22 and run these commands from the repository root.

```sh
npm ci
SUPERA_HC="$(command -v hc)" SUPERA_TEST_NATIVE=1 SUPERA_ROUTE_ALTERNATES='' \
  node --test --test-reporter=tap test/native.test.mjs
```

The test creates a temporary workspace and starts its own core. No model credentials are needed.

On macOS, you can also verify that replacing the bundled helper preserves the first Shell launch. After building the Mac app, run the isolated upgrade test. It copies the helper into a temporary app and uses a separate workspace.

```sh
SUPERA_HC="$PWD/dist/SuperA.app/Contents/Helpers/hc" SUPERA_TEST_NATIVE=1 \
  node --test test/native-upgrade.test.mjs
```

## Updating the CI dependency

1. Review the [upstream changelog](https://github.com/herdrdev/herdr-core/blob/master/CHANGELOG.md) and the versioned [release manifest](https://releases.herdr.dev/core/0.1.23/manifest.json).
2. Match the archive URL and SHA-256 digest under `targets.linux-x86_64`. Update `HC_VERSION`, `HC_SHA256` and the manifest link together. Keep the expected digest in the workflow so a changed download fails before extraction.
3. Check **Download and verify herdr-core** for the expected `hc` version, then **Native PTY tests** for the TAP summary. Both steps must succeed.

The runner extracts the binary and its bundled license and notices into a temporary directory. The workflow does not publish the archive or update a system installation.
