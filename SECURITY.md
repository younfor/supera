# Security

## Report a vulnerability privately

**Keep exploit details, credentials and real session data out of public issues and pull requests.** On GitHub, open [Security](https://github.com/younfor/supera/security) and choose **Report a vulnerability** if available. If that option is missing, open a public issue asking for a private reporting channel. Leave out the vulnerability details until a private channel is available.

In a private report, include the affected version or commit, platform, entry point, expected permission boundary, observed impact and minimal steps using a disposable workspace. Replace credentials, hostnames, personal paths and conversation text with synthetic values. Never attach an entire workspace or a live pairing code.

请勿公开漏洞细节、配对链接或真实会话。若 GitHub 未提供私密报告入口，可先发一条仅询问私下联系方式的 issue。

## What has access

- **Local service.** A connected client can read sessions and operate terminals with the permissions of the underlying tools. Run SuperA under your own account on a trusted computer. Keep its loopback listener off public proxies and tunnels.
- **Phone access.** Explicit pairing grants terminal access over unencrypted HTTP. Use a trusted private network. If you suspect exposure, stop sharing immediately and review the affected sessions. Revocation prevents further access through that connection. The device may retain data already received. See [pairing and revocation](devices/README.md).
- **Model providers.** Routing and classification can send message text and session context to the configured providers. A handoff includes the reviewed excerpt in the receiving tool's prompt. Check [configuration and privacy](docs/guide.md#configuration) before using sensitive data.
- **Bundled extensions.** Enabled modules run in the workspace page. Review their code and the permissions of any server operation they expose. See the [extension guide](docs/extensions.md).
