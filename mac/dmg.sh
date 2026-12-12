#!/bin/bash
# Package only a verified bundle from this build. Finder needs no automation.
set -euo pipefail
cd "$(dirname "$0")/.."
if [[ ${1:-} != --no-build ]]; then bash mac/build.sh; fi
codesign --verify --deep --strict dist/SuperA.app
work="$(mktemp -d "$PWD/dist/dmg.XXXXXXXX")"
trap 'rm -rf "$work"' EXIT
mkdir "$work/volume"
ditto dist/SuperA.app "$work/volume/SuperA.app"
ln -s /Applications "$work/volume/Applications"
name="SuperA-$(uname -m).dmg"
hdiutil create -quiet -volname SuperA -fs HFS+ -format UDZO -srcfolder "$work/volume" "$work/$name"
hdiutil verify -quiet "$work/$name"
mv "$work/$name" "dist/$name"
shasum -a 256 "dist/$name"
