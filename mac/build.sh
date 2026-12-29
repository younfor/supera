#!/bin/bash
# Run with npm run build:mac. Produce a self-contained app for the build Mac.
set -euo pipefail

write_bundle_info() {
  local source=$1 output=$2
  [[ ! -e "$output" && ! -L "$output" ]] || return 1
  case "${SUPERA_PREVIEW:-0}" in
    0) cp "$source" "$output" ;;
    1) cp "$source" "$output"
       plutil -insert SuperAPreview -bool YES "$output" || return 1
       if [[ -n ${SUPERA_PREVIEW_BUILD:-} ]]; then
         [[ $SUPERA_PREVIEW_BUILD =~ ^[1-9][0-9]{0,8}$ ]] || { echo 'Invalid preview build number.' >&2; return 1; }
         plutil -insert SuperAPreviewBuild -integer "$SUPERA_PREVIEW_BUILD" "$output" || return 1
       fi ;;
    *) echo 'SUPERA_PREVIEW must be 0 or 1.' >&2; return 1 ;;
  esac
}
# Let the offline update tests exercise the exact plist generation in isolation.
if [[ ${BASH_SOURCE[0]} != "$0" ]]; then return 0; fi

cd "$(dirname "$0")/.."
[[ "$(uname -s)" == Darwin ]] || { echo 'Build SuperA on macOS with the Xcode command line tools.' >&2; exit 1; }
arch="$(uname -m)"
case "$arch" in
  arm64)
    nodeArch=arm64
    nodeHash=3c50870c74752340f1413be9b5005f1b1d71dbbe8e1a890a9425568614a75b5b
    hcArch=aarch64
    hcHash=42627cb9328d181b80aaa82f64e4f404fd7df12f9f8c723269d7208d5ea76d09 ;;
  x86_64)
    nodeArch=x64
    nodeHash=c31d8e8e0312aa534472f9bbc08745cc00df11ec32038a29a52c34a486478741
    hcArch=x86_64
    hcHash=e0fb56a1ed6209bfff082ad78344e2b5847fbe3122db55df355d5bbb4c2a8e33 ;;
  *) echo "Unsupported architecture: $arch" >&2; exit 1 ;;
esac
nodeVersion=v22.24.0
hcVersion=0.1.23
cache="${SUPERA_BUILD_CACHE:-$HOME/Library/Caches/dev.younfor.SuperA/build}"
mkdir -p "$cache" dist
work="$(mktemp -d "$PWD/dist/build.XXXXXXXX")"
trap 'rm -rf "$work"' EXIT
contents="$work/SuperA.app/Contents"
helpers="$contents/Helpers"
resources="$contents/Resources"
app="$resources/app"
mkdir -p "$contents/MacOS" "$app/mac" "$helpers" "$work/core"

fetch() {
  local url="$1" sha="$2" file="$cache/${1##*/}"
  if [[ ! -f "$file" ]]; then
    curl --proto '=https' --proto-redir '=https' --retry 3 --max-time 240 -fsSL "$url" -o "$work/download"
    printf '%s  %s\n' "$sha" "$work/download" | shasum -a 256 -c -
    mv "$work/download" "$file"
  fi
  printf '%s  %s\n' "$sha" "$file" | shasum -a 256 -c -
}

nodeDir="node-$nodeVersion-darwin-$nodeArch"
hcFile="herdr-core-macos-$hcArch.tar.gz"
fetch "https://nodejs.org/dist/$nodeVersion/$nodeDir.tar.gz" "$nodeHash"
fetch "https://releases.herdr.dev/core/$hcVersion/$hcFile" "$hcHash"
tar -xzf "$cache/$nodeDir.tar.gz" -C "$work" "$nodeDir/bin/node" "$nodeDir/LICENSE"
tar -xzf "$cache/$hcFile" -C "$work/core" 'Herdr Core.app' LICENSE THIRD-PARTY-NOTICES
cp "$work/$nodeDir/bin/node" "$helpers/node"
cp -R "$work/core/Herdr Core.app" "$helpers/"
ln -s 'Herdr Core.app/Contents/MacOS/herdr-core' "$helpers/hc"
cp "$work/$nodeDir/LICENSE" "$resources/LICENSE-node"
cp "$work/core/LICENSE" "$resources/LICENSE-herdr-core"
cp "$work/core/THIRD-PARTY-NOTICES" "$resources/NOTICES-herdr-core"
write_bundle_info mac/Info.plist "$contents/Info.plist"
cp mac/window.js "$resources/"
bash scripts/stage-runtime.sh "$app"
cp LICENSE THIRD_PARTY_NOTICES.md "$app/"
cp mac/desktop.mjs mac/lan.mjs mac/phone.mjs mac/android.mjs "$app/mac/"
# A source build can opt in without requiring the Android SDK on this Mac.
# Copy only the two validated public files. Never package the signing key.
if [[ -n ${SUPERA_ANDROID_DIR:-} ]]; then
  node --input-type=module - "$SUPERA_ANDROID_DIR" "$app/mac/android" <<'JS'
import { copyFile, mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { readAndroid } from './mac/android.mjs';
const [source, dest] = process.argv.slice(2);
await mkdir(dest);
await copyFile(join(source, 'SuperA.apk'), join(dest, 'SuperA.apk'));
await copyFile(join(source, 'manifest.json'), join(dest, 'manifest.json'));
if (!await readAndroid(dest)) throw new Error('Invalid Android companion');
JS
fi
npm ci --prefix "$app" --omit=dev --omit=optional --ignore-scripts --no-audit --no-fund
mkdir "$work/SuperA.iconset"
for size in 16 32 128 256 512; do
  for scale in 1 2; do
    suffix=""
    if [[ $scale == 2 ]]; then suffix="@2x"; fi
    pixels=$((size * scale))
    sourceIcon=mac/icon-1024.png
    if (( pixels <= 32 )); then sourceIcon=mac/icon-small.png; fi
    sips -Z "$pixels" "$sourceIcon" --out "$work/SuperA.iconset/icon_${size}x${size}$suffix.png" >/dev/null
  done
done
iconFile=$(plutil -extract CFBundleIconFile raw "$contents/Info.plist")
iconutil -c icns "$work/SuperA.iconset" -o "$resources/$iconFile"
xcrun swiftc -O -target "$arch-apple-macosx14.0" mac/main.swift mac/WorkspaceWindow.swift mac/Pairing.swift mac/Updater.swift mac/UpdateFeed.swift mac/UpdateInstaller.swift mac/Language.swift mac/RunPreview.swift mac/SessionWindow.swift mac/TaskNotifications.swift mac/AgentDictation.swift -o "$contents/MacOS/SuperA"
codesign --force --sign - "$work/SuperA.app"
codesign --verify --deep --strict "$work/SuperA.app"
# Keep symlinks and mode bits without adding account IDs to the preview.
(cd "$work" && /usr/bin/zip -q -X -y -r "SuperA-$arch.zip" SuperA.app)
ditto -x -k "$work/SuperA-$arch.zip" "$work/unpacked"
codesign --verify --deep --strict "$work/unpacked/SuperA.app"
if [[ -e dist/SuperA.app ]]; then mv dist/SuperA.app "$work/previous.app"; fi
mv "$work/SuperA.app" "$work/SuperA-$arch.zip" dist/
echo "Built dist/SuperA.app and dist/SuperA-$arch.zip"
