#!/bin/bash
# Package only a verified bundle from this build. Finder needs no automation.
set -euo pipefail

make_disk_image() {
  local app="$1" image="$2" volume="$3"
  codesign --verify --deep --strict "$app"
  mkdir "$volume"
  ditto "$app" "$volume/SuperA.app"
  ln -s /Applications "$volume/Applications"
  hdiutil create -quiet -volname SuperA -fs HFS+ -format UDZO -srcfolder "$volume" "$image"
  hdiutil verify -quiet "$image"
}

if [[ ${BASH_SOURCE[0]} == "$0" ]]; then
  cd "$(dirname "$0")/.."
  if [[ ${1:-} != --no-build ]]; then bash mac/build.sh; fi
  work="$(mktemp -d "$PWD/dist/dmg.XXXXXXXX")"
  trap 'rm -rf "$work"' EXIT
  name="SuperA-$(uname -m).dmg"
  make_disk_image dist/SuperA.app "$work/$name" "$work/volume"
  mv "$work/$name" "dist/$name"
  shasum -a 256 "dist/$name"
fi
