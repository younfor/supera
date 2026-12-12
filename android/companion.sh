#!/bin/bash
# Generate a LAN update manifest from the actual signed package.
set -euo pipefail
export LC_ALL=C
apk=$1
dest=$2
sdk="${ANDROID_HOME:-${ANDROID_SDK_ROOT:-}}"
tools="$sdk/build-tools/${BUILD_TOOLS:-35.0.0}"
info=$("$tools/apksigner" verify --print-certs "$apk")
signer=$(awk '/^Signer #[0-9]+ certificate SHA-256 digest: /{ print $NF }' <<< "$info")
[[ $signer =~ ^[a-f0-9]{64}$ ]] || { echo "Expected one signer" >&2; exit 1; }
badging=$("$tools/aapt2" dump badging "$apk")
package=$(head -1 <<< "$badging")
[[ $package =~ ^package:\ name=\'com\.supera\.phone\'\ versionCode=\'([1-9][0-9]{0,8})\'\ versionName=\'([0-9]+\.[0-9]+\.[0-9]+)\' ]] ||
  { echo "Unexpected package identity" >&2; exit 1; }
code=${BASH_REMATCH[1]}
name=${BASH_REMATCH[2]}
sha=$(shasum -a 256 "$apk" | cut -d' ' -f1)
size=$(wc -c < "$apk" | tr -d '[:space:]')
((size > 0 && size <= 8388608))
printf '{"versionCode":%s,"versionName":"%s","size":%s,"sha256":"%s","signer":"%s"}\n' \
  "$code" "$name" "$size" "$sha" "$signer" > "$dest"
