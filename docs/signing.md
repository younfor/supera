# Signing SuperA for macOS

Local development uses `npm run build:mac` or `npm run build:dmg`. Both preserve the existing ad hoc signature. Neither command reads distribution credentials or submits software to Apple. Keep development and preview files out of stable releases.

## Distribution credentials

The release maintainer needs a **Developer ID Application** certificate with its private key and an App Store Connect team API key authorized to submit software to Apple's notary service. Use the same Apple Developer team for both. See [Apple's notarization workflow](https://developer.apple.com/documentation/security/customizing-the-notarization-workflow) and [GitHub's macOS signing guide](https://docs.github.com/en/actions/use-cases-and-examples/deploying/installing-an-apple-certificate-on-macos-runners-for-xcode-development).

Use protected GitHub Actions secrets and restrict access to reviewed release tags. Scope these values to the signing step. Never commit private keys, enter credentials in issues or attach the temporary signing directory to a build.

| Secret | Expected value |
| --- | --- |
| `SUPERA_MAC_P12_BASE64` | Base64 of one exported Developer ID Application identity, including its private key |
| `SUPERA_MAC_P12_PASSWORD` | Password used when exporting that PKCS#12 file |
| `SUPERA_APPLE_TEAM_ID` | Ten-character Apple Developer team ID on the signing certificate |
| `SUPERA_NOTARY_KEY_BASE64` | Base64 of the App Store Connect team API key file (`.p8`) |
| `SUPERA_NOTARY_KEY_ID` | Ten-character key ID for the API key |
| `SUPERA_NOTARY_ISSUER_ID` | Team issuer UUID shown in App Store Connect |

## Stable releases

Run `bash mac/sign-release.sh` separately on Apple silicon and Intel GitHub-hosted macOS runners for `younfor/supera`. The tag must match `vMAJOR.MINOR.PATCH` and the short version in `mac/Info.plist`. Each job needs a clean checkout, Node.js 22 or newer, current Xcode with `notarytool` and `stapler`, and enough time for two submissions. Allow 60 minutes.

The script checks the environment before building, removes the six secrets from the environment inherited by the dependency build, and imports the signing identity into a fresh runner keychain. It checks the pinned Node.js and Herdr helpers against their respective Apple Developer team IDs, retains their original entitlements, then signs the outer app with a secure timestamp and the hardened runtime.

Apple must accept the zipped app before the script staples a ticket to the app. The script packages that app again, extracts the final ZIP and validates its signature and ticket. It creates a DMG from the stapled app, signs the DMG, submits it separately and verifies the stapled image. Gatekeeper assessments cover the app and the image. See [Apple's distribution signing guidance](https://developer.apple.com/documentation/xcode/creating-distribution-signed-code-for-the-mac).

Only upload files from **`dist/signed/`** after both architecture jobs succeed.

- `SuperA-arm64.dmg` and `SuperA-arm64.zip`
- `SuperA-x86_64.dmg` and `SuperA-x86_64.zip`

The script creates this output directory only after verification. Missing credentials, a mismatched signature, a timeout or a failed Apple check stops the job. The temporary keychain and private key files are removed on exit. For a rejected submission, the job reports the submission ID for review in Apple's notary service. Resolve the reported problem before retrying.

## Offline checks

Run `bash mac/sign-test.sh` on macOS. The tests simulate both Apple submissions and exercise failure paths without accessing a keychain, opening a network connection or submitting a build. They cannot prove that a certificate is valid or that Apple has accepted a particular release. Those checks run in the credentialed stable job.
