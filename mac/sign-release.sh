#!/bin/bash
# Isolated distribution job. Local development uses build.sh/dmg.sh instead.
set +x
set -euo pipefail
source "$(dirname "${BASH_SOURCE[0]}")/dmg.sh"

fail_signing() { printf 'Signing refused: %s\n' "$1" >&2; exit 1; }

require_release_environment() {
  [[ ${SUPERA_PREVIEW:-0} == 0 ]] || fail_signing 'a stable release cannot be marked as a preview'
  [[ ${GITHUB_ACTIONS:-} == true && ${RUNNER_ENVIRONMENT:-} == github-hosted &&
     ${RUNNER_OS:-} == macOS && ${GITHUB_REPOSITORY:-} == younfor/supera ]] ||
    fail_signing 'a GitHub-hosted macOS runner for younfor/supera is required'
  [[ ${GITHUB_REF:-} =~ ^refs/tags/v(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$ ]] ||
    fail_signing 'an exact vMAJOR.MINOR.PATCH tag is required'
  local key
  for key in SUPERA_MAC_P12_BASE64 SUPERA_MAC_P12_PASSWORD SUPERA_APPLE_TEAM_ID \
             SUPERA_NOTARY_KEY_BASE64 SUPERA_NOTARY_KEY_ID SUPERA_NOTARY_ISSUER_ID; do
    [[ -n ${!key:-} ]] || fail_signing "missing $key"
    # Never pass secrets through the environment to the dependency build.
    export -n "$key"
  done
  [[ $SUPERA_APPLE_TEAM_ID =~ ^[A-Z0-9]{10}$ && $SUPERA_NOTARY_KEY_ID =~ ^[A-Z0-9]{10}$ &&
     $SUPERA_NOTARY_ISSUER_ID =~ ^[a-fA-F0-9]{8}-[a-fA-F0-9]{4}-[a-fA-F0-9]{4}-[a-fA-F0-9]{4}-[a-fA-F0-9]{12}$ ]] ||
    fail_signing 'invalid Apple team, key or issuer ID'
  [[ -d ${RUNNER_TEMP:-} && "$RUNNER_TEMP" == /* ]] || fail_signing 'missing runner scratch directory'
}

cleanup_signing() {
  if [[ ${keychain_created:-} == yes ]]; then security delete-keychain "$keychain" || true; fi
  if [[ -n ${signing_tmp:-} ]]; then rm -rf "$signing_tmp"; fi
  if [[ -n ${release_tmp:-} ]]; then rm -rf "$release_tmp"; fi
}

identity_for_team() {
  # Return a fingerprint only for a single valid Developer ID Application certificate.
  awk -v team="$1" '
    $2 ~ /^[A-Fa-f0-9]+$/ && length($2) == 40 && $3 == "\"Developer" && $4 == "ID" &&
    $5 == "Application:" && $NF == "("team")\"" { n++; hash=$2 }
    END { if (n != 1) exit 1; print hash }'
}

prepare_credentials() {
  local password
  signing_tmp=$(mktemp -d "$RUNNER_TEMP/supera-sign.XXXXXXXX")
  keychain="$signing_tmp/signing.keychain-db"
  notary_key="$signing_tmp/AuthKey_$SUPERA_NOTARY_KEY_ID.p8"
  printf %s "$SUPERA_MAC_P12_BASE64" | base64 -D > "$signing_tmp/identity.p12"
  printf %s "$SUPERA_NOTARY_KEY_BASE64" | base64 -D > "$notary_key"
  unset SUPERA_MAC_P12_BASE64 SUPERA_NOTARY_KEY_BASE64
  [[ -s "$signing_tmp/identity.p12" ]] && grep -q '^-----BEGIN PRIVATE KEY-----' "$notary_key" ||
    fail_signing 'invalid certificate or App Store Connect team key'
  password=$(openssl rand -hex 32)
  security create-keychain -p "$password" "$keychain"
  keychain_created=yes
  security set-keychain-settings -lut 3600 "$keychain"
  security unlock-keychain -p "$password" "$keychain"
  security import "$signing_tmp/identity.p12" -f pkcs12 -k "$keychain" -P "$SUPERA_MAC_P12_PASSWORD" -T /usr/bin/codesign
  unset SUPERA_MAC_P12_PASSWORD
  rm "$signing_tmp/identity.p12"
  security set-key-partition-list -S apple-tool:,apple:,codesign: -s -k "$password" "$keychain" >/dev/null
  identity=$(security find-identity -v -p codesigning "$keychain" | identity_for_team "$SUPERA_APPLE_TEAM_ID") ||
    fail_signing 'expected a single Developer ID Application identity for the configured team'
}

verify_developer_id() {
  local file=$1 team=$2 requirement
  requirement="anchor apple generic and certificate 1[field.1.2.840.113635.100.6.2.6] exists and certificate leaf[field.1.2.840.113635.100.6.1.13] exists and certificate leaf[subject.OU] = \"$team\""
  codesign --verify --strict -R="$requirement" "$file"
}

verify_helpers() {
  local helpers="$1/Contents/Helpers" arch="$2"
  # Preserve the vendors' original hardened runtime signatures, entitlements and tickets.
  verify_developer_id "$helpers/node" HX7739G8FX
  verify_developer_id "$helpers/Herdr Core.app" 2W9652Q7QR
  xcrun lipo "$helpers/node" -verify_arch "$arch"
  xcrun lipo "$helpers/Herdr Core.app/Contents/MacOS/herdr-core" -verify_arch "$arch"
}

notarize_and_staple() {
  local submission="$1" target="$2" result="$signing_tmp/result.json"
  xcrun notarytool submit "$submission" --key "$notary_key" --key-id "$SUPERA_NOTARY_KEY_ID" \
    --issuer "$SUPERA_NOTARY_ISSUER_ID" --wait --timeout 20m --output-format json > "$result"
  if [[ "$(plutil -extract status raw -o - "$result")" != Accepted ]]; then
    plutil -extract id raw -o - "$result" >&2 || true
    fail_signing 'Apple did not accept this submission'
  fi
  xcrun stapler staple -q "$target"
  xcrun stapler validate -q "$target"
}

package_release() {
  local app="$release_tmp/SuperA.app" out="$release_tmp/out" arch=$1
  local dmg="$out/SuperA-$arch.dmg" zip="$out/SuperA-$arch.zip"
  mkdir "$out"
  ditto dist/SuperA.app "$app"
  verify_helpers "$app" "$arch"
  xcrun lipo "$app/Contents/MacOS/SuperA" -verify_arch "$arch"
  codesign --force --keychain "$keychain" --sign "$identity" --timestamp --options runtime "$app"
  verify_developer_id "$app" "$SUPERA_APPLE_TEAM_ID"
  codesign --verify --deep --strict "$app"

  # A ZIP cannot carry a staple itself. Submit a temporary ZIP; repackage
  # the stapled app into both final containers after Apple's acceptance.
  ditto -c -k --keepParent --sequesterRsrc "$app" "$release_tmp/submit.zip"
  notarize_and_staple "$release_tmp/submit.zip" "$app"
  spctl --assess --type execute --verbose=4 "$app"
  ditto -c -k --keepParent --sequesterRsrc "$app" "$zip"
  ditto -x -k "$zip" "$release_tmp/unpacked"
  xcrun stapler validate -q "$release_tmp/unpacked/SuperA.app"
  codesign --verify --deep --strict "$release_tmp/unpacked/SuperA.app"

  make_disk_image "$app" "$dmg" "$release_tmp/volume"
  codesign --force --keychain "$keychain" --sign "$identity" --timestamp "$dmg"
  verify_developer_id "$dmg" "$SUPERA_APPLE_TEAM_ID"
  notarize_and_staple "$dmg" "$dmg"
  verify_developer_id "$dmg" "$SUPERA_APPLE_TEAM_ID"
  hdiutil verify -quiet "$dmg"
  spctl --assess --type open --context context:primary-signature --verbose=4 "$dmg"
  shasum -a 256 "$dmg" "$zip"
  mv "$out" dist/signed
}

sign_release() {
  cd "$(dirname "$0")/.."
  require_release_environment
  [[ ! -e dist/signed && ! -L dist/signed ]] || fail_signing 'use a fresh checkout without dist/signed'
  [[ "refs/tags/v$(plutil -extract CFBundleShortVersionString raw -o - mac/Info.plist)" == "$GITHUB_REF" ]] ||
    fail_signing 'tag does not match mac/Info.plist'
  xcrun --find notarytool >/dev/null
  xcrun --find stapler >/dev/null
  bash mac/build.sh
  signing_tmp='' release_tmp='' keychain_created=no
  trap cleanup_signing EXIT
  trap 'exit 1' INT TERM HUP
  local original_mode
  original_mode=$(umask)
  umask 077
  prepare_credentials
  umask "$original_mode"
  release_tmp=$(mktemp -d "$PWD/dist/release.XXXXXXXX")
  package_release "$(uname -m)"
}

if [[ ${BASH_SOURCE[0]} == "$0" ]]; then sign_release; fi
