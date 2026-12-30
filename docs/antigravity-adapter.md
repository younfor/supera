# Optional Antigravity launcher

SuperA uses `agy` by default. On Unix a user-owned executable at
`~/.local/bin/supera-agy` can supply a local model catalog and choose how
to start each route. The file must be executable by its owner, must not be a
symlink and must not be writable by group or others. An explicit
`SUPERA_AGY` takes precedence.

For the `models` subcommand, SuperA sets `SUPERA_AGY_CATALOG_VERSION=2`.
Print one tab-separated row per model, with at most 128 unique IDs.

```text
native-model	Native Model
route-17	Example Fast	gateway=Local Adapter
```

Two-column rows retain native CLI behavior. The optional third column
declares the gateway displayed in the picker and header. Use a stable ID
that the interactive CLI accepts in `/model` and reports in its footer.
Only emit public display metadata. Keep credentials, ports, provider-specific
settings and authentication inside the adapter.

For a native launch, SuperA passes the display name to `--model`. For
a gateway launch it passes the exact catalog ID. Resolve it against the
current gateway catalog, preserve `--conversation` and replace the launcher
process with the CLI. Reject unavailable routes without substituting another
model. If the gateway is offline, the adapter should still list native models.

The session keeps the selected ID and gateway name. Changing gateways
requires confirming a reload of the same native conversation after the
terminal becomes idle. A selected route does not prove that a request
succeeded or that a particular account was charged.
