#!/bin/bash
# Offline: use synthetic releases and stub every signing, network and keychain operation.
set -euo pipefail
cd "$(dirname "$0")"
source ./sign-release.sh

if [[ ${1:-} == --fixture ]]; then
  mode=$2
  mkdir "$3"
  cd "$3"
  export GITHUB_ACTIONS=true RUNNER_ENVIRONMENT=github-hosted RUNNER_OS=macOS RUNNER_TEMP="$PWD"
  export GITHUB_REPOSITORY=younfor/supera GITHUB_REF=refs/tags/v0.2.0
  unset SUPERA_PREVIEW
  export SUPERA_MAC_P12_BASE64=fake SUPERA_MAC_P12_PASSWORD=fake SUPERA_APPLE_TEAM_ID=ABCD123456
  export SUPERA_NOTARY_KEY_BASE64=fake SUPERA_NOTARY_KEY_ID=123456ABCD
  export SUPERA_NOTARY_ISSUER_ID=01234567-0123-0123-0123-0123456789ab
  case "$mode" in
    SUPERA_*) unset "$mode" ;;
    fork) GITHUB_REPOSITORY=other/supera ;;
    preview) GITHUB_REF=refs/tags/v0.2.0-preview ;;
    preview-flag) SUPERA_PREVIEW=1 ;;
    local) RUNNER_ENVIRONMENT=self-hosted ;;
    bad-team) SUPERA_APPLE_TEAM_ID=invalid ;;
  esac
  require_release_environment
  if env | grep -qE '^SUPERA_(MAC_P12_|NOTARY_|APPLE_TEAM_ID)'; then exit 70; fi
  mkdir -p dist release tmp
  release_tmp="$PWD/release" signing_tmp="$PWD/tmp" notary_key=fake keychain=fake identity=fake
  security() { exit 71; }
  codesign() {
    case "$*" in
      *--sign*--deep*|*--deep*--sign*) exit 72 ;;
      *--sign*) [[ $* == *--timestamp* ]] || exit 73 ;;
    esac
    if [[ $mode == helper && $* == *Helpers/node ]]; then return 1; fi
    printf 'codesign %s\n' "$*" >> calls
  }
  ditto() {
    if [[ $1 == -c ]]; then
      if [[ ${!#} != *submit.zip && ! -e app-ticket ]]; then exit 74; fi
      printf zip > "${!#}"
    fi
  }
  hdiutil() {
    if [[ $1 == create ]]; then
      [[ -e app-ticket ]] || exit 75
      printf image > "${!#}"
    fi
  }
  spctl() {
    if [[ $mode == gatekeeper ]]; then return 1; fi
    printf 'spctl %s\n' "$*" >> calls
  }
  xcrun() {
    case "$1 $2" in
      lipo*) ;;
      'notarytool submit')
        printf 'submit %s\n' "$3" >> calls
        if [[ $mode == timeout ]]; then return 1; fi
        if [[ $mode == rejected || ( $mode == rejected-dmg && $3 == *.dmg ) ]]; then
          printf '{"status":"Invalid","id":"fixture"}'
        else
          printf '{"status":"Accepted","id":"fixture"}'
        fi ;;
      'stapler staple')
        if [[ $4 == *.app ]]; then touch app-ticket; fi
        printf 'staple %s\n' "$4" >> calls ;;
      'stapler validate')
        if [[ $mode == invalid-ticket ]]; then return 1; fi
        printf 'validate %s\n' "$4" >> calls ;;
      *) exit 76 ;;
    esac
  }
  package_release arm64
  [[ -f dist/signed/SuperA-arm64.zip && -f dist/signed/SuperA-arm64.dmg ]]
  [[ $(grep -c '^submit ' calls) == 2 && $(grep -c '^staple ' calls) == 2 ]]
  [[ $(grep -c '^validate ' calls) == 3 && $(grep -c '^spctl ' calls) == 2 ]]
  grep -q -- '--options runtime .*SuperA.app' calls
  exit 0
fi

tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
id=0123456789abcdef0123456789abcdef01234567
cert="  1) $id \"Developer ID Application: Example Org (ABCD123456)\""
[[ $(echo "$cert" | identity_for_team ABCD123456) == "$id" ]]
if echo "$cert" | identity_for_team OTHER12345; then exit 1; fi
if printf '%s\n%s\n' "$cert" "$cert" | identity_for_team ABCD123456; then exit 1; fi
if echo " 1) $id \"Developer ID Installer: Example (ABCD123456)\"" | identity_for_team ABCD123456; then exit 1; fi

bash ./sign-test.sh --fixture valid "$tmp/valid" > /dev/null
for mode in SUPERA_MAC_P12_BASE64 SUPERA_MAC_P12_PASSWORD SUPERA_APPLE_TEAM_ID SUPERA_NOTARY_KEY_BASE64 \
            SUPERA_NOTARY_KEY_ID SUPERA_NOTARY_ISSUER_ID fork preview preview-flag local bad-team helper rejected \
            rejected-dmg invalid-ticket gatekeeper timeout; do
  if bash ./sign-test.sh --fixture "$mode" "$tmp/$mode" >"$tmp/$mode.log" 2>&1; then
    echo "Unexpected success: $mode" >&2; exit 1
  fi
  [[ ! -e "$tmp/$mode/dist/signed" ]] || { echo "Unexpected release: $mode" >&2; exit 1; }
done
echo 'Offline signing checks passed (no keychain, network or notary service used).'
