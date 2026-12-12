#!/bin/sh
set -eu
cd "$(dirname "$0")"
work="$(mktemp -d "${TMPDIR:-/tmp}/supera-ios.XXXXXX")"
trap 'rm -f "$work/Checks" "$work/AppIcon.png" "$work/flattened.jpg"; rmdir "$work"' EXIT
plutil -lint SuperA/Info.plist SuperA.xcodeproj/project.pbxproj
xmllint --noout SuperA.xcodeproj/xcshareddata/xcschemes/SuperA.xcscheme
SCRIPT_INPUT_FILE_0=../public/icon-512.png SCRIPT_OUTPUT_FILE_0="$work/AppIcon.png" \
  SCRIPT_OUTPUT_FILE_1="$work/flattened.jpg" /bin/sh prepare-icon.sh
sips -g hasAlpha "$work/AppIcon.png" | grep -q 'hasAlpha: no'
sips -g pixelWidth "$work/AppIcon.png" | grep -q 'pixelWidth: 1024'
xcrun swiftc -frontend -parse SuperA/*.swift
xcrun swiftc -swift-version 5 -target "$(uname -m)-apple-macosx13.0" \
  SuperA/Pairing.swift SuperA/Workspace.swift Tests/PairingTests.swift -o "$work/Checks"
"$work/Checks"
